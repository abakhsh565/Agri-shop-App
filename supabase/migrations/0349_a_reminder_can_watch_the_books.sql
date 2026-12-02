-- 0349 — A reminder can watch the books instead of waiting for a date.
--
-- WHY THIS EXISTS. `0256`/`0257` gave the owner a diary: one payment, one day, an optional cadence.
-- That answers "remind me on the 28th". It cannot answer "tell me when a customer crosses Rs 50,000",
-- "tell me when a pack is about to expire", or "tell me when sales fall this month" — the conditions
-- the owner asked for by name. A condition is not a date; it has to be read from the books each time
-- the screen opens, and the same condition must not produce a second alert while the first is open.
--
-- HOW IT IS STORED. A `reminder_rules` row is the condition: what to watch, the number it compares
-- against, the window it looks back over, and how often it may speak. `reminder_rule_events` is what
-- the rule found: one row per subject (one customer, one pack, or the whole period), with the amount
-- and the line the screen prints. Nothing is invented per day, and no scheduler is claimed: the app
-- has no background job, so `evaluate_reminder_rules` runs when the owner opens the reminder screen.
--
-- DUPLICATE PREVENTION IS THE POINT. An open event is unique per rule and subject. Evaluating twice
-- the same minute changes nothing; a resolved event can fire again when the condition comes back,
-- which is exactly "the shop dealt with it and it happened again".
--
-- RESOLUTION IS BOTH A BUTTON AND A FACT. The owner can close an event. Evaluation also closes the
-- events whose subject no longer matches (the customer paid, the stock came back, the pack left the
-- shelf), recording `condition_cleared` rather than pretending the owner dealt with it.
--
-- WHAT IS STILL DELIBERATELY ABSENT. No push, no scheduler, no message, no payment and no balance
-- write. A rule reads the same tables the screens read (`customers.outstanding_balance`,
-- `companies.outstanding_payable`, `product_variants.stock_qty`/`expiry_date`, `sales`,
-- `finance_entries`, `cash_reconciliations`), so an alert cannot disagree with the book behind it.
--
-- ROLLOUT. Additive: two tables, their indexes, six functions, grants. Replayable.

-- ── 1. The condition ──────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.reminder_rules (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id        uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  branch_id      uuid NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  name           text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  trigger_type   text NOT NULL CHECK (trigger_type IN (
                   'credit_threshold', 'overdue', 'supplier_due', 'stock_low', 'expiry',
                   'inactivity', 'sales_threshold', 'expense_threshold', 'accounts_incomplete'
                 )),
  threshold      numeric(14, 2) NOT NULL DEFAULT 0 CHECK (threshold >= 0),
  window_days    integer NOT NULL DEFAULT 0 CHECK (window_days BETWEEN 0 AND 3650),
  repeat_every   integer NOT NULL DEFAULT 1 CHECK (repeat_every BETWEEN 1 AND 60),
  repeat_unit    text NOT NULL DEFAULT 'day' CHECK (repeat_unit IN ('day', 'week', 'month')),
  is_active      boolean NOT NULL DEFAULT true,
  last_checked_on date,
  created_by     uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- Two identical rules in one branch would double every alert. Different thresholds on the same
-- trigger are a real thing ("warn me at 50,000 and again at 100,000"), so the number is part of
-- the identity rather than the trigger alone.
CREATE UNIQUE INDEX IF NOT EXISTS reminder_rules_one_per_condition
  ON public.reminder_rules (shop_id, branch_id, trigger_type, threshold, window_days);

CREATE INDEX IF NOT EXISTS reminder_rules_branch_active
  ON public.reminder_rules (branch_id, is_active);

CREATE TABLE IF NOT EXISTS public.reminder_rule_events (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_id      uuid NOT NULL REFERENCES public.reminder_rules(id) ON DELETE CASCADE,
  shop_id      uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  branch_id    uuid NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  subject_key  text NOT NULL,
  subject_id   uuid,
  subject_name text,
  amount       numeric(14, 2),
  detail       text,
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  resolution   text CHECK (resolution IS NULL OR resolution IN ('owner', 'condition_cleared')),
  fired_at     timestamptz NOT NULL DEFAULT now(),
  resolved_at  timestamptz,
  resolved_by  uuid REFERENCES public.users(id) ON DELETE SET NULL
);

-- ONE OPEN EVENT PER SUBJECT. This is the duplicate-prevention the owner asked for, stated as a
-- partial index so the writer does not have to remember it: every insert below is guarded, and a
-- second open row for the same subject cannot be written even by a future caller.
CREATE UNIQUE INDEX IF NOT EXISTS reminder_rule_events_one_open
  ON public.reminder_rule_events (rule_id, subject_key)
  WHERE status = 'open';

CREATE INDEX IF NOT EXISTS reminder_rule_events_branch
  ON public.reminder_rule_events (branch_id, status, fired_at DESC);

ALTER TABLE public.reminder_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reminder_rule_events ENABLE ROW LEVEL SECURITY;

-- Server-owned: every read and write goes through a definer that derives the shop and branch from
-- the session. A direct client insert could name another branch, so there is no client grant at all.
REVOKE ALL ON TABLE public.reminder_rules FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.reminder_rule_events FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE public.reminder_rules IS
  'A condition the owner wants watched: credit above a number, an overdue bill, low stock, expiring stock, a quiet customer, sales or expenses crossing a line, or an uncounted till. Read on opening the reminder screen; the app has no scheduler.';
COMMENT ON TABLE public.reminder_rule_events IS
  'What a rule found. One open event per rule and subject; resolved events stay as history. Writes no payment and moves no balance.';
COMMENT ON COLUMN public.reminder_rule_events.resolution IS
  'owner = the owner pressed Done; condition_cleared = the next evaluation found the subject no longer matches.';

-- ── 2. Write the condition ───────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.save_reminder_rule(
  p_name         text,
  p_trigger_type text,
  p_threshold    numeric DEFAULT 0,
  p_window_days  integer DEFAULT 0,
  p_repeat_every integer DEFAULT 1,
  p_repeat_unit  text    DEFAULT 'day',
  p_is_active    boolean DEFAULT true,
  p_id           uuid    DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member  public.memberships;
  v_branch  uuid;
  v_type    text := COALESCE(NULLIF(btrim(COALESCE(p_trigger_type, '')), ''), '');
  v_unit    text := COALESCE(NULLIF(btrim(COALESCE(p_repeat_unit, '')), ''), 'day');
  v_name    text := NULLIF(btrim(COALESCE(p_name, '')), '');
  v_id      uuid;
BEGIN
  SELECT * INTO v_member FROM public.membership_in_active_shop(NULL);
  IF v_member.id IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: tenant access denied';
  END IF;
  IF v_member.role <> 'owner' THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: only the owner sets reminder rules';
  END IF;

  IF v_name IS NULL OR length(v_name) > 80 THEN
    RAISE EXCEPTION 'INVALID_NAME: a rule needs a name of at most 80 characters';
  END IF;
  IF v_type NOT IN (
       'credit_threshold', 'overdue', 'supplier_due', 'stock_low', 'expiry',
       'inactivity', 'sales_threshold', 'expense_threshold', 'accounts_incomplete'
     ) THEN
    RAISE EXCEPTION 'INVALID_TRIGGER: that is not a condition this shop can watch';
  END IF;
  IF p_threshold IS NULL OR p_threshold < 0 OR p_threshold > 1000000000000 THEN
    RAISE EXCEPTION 'INVALID_THRESHOLD: the number must be zero or more';
  END IF;
  IF p_window_days IS NULL OR p_window_days < 0 OR p_window_days > 3650 THEN
    RAISE EXCEPTION 'INVALID_WINDOW: the look-back is between 0 and 3650 days';
  END IF;
  IF p_repeat_every IS NULL OR p_repeat_every < 1 OR p_repeat_every > 60 THEN
    RAISE EXCEPTION 'INVALID_REPEAT: a cadence repeats between 1 and 60 times';
  END IF;
  IF v_unit NOT IN ('day', 'week', 'month') THEN
    RAISE EXCEPTION 'INVALID_REPEAT: expected day, week or month';
  END IF;

  -- A threshold-driven condition with no number would quietly watch "zero", which is every row.
  IF v_type IN ('credit_threshold', 'supplier_due', 'sales_threshold', 'expense_threshold')
     AND COALESCE(p_threshold, 0) <= 0 THEN
    RAISE EXCEPTION 'INVALID_THRESHOLD: this condition needs a number above zero';
  END IF;
  -- A window-driven condition with no window is "today", which is not what anyone means.
  IF v_type IN ('overdue', 'expiry', 'inactivity') AND COALESCE(p_window_days, 0) < 1 THEN
    RAISE EXCEPTION 'INVALID_WINDOW: this condition needs at least one day';
  END IF;

  v_branch := public.current_branch_id();
  IF v_branch IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.branches b
     WHERE b.id = v_branch AND b.tenant_id = v_member.tenant_id AND b.is_active
  ) THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: that branch is not part of this business';
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.reminder_rules (
      shop_id, branch_id, name, trigger_type, threshold, window_days,
      repeat_every, repeat_unit, is_active, created_by
    ) VALUES (
      v_member.tenant_id, v_branch, v_name, v_type, COALESCE(p_threshold, 0),
      COALESCE(p_window_days, 0), COALESCE(p_repeat_every, 1), v_unit,
      COALESCE(p_is_active, true), v_member.user_id
    )
    ON CONFLICT (shop_id, branch_id, trigger_type, threshold, window_days) DO UPDATE
      SET name = EXCLUDED.name,
          repeat_every = EXCLUDED.repeat_every,
          repeat_unit = EXCLUDED.repeat_unit,
          is_active = EXCLUDED.is_active,
          updated_at = now()
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.reminder_rules r
       SET name = v_name,
           trigger_type = v_type,
           threshold = COALESCE(p_threshold, 0),
           window_days = COALESCE(p_window_days, 0),
           repeat_every = COALESCE(p_repeat_every, 1),
           repeat_unit = v_unit,
           is_active = COALESCE(p_is_active, true),
           updated_at = now()
     WHERE r.id = p_id AND r.shop_id = v_member.tenant_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: that rule is not part of this business';
    END IF;
    v_id := p_id;
  END IF;

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.save_reminder_rule(text, text, numeric, integer, integer, text, boolean, uuid) IS
  'Creates or edits one watched condition for the session branch. Owner only; a duplicate condition updates instead of doubling.';

REVOKE ALL ON FUNCTION public.save_reminder_rule(text, text, numeric, integer, integer, text, boolean, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_reminder_rule(text, text, numeric, integer, integer, text, boolean, uuid) TO authenticated;

-- ── 3. Switch one off, or remove it ──────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.set_reminder_rule_active(p_id uuid, p_active boolean)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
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
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.set_reminder_rule_active(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_reminder_rule_active(uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.delete_reminder_rule(p_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
  v_count  integer;
BEGIN
  SELECT * INTO v_member FROM public.membership_in_active_shop(NULL);
  IF v_member.id IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: tenant access denied';
  END IF;
  IF v_member.role <> 'owner' THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: only the owner removes reminder rules';
  END IF;

  DELETE FROM public.reminder_rules r
   WHERE r.id = p_id AND r.shop_id = v_member.tenant_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_reminder_rule(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_reminder_rule(uuid) TO authenticated;

-- ── 4. Read the conditions and what they found ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_reminder_rules()
RETURNS TABLE (
  id            uuid,
  name          text,
  trigger_type  text,
  threshold     numeric,
  window_days   integer,
  repeat_every  integer,
  repeat_unit   text,
  is_active     boolean,
  last_checked_on date,
  open_events   bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
  v_branch uuid;
BEGIN
  SELECT * INTO v_member FROM public.membership_in_active_shop(NULL);
  IF v_member.id IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: tenant access denied';
  END IF;
  IF NOT public.has_effective_permission('payments.view', v_member.user_id) THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: missing permission payments.view';
  END IF;

  v_branch := public.current_branch_id();

  RETURN QUERY
  SELECT r.id, r.name, r.trigger_type, r.threshold, r.window_days,
         r.repeat_every, r.repeat_unit, r.is_active, r.last_checked_on,
         (SELECT count(*) FROM public.reminder_rule_events e
           WHERE e.rule_id = r.id AND e.status = 'open')
    FROM public.reminder_rules r
   WHERE r.shop_id = v_member.tenant_id
     AND r.branch_id = v_branch
   ORDER BY r.created_at, r.name;
END;
$$;

REVOKE ALL ON FUNCTION public.get_reminder_rules() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_reminder_rules() TO authenticated;

CREATE OR REPLACE FUNCTION public.get_reminder_rule_events(p_include_resolved boolean DEFAULT false)
RETURNS TABLE (
  id           uuid,
  rule_id      uuid,
  rule_name    text,
  trigger_type text,
  subject_key  text,
  subject_id   uuid,
  subject_name text,
  amount       numeric,
  detail       text,
  status       text,
  resolution   text,
  fired_at     timestamptz,
  resolved_at  timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
  v_branch uuid;
BEGIN
  SELECT * INTO v_member FROM public.membership_in_active_shop(NULL);
  IF v_member.id IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: tenant access denied';
  END IF;
  IF NOT public.has_effective_permission('payments.view', v_member.user_id) THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: missing permission payments.view';
  END IF;

  v_branch := public.current_branch_id();

  RETURN QUERY
  SELECT e.id, e.rule_id, r.name, r.trigger_type, e.subject_key, e.subject_id,
         e.subject_name, e.amount, e.detail, e.status, e.resolution,
         e.fired_at, e.resolved_at
    FROM public.reminder_rule_events e
    JOIN public.reminder_rules r ON r.id = e.rule_id
   WHERE e.shop_id = v_member.tenant_id
     AND e.branch_id = v_branch
     AND (COALESCE(p_include_resolved, false) OR e.status = 'open')
   ORDER BY (e.status = 'open') DESC, e.fired_at DESC
   LIMIT 500;
END;
$$;

REVOKE ALL ON FUNCTION public.get_reminder_rule_events(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_reminder_rule_events(boolean) TO authenticated;

-- ── 5. Resolve one, or put it back ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.resolve_reminder_rule_event(p_id uuid, p_reopen boolean DEFAULT false)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
BEGIN
  SELECT * INTO v_member FROM public.membership_in_active_shop(NULL);
  IF v_member.id IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: tenant access denied';
  END IF;
  IF v_member.role <> 'owner' THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: only the owner resolves reminder alerts';
  END IF;

  IF COALESCE(p_reopen, false) THEN
    UPDATE public.reminder_rule_events e
       SET status = 'open', resolution = NULL, resolved_at = NULL, resolved_by = NULL
     WHERE e.id = p_id AND e.shop_id = v_member.tenant_id;
  ELSE
    UPDATE public.reminder_rule_events e
       SET status = 'resolved', resolution = 'owner',
           resolved_at = now(), resolved_by = v_member.user_id
     WHERE e.id = p_id AND e.shop_id = v_member.tenant_id;
  END IF;
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_reminder_rule_event(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_reminder_rule_event(uuid, boolean) TO authenticated;

-- ── 6. Read the books and write what the conditions found ────────────────────────────────────
--
-- Runs on open, never in the background. A rule is checked when its own cadence says it may be:
-- `repeat_unit`/`repeat_every` and `last_checked_on`. Saturdays/Sundays are not special-cased —
-- the shop's books are readable every day, and a weekly rule is a week, not a business week.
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
      -- A customer who has bought before and has not bought inside the window. A customer who never
      -- bought is not "quiet", so the first EXISTS keeps every new contact out of this list.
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
      -- accounts_incomplete: yesterday traded but the till was never counted.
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

    -- THE CONDITION CLEARED: an open alert whose subject is no longer in today's matched set is
    -- history, not an open task. Recorded as `condition_cleared` so the screen never claims the
    -- owner pressed Done when the book closed it.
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
  'Reads the session branch''s books for every active rule whose cadence is due, records one open alert per subject (duplicates prevented), closes alerts whose condition has cleared, and returns how many new alerts it wrote. Owner only. Runs on opening the reminder screen; the app has no scheduler.';

REVOKE ALL ON FUNCTION public.evaluate_reminder_rules() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.evaluate_reminder_rules() TO authenticated;
