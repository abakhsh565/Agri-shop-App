-- 0351 — a reminder says when it started.
--
-- WHY. The reminders screen groups the owner's reminders the way the rest of the app reads a
-- history: Today, Yesterday, then the date, with the time beside it. `get_reminder_rules` did not
-- return `created_at`, so the screen had no honest timestamp — `last_checked_on` is when the books
-- were read, not when the owner made the reminder, and using it would have printed a lie.
--
-- WHAT. The function's return shape changes, so the old function is removed and re-created with
-- `created_at` and a newest-first order. Reads only: no table, index, policy, grant or reminder is
-- changed, and no alert is written. Additive and replayable.

drop function if exists public.get_reminder_rules();

CREATE OR REPLACE FUNCTION public.get_reminder_rules()
RETURNS TABLE (
  id              uuid,
  name            text,
  trigger_type    text,
  threshold       numeric,
  window_days     integer,
  repeat_every    integer,
  repeat_unit     text,
  is_active       boolean,
  last_checked_on date,
  created_at      timestamptz,
  open_events     bigint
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
         r.repeat_every, r.repeat_unit, r.is_active, r.last_checked_on, r.created_at,
         (SELECT count(*) FROM public.reminder_rule_events e
           WHERE e.rule_id = r.id AND e.status = 'open')
    FROM public.reminder_rules r
   WHERE r.shop_id = v_member.tenant_id
     AND r.branch_id = v_branch
   ORDER BY r.created_at DESC, r.name;
END;
$$;

REVOKE ALL ON FUNCTION public.get_reminder_rules() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_reminder_rules() TO authenticated;
