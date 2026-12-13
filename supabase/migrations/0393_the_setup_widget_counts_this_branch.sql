-- ═══════════════════════════════════════════════════════════════════════════════
-- 0393 — The setup widget counts the branch you are working in
--
-- WHY THIS EXISTS. "Complete your setup" was counted for the whole business, so an owner
-- standing in a new branch read another branch's products, customers and sales as that branch's
-- progress. The widget sits beside the branch switcher and describes the shop the reader is in,
-- so its six counts must come from that branch (owner, 2026-12-11).
--
-- The rules are the ones the branch screens already use:
--   products   — active products held in this branch      (`product_in_branch`)
--   customers  — not-archived customers linked to it      (`customer_in_branch`)
--   team       — active or invited seats placed in it     (`branch_scope` / per-branch role)
--   sales      — bills stamped with it, voided excluded
--   credit     — its customers with a credit limit above zero
--   branches   — the business's branches: "add a second branch" is a business step, not a
--                branch one, and there is no honest per-branch number for it.
--
-- A caller with no branch (a single-branch shop before the switcher is read) falls back to the
-- business-wide count, which is what it was. Read-only. No table, column, row or policy changes.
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
  v_branch uuid;
  v_out jsonb;
BEGIN
  SELECT * INTO v_member FROM public.membership_in_active_shop(NULL);
  IF v_member.id IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: tenant access denied';
  END IF;

  v_branch := public.current_branch_id();

  SELECT jsonb_build_object(
    'products', (
      SELECT count(*) FROM public.products p
       WHERE p.shop_id = v_member.tenant_id AND p.is_active
         AND (v_branch IS NULL OR public.product_in_branch(p.id, v_branch))
    ),
    'customers', (
      SELECT count(*) FROM public.customers c
       WHERE c.shop_id = v_member.tenant_id AND NOT c.is_archived
         AND (v_branch IS NULL OR public.customer_in_branch(c.id, v_branch))
    ),
    -- "Invite your team" is finished by the invitation, so a pending seat counts. The seat
    -- must belong to this branch: an invitation to another branch is not this branch's team.
    'team', (
      SELECT count(*) FROM public.memberships m
       WHERE m.tenant_id = v_member.tenant_id
         AND m.status IN ('active', 'pending')
         AND m.role <> 'owner'
         AND (v_branch IS NULL
              OR v_branch = ANY(COALESCE(m.branch_scope, '{}'::uuid[]))
              OR EXISTS (SELECT 1 FROM public.membership_branch_roles mbr
                          WHERE mbr.membership_id = m.id AND mbr.branch_id = v_branch))
    ),
    'sales', (
      SELECT count(*) FROM public.sales s
       WHERE s.shop_id = v_member.tenant_id AND NOT s.is_voided
         AND (v_branch IS NULL OR s.branch_id = v_branch)
    ),
    'creditLimits', (
      SELECT count(*) FROM public.customers c
       WHERE c.shop_id = v_member.tenant_id AND COALESCE(c.credit_limit, 0) > 0
         AND (v_branch IS NULL OR public.customer_in_branch(c.id, v_branch))
    ),
    'branches', (
      SELECT count(*) FROM public.branches b
       WHERE b.tenant_id = v_member.tenant_id AND b.is_active
    )
  ) INTO v_out;

  RETURN v_out;
END;
$function$;
