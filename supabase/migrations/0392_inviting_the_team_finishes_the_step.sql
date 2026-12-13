-- ═══════════════════════════════════════════════════════════════════════════════
-- 0392 — Inviting the team finishes the "Invite your team" step
--
-- WHY THIS EXISTS. The sidebar's "Complete your setup" widget ticks a step when the record the
-- step asks for exists. The step is "Invite your team", and the count behind it was active
-- memberships only. A shop that had sent an invitation — the exact action the step names — read
-- "5 of 6 steps completed" with the invitation still pending, because an invited person is not
-- yet active. The widget was accurate about seats and wrong about the step it drew.
--
-- The fix is in the read, not the screen: a pending invitation is a record of the step having
-- been taken, so it counts. Suspended and removed memberships still do not.
--
-- Read-only. No table, column, row or policy changes. Nothing else in the function moves.
-- ═══════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.get_setup_progress()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_member public.memberships;
  v_out jsonb;
BEGIN
  SELECT * INTO v_member FROM public.membership_in_active_shop(NULL);
  IF v_member.id IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: tenant access denied';
  END IF;

  SELECT jsonb_build_object(
    'products', (
      SELECT count(*) FROM public.products p
       WHERE p.shop_id = v_member.tenant_id AND p.is_active
    ),
    'customers', (
      SELECT count(*) FROM public.customers c
       WHERE c.shop_id = v_member.tenant_id AND NOT c.is_archived
    ),
    -- "Invite your team" is finished by the invitation, so a pending seat counts. An active
    -- seat counts too; a suspended or removed one does not.
    'team', (
      SELECT count(*) FROM public.memberships m
       WHERE m.tenant_id = v_member.tenant_id
         AND m.status IN ('active', 'pending')
         AND m.role <> 'owner'
    ),
    'sales', (
      SELECT count(*) FROM public.sales s
       WHERE s.shop_id = v_member.tenant_id AND NOT s.is_voided
    ),
    'creditLimits', (
      SELECT count(*) FROM public.customers c
       WHERE c.shop_id = v_member.tenant_id AND COALESCE(c.credit_limit, 0) > 0
    ),
    'branches', (
      SELECT count(*) FROM public.branches b
       WHERE b.tenant_id = v_member.tenant_id AND b.is_active
    )
  ) INTO v_out;

  RETURN v_out;
END;
$function$;
