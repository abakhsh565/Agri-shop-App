-- ═══════════════════════════════════════════════════════════════════════════════
-- 0366 — An employee can be removed for good
--
-- Until now the only exits were "turn the account off" (deactivate_employee_v1) and "cancel the
-- invitation". Both leave the membership in place, so the person stays on the Employees list
-- forever and the number above it can never come down. The owner asked for the real thing
-- (2026-11-25): remove the person from the business permanently.
--
-- What "permanently" means here, in the order it happens:
--   1. the membership in THIS business is deleted, so the person is gone from the directory, from
--      every branch scope, from the Members read and from the employee count — for good;
--   2. their per-branch roles and their permission overrides go with it;
--   3. if they belong to no other business, the account row is deleted too. When a sale, a stock
--      move or an audit row still names them, the delete is refused by the database and the
--      account is CLOSED instead (is_active=false, deactivated_at/by set) — history keeps a
--      nameable person and the answer says so, `accountErased: false`, rather than pretending.
--
-- Never allowed: the original owner, the business owner, yourself, and a Co-Owner (a delegation
-- has to be revoked first, so removing a Co-Owner is never one tap away).
--
-- The actor needs `employees.manage` in the working shop, like every other people write, and the
-- audit event is written BEFORE the rows go, so the removal is explainable afterwards.
-- ═══════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.remove_employee_v1(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor      uuid := app_current_user_id();
  v_shop       uuid := current_shop_id();
  v_emp        uuid;
  v_user       public.users;
  v_membership uuid;
  v_elsewhere  int;
BEGIN
  PERFORM authorize_business_action('employees.manage', v_shop);

  v_emp := COALESCE(
    NULLIF(btrim(COALESCE(payload->>'employeeId', '')), '')::uuid,
    NULLIF(btrim(COALESCE(payload->>'employee_id', '')), '')::uuid
  );
  IF v_emp IS NULL THEN
    RAISE EXCEPTION 'VALIDATION: employeeId is required';
  END IF;
  IF v_emp = v_actor THEN
    RAISE EXCEPTION 'NOT_ALLOWED: you cannot remove your own account';
  END IF;

  SELECT * INTO v_user FROM public.users u WHERE u.id = v_emp;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'EMPLOYEE_NOT_FOUND';
  END IF;
  IF v_user.is_original_owner THEN
    RAISE EXCEPTION 'NOT_ALLOWED: the owner cannot be removed';
  END IF;

  SELECT m.id INTO v_membership
    FROM public.memberships m
   WHERE m.user_id = v_emp AND m.tenant_id = v_shop;
  IF v_membership IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: that person is not a member of this business';
  END IF;

  IF EXISTS (SELECT 1 FROM public.memberships m WHERE m.id = v_membership AND m.role = 'owner') THEN
    RAISE EXCEPTION 'NOT_ALLOWED: the business owner cannot be removed';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.memberships m
     WHERE m.id = v_membership AND COALESCE(m.access_kind, 'standard') = 'co_owner'
  ) THEN
    RAISE EXCEPTION 'CO_OWNER: revoke the co-owner access before removing the person';
  END IF;

  -- Written first: the record has to explain the removal after the person is gone.
  INSERT INTO public.audit_events (user_id, action, entity_type, entity_id, tenant_id, details)
  VALUES (v_actor, 'employee_removed', 'user', v_emp, v_shop,
          jsonb_build_object('name', v_user.name, 'phone', v_user.phone));

  -- Counted BEFORE anything is deleted: a person who also works in another business keeps their
  -- account and their permission overrides, because both belong to the person, not to this shop.
  -- The membership, its branch scope and its per-branch roles are the only things this shop owns.
  SELECT count(*)::int INTO v_elsewhere
    FROM public.memberships m
   WHERE m.user_id = v_emp AND m.id <> v_membership;

  DELETE FROM public.membership_branch_roles WHERE membership_id = v_membership;
  IF v_elsewhere = 0 THEN
    DELETE FROM public.user_permissions WHERE user_id = v_emp;
  END IF;
  DELETE FROM public.memberships WHERE id = v_membership;

  IF v_elsewhere > 0 THEN
    -- They still work somewhere else: the working shop must not be a shop they just left, and the
    -- "active shop" pointer for this shop goes with the membership.
    DELETE FROM public.user_active_shops a WHERE a.user_id = v_emp AND a.shop_id = v_shop;
    UPDATE public.users u
       SET shop_id = (SELECT m.tenant_id FROM public.memberships m WHERE m.user_id = v_emp
                       ORDER BY m.created_at LIMIT 1),
           updated_at = now()
     WHERE u.id = v_emp AND u.shop_id = v_shop;
    RETURN jsonb_build_object('id', v_emp, 'removed', true, 'accountErased', false);
  END IF;

  IF v_elsewhere = 0 THEN
    BEGIN
      DELETE FROM public.users WHERE id = v_emp;
      RETURN jsonb_build_object('id', v_emp, 'removed', true, 'accountErased', true);
    EXCEPTION WHEN foreign_key_violation THEN
      -- A sale, a stock move or an audit row still names this person: keep the identity nameable
      -- and close the account. The membership is already gone, so access is gone with it.
      UPDATE public.users
         SET is_active = false, deactivated_at = now(), deactivated_by = v_actor
       WHERE id = v_emp;
      RETURN jsonb_build_object('id', v_emp, 'removed', true, 'accountErased', false);
    END;
  END IF;

  RETURN jsonb_build_object('id', v_emp, 'removed', true, 'accountErased', false);
END;
$function$;

REVOKE ALL ON FUNCTION public.remove_employee_v1(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_employee_v1(jsonb) TO authenticated;

COMMENT ON FUNCTION public.remove_employee_v1(jsonb) IS
  'Removes an employee from this business permanently: the membership and its per-branch roles are deleted, and so are their permission overrides and the account row — but only when they belong to no other business. A person who also works elsewhere keeps their account and overrides, and only their membership here goes. Refuses the owner, yourself and a Co-Owner.';
