-- ═══════════════════════════════════════════════════════════════════════════════
-- 0389 — One bill, readable from the transactions list of any branch
--
-- WHY THIS EXISTS. 0388 lets the laptop transactions list show every branch the account may
-- read. Clicking a line then opened `/admin/sales/:id`, which reads the app's sales store — and
-- that store is row-level-security scoped to the branch the session is standing in. So a bill
-- listed from another branch, and on this deployment even a bill in the current branch whose
-- feed was empty, answered "Sale not found" to the click that had just shown it.
--
-- `get_sale_record(p_sale_id)` returns the one bill and its lines as JSON, using the same
-- membership, `sales.view` and readable-branch rules as `get_transactions` (0388) and
-- `get_branch_period_report` (0323). It returns NULL when the bill is not in a branch the caller
-- may read, so an unreadable id and a missing id look the same from outside.
--
-- Read-only. No table, column, row or policy changes.
-- ═══════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.get_sale_record(p_sale_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
  v_out    jsonb;
BEGIN
  IF p_sale_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_member FROM public.membership_in_active_shop(NULL);
  IF v_member.id IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: tenant access denied';
  END IF;
  IF NOT public.has_effective_permission('sales.view', v_member.user_id) THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: missing permission sales.view';
  END IF;

  SELECT jsonb_build_object(
           'sale',  to_jsonb(s),
           'items', COALESCE(
                      (SELECT jsonb_agg(to_jsonb(si) ORDER BY si.id)
                         FROM public.sale_items si
                        WHERE si.sale_id = s.id),
                      '[]'::jsonb
                    )
         )
    INTO v_out
    FROM public.sales s
    JOIN public.branches b ON b.id = s.branch_id
   WHERE s.id = p_sale_id
     AND s.shop_id = v_member.tenant_id
     AND b.tenant_id = v_member.tenant_id
     AND b.is_active
     AND (v_member.role = 'owner'
          OR s.branch_id = ANY (COALESCE(v_member.branch_scope, '{}'::uuid[])))
   LIMIT 1;

  RETURN v_out;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_sale_record(uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.get_sale_record(uuid) FROM PUBLIC, anon;

DO $proof$
BEGIN
  IF to_regprocedure('public.get_sale_record(uuid)') IS NULL THEN
    RAISE EXCEPTION '0389: get_sale_record is missing after apply';
  END IF;
  IF has_function_privilege('anon', 'public.get_sale_record(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '0389: get_sale_record is executable by anon';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.get_sale_record(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '0389: the signed-in role cannot read a sale record';
  END IF;
END
$proof$;
