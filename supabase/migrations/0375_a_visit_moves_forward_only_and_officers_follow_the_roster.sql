-- ═══════════════════════════════════════════════════════════════════════════════
-- 0375 — A visit moves forward only, and the officer list follows the roster
--
-- Two implicit rules were enforced in three different places, and each place said
-- something different:
--
--   • Who works in a branch. `get_branch_employee_ids()` (0244) is the roster:
--     an explicit scope or a per-branch role places a person in that branch, and
--     whoever the roster places nowhere sits on the main branch. The officer
--     picker only knew `branch_scope`, and `schedule_farmer_visit` (0374) let an
--     unplaced person take a visit in ANY branch. Branch A could therefore be
--     handed to staff the Team screen showed only under Branch B.
--
--   • How a visit status moves. `advance_farmer_visit` accepted all four values
--     from any starting point, so a scheduled visit could jump straight to
--     completed, and a completed visit could be "cancelled" afterwards — the
--     history said one thing and the card another.
--
-- The placement rule now lives in one function, `member_is_placed_in_branch()`,
-- and is used by the picker and by scheduling. The status machine is stated once
-- in `advance_farmer_visit`:
--
--     requested   → cancelled            (a request that is not going ahead)
--     scheduled   → in_progress | cancelled
--     in_progress → completed | cancelled
--     completed / cancelled → nothing    (final)
--
-- Repeating the current status is idempotent: it answers, it does not write a
-- second event, message or notification. `requested → scheduled` stays the job of
-- `schedule_farmer_visit`, because only that path assigns the officer and time.
-- ═══════════════════════════════════════════════════════════════════════════════

-- ── 1. One placement rule ────────────────────────────────────────────────────────────────────
-- Mirrors 0244's `get_branch_employee_ids()`: explicit scope, a per-branch role, or — only for
-- the main branch — a member the roster has not placed anywhere. STABLE and SECURITY DEFINER so
-- the picker and the scheduling RPC read the same answer without depending on row policies.
CREATE OR REPLACE FUNCTION public.member_is_placed_in_branch(
  p_user    uuid,
  p_tenant  uuid,
  p_branch  uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH m AS (
    SELECT * FROM public.memberships
     WHERE user_id = p_user
       AND tenant_id = p_tenant
       AND status = 'active'
     ORDER BY created_at
     LIMIT 1
  ),
  main_branch AS (
    SELECT b.id FROM public.branches b
     WHERE b.tenant_id = p_tenant AND b.is_active
     ORDER BY b.is_default DESC, b.created_at, b.id
     LIMIT 1
  )
  SELECT EXISTS (
    SELECT 1 FROM m
     WHERE p_branch IS NOT NULL
       AND (
         p_branch = ANY (COALESCE(m.branch_scope, '{}'::uuid[]))
         OR EXISTS (
           SELECT 1 FROM public.membership_branch_roles mbr
            WHERE mbr.membership_id = m.id AND mbr.branch_id = p_branch
         )
         OR (
           p_branch = (SELECT id FROM main_branch)
           AND cardinality(COALESCE(m.branch_scope, '{}'::uuid[])) = 0
           AND NOT EXISTS (
             SELECT 1 FROM public.membership_branch_roles mbr WHERE mbr.membership_id = m.id
           )
         )
       )
  );
$$;

REVOKE ALL ON FUNCTION public.member_is_placed_in_branch(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.member_is_placed_in_branch(uuid, uuid, uuid) TO authenticated;

-- ── 2. The officer picker is the branch's roster ────────────────────────────────────────────
-- 0374 asked for every active member and then let an empty scope through for every branch. An
-- empty scope belongs to the main branch only, exactly where `get_branch_employee_ids()` puts
-- that person. In a business with no branch chosen (v_branch IS NULL) the whole staff stays
-- available, as before.
CREATE OR REPLACE FUNCTION public.list_assignable_officers()
RETURNS TABLE(user_id uuid, name text, role text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_member public.memberships;
  v_branch uuid := public.current_branch_id();
BEGIN
  v_member := public.owner_membership_for_farmers();
  RETURN QUERY
  SELECT u.id, u.name::text, m.role::text
    FROM public.memberships m
    JOIN public.users u ON u.id = m.user_id
   WHERE m.tenant_id = v_member.tenant_id
     AND m.status = 'active'
     AND u.is_active
     AND (
       v_branch IS NULL
       OR public.member_is_placed_in_branch(m.user_id, m.tenant_id, v_branch)
     )
   ORDER BY u.name;
END;
$function$;

REVOKE ALL ON FUNCTION public.list_assignable_officers() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_assignable_officers() TO authenticated;

-- ── 3. Scheduling enforces the same placement ───────────────────────────────────────────────
-- The picker is not the only caller: a direct RPC could still hand a Branch B visit to somebody
-- the roster shows only in Branch A. The check below is the same function the picker uses, so
-- the visible list and the accepted assignment cannot disagree. A visit with no branch belongs
-- to the main branch, where an unplaced person works.
CREATE OR REPLACE FUNCTION public.schedule_farmer_visit(
  p_visit_id    uuid,
  p_employee_id uuid,
  p_scheduled   timestamptz,
  p_note        text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
  v_visit  public.farmer_visit_requests;
  v_when   text;
  v_name   text;
  v_branch uuid;
BEGIN
  v_member := public.owner_membership_for_farmers();

  SELECT * INTO v_visit FROM public.farmer_visit_requests v
   WHERE v.id = p_visit_id AND v.shop_id = v_member.tenant_id;
  IF v_visit.id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: that visit is not part of this business';
  END IF;
  IF v_visit.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'VALIDATION: that visit is already %', v_visit.status;
  END IF;
  IF v_visit.status = 'in_progress' THEN
    RAISE EXCEPTION 'VALIDATION: that visit has already started';
  END IF;
  IF p_scheduled IS NULL THEN
    RAISE EXCEPTION 'VALIDATION: a visit needs a time';
  END IF;

  v_branch := v_visit.branch_id;
  IF v_branch IS NULL THEN
    SELECT b.id INTO v_branch FROM public.branches b
     WHERE b.tenant_id = v_member.tenant_id AND b.is_active
     ORDER BY b.is_default DESC, b.created_at, b.id
     LIMIT 1;
  END IF;

  IF NOT public.member_is_placed_in_branch(p_employee_id, v_member.tenant_id, v_branch) THEN
    RAISE EXCEPTION 'VALIDATION: that person is not placed in this visit''s branch';
  END IF;

  UPDATE public.farmer_visit_requests v
     SET status = 'scheduled',
         assigned_to = p_employee_id,
         scheduled_for = p_scheduled,
         owner_note = COALESCE(NULLIF(btrim(COALESCE(p_note, '')), ''), v.owner_note),
         updated_at = now()
   WHERE v.id = p_visit_id
   RETURNING * INTO v_visit;

  INSERT INTO public.farmer_visit_events (visit_id, actor, actor_user_id, status, note)
  VALUES (p_visit_id, 'owner', v_member.user_id, 'scheduled', v_visit.owner_note);

  v_when := to_char(p_scheduled AT TIME ZONE 'Asia/Karachi', 'DD Mon YYYY, HH12:MI AM');

  SELECT f.name INTO v_name FROM public.marketplace_farmers f WHERE f.id = v_visit.farmer_id;
  v_name := COALESCE(v_name, 'A farmer');

  INSERT INTO public.farmer_messages (shop_id, farmer_id, direction, channel, body, sent_by)
  VALUES (v_visit.shop_id, v_visit.farmer_id, 'owner', 'app',
          left(format('Visit scheduled for %s%s', v_when,
                      CASE WHEN v_visit.owner_note IS NOT NULL THEN E'\n' || v_visit.owner_note ELSE '' END), 2000),
          v_member.user_id);

  INSERT INTO public.farmer_notifications (shop_id, farmer_id, kind, title, body, payload)
  VALUES (v_visit.shop_id, v_visit.farmer_id, 'visit_scheduled',
          'Visit scheduled',
          left('Your visit is scheduled for ' || v_when, 500),
          jsonb_build_object('visit_id', v_visit.id, 'scheduled_for', p_scheduled));

  -- The officer's own row. Without it `assigned_to` was a column nobody at the other end was
  -- told about: the owner chose a person and the person's Visits screen changed silently.
  IF p_employee_id <> v_member.user_id THEN
    INSERT INTO public.notifications
      (kind, title, message, body, shop_id, branch_id, user_id, audience,
       entity_type, entity_id, context_id, actor_id, actor_name)
    VALUES
      ('visit_assigned', 'Visit scheduled: ' || v_name,
       'You are going on a field visit',
       left(v_when || ' · ' || v_visit.purpose, 300),
       v_visit.shop_id, v_visit.branch_id, p_employee_id, 'staff',
       'marketplace_farmer', v_visit.farmer_id, v_visit.id, v_member.user_id,
       (SELECT u.name FROM public.users u WHERE u.id = v_member.user_id));
  END IF;

  INSERT INTO public.audit_events (user_id, action, entity_type, entity_id, tenant_id, details)
  VALUES (v_member.user_id, 'farmer_visit_scheduled', 'farmer_visit_request', p_visit_id,
          v_member.tenant_id,
          jsonb_build_object('employee_id', p_employee_id, 'scheduled_for', p_scheduled));

  RETURN jsonb_build_object(
    'id', v_visit.id, 'status', v_visit.status,
    'assigned_to', v_visit.assigned_to, 'scheduled_for', v_visit.scheduled_for
  );
END;
$$;

REVOKE ALL ON FUNCTION public.schedule_farmer_visit(uuid, uuid, timestamptz, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.schedule_farmer_visit(uuid, uuid, timestamptz, text) TO authenticated;

-- ── 4. The visit status machine ─────────────────────────────────────────────────────────────
-- Same body as 0374, with the transition rule added before the write. Repeating the current
-- status returns without writing an event, message or notification, so a retry after a lost
-- response cannot double-post. `requested → scheduled` is deliberately absent: only
-- `schedule_farmer_visit` may assign a person and a time.
CREATE OR REPLACE FUNCTION public.advance_farmer_visit(
  p_visit_id uuid,
  p_status   text,
  p_note     text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
  v_visit  public.farmer_visit_requests;
  v_status text := btrim(COALESCE(p_status, ''));
  v_actor  text;
  v_kind   text;
  v_title  text;
  v_body   text;
  v_name   text;
  v_actor_name text;
BEGIN
  v_member := public.owner_membership_for_farmers();

  SELECT * INTO v_visit FROM public.farmer_visit_requests v
   WHERE v.id = p_visit_id AND v.shop_id = v_member.tenant_id;
  IF v_visit.id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: that visit is not part of this business';
  END IF;
  IF v_status NOT IN ('scheduled', 'in_progress', 'completed', 'cancelled') THEN
    RAISE EXCEPTION 'VALIDATION: expected scheduled, in_progress, completed or cancelled';
  END IF;

  IF v_visit.assigned_to = v_member.user_id AND v_member.role <> 'owner' THEN
    v_actor := 'officer';
  ELSIF v_member.role IN ('owner', 'admin') THEN
    v_actor := 'owner';
  ELSE
    RAISE EXCEPTION 'NOT_AUTHORIZED: only the owner or the assigned officer moves a visit';
  END IF;

  -- Idempotent: asking for the status the visit already has is an answer, not an event.
  IF v_visit.status = v_status THEN
    RETURN jsonb_build_object(
      'id', v_visit.id, 'status', v_visit.status, 'actor', v_actor, 'unchanged', true
    );
  END IF;

  IF v_visit.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'VALIDATION: a % visit is final', v_visit.status;
  END IF;

  IF NOT (
       (v_visit.status = 'requested'   AND v_status = 'cancelled')
    OR (v_visit.status = 'scheduled'   AND v_status IN ('in_progress', 'cancelled'))
    OR (v_visit.status = 'in_progress' AND v_status IN ('completed', 'cancelled'))
  ) THEN
    RAISE EXCEPTION 'VALIDATION: a visit cannot move from % to %', v_visit.status, v_status;
  END IF;

  UPDATE public.farmer_visit_requests v
     SET status = v_status,
         updated_at = now(),
         owner_note = CASE WHEN v_actor = 'owner'
                           THEN COALESCE(NULLIF(btrim(COALESCE(p_note, '')), ''), v.owner_note)
                           ELSE v.owner_note END
   WHERE v.id = p_visit_id
   RETURNING * INTO v_visit;

  INSERT INTO public.farmer_visit_events (visit_id, actor, actor_user_id, status, note)
  VALUES (p_visit_id, v_actor, v_member.user_id, v_status, NULLIF(btrim(COALESCE(p_note, '')), ''));

  v_kind := CASE v_status
              WHEN 'in_progress' THEN 'visit_started'
              WHEN 'completed'   THEN 'visit_completed'
              WHEN 'cancelled'   THEN 'visit_cancelled'
              ELSE 'visit_update'
            END;
  v_title := CASE v_status
               WHEN 'in_progress' THEN 'Visit started'
               WHEN 'completed'   THEN 'Visit completed'
               WHEN 'cancelled'   THEN 'Visit cancelled'
               ELSE 'Visit updated'
             END;
  v_body := CASE v_status
              WHEN 'in_progress' THEN 'Your visit has started.'
              WHEN 'completed'   THEN 'Your visit is complete.'
              WHEN 'cancelled'   THEN 'Your visit was cancelled.'
              ELSE 'Your visit was updated.'
            END;

  INSERT INTO public.farmer_messages (shop_id, farmer_id, direction, channel, body, sent_by)
  VALUES (v_visit.shop_id, v_visit.farmer_id, 'owner', 'app',
          left(v_body || CASE WHEN NULLIF(btrim(COALESCE(p_note, '')), '') IS NOT NULL
                              THEN E'\n' || btrim(p_note) ELSE '' END, 2000),
          v_member.user_id);

  INSERT INTO public.farmer_notifications (shop_id, farmer_id, kind, title, body, payload)
  VALUES (v_visit.shop_id, v_visit.farmer_id, v_kind, v_title,
          left(v_body, 500),
          jsonb_build_object('visit_id', v_visit.id, 'status', v_status));

  SELECT f.name INTO v_name FROM public.marketplace_farmers f WHERE f.id = v_visit.farmer_id;
  v_name := COALESCE(v_name, 'A farmer');
  SELECT u.name INTO v_actor_name FROM public.users u WHERE u.id = v_member.user_id;

  IF v_actor = 'officer' THEN
    -- The officer moved it: tell the shop's owners/co-owners of that branch. A business-wide row
    -- (user_id NULL) is fanned out by the push trigger to exactly those people.
    INSERT INTO public.notifications
      (kind, title, message, body, shop_id, branch_id, audience,
       entity_type, entity_id, context_id, actor_id, actor_name)
    VALUES
      ('visit_status', v_name || ' — ' || lower(v_title),
       COALESCE(v_actor_name, 'The officer') || ' updated the visit',
       left(v_title || CASE WHEN NULLIF(btrim(COALESCE(p_note, '')), '') IS NOT NULL
                            THEN ' · ' || btrim(p_note) ELSE '' END, 300),
       v_visit.shop_id, v_visit.branch_id, 'staff',
       'marketplace_farmer', v_visit.farmer_id, v_visit.id, v_member.user_id,
       COALESCE(v_actor_name, 'Officer'));
  ELSIF v_visit.assigned_to IS NOT NULL AND v_visit.assigned_to <> v_member.user_id THEN
    -- The owner moved it: tell the officer who is going.
    INSERT INTO public.notifications
      (kind, title, message, body, shop_id, branch_id, user_id, audience,
       entity_type, entity_id, context_id, actor_id, actor_name)
    VALUES
      ('visit_status', v_name || ' — ' || lower(v_title),
       'Your field visit was updated',
       left(v_title || CASE WHEN NULLIF(btrim(COALESCE(p_note, '')), '') IS NOT NULL
                            THEN ' · ' || btrim(p_note) ELSE '' END, 300),
       v_visit.shop_id, v_visit.branch_id, v_visit.assigned_to, 'staff',
       'marketplace_farmer', v_visit.farmer_id, v_visit.id, v_member.user_id,
       COALESCE(v_actor_name, 'Owner'));
  END IF;

  RETURN jsonb_build_object('id', v_visit.id, 'status', v_visit.status, 'actor', v_actor);
END;
$$;

REVOKE ALL ON FUNCTION public.advance_farmer_visit(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.advance_farmer_visit(uuid, text, text) TO authenticated;
