-- ═══════════════════════════════════════════════════════════════════════════════
-- 0387 — The laptop dashboard reads the business, not one branch's cached feed
--
-- WHY THIS EXISTS. The owner asked for a performance board (setup steps, a sales line, the
-- day's numbers). Built on the app's sales store it read zero bills beside a real total: that
-- store is scoped by row-level security to the branch the session is standing in, while the
-- period report the other screens use sums every branch the account may read. Two numbers on
-- one card disagreed, which is exactly the thing a dashboard must never do.
--
-- So the board reads its numbers from the database, in two reads:
--
--   get_sales_series(p_from, p_to) — one row per hour when the window is a single day, one row
--     per day otherwise: what was charged, how many bills, and how much stayed on credit. It
--     uses the same membership and `sales.view` check, and the same readable-branch rule, as
--     get_branch_period_report(0323), so the line and the totals cannot describe two businesses.
--
--   get_setup_progress() — six counts for the setup checklist (products, customers, team,
--     sales, credit limits, branches). The checklist is ticked by records that exist, not by
--     what one branch's cache happened to hold.
--
-- Read-only. No table, column, row or policy changes.
-- ═══════════════════════════════════════════════════════════════════════════════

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

  -- A single day is read by the hour, a longer window by the day. Both are Pakistan wall-clock
  -- values: the shop groups its day by its own clock, not by UTC.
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
       AND (s.branch_id IN (SELECT b.id FROM public.branches b
                             WHERE b.tenant_id = v_member.tenant_id AND b.is_active)
            OR v_member.role = 'owner')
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
       AND (s.branch_id IN (SELECT b.id FROM public.branches b
                             WHERE b.tenant_id = v_member.tenant_id AND b.is_active)
            OR v_member.role = 'owner')
       AND (s.created_at AT TIME ZONE 'Asia/Karachi')::date BETWEEN p_from AND p_to
     GROUP BY 1
     ORDER BY 1;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_setup_progress()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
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
    'team', (
      SELECT count(*) FROM public.memberships m
       WHERE m.tenant_id = v_member.tenant_id
         AND m.status = 'active'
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
$$;

GRANT EXECUTE ON FUNCTION public.get_sales_series(date, date) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.get_sales_series(date, date) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.get_setup_progress() TO authenticated;
REVOKE EXECUTE ON FUNCTION public.get_setup_progress() FROM PUBLIC, anon;

-- The files that prove their own effect: both reads must resolve, and no client role but the
-- signed-in one may call them.
DO $proof$
BEGIN
  IF to_regprocedure('public.get_sales_series(date, date)') IS NULL THEN
    RAISE EXCEPTION '0387: get_sales_series is missing after apply';
  END IF;
  IF to_regprocedure('public.get_setup_progress()') IS NULL THEN
    RAISE EXCEPTION '0387: get_setup_progress is missing after apply';
  END IF;
  IF has_function_privilege('anon', 'public.get_sales_series(date, date)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.get_setup_progress()', 'EXECUTE') THEN
    RAISE EXCEPTION '0387: a dashboard read is executable by anon';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.get_sales_series(date, date)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.get_setup_progress()', 'EXECUTE') THEN
    RAISE EXCEPTION '0387: the signed-in role cannot read the dashboard';
  END IF;
END
$proof$;
