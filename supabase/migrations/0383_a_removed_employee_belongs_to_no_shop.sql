-- 0383 — a removed employee left behind belongs to no shop.
--
-- WHAT WAS WRONG. 0366 deletes the membership and then tries to delete the account. When a sale,
-- stock move or audit row still names the person, the foreign key refuses that delete, so the
-- account is CLOSED instead (is_active = false) — correct, history keeps a nameable person. But the
-- row kept `users.shop_id`, and the membership it pointed at was already gone. That is exactly the
-- state the User → Membership invariant forbids: a user with a shop but no membership. Measured on
-- staging 2026-12-07: one employee removed at 01:00:48Z left `rbacEnforcement` and
-- `rbacInvariants` (Invariant D) red on the next QA run, and every run after it.
--
-- WHY A FORWARD FILE. 0366 is recorded on staging and in the local ledger, so it is not edited.
-- This restates the same function with one change in the kept-account branch: `shop_id = NULL`.
-- The closed account belongs to no business, so it must not claim one; its sales keep it nameable
-- through `sales.employee_id`, which is what the account row is kept for.
--
-- Nothing else changes: the authorisation, the refusals, the audit event, the membership and
-- branch-scope deletion, and the `v_elsewhere > 0` path (which already points the account at the
-- other business it still works in) are byte-for-byte 0366. Function-only and replayable.

create or replace function public.remove_employee_v1(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = 'public'
as $function$
declare
  v_actor      uuid := app_current_user_id();
  v_shop       uuid := current_shop_id();
  v_emp        uuid;
  v_user       public.users;
  v_membership uuid;
  v_elsewhere  int;
begin
  perform authorize_business_action('employees.manage', v_shop);

  v_emp := coalesce(
    nullif(btrim(coalesce(payload->>'employeeId', '')), '')::uuid,
    nullif(btrim(coalesce(payload->>'employee_id', '')), '')::uuid
  );
  if v_emp is null then
    raise exception 'VALIDATION: employeeId is required';
  end if;
  if v_emp = v_actor then
    raise exception 'NOT_ALLOWED: you cannot remove your own account';
  end if;

  select * into v_user from public.users u where u.id = v_emp;
  if not found then
    raise exception 'EMPLOYEE_NOT_FOUND';
  end if;
  if v_user.is_original_owner then
    raise exception 'NOT_ALLOWED: the owner cannot be removed';
  end if;

  select m.id into v_membership
    from public.memberships m
   where m.user_id = v_emp and m.tenant_id = v_shop;
  if v_membership is null then
    raise exception 'NOT_FOUND: that person is not a member of this business';
  end if;

  if exists (select 1 from public.memberships m where m.id = v_membership and m.role = 'owner') then
    raise exception 'NOT_ALLOWED: the business owner cannot be removed';
  end if;
  if exists (
    select 1 from public.memberships m
     where m.id = v_membership and coalesce(m.access_kind, 'standard') = 'co_owner'
  ) then
    raise exception 'CO_OWNER: revoke the co-owner access before removing the person';
  end if;

  -- Written first: the record has to explain the removal after the person is gone.
  insert into public.audit_events (user_id, action, entity_type, entity_id, tenant_id, details)
  values (v_actor, 'employee_removed', 'user', v_emp, v_shop,
          jsonb_build_object('name', v_user.name, 'phone', v_user.phone));

  select count(*)::int into v_elsewhere
    from public.memberships m
   where m.user_id = v_emp and m.id <> v_membership;

  delete from public.membership_branch_roles where membership_id = v_membership;
  if v_elsewhere = 0 then
    delete from public.user_permissions where user_id = v_emp;
  end if;
  delete from public.memberships where id = v_membership;

  if v_elsewhere > 0 then
    delete from public.user_active_shops a where a.user_id = v_emp and a.shop_id = v_shop;
    update public.users u
       set shop_id = (select m.tenant_id from public.memberships m where m.user_id = v_emp
                       order by m.created_at limit 1),
           updated_at = now()
     where u.id = v_emp and u.shop_id = v_shop;
    return jsonb_build_object('id', v_emp, 'removed', true, 'accountErased', false);
  end if;

  if v_elsewhere = 0 then
    begin
      delete from public.users where id = v_emp;
      return jsonb_build_object('id', v_emp, 'removed', true, 'accountErased', true);
    exception when foreign_key_violation then
      -- History still names this person: keep the account nameable and closed, and give up the
      -- shop it no longer belongs to — otherwise the row claims a business whose membership is
      -- gone, which is the orphan the User → Membership invariant refuses.
      update public.users
         set is_active = false,
             deactivated_at = now(),
             deactivated_by = v_actor,
             shop_id = null,
             updated_at = now()
       where id = v_emp;
      return jsonb_build_object('id', v_emp, 'removed', true, 'accountErased', false);
    end;
  end if;

  return jsonb_build_object('id', v_emp, 'removed', true, 'accountErased', false);
end;
$function$;

revoke all on function public.remove_employee_v1(jsonb) from public, anon;
grant execute on function public.remove_employee_v1(jsonb) to authenticated;

comment on function public.remove_employee_v1(jsonb) is
  'Removes an employee from this business permanently: the membership and its per-branch roles are deleted, and so are their permission overrides and the account row — but only when they belong to no other business. A person who also works elsewhere keeps their account and overrides, and only their membership here goes. An account kept for history is closed AND detached from the shop (shop_id = NULL), so no user is left with a shop but no membership. Refuses the owner, yourself and a Co-Owner.';

-- The behaviour this file exists for must be in the live body, not only in its intent.
do $$
begin
  if to_regprocedure('public.remove_employee_v1(jsonb)') is null then
    raise exception '0383: remove_employee_v1 was not created';
  end if;
  if pg_get_functiondef('public.remove_employee_v1(jsonb)'::regprocedure)
       !~ 'shop_id\s*=\s*null' then
    raise exception '0383: the kept-for-history branch does not detach the account from its shop';
  end if;
end;
$$;
