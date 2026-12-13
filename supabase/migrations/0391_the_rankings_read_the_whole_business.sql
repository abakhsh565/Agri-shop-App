-- 0391 — The report's rankings are the business's, under the same branch rule as its totals.
--
-- WHY. The reports screen summed its four money figures from one branch's sales feed and drew
-- "top products" and "top customers" from the same feed, while the dashboard read every readable
-- branch. The lists therefore explained a smaller business than the numbers above them, and no
-- client could fix it: the sales store is row-level-scoped to the session's branch.
--
-- This read answers both lists for the same window `get_transactions` uses, under the same rule:
-- an owner reads every active branch, a scoped member reads only the branches in `branch_scope`.
-- Voided bills are left out, so a cancelled sale cannot be a top seller.
CREATE OR REPLACE FUNCTION public.get_business_rankings(
  p_from  date,
  p_to    date,
  p_limit int DEFAULT 8
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
  v_limit  int := GREATEST(COALESCE(p_limit, 8), 1);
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

  RETURN jsonb_build_object(
    'products', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'name', ranked.product_name,
               'qty', ranked.qty,
               'value', ranked.value
             ) ORDER BY ranked.value DESC)
        FROM (
          SELECT si.product_name,
                 sum(si.qty) AS qty,
                 sum(COALESCE(si.line_total, 0)) AS value
            FROM public.sale_items si
            JOIN public.sales s ON s.id = si.sale_id
            JOIN public.branches b ON b.id = s.branch_id
           WHERE s.shop_id = v_member.tenant_id
             AND b.tenant_id = v_member.tenant_id
             AND b.is_active
             AND NOT COALESCE(s.is_voided, false)
             AND s.branch_id IS NOT NULL
             AND (v_member.role = 'owner'
                  OR s.branch_id = ANY (COALESCE(v_member.branch_scope, '{}'::uuid[])))
             AND (s.created_at AT TIME ZONE 'Asia/Karachi')::date BETWEEN p_from AND p_to
           GROUP BY si.product_name
           ORDER BY sum(COALESCE(si.line_total, 0)) DESC
           LIMIT v_limit
        ) ranked
    ), '[]'::jsonb),
    'customers', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'name', ranked.customer_name,
               'bills', ranked.bills,
               'value', ranked.value
             ) ORDER BY ranked.value DESC)
        FROM (
          SELECT COALESCE(NULLIF(btrim(s.customer_name_snapshot), ''), 'Walk-in') AS customer_name,
                 count(*)::int AS bills,
                 sum(COALESCE(s.total_amount, 0)) AS value
            FROM public.sales s
            JOIN public.branches b ON b.id = s.branch_id
           WHERE s.shop_id = v_member.tenant_id
             AND b.tenant_id = v_member.tenant_id
             AND b.is_active
             AND NOT COALESCE(s.is_voided, false)
             AND s.branch_id IS NOT NULL
             AND (v_member.role = 'owner'
                  OR s.branch_id = ANY (COALESCE(v_member.branch_scope, '{}'::uuid[])))
             AND (s.created_at AT TIME ZONE 'Asia/Karachi')::date BETWEEN p_from AND p_to
           GROUP BY 1
           ORDER BY sum(COALESCE(s.total_amount, 0)) DESC
           LIMIT v_limit
        ) ranked
    ), '[]'::jsonb)
  );
END;
$$;

COMMENT ON FUNCTION public.get_business_rankings(date, date, int) IS
  'The report''s top products and top customers for one window, read across every branch the caller may see — the same rule and the same voided-bill exclusion as get_transactions (0391).';

REVOKE ALL ON FUNCTION public.get_business_rankings(date, date, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_business_rankings(date, date, int) TO authenticated;
