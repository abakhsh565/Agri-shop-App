-- 0368 — a notification is for one person.
--
-- WHY THIS FILE EXISTS. `notifications` was a shop-wide feed: a row named the business and the
-- branch, and every member of that business could read it. Two people then judged it in the
-- client (`notificationStore.visibleToCurrentUser`), and both judgements leaked:
--
--   * an employee's own sale could be read by the owner, worded as if the owner had made it
--     ("sold by You"), while the owner's own copy of the same sale said something else;
--   * a message written FOR THE CUSTOMER ("Assalam-o-Alaikum … you bought …") was stored in the
--     shop's feed as well, so the owner's bell showed the customer's mail as a business event;
--   * and the push trigger fanned a row out to every owner in the business, not to the branch
--     the event happened in, so an owner was told about a branch they do not work in.
--
-- WHAT CHANGES.
--   1. `notifications.user_id` is the recipient. A row with a recipient is that person's; a row
--      with no recipient stays the business-wide row it always was (low stock, stock adjustments,
--      and every historical row written before this file). RLS — not a client filter — decides
--      who may read it.
--   2. `notifications.audience` separates the shop's staff feed ('staff') from a message that is
--      being delivered to a CUSTOMER ('customer'). A customer update is no longer readable by
--      staff at all; the farmer app channel still gets its `farmer_notifications` row, and
--      WhatsApp/SMS still queue. In-app delivery to a customer is recorded as `skipped` because a
--      customer has no shop-app account — it is not a message the owner should see.
--   3. An employee's sale notifies the owners and co-owners of THAT BRANCH, one row each, except
--      the person who made the sale. The seller's own row continues to come from the app, now
--      addressed to the seller (`compat` with every existing client).
--   4. A payment or a return recorded by somebody else reaches the branch's owners/co-owners the
--      same way, through one fan-out trigger, so a later kind gets the rule for free.
--   5. Push follows the row: a recipient gets their own deliveries; a business-wide row still
--      goes to the branch's owners/co-owners.
--   6. The built-in Store Manager role gets back the management defaults `0111` gave it. A
--      staging workspace had drifted and an admin holding that role was refused
--      `employees.manage` when inviting an employee.
--
-- WHAT DOES NOT CHANGE. No money, stock, sale, customer or membership row is written. A failed
-- notification still never fails the business write. Replayable and additive.

-- ── 1. Who the row is for ────────────────────────────────────────────────────────────────────
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS user_id uuid;
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_user_id_fkey;
ALTER TABLE public.notifications
  ADD CONSTRAINT notifications_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS audience text NOT NULL DEFAULT 'staff';
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_audience_check;
ALTER TABLE public.notifications
  ADD CONSTRAINT notifications_audience_check CHECK (audience IN ('staff', 'customer'));

-- The copy a fan-out produced, so the trigger can never fan a copy out again.
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS fanout_of uuid;
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_fanout_of_fkey;
ALTER TABLE public.notifications
  ADD CONSTRAINT notifications_fanout_of_fkey
  FOREIGN KEY (fanout_of) REFERENCES public.notifications(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_notifications_user_created
  ON public.notifications (user_id, created_at DESC)
  WHERE user_id IS NOT NULL;

COMMENT ON COLUMN public.notifications.user_id IS
  'The one person this row is for. NULL means the business-wide row it always was (low stock, stock adjustments, history written before 0368); RLS decides who reads it.';
COMMENT ON COLUMN public.notifications.audience IS
  'staff = the shop''s own feed; customer = a message being delivered to a customer, never readable by staff.';

-- ── 2. RLS: the recipient, not the client, decides ───────────────────────────────────────────
DROP POLICY IF EXISTS notifications_select ON public.notifications;
DROP POLICY IF EXISTS notifications_insert ON public.notifications;
DROP POLICY IF EXISTS notifications_update ON public.notifications;

CREATE POLICY notifications_select ON public.notifications
  FOR SELECT TO authenticated
  USING (
    audience = 'staff'
    AND shop_id = ANY (public.my_shop_ids())
    AND public.notification_branch_visible(branch_id)
    AND (user_id IS NULL OR user_id = auth.uid())
  );

-- A client may write a business-wide row (as before) or a row addressed to itself. It may never
-- address a colleague, and it may never write a customer-audience row.
CREATE POLICY notifications_insert ON public.notifications
  FOR INSERT TO authenticated
  WITH CHECK (
    audience = 'staff'
    AND shop_id = ANY (public.my_shop_ids())
    AND public.notification_branch_visible(branch_id)
    AND (user_id IS NULL OR user_id = auth.uid())
  );

CREATE POLICY notifications_update ON public.notifications
  FOR UPDATE TO authenticated
  USING (
    audience = 'staff'
    AND shop_id = ANY (public.my_shop_ids())
    AND public.notification_branch_visible(branch_id)
    AND (user_id IS NULL OR user_id = auth.uid())
  )
  WITH CHECK (
    audience = 'staff'
    AND shop_id = ANY (public.my_shop_ids())
    AND public.notification_branch_visible(branch_id)
    AND (user_id IS NULL OR user_id = auth.uid())
  );

-- ── 3. An employee's sale reaches the owners of that branch ─────────────────────────────────
-- One row per recipient. The seller's own row is written by the app (addressed to the seller),
-- so this trigger deliberately does not write it again.
CREATE OR REPLACE FUNCTION public.sale_notify_owner()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_owner    uuid;
  v_name     text;
  v_customer text;
  v_amount   text;
  v_label    text;
  v_user     uuid;
BEGIN
  SELECT s.owner_id INTO v_owner FROM public.shops s WHERE s.id = NEW.shop_id;
  IF NEW.employee_id IS NULL OR (v_owner IS NOT NULL AND NEW.employee_id = v_owner) THEN
    RETURN NEW;
  END IF;

  v_name := COALESCE(NULLIF(btrim(COALESCE(NEW.employee_name, '')), ''), 'An employee');
  v_customer := COALESCE(NULLIF(btrim(COALESCE(NEW.customer_name_snapshot, '')), ''), 'Customer');
  v_amount := trim(to_char(NEW.total_amount, 'FM999999999990.00'));
  v_label := CASE WHEN COALESCE(NEW.amount_due, 0) > 0 THEN 'Credit' ELSE 'Paid' END;

  FOR v_user IN
    SELECT m.user_id
      FROM public.memberships m
     WHERE m.tenant_id = NEW.shop_id
       AND m.status = 'active'
       AND m.role::text IN ('owner', 'admin', 'co_owner')
       AND m.user_id <> NEW.employee_id
       AND (
         NEW.branch_id IS NULL
         OR m.branch_scope IS NULL
         OR cardinality(m.branch_scope) = 0
         OR NEW.branch_id = ANY (m.branch_scope)
       )
  LOOP
    INSERT INTO public.notifications
      (kind, title, body, message, shop_id, branch_id, entity_type, entity_id,
       actor_id, actor_name, user_id, audience)
    VALUES
      ('sale',
       v_name || ' made a sale',
       v_customer || ' · Rs ' || v_amount || ' · ' || v_label,
       v_customer || ' · Rs ' || v_amount || ' · ' || v_label,
       NEW.shop_id, NEW.branch_id, 'sale', NEW.id,
       NEW.employee_id, v_name, v_user, 'staff');
  END LOOP;

  RETURN NEW;
END;
$$;

-- ── 4. A payment or a return somebody else recorded reaches the branch's owners too ─────────
-- One rule for the personal business events the app writes as its own notification. `sale` is
-- excluded because the sale trigger above already addresses it to every owner; customer-audience
-- rows are excluded because they are not shop events at all.
CREATE OR REPLACE FUNCTION public.notification_fan_out_to_owners()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid;
BEGIN
  IF NEW.audience <> 'staff'
     OR NEW.user_id IS NULL
     OR NEW.kind NOT IN ('payment', 'return')
     OR NEW.fanout_of IS NOT NULL
     OR NEW.shop_id IS NULL THEN
    RETURN NEW;
  END IF;

  FOR v_user IN
    SELECT m.user_id
      FROM public.memberships m
     WHERE m.tenant_id = NEW.shop_id
       AND m.status = 'active'
       AND m.role::text IN ('owner', 'admin', 'co_owner')
       AND m.user_id <> COALESCE(NEW.actor_id, NEW.user_id)
       AND (
         NEW.branch_id IS NULL
         OR m.branch_scope IS NULL
         OR cardinality(m.branch_scope) = 0
         OR NEW.branch_id = ANY (m.branch_scope)
       )
  LOOP
    INSERT INTO public.notifications
      (kind, title, body, message, shop_id, branch_id, entity_type, entity_id,
       actor_id, actor_name, user_id, audience, fanout_of)
    VALUES
      (NEW.kind, NEW.title, NEW.body, NEW.message, NEW.shop_id, NEW.branch_id,
       NEW.entity_type, NEW.entity_id, NEW.actor_id, NEW.actor_name, v_user, 'staff', NEW.id);
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notifications_fan_out_to_owners ON public.notifications;
CREATE TRIGGER notifications_fan_out_to_owners
  AFTER INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.notification_fan_out_to_owners();

-- ── 5. Push follows the recipient ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.push_enqueue_shop_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_route text;
  v_user  uuid;
BEGIN
  -- A customer's message is not the shop's business. It travels on the farmer app channel and
  -- the WhatsApp/SMS queue; the owner's phone is never told about somebody else's mail.
  IF NEW.shop_id IS NULL OR NEW.audience <> 'staff' THEN
    RETURN NEW;
  END IF;

  v_route := CASE
    WHEN NEW.entity_type = 'marketplace_farmer' AND NEW.entity_id IS NOT NULL
      THEN '/admin/messages/' || NEW.entity_id::text
    WHEN NEW.kind = 'sale' AND NEW.entity_id IS NOT NULL
      THEN '/admin/sales/' || NEW.entity_id::text
    ELSE '/admin/notifications'
  END;

  -- Addressed to one person: exactly that person's devices.
  IF NEW.user_id IS NOT NULL THEN
    IF NEW.actor_id IS NULL OR NEW.actor_id <> NEW.user_id THEN
      INSERT INTO public.push_deliveries (user_id, kind, title, body, data)
      VALUES (
        NEW.user_id,
        NEW.kind,
        NEW.title,
        COALESCE(NULLIF(btrim(COALESCE(NEW.body, NEW.message, '')), ''), NULL),
        jsonb_build_object('route', v_route, 'notification_id', NEW.id)
      );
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
    INSERT INTO public.push_deliveries (user_id, kind, title, body, data)
    VALUES (
      v_user,
      NEW.kind,
      NEW.title,
      COALESCE(NULLIF(btrim(COALESCE(NEW.body, NEW.message, '')), ''), NULL),
      jsonb_build_object('route', v_route, 'notification_id', NEW.id)
    );
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notifications_enqueue_push ON public.notifications;
CREATE TRIGGER notifications_enqueue_push
  AFTER INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.push_enqueue_shop_notification();

-- ── 6. A customer update is not a shop notification ────────────────────────────────────────
-- Same generator, one changed fact: the row it writes for dedupe and for the delivery ledger is
-- tagged `customer`, and the in-app channel is honestly recorded as skipped (a customer has no
-- shop-app account). The farmer app row and the WhatsApp/SMS queue are untouched.
CREATE OR REPLACE FUNCTION public.dispatch_customer_update_core(
  p_shop_id     uuid,
  p_customer_id uuid,
  p_kind        text,
  p_title       text,
  p_body        text DEFAULT NULL,
  p_dedupe_key  text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_customer public.customers;
  v_farmer   uuid;
  v_group    text := public.delivery_kind_group(p_kind);
  v_title    text := left(btrim(COALESCE(p_title, '')), 160);
  v_body     text := NULLIF(left(btrim(COALESCE(p_body, '')), 600), '');
  v_notif    uuid;
  v_channel  text;
  v_mode     text;
  v_status   text;
  v_reason   text;
  v_written  integer := 0;
BEGIN
  IF v_title IS NULL OR v_title = '' THEN
    RAISE EXCEPTION 'VALIDATION: an update needs a title';
  END IF;

  SELECT * INTO v_customer FROM public.customers c
   WHERE c.id = p_customer_id AND c.shop_id = p_shop_id;
  IF v_customer.id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: that customer is not part of this business';
  END IF;

  IF p_dedupe_key IS NOT NULL THEN
    SELECT n.id INTO v_notif FROM public.notifications n
     WHERE n.shop_id = p_shop_id AND n.dedupe_key = p_dedupe_key;
    IF v_notif IS NOT NULL THEN
      RETURN jsonb_build_object('duplicate', true, 'notification_id', v_notif);
    END IF;
  END IF;

  INSERT INTO public.notifications
    (kind, title, body, message, shop_id, entity_type, entity_id, dedupe_key, actor_name, audience)
  VALUES
    (p_kind, v_title, v_body, v_body, p_shop_id, 'customer', p_customer_id, p_dedupe_key,
     v_customer.name, 'customer')
  ON CONFLICT DO NOTHING
  RETURNING id INTO v_notif;

  IF v_notif IS NULL THEN
    SELECT n.id INTO v_notif FROM public.notifications n
     WHERE n.shop_id = p_shop_id AND n.dedupe_key = p_dedupe_key;
    RETURN jsonb_build_object('duplicate', true, 'notification_id', v_notif);
  END IF;

  SELECT l.farmer_id INTO v_farmer
    FROM public.customer_farmer_links l
   WHERE l.shop_id = p_shop_id AND l.customer_id = p_customer_id
     AND l.unlinked_at IS NULL;

  FOREACH v_channel IN ARRAY ARRAY['in_app', 'farmer_app', 'whatsapp', 'sms'] LOOP
    v_mode := COALESCE(
      (SELECT s.mode FROM public.notification_delivery_settings s
        WHERE s.shop_id = p_shop_id AND s.kind_group = v_group AND s.channel = v_channel),
      public.delivery_default_mode(v_channel));

    IF v_mode = 'off' THEN
      CONTINUE;
    END IF;

    v_status := 'queued';
    v_reason := NULL;

    IF v_channel = 'in_app' THEN
      -- The shop's app is not the customer's app. Saying "sent" here was the row that put a
      -- customer's greeting into the owner's bell.
      v_status := 'skipped';
      v_reason := 'The customer has no shop-app account; delivered on the farmer app / WhatsApp / SMS channels instead.';
    ELSIF v_channel = 'farmer_app' AND v_farmer IS NULL THEN
      v_status := 'skipped';
      v_reason := 'This customer is not connected to a farmer app profile.';
    ELSIF v_mode = 'manual' THEN
      v_status := 'pending';
    ELSIF v_channel = 'farmer_app' THEN
      INSERT INTO public.farmer_notifications
        (shop_id, farmer_id, kind, title, body, payload)
      VALUES
        (p_shop_id, v_farmer,
         CASE v_group
           WHEN 'payment_reminder' THEN 'payment_reminder'
           WHEN 'invoice' THEN 'invoice'
           WHEN 'visit_update' THEN 'visit_update'
           ELSE 'customer_update' END,
         v_title, v_body,
         jsonb_build_object('customer_id', p_customer_id, 'notification_id', v_notif));
      v_status := 'sent';
    ELSE
      v_status := 'queued';
    END IF;

    INSERT INTO public.notification_deliveries
      (shop_id, notification_id, customer_id, farmer_id, kind, kind_group, channel,
       status, title, body, dedupe_key, last_error, sent_at)
    VALUES
      (p_shop_id, v_notif, p_customer_id, v_farmer, p_kind, v_group, v_channel,
       v_status, v_title, v_body, p_dedupe_key, v_reason,
       CASE WHEN v_status = 'sent' THEN now() ELSE NULL END)
    ON CONFLICT DO NOTHING;

    v_written := v_written + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'duplicate', false, 'notification_id', v_notif, 'channels', v_written,
    'farmer_connected', v_farmer IS NOT NULL);
END;
$$;

REVOKE ALL ON FUNCTION public.dispatch_customer_update_core(uuid, uuid, text, text, text, text)
  FROM PUBLIC, anon, authenticated;

-- ── 7. The built-in Store Manager keeps its management defaults ─────────────────────────────
-- `0111` granted these to every role named Store Manager. A staging workspace had drifted from
-- that state, so an admin holding the role was refused `employees.manage` at the invite door.
-- Re-asserting the documented default is additive: an owner who removed a grant can remove it
-- again, and nothing else is touched.
INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM public.roles r
  CROSS JOIN public.permissions p
 WHERE r.name = 'Store Manager'
   AND p.code IN ('employees.view', 'employees.manage', 'settings.view', 'settings.edit')
ON CONFLICT DO NOTHING;

-- ── 8. Prove it ─────────────────────────────────────────────────────────────────────────────
DO $proof$
DECLARE
  v_def text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'notifications' AND column_name = 'user_id'
  ) THEN
    RAISE EXCEPTION '0368: notifications has no recipient';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'public' AND tablename = 'notifications'
       AND policyname = 'notifications_select'
       AND qual LIKE '%user_id%'
  ) THEN
    RAISE EXCEPTION '0368: the read policy ignores the recipient';
  END IF;

  SELECT pg_get_functiondef(p.oid) INTO v_def
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'push_enqueue_shop_notification';
  IF position('NEW.user_id' in v_def) = 0 THEN
    RAISE EXCEPTION '0368: push still ignores the recipient';
  END IF;

  SELECT pg_get_functiondef(p.oid) INTO v_def
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'dispatch_customer_update_core';
  IF position('''customer''' in v_def) = 0 THEN
    RAISE EXCEPTION '0368: a customer update can still appear as a shop notification';
  END IF;
END;
$proof$;
