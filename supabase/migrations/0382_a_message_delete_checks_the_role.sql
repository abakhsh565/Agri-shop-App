-- 0382 — removing one message is an owner action, not any shop member.
--
-- WHAT WAS WRONG. 0380 added `delete_farmer_message` and opened with
-- `owner_membership_for_farmers()`. That helper resolves the caller's membership and refuses a
-- stranger, but it does NOT refuse a member whose role is `employee`: any employee of the shop
-- could delete a message from the owner's conversation with a farmer. The chat's other write
-- doors (0379) already compare the role; this one did not.
--
-- WHY A FORWARD FILE. 0380 is recorded on staging and in the local ledger, so it is not edited.
-- This restates the same function with the missing role comparison, keeps the tenant-scoped
-- delete, and stays function-only and replayable.
--
-- The comparison is `::text` for the same reason as 0379: a hosted enum can carry labels the
-- local enum does not, and casting a literal this database has never heard of would raise before
-- the guard is reached.

create or replace function public.delete_farmer_message(p_message_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_member public.memberships;
  v_id     uuid;
begin
  if p_message_id is null then
    raise exception 'VALIDATION: say which message to remove';
  end if;

  v_member := public.owner_membership_for_farmers();

  if v_member.role::text not in ('owner', 'admin', 'co_owner') then
    raise exception 'NOT_AUTHORIZED: only the owner can delete a message';
  end if;

  delete from public.farmer_messages m
   where m.id = p_message_id
     and m.shop_id = v_member.tenant_id
  returning m.id into v_id;

  if v_id is null then
    raise exception 'NOT_FOUND: that message is not part of this business';
  end if;

  return jsonb_build_object('deleted', true, 'id', v_id);
end;
$$;

revoke all on function public.delete_farmer_message(uuid) from public, anon;
grant execute on function public.delete_farmer_message(uuid) to authenticated;

-- The role refusal must be in the live body, not only in this file's intent.
do $$
begin
  if to_regprocedure('public.delete_farmer_message(uuid)') is null then
    raise exception '0382: delete_farmer_message was not created';
  end if;
  if pg_get_functiondef('public.delete_farmer_message(uuid)'::regprocedure)
       !~ 'role::text not in \(''owner'', ''admin'', ''co_owner''\)' then
    raise exception '0382: delete_farmer_message has no role refusal';
  end if;
end;
$$;
