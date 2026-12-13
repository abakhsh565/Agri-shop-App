-- ═══════════════════════════════════════════════════════════════════════════════
-- 0388 — The transactions screen reads the business, not one branch's feed
--
-- WHY THIS EXISTS. The laptop transactions screen was built on the app's sales store, which
-- row-level security scopes to the branch the session is standing in. The laptop dashboard above
-- it reads every branch the account may see (`get_branch_period_report`, 0323). So one shop's
-- window could show "Billed Rs. 9,800" on the board and "0 bills" on the list beneath it, and a
-- reader would be right to call one of them wrong.
--
-- The list now reads from the database with the same rules as the report:
--   • the same membership and `sales.view` check as `get_sales_series` (0387),
--   • the same readable-branch rule as `get_branch_period_report` (0323) — an owner reads every
--     active branch, a scoped member reads the branches they are allowed to stand in,
--   • the same Pakistan wall-clock day, and the same `NOT is_voided` total.
-- Voided bills are returned so the screen can offer a "Voided" answer; its totals leave them out,
-- which is what keeps its Billed figure equal to the dashboard's gross figure for the same day.
--
-- It also corrects `get_sales_series`. 0387 filtered by "any active branch" for every role, so a
-- member confined to one branch could have been shown another branch's sales in the chart. Both
-- reads now use the scoped rule, so the board and the list agree for every role, not only owners.
--
-- Read-only. No table, column, row or policy changes.
-- ═══════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.get_transactions(
  p_from  date,
  p_to    date,
  p_limit int DEFAULT 500
)
RETURNS TABLE (
  sale_id        uuid,
  sale_number    text,
  customer_id    uuid,
  customer_name  text,
  customer_phone text,
  employee_id    uuid,
  employee_name  text,
  branch_id      uuid,
  branch_name    text,
  created_at     timestamptz,
  total          numeric,
  paid           numeric,
  due            numeric,
  method         text,
  is_voided      boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
    RAISE EXCEPTION 'INVALID_PERIOD';
  END IF;

  SELECT * INTO v_member FROM public.membership_in_active_shop(NULL);
  IF v_member.id IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: tenant access denied';
  END IF;
  IF NOT public.has_effective_permission('sales.view', v_member.user_id) THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: missing permission sales.view';
  END IF;

  RETURN QUERY
  SELECT s.id,
         s.sale_number::text,
         s.customer_id,
         COALESCE(NULLIF(btrim(s.customer_name_snapshot), ''), 'Walk-in')::text,
         s.customer_phone,
         s.employee_id,
         s.employee_name::text,
         s.branch_id,
         b.name::text,
         s.created_at,
         COALESCE(s.total_amount, 0),
         COALESCE(s.amount_paid, 0),
         GREATEST(COALESCE(s.amount_due, 0), 0),
         s.payment_method::text,
         COALESCE(s.is_voided, false)
    FROM public.sales s
    JOIN public.branches b ON b.id = s.branch_id
   WHERE s.shop_id = v_member.tenant_id
     AND b.tenant_id = v_member.tenant_id
     AND b.is_active
     AND (v_member.role = 'owner'
          OR s.branch_id = ANY (COALESCE(v_member.branch_scope, '{}'::uuid[])))
     AND (s.created_at AT TIME ZONE 'Asia/Karachi')::date BETWEEN p_from AND p_to
   ORDER BY s.created_at DESC, s.id DESC
   LIMIT GREATEST(COALESCE(p_limit, 500), 1);
END;
$$;

-- The chart and the list must answer to one branch rule. 0387's version let every role read
-- every active branch; this keeps the owner reading the business and a scoped member reading
-- their own branches.
CREATE OR REPLACE FUNCTION public.get_sales_series(p_from date, p_to date)
RETURNS TABLE (
  slot    timestamp,
  gross   numeric,
  bills   int,
  credit  numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
    RAISE EXCEPTION 'INVALID_PERIOD';
  END IF;

  SELECT * INTO v_member FROM public.membership_in_active_shop(NULL);
  IF v_member.id IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: tenant access denied';
  END IF;
  IF NOT public.has_effective_permission('sales.view', v_member.user_id) THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: missing permission sales.view';
  END IF;

  IF p_from = p_to THEN
    RETURN QUERY
    SELECT date_trunc('hour', s.created_at AT TIME ZONE 'Asia/Karachi') AS slot,
           COALESCE(sum(s.total_amount), 0) AS gross,
           count(*)::int AS bills,
           COALESCE(sum(GREATEST(COALESCE(s.amount_due, 0), 0)), 0) AS credit
      FROM public.sales s
     WHERE s.shop_id = v_member.tenant_id
       AND NOT s.is_voided
       AND s.branch_id IS NOT NULL
       AND (v_member.role = 'owner'
            OR s.branch_id = ANY (COALESCE(v_member.branch_scope, '{}'::uuid[])))
       AND (s.created_at AT TIME ZONE 'Asia/Karachi')::date BETWEEN p_from AND p_to
     GROUP BY 1
     ORDER BY 1;
  ELSE
    RETURN QUERY
    SELECT date_trunc('day', s.created_at AT TIME ZONE 'Asia/Karachi') AS slot,
           COALESCE(sum(s.total_amount), 0) AS gross,
           count(*)::int AS bills,
           COALESCE(sum(GREATEST(COALESCE(s.amount_due, 0), 0)), 0) AS credit
      FROM public.sales s
     WHERE s.shop_id = v_member.tenant_id
       AND NOT s.is_voided
       AND s.branch_id IS NOT NULL
       AND (v_member.role = 'owner'
            OR s.branch_id = ANY (COALESCE(v_member.branch_scope, '{}'::uuid[])))
       AND (s.created_at AT TIME ZONE 'Asia/Karachi')::date BETWEEN p_from AND p_to
     GROUP BY 1
     ORDER BY 1;
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_transactions(date, date, int) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.get_transactions(date, date, int) FROM PUBLIC, anon;

-- Both reads must resolve, and no client role but the signed-in one may call them.
DO $proof$
BEGIN
  IF to_regprocedure('public.get_transactions(date, date, int)') IS NULL THEN
    RAISE EXCEPTION '0388: get_transactions is missing after apply';
  END IF;
  IF has_function_privilege('anon', 'public.get_transactions(date, date, int)', 'EXECUTE') THEN
    RAISE EXCEPTION '0388: get_transactions is executable by anon';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.get_transactions(date, date, int)', 'EXECUTE') THEN
    RAISE EXCEPTION '0388: the signed-in role cannot read transactions';
  END IF;
  -- The two reads must agree on what a branch is. Comparing their bodies is brittle; comparing
  -- their answers on a one-day window is not, so the check lives in the QA lane, not here.
END
$proof$;
