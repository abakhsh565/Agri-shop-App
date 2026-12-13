-- 0374 — every notification opens where it happened, and one event rings once.
--
-- WHY THIS FILE EXISTS. Three separate reports, one system:
--
--   1. A notification is history, not a to-do list. Marking one read changed its status, but a
--      client could still DELETE history: the table had no statement forbidding it. History that
--      a screen can erase is not history.
--   2. One event could ring a pocket more than once. A payment was written twice (the app's own
--      row and the database trigger's row), and one farmer's burst of messages each carried the
--      same title, so the phone showed two or three banners for what the person did once. The
--      rows are separate events and must stay in the list; the PUSH is what has to collapse.
--   3. A tap landed on a list, not the thing that happened: a payment opened the payments screen,
--      a visit opened the thread's newest message, a request opened the chat without the request.
--      A notification that cannot open its own subject is a dead end with a title.
--
-- WHAT CHANGES (all additive; no notification, sale, payment, visit or member row is rewritten):
--   * `notifications.context_id` names the second record a row is about when the first is a
--     person — the visit request, the products request — so the route can be exact.
--   * DELETE and TRUNCATE on `notifications` are revoked from every signed-in role. Read state is
--     an UPDATE, and stays an UPDATE.
--   * `push_enqueue_shop_notification` builds the same context route the app's notification list
--     uses, skips chatter that is not worth a ring, and refuses a second delivery for the same
--     recipient, title and route inside ninety seconds. The notification rows are untouched.
--   * `farmer_message_notify_shop` records the request a "Products request" message belongs to,
--     so its notification opens that request instead of the thread's newest line.
--   * `farmer_visit_notify_shop` records the visit it is about.
--   * `schedule_farmer_visit` now tells the officer, in their own notification list and pocket,
--     and refuses a person who is not placed in the visit's branch.
--   * `advance_farmer_visit` tells the owner when the officer moves the visit, and tells the
--     officer when the owner does. The farmer's own notification and message are unchanged.
--   * `list_assignable_officers` answers with the branch being worked in, never the whole shop.
--   * `register_push_device` retires this account's other phone tokens that have not been seen
--     for sixty days, so a reinstalled app stops receiving two copies on one handset.

-- ── 1. The second record a notification is about ──────────────────────────────────────────────
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS context_id uuid;

COMMENT ON COLUMN public.notifications.context_id IS
  'The record inside the subject: a farmer_visit_request id for a visit notification, a farmer_credit_requests id for a products request. entity_id still names the person or business object the row is about.';

CREATE INDEX IF NOT EXISTS idx_notifications_context
  ON public.notifications (context_id)
  WHERE context_id IS NOT NULL;

-- ── 2. History cannot be deleted by a client ─────────────────────────────────────────────────
-- Read is a status change (`read`), never a removal. A policy is only a gate for statements the
-- role may run at all, so the privilege is revoked as well as the policy removed.
DROP POLICY IF EXISTS notifications_delete ON public.notifications;
REVOKE DELETE, TRUNCATE ON TABLE public.notifications FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE public.notifications IS
  'Every event a shop or a person was told about, kept permanently. Marking read changes `read`; nothing in the app deletes a row. A client has no DELETE privilege on this table.';

-- ── 3. Products requests carry the request they belong to ────────────────────────────────────
CREATE OR REPLACE FUNCTION public.farmer_message_notify_shop()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name    text;
  v_kind    text;
  v_title   text;
  v_body    text;
  v_context uuid;
BEGIN
  IF NEW.direction <> 'farmer' THEN
    RETURN NEW;
  END IF;

  -- The visit RPC writes the ask twice on purpose: the request row (which is what the shop
  -- schedules) and a line in the conversation (which is what the farmer and the owner read).
  -- The request row already notifies through `farmer_visit_notify_shop`, so this echo must not
  -- become a second banner for the same tap.
  IF NEW.body LIKE 'Field visit requested:%' THEN
    RETURN NEW;
  END IF;

  SELECT f.name INTO v_name FROM public.marketplace_farmers f WHERE f.id = NEW.farmer_id;
  v_name := COALESCE(v_name, 'A farmer');
  v_body := left(NEW.body, 180);

  IF NEW.body LIKE 'Products request:%' OR NEW.body LIKE 'Credit request:%' THEN
    v_kind := 'farmer_credit';
    v_title := 'Order from ' || v_name;
    -- The request row is written before the message that echoes it, so the newest request for
    -- this farmer is the one this line is about. It is the record the offer and Accept/Reject
    -- buttons live on; opening the chat alone made the owner find it again by hand.
    SELECT r.id INTO v_context
      FROM public.farmer_credit_requests r
     WHERE r.shop_id = NEW.shop_id AND r.farmer_id = NEW.farmer_id
     ORDER BY r.created_at DESC
     LIMIT 1;
  ELSIF NEW.body LIKE 'Accepted the offer%' THEN
    v_kind := 'farmer_accepted';
    v_title := v_name || ' accepted your offer';
  ELSIF NEW.body LIKE 'Declined the offer%' THEN
    v_kind := 'farmer_declined';
    v_title := v_name || ' declined your offer';
  ELSIF NEW.body LIKE 'Joined the shop from the shop code.%' THEN
    v_kind := 'farmer_joined';
    v_title := v_name || ' joined your shop';
  ELSE
    v_kind := 'farmer_message';
    v_title := 'New message from ' || v_name;
  END IF;

  INSERT INTO public.notifications
    (kind, title, message, body, shop_id, entity_type, entity_id, context_id, actor_name)
  VALUES
    (v_kind, v_title, v_body, v_body, NEW.shop_id, 'marketplace_farmer', NEW.farmer_id,
     v_context, v_name);

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS farmer_message_notifies_shop ON public.farmer_messages;
CREATE TRIGGER farmer_message_notifies_shop
  AFTER INSERT ON public.farmer_messages
  FOR EACH ROW EXECUTE FUNCTION public.farmer_message_notify_shop();

-- ── 4. A visit notification names the visit ──────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.farmer_visit_notify_shop()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name text;
BEGIN
  IF NEW.status <> 'requested' THEN
    RETURN NEW;
  END IF;

  SELECT f.name INTO v_name FROM public.marketplace_farmers f WHERE f.id = NEW.farmer_id;
  v_name := COALESCE(v_name, 'A farmer');

  INSERT INTO public.notifications
    (kind, title, message, body, shop_id, branch_id, entity_type, entity_id, context_id, actor_name)
  VALUES
    ('farmer_visit', v_name || ' asked for a field visit', left(NEW.purpose, 180),
     left(NEW.purpose, 180), NEW.shop_id, NEW.branch_id, 'marketplace_farmer', NEW.farmer_id,
     NEW.id, v_name);

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS farmer_visit_notifies_shop ON public.farmer_visit_requests;
CREATE TRIGGER farmer_visit_notifies_shop
  AFTER INSERT ON public.farmer_visit_requests
  FOR EACH ROW EXECUTE FUNCTION public.farmer_visit_notify_shop();

-- ── 5. The officer list is the branch's roster ───────────────────────────────────────────────
-- The visit picker asked for every active member of the business, so a Branch A visit could be
-- handed to somebody who works only in Branch B. Branch placement (`branch_scope`) is the same
-- fact the Team screen and the branch headcount already read.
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
       OR cardinality(COALESCE(m.branch_scope, '{}'::uuid[])) = 0
       OR v_branch = ANY (m.branch_scope)
     )
   ORDER BY u.name;
END;
$function$;

REVOKE ALL ON FUNCTION public.list_assignable_officers() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_assignable_officers() TO authenticated;

-- ── 6. Scheduling tells the officer ──────────────────────────────────────────────────────────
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
  IF p_scheduled IS NULL THEN
    RAISE EXCEPTION 'VALIDATION: a visit needs a time';
  END IF;
  -- The person must be active AND placed in the branch the visit belongs to. A business-wide
  -- check let the picker hand a Branch A visit to Branch B's staff, whose Team screen then did
  -- not contain the visit they had been given.
  IF NOT EXISTS (
    SELECT 1 FROM public.memberships m
     WHERE m.tenant_id = v_member.tenant_id
       AND m.user_id = p_employee_id
       AND m.status = 'active'
       AND (
         cardinality(COALESCE(m.branch_scope, '{}'::uuid[])) = 0
         OR v_visit.branch_id = ANY (m.branch_scope)
       )
  ) THEN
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

-- ── 7. A status change reaches the other side ───────────────────────────────────────────────
-- The farmer is told by 0370. The officer's change now reaches the owner, and the owner's change
-- reaches the officer, as their own notification row. The row's context is the visit, so a tap
-- opens that visit's card rather than the newest message in the thread.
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

-- ── 8. The pocket hears about an event once ─────────────────────────────────────────────────
-- The route is built from the row, never from the screen that happened to be open: it names the
-- record (a sale, a product, a customer, a farmer's visit or order) so `pushNotificationAction-
-- Performed` lands where the notification is about. The in-app list keeps every row; only a
-- second delivery with the same recipient, title and route inside ninety seconds is skipped.
CREATE OR REPLACE FUNCTION public.push_enqueue_shop_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_route text;
  v_user  uuid;
  v_body  text := COALESCE(NULLIF(btrim(COALESCE(NEW.body, NEW.message, '')), ''), NULL);
  v_is_officer boolean;
BEGIN
  IF NEW.shop_id IS NULL OR NEW.audience <> 'staff' THEN
    RETURN NEW;
  END IF;

  -- A conversation opener is the farmer app's own handshake, not a message the dealer wrote or
  -- needs to be woken for. It stays in the list; it does not ring.
  IF v_body = 'Started a conversation from the marketplace.' THEN
    RETURN NEW;
  END IF;

  v_is_officer := NEW.user_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.memberships m
     WHERE m.user_id = NEW.user_id
       AND m.tenant_id = NEW.shop_id
       AND m.status = 'active'
       AND m.role::text NOT IN ('owner', 'admin', 'co_owner')
  );

  v_route := CASE
    WHEN NEW.kind IN ('visit_assigned', 'visit_status') AND NEW.user_id IS NOT NULL AND v_is_officer
      THEN '/employee/visits'
    WHEN NEW.entity_type = 'marketplace_farmer' AND NEW.entity_id IS NOT NULL
         AND NEW.context_id IS NOT NULL AND NEW.kind IN ('farmer_visit', 'visit_status')
      THEN '/admin/messages/' || NEW.entity_id::text || '?ask=visit:' || NEW.context_id::text
    WHEN NEW.entity_type = 'marketplace_farmer' AND NEW.entity_id IS NOT NULL
         AND NEW.context_id IS NOT NULL AND NEW.kind = 'farmer_credit'
      THEN '/admin/messages/' || NEW.entity_id::text || '?ask=credit:' || NEW.context_id::text
    WHEN NEW.entity_type = 'marketplace_farmer' AND NEW.entity_id IS NOT NULL
      THEN '/admin/messages/' || NEW.entity_id::text
    WHEN NEW.kind IN ('sale', 'return') AND NEW.entity_type = 'sale' AND NEW.entity_id IS NOT NULL
      THEN '/admin/sales/' || NEW.entity_id::text
    WHEN NEW.kind = 'purchase' AND NEW.entity_id IS NOT NULL
      THEN '/admin/purchases/' || NEW.entity_id::text
    WHEN NEW.kind IN ('low_stock', 'stock_adjust') AND NEW.entity_id IS NOT NULL
      THEN '/admin/products/' || NEW.entity_id::text
    WHEN NEW.kind = 'payment' AND NEW.entity_type = 'customer' AND NEW.entity_id IS NOT NULL
      THEN '/admin/customers/' || NEW.entity_id::text
    WHEN NEW.kind = 'payment' AND NEW.entity_type = 'payment' AND NEW.entity_id IS NOT NULL
      THEN '/admin/payments'
    WHEN NEW.kind = 'employee' AND NEW.entity_id IS NOT NULL
      THEN '/admin/employees/' || NEW.entity_id::text
    WHEN NEW.kind = 'credit_request'
      THEN '/admin/customers/credit-requests'
    WHEN NEW.kind = 'payment_reminder'
      THEN '/admin/alerts/reminders'
    WHEN NEW.kind = 'scheduled_money' OR NEW.entity_type = 'finance_entry'
      THEN '/admin/settings/hub/finance/money'
    WHEN NEW.kind = 'visit_assigned' AND NEW.entity_id IS NOT NULL
      THEN '/admin/messages/' || NEW.entity_id::text
    ELSE '/admin/notifications'
  END;

  -- Addressed to one person: exactly that person's devices.
  IF NEW.user_id IS NOT NULL THEN
    IF NEW.actor_id IS NULL OR NEW.actor_id <> NEW.user_id THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.push_deliveries d
         WHERE d.user_id = NEW.user_id
           AND d.created_at > now() - interval '90 seconds'
           AND d.title = NEW.title
           AND COALESCE(d.data->>'route', '') = v_route
      ) THEN
        INSERT INTO public.push_deliveries (user_id, kind, title, body, data)
        VALUES (
          NEW.user_id,
          NEW.kind,
          NEW.title,
          v_body,
          jsonb_build_object('route', v_route, 'notification_id', NEW.id)
        );
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- Business-wide: the owners and co-owners who work in the branch it happened in. Never the
  -- person who caused it — they already have it on their screen.
  FOR v_user IN
    SELECT m.user_id
      FROM public.memberships m
     WHERE m.tenant_id = NEW.shop_id
       AND m.status = 'active'
       AND m.role::text IN ('owner', 'admin', 'co_owner')
       AND (NEW.actor_id IS NULL OR m.user_id <> NEW.actor_id)
       AND (
         NEW.branch_id IS NULL
         OR m.branch_scope IS NULL
         OR cardinality(m.branch_scope) = 0
         OR NEW.branch_id = ANY (m.branch_scope)
       )
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.push_deliveries d
       WHERE d.user_id = v_user
         AND d.created_at > now() - interval '90 seconds'
         AND d.title = NEW.title
         AND COALESCE(d.data->>'route', '') = v_route
    ) THEN
      INSERT INTO public.push_deliveries (user_id, kind, title, body, data)
      VALUES (
        v_user,
        NEW.kind,
        NEW.title,
        v_body,
        jsonb_build_object('route', v_route, 'notification_id', NEW.id)
      );
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notifications_enqueue_push ON public.notifications;
CREATE TRIGGER notifications_enqueue_push
  AFTER INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.push_enqueue_shop_notification();

-- ── 9. One handset, one delivery ────────────────────────────────────────────────────────────
-- A reinstall produces a new FCM token and the old row stayed live for ever, so one phone could
-- be sent the same event through several tokens. A token not seen for sixty days is retired when
-- this account registers again; a phone that is still in use keeps its row.
CREATE OR REPLACE FUNCTION public.register_push_device(
  p_device_token text,
  p_platform     text DEFAULT 'android'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid      uuid := auth.uid();
  v_token    text := NULLIF(btrim(COALESCE(p_device_token, '')), '');
  v_platform text := CASE WHEN p_platform IN ('android', 'ios', 'web') THEN p_platform ELSE 'android' END;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: sign in before registering a phone';
  END IF;
  IF v_token IS NULL OR length(v_token) < 16 THEN
    RAISE EXCEPTION 'VALIDATION: a device token is required';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = v_uid) THEN
    RAISE EXCEPTION 'NOT_FOUND: this account has no profile to attach a phone to';
  END IF;

  INSERT INTO public.push_devices (user_id, token, platform, app)
  VALUES (v_uid, v_token, v_platform, 'owner')
  ON CONFLICT (token) DO UPDATE
    SET user_id = EXCLUDED.user_id,
        farmer_id = NULL,
        platform = EXCLUDED.platform,
        app = 'owner',
        last_seen_at = now(),
        revoked_at = NULL;

  UPDATE public.push_devices
     SET revoked_at = now()
   WHERE user_id = v_uid
     AND app = 'owner'
     AND revoked_at IS NULL
     AND token <> v_token
     AND last_seen_at < now() - interval '60 days';

  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.register_push_device(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_push_device(text, text) TO authenticated;
