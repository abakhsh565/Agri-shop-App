-- 0352 — pausing a reminder clears the results it found.
--
-- WHY. A reminder's results are the condition's CURRENT answer. When the owner switches a
-- reminder off, its open results are no longer something to act on, but `set_reminder_rule_active`
-- only flipped the flag: the open rows stayed in `reminder_rule_events` and the Action Center kept
-- showing them. Turning a reminder off has to mean its results leave every screen, not only the
-- reminders list.
--
-- WHAT. Pausing closes that rule's open events with `resolution = 'condition_cleared'` (not
-- 'owner': the owner paused the reminder, they did not deal with each customer). Evaluation also
-- sweeps open events of any rule that is not active, so a reminder paused before this file, or
-- paused while offline, cannot leave stale results behind.
--
-- Resuming clears the rule's `last_checked_on`, so the cadence clock cannot hold back the results
-- the owner just switched back on. Nothing else changes: no table, column, index, policy or grant.
-- Additive and replayable.

CREATE OR REPLACE FUNCTION public.set_reminder_rule_active(p_id uuid, p_active boolean)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
  v_found  boolean;
BEGIN
  SELECT * INTO v_member FROM public.membership_in_active_shop(NULL);
  IF v_member.id IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: tenant access denied';
  END IF;
  IF v_member.role <> 'owner' THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: only the owner pauses reminder rules';
  END IF;

  UPDATE public.reminder_rules r
     SET is_active = COALESCE(p_active, true), updated_at = now()
   WHERE r.id = p_id AND r.shop_id = v_member.tenant_id;
  v_found := FOUND;

  -- A paused reminder has no current results. Close them so every screen that reads an open
  -- result (the reminders page, the Action Center) stops offering work the owner switched off.
  IF v_found AND NOT COALESCE(p_active, true) THEN
    UPDATE public.reminder_rule_events e
       SET status = 'resolved',
           resolution = 'condition_cleared',
           resolved_at = now()
     WHERE e.rule_id = p_id
       AND e.shop_id = v_member.tenant_id
       AND e.status = 'open';
  ELSIF v_found THEN
    -- Resuming is a deliberate "watch this now": clear the cadence clock so the next evaluation
    -- re-reads the books instead of waiting a week for results the owner just asked for.
    UPDATE public.reminder_rules r
       SET last_checked_on = NULL
     WHERE r.id = p_id;
  END IF;

  RETURN v_found;
END;
$$;

REVOKE ALL ON FUNCTION public.set_reminder_rule_active(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_reminder_rule_active(uuid, boolean) TO authenticated;

-- Evaluation: close the open results of every rule that is not active in this branch. This is the
-- sweep for a rule paused before 0352 existed, and a second guard behind the write above.
CREATE OR REPLACE FUNCTION public.evaluate_reminder_rules()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member   public.memberships;
  v_branch   uuid;
  v_today    date := (now() AT TIME ZONE 'Asia/Karachi')::date;
  v_rule     public.reminder_rules;
  v_subjects text[];
  v_n        integer;
  v_total    integer := 0;
  v_sum      numeric;
  v_day      date;
BEGIN
  SELECT * INTO v_member FROM public.membership_in_active_shop(NULL);
  IF v_member.id IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: tenant access denied';
  END IF;
  IF v_member.role <> 'owner' THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: only the owner evaluates reminder rules';
  END IF;

  v_branch := public.current_branch_id();

  -- A rule that is off has no results. Sweep before reading, so the rest of this run (and every
  -- reader afterwards) sees only what an active reminder currently finds.
  UPDATE public.reminder_rule_events e
     SET status = 'resolved',
         resolution = 'condition_cleared',
         resolved_at = now()
   WHERE e.shop_id = v_member.tenant_id
     AND e.branch_id = v_branch
     AND e.status = 'open'
     AND NOT EXISTS (
       SELECT 1 FROM public.reminder_rules r
        WHERE r.id = e.rule_id AND r.is_active
     );

  FOR v_rule IN
    SELECT * FROM public.reminder_rules r
     WHERE r.shop_id = v_member.tenant_id
       AND r.branch_id = v_branch
       AND r.is_active
       AND (r.last_checked_on IS NULL
            OR r.last_checked_on + (CASE r.repeat_unit
                                      WHEN 'day'   THEN make_interval(days   => r.repeat_every)
                                      WHEN 'week'  THEN make_interval(weeks  => r.repeat_every)
                                      ELSE              make_interval(months => r.repeat_every)
                                    END)::interval <= CURRENT_DATE)
     ORDER BY r.created_at
  LOOP
    v_subjects := ARRAY[]::text[];

    IF v_rule.trigger_type = 'credit_threshold' THEN
      SELECT COALESCE(array_agg(c.id::text), ARRAY[]::text[]) INTO v_subjects
        FROM public.customers c
       WHERE c.shop_id = v_rule.shop_id
         AND c.is_active
         AND c.outstanding_balance > 0
         AND c.outstanding_balance >= v_rule.threshold;

      INSERT INTO public.reminder_rule_events
        (rule_id, shop_id, branch_id, subject_key, subject_id, subject_name, amount, detail)
      SELECT v_rule.id, v_rule.shop_id, v_rule.branch_id, c.id::text, c.id, c.name,
             c.outstanding_balance,
             'Outstanding balance has reached the watch line'
        FROM public.customers c
       WHERE c.shop_id = v_rule.shop_id
         AND c.is_active
         AND c.outstanding_balance > 0
         AND c.outstanding_balance >= v_rule.threshold
         AND NOT EXISTS (
           SELECT 1 FROM public.reminder_rule_events e
            WHERE e.rule_id = v_rule.id AND e.subject_key = c.id::text AND e.status = 'open'
         )
       LIMIT 200;
      GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n;

    ELSIF v_rule.trigger_type = 'overdue' THEN
      SELECT COALESCE(array_agg(c.id::text), ARRAY[]::text[]) INTO v_subjects
        FROM public.customers c
       WHERE c.shop_id = v_rule.shop_id
         AND c.is_active
         AND c.outstanding_balance > 0
         AND EXISTS (
           SELECT 1 FROM public.sales s
            WHERE s.customer_id = c.id
              AND s.shop_id = v_rule.shop_id
              AND COALESCE(s.is_voided, false) = false
              AND s.payment_type = 'credit'
              AND s.amount_due > 0
              AND s.created_at < (now() - make_interval(days => GREATEST(v_rule.window_days, 1)))
         );

      INSERT INTO public.reminder_rule_events
        (rule_id, shop_id, branch_id, subject_key, subject_id, subject_name, amount, detail)
      SELECT v_rule.id, v_rule.shop_id, v_rule.branch_id, c.id::text, c.id, c.name,
             c.outstanding_balance,
             'A credit bill is older than ' || v_rule.window_days || ' days'
        FROM public.customers c
       WHERE c.shop_id = v_rule.shop_id
         AND c.is_active
         AND c.outstanding_balance > 0
         AND EXISTS (
           SELECT 1 FROM public.sales s
            WHERE s.customer_id = c.id
              AND s.shop_id = v_rule.shop_id
              AND COALESCE(s.is_voided, false) = false
              AND s.payment_type = 'credit'
              AND s.amount_due > 0
              AND s.created_at < (now() - make_interval(days => GREATEST(v_rule.window_days, 1)))
         )
         AND NOT EXISTS (
           SELECT 1 FROM public.reminder_rule_events e
            WHERE e.rule_id = v_rule.id AND e.subject_key = c.id::text AND e.status = 'open'
         )
       LIMIT 200;
      GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n;

    ELSIF v_rule.trigger_type = 'supplier_due' THEN
      SELECT COALESCE(array_agg(c.id::text), ARRAY[]::text[]) INTO v_subjects
        FROM public.companies c
       WHERE c.shop_id = v_rule.shop_id
         AND c.is_active
         AND c.outstanding_payable > 0
         AND c.outstanding_payable >= v_rule.threshold;

      INSERT INTO public.reminder_rule_events
        (rule_id, shop_id, branch_id, subject_key, subject_id, subject_name, amount, detail)
      SELECT v_rule.id, v_rule.shop_id, v_rule.branch_id, c.id::text, c.id, c.name,
             c.outstanding_payable,
             'Payable has reached the watch line'
        FROM public.companies c
       WHERE c.shop_id = v_rule.shop_id
         AND c.is_active
         AND c.outstanding_payable > 0
         AND c.outstanding_payable >= v_rule.threshold
         AND NOT EXISTS (
           SELECT 1 FROM public.reminder_rule_events e
            WHERE e.rule_id = v_rule.id AND e.subject_key = c.id::text AND e.status = 'open'
         )
       LIMIT 200;
      GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n;

    ELSIF v_rule.trigger_type = 'stock_low' THEN
      SELECT COALESCE(array_agg(pv.id::text), ARRAY[]::text[]) INTO v_subjects
        FROM public.product_variants pv
        JOIN public.products p ON p.id = pv.product_id
       WHERE p.shop_id = v_rule.shop_id
         AND p.is_active
         AND pv.is_active
         AND pv.stock_qty <= CASE WHEN v_rule.threshold > 0 THEN v_rule.threshold
                                  ELSE COALESCE(pv.low_stock_threshold, 5) END;

      INSERT INTO public.reminder_rule_events
        (rule_id, shop_id, branch_id, subject_key, subject_id, subject_name, amount, detail)
      SELECT v_rule.id, v_rule.shop_id, v_rule.branch_id, pv.id::text, pv.id,
             p.name || ' — ' || pv.name, pv.stock_qty,
             'Stock is at or below the watch line'
        FROM public.product_variants pv
        JOIN public.products p ON p.id = pv.product_id
       WHERE p.shop_id = v_rule.shop_id
         AND p.is_active
         AND pv.is_active
         AND pv.stock_qty <= CASE WHEN v_rule.threshold > 0 THEN v_rule.threshold
                                  ELSE COALESCE(pv.low_stock_threshold, 5) END
         AND NOT EXISTS (
           SELECT 1 FROM public.reminder_rule_events e
            WHERE e.rule_id = v_rule.id AND e.subject_key = pv.id::text AND e.status = 'open'
         )
       LIMIT 200;
      GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n;

    ELSIF v_rule.trigger_type = 'expiry' THEN
      SELECT COALESCE(array_agg(pv.id::text), ARRAY[]::text[]) INTO v_subjects
        FROM public.product_variants pv
        JOIN public.products p ON p.id = pv.product_id
       WHERE p.shop_id = v_rule.shop_id
         AND p.is_active
         AND pv.is_active
         AND pv.stock_qty > 0
         AND pv.expiry_date IS NOT NULL
         AND pv.expiry_date BETWEEN v_today
                                AND v_today + GREATEST(v_rule.window_days, 1);

      INSERT INTO public.reminder_rule_events
        (rule_id, shop_id, branch_id, subject_key, subject_id, subject_name, amount, detail)
      SELECT v_rule.id, v_rule.shop_id, v_rule.branch_id, pv.id::text, pv.id,
             p.name || ' — ' || pv.name, pv.stock_qty,
             'Expires ' || to_char(pv.expiry_date, 'DD Mon YYYY')
        FROM public.product_variants pv
        JOIN public.products p ON p.id = pv.product_id
       WHERE p.shop_id = v_rule.shop_id
         AND p.is_active
         AND pv.is_active
         AND pv.stock_qty > 0
         AND pv.expiry_date IS NOT NULL
         AND pv.expiry_date BETWEEN v_today
                                AND v_today + GREATEST(v_rule.window_days, 1)
         AND NOT EXISTS (
           SELECT 1 FROM public.reminder_rule_events e
            WHERE e.rule_id = v_rule.id AND e.subject_key = pv.id::text AND e.status = 'open'
         )
       LIMIT 200;
      GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n;

    ELSIF v_rule.trigger_type = 'inactivity' THEN
      SELECT COALESCE(array_agg(c.id::text), ARRAY[]::text[]) INTO v_subjects
        FROM public.customers c
       WHERE c.shop_id = v_rule.shop_id
         AND c.is_active
         AND EXISTS (SELECT 1 FROM public.sales s0 WHERE s0.customer_id = c.id)
         AND NOT EXISTS (
           SELECT 1 FROM public.sales s
            WHERE s.customer_id = c.id
              AND COALESCE(s.is_voided, false) = false
              AND s.created_at >= (now() - make_interval(days => GREATEST(v_rule.window_days, 1)))
         );

      INSERT INTO public.reminder_rule_events
        (rule_id, shop_id, branch_id, subject_key, subject_id, subject_name, amount, detail)
      SELECT v_rule.id, v_rule.shop_id, v_rule.branch_id, c.id::text, c.id, c.name,
             c.outstanding_balance,
             'No purchase in the last ' || v_rule.window_days || ' days'
        FROM public.customers c
       WHERE c.shop_id = v_rule.shop_id
         AND c.is_active
         AND EXISTS (SELECT 1 FROM public.sales s0 WHERE s0.customer_id = c.id)
         AND NOT EXISTS (
           SELECT 1 FROM public.sales s
            WHERE s.customer_id = c.id
              AND COALESCE(s.is_voided, false) = false
              AND s.created_at >= (now() - make_interval(days => GREATEST(v_rule.window_days, 1)))
         )
         AND NOT EXISTS (
           SELECT 1 FROM public.reminder_rule_events e
            WHERE e.rule_id = v_rule.id AND e.subject_key = c.id::text AND e.status = 'open'
         )
       LIMIT 200;
      GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n;

    ELSIF v_rule.trigger_type = 'sales_threshold' THEN
      SELECT COALESCE(SUM(s.total_amount), 0) INTO v_sum
        FROM public.sales s
       WHERE s.shop_id = v_rule.shop_id
         AND COALESCE(s.is_voided, false) = false
         AND s.created_at >= (now() - make_interval(days => GREATEST(v_rule.window_days, 1)));

      IF v_sum < v_rule.threshold THEN
        v_subjects := ARRAY['sales:' || to_char(v_today, 'YYYY-MM')];
        INSERT INTO public.reminder_rule_events
          (rule_id, shop_id, branch_id, subject_key, subject_id, subject_name, amount, detail)
        SELECT v_rule.id, v_rule.shop_id, v_rule.branch_id, v_subjects[1], NULL,
               'Sales in the last ' || GREATEST(v_rule.window_days, 1) || ' days',
               v_sum, 'Below the watch line of ' || v_rule.threshold::text
         WHERE NOT EXISTS (
           SELECT 1 FROM public.reminder_rule_events e
            WHERE e.rule_id = v_rule.id AND e.subject_key = v_subjects[1] AND e.status = 'open'
         );
        GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n;
      END IF;

    ELSIF v_rule.trigger_type = 'expense_threshold' THEN
      SELECT COALESCE(SUM(f.amount), 0) INTO v_sum
        FROM public.finance_entries f
       WHERE f.shop_id = v_rule.shop_id
         AND f.kind = 'expense'
         AND f.occurred_on >= (v_today - GREATEST(v_rule.window_days, 1));

      IF v_sum >= v_rule.threshold THEN
        v_subjects := ARRAY['expenses:' || to_char(v_today, 'YYYY-MM')];
        INSERT INTO public.reminder_rule_events
          (rule_id, shop_id, branch_id, subject_key, subject_id, subject_name, amount, detail)
        SELECT v_rule.id, v_rule.shop_id, v_rule.branch_id, v_subjects[1], NULL,
               'Expenses in the last ' || GREATEST(v_rule.window_days, 1) || ' days',
               v_sum, 'At or above the watch line of ' || v_rule.threshold::text
         WHERE NOT EXISTS (
           SELECT 1 FROM public.reminder_rule_events e
            WHERE e.rule_id = v_rule.id AND e.subject_key = v_subjects[1] AND e.status = 'open'
         );
        GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n;
      END IF;

    ELSE
      v_day := v_today - 1;
      IF EXISTS (
           SELECT 1 FROM public.sales s
            WHERE s.shop_id = v_rule.shop_id
              AND COALESCE(s.is_voided, false) = false
              AND (s.created_at AT TIME ZONE 'Asia/Karachi')::date = v_day
         )
         AND NOT EXISTS (
           SELECT 1 FROM public.cash_reconciliations cr
            WHERE cr.shop_id = v_rule.shop_id
              AND cr.reconciliation_date = v_day
         ) THEN
        v_subjects := ARRAY['till:' || to_char(v_day, 'YYYY-MM-DD')];
        INSERT INTO public.reminder_rule_events
          (rule_id, shop_id, branch_id, subject_key, subject_id, subject_name, amount, detail)
        SELECT v_rule.id, v_rule.shop_id, v_rule.branch_id, v_subjects[1], NULL,
               'Till of ' || to_char(v_day, 'DD Mon YYYY'), NULL,
               'The day traded but no cash count was saved'
         WHERE NOT EXISTS (
           SELECT 1 FROM public.reminder_rule_events e
            WHERE e.rule_id = v_rule.id AND e.subject_key = v_subjects[1] AND e.status = 'open'
         );
        GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n;
      END IF;
    END IF;

    UPDATE public.reminder_rule_events e
       SET status = 'resolved', resolution = 'condition_cleared', resolved_at = now()
     WHERE e.rule_id = v_rule.id
       AND e.status = 'open'
       AND NOT (e.subject_key = ANY (v_subjects));

    UPDATE public.reminder_rules r
       SET last_checked_on = v_today, updated_at = now()
     WHERE r.id = v_rule.id;
  END LOOP;

  RETURN v_total;
END;
$$;

COMMENT ON FUNCTION public.evaluate_reminder_rules() IS
  'Reads the session branch''s books for every active rule whose cadence is due, records one open alert per subject (duplicates prevented), closes alerts whose condition has cleared (including every alert of a paused rule), and returns how many new alerts it wrote. Owner only. Runs on opening the reminder screen or the Action Center; the app has no scheduler.';

REVOKE ALL ON FUNCTION public.evaluate_reminder_rules() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.evaluate_reminder_rules() TO authenticated;
