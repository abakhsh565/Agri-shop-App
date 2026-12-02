-- 0354 — The customer and the farmer are two sides of one person.
--
-- WHY THIS EXISTS. `customers` is the shop's credit book: per-shop, with a limit and a balance.
-- `marketplace_farmers` is the farmer app identity: global, keyed by the normalised phone, with a
-- conversation and a token. Neither may absorb the other — merging them would put one shop's
-- credit on another shop's farmer, and would make a farmer without a customer (or the reverse) a
-- half-written row. So they stay two tables and are CONNECTED here:
--
--   customers (shop's money)  ── customer_farmer_links ──  marketplace_farmers (the person)
--
-- The link is per shop and per farmer, one live row each way. It is what makes "this customer is
-- also this farmer app profile" a fact the database can answer, instead of a guess made in a
-- screen from a matching phone number.
--
-- WHAT ELSE IS ADDED, and why it is the same idea:
--   * `notification_delivery_settings` — per shop, per update type, per channel: off / automatic /
--     needs approval. The owner's answer to "how should this reach him", stored once.
--   * `notification_deliveries`        — one row per (notification, channel): what was queued, what
--     was sent, what failed. A unique index on (shop_id, channel, dedupe_key) is the duplicate
--     prevention: the same update generated twice writes one delivery, not two.
--   * `dispatch_customer_update_core`  — the ONE generator. It writes the in-app notification and
--     the channel rows from the settings, so every update is produced once and delivered centrally.
--
-- WHAT IS DELIBERATELY NOT DONE. No money, stock, sale or membership row is written. The farmer
-- app channel reuses `farmer_notifications` (0327) and therefore the existing push outbox (0329) —
-- it does not invent a second outbox. WhatsApp and SMS are recorded, never claimed: nothing here
-- sends an SMS, so a row stays `queued` until the shop's own device sends it and says so. A channel
-- with no connected farmer is written as `skipped` with the reason, not silently dropped.
--
-- ROLLOUT. Additive: one column on `notifications`, one widened check on `farmer_notifications`,
-- three tables, their indexes, the functions and the grants. Replayable.

-- ── 0. One normal form for a phone, reused rather than rewritten ───────────────────────────
-- 0325's `farmer_phone_key` is already the app's answer for 0300… / +92300… / 92300…. A customer's
-- phone is typed in a different field but is the same kind of fact, so it collapses the same way.
-- This wrapper exists so a caller reads a customer-shaped name and cannot drift into a second
-- implementation of the rule.
CREATE OR REPLACE FUNCTION public.customer_phone_key(p_phone text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT public.farmer_phone_key(p_phone);
$$;

COMMENT ON FUNCTION public.customer_phone_key(text) IS
  'A customer phone in the same normal form as a farmer phone (92…, digits only). Deliberately delegates to farmer_phone_key so the two sides can never disagree about whether two numbers are the same person.';

-- ── 1. The link ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.customer_farmer_links (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id     uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  farmer_id   uuid NOT NULL REFERENCES public.marketplace_farmers(id) ON DELETE CASCADE,
  linked_by   uuid REFERENCES public.users(id) ON DELETE SET NULL,
  linked_at   timestamptz NOT NULL DEFAULT now(),
  unlinked_at timestamptz
);

-- ONE live link per customer, and ONE per farmer, inside a shop. A farmer may be a customer of
-- several shops (he buys from two), so the farmer's uniqueness is scoped to the shop, not global.
CREATE UNIQUE INDEX IF NOT EXISTS customer_farmer_links_one_per_customer
  ON public.customer_farmer_links (shop_id, customer_id)
  WHERE unlinked_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS customer_farmer_links_one_per_farmer
  ON public.customer_farmer_links (shop_id, farmer_id)
  WHERE unlinked_at IS NULL;

CREATE INDEX IF NOT EXISTS customer_farmer_links_farmer
  ON public.customer_farmer_links (farmer_id)
  WHERE unlinked_at IS NULL;

COMMENT ON TABLE public.customer_farmer_links IS
  'The shop-level statement that this customer record and this farmer app profile are the same person. Separate from both records on purpose: unlinking is a timestamp, never a delete, and neither side''s money or conversation is rewritten by connecting them.';

ALTER TABLE public.customer_farmer_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.customer_farmer_links FROM PUBLIC, anon, authenticated;

-- ── 2. Delivery preferences: off / automatic / needs approval ───────────────────────────────
CREATE TABLE IF NOT EXISTS public.notification_delivery_settings (
  shop_id    uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  kind_group text NOT NULL CHECK (kind_group IN (
               'customer_update', 'payment_reminder', 'invoice', 'farmer_message', 'visit_update')),
  channel    text NOT NULL CHECK (channel IN ('in_app', 'farmer_app', 'whatsapp', 'sms')),
  mode       text NOT NULL CHECK (mode IN ('off', 'auto', 'manual')),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, kind_group, channel)
);

COMMENT ON TABLE public.notification_delivery_settings IS
  'Per business, per kind of update, per channel: off, automatic, or held for the owner''s approval. An absent row is the default (in-app and farmer app automatic, WhatsApp manual, SMS off) so a shop that never opens the screen still behaves sensibly.';

ALTER TABLE public.notification_delivery_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.notification_delivery_settings FROM PUBLIC, anon, authenticated;

-- ── 3. The delivery ledger ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.notification_deliveries (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id         uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  notification_id uuid REFERENCES public.notifications(id) ON DELETE SET NULL,
  customer_id     uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  farmer_id       uuid REFERENCES public.marketplace_farmers(id) ON DELETE SET NULL,
  kind            text NOT NULL,
  kind_group      text NOT NULL,
  channel         text NOT NULL CHECK (channel IN ('in_app', 'farmer_app', 'whatsapp', 'sms')),
  status          text NOT NULL DEFAULT 'queued' CHECK (status IN (
                    'pending', 'queued', 'sent', 'failed', 'skipped', 'cancelled')),
  title           text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 160),
  body            text CHECK (body IS NULL OR length(btrim(body)) <= 600),
  dedupe_key      text,
  attempts        integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  sent_at         timestamptz
);

-- THE duplicate prevention, stated where the writer cannot forget it: one row per notification per
-- channel, and one row per dedupe key per channel. Dispatch twice in the same minute changes
-- nothing the second time.
CREATE UNIQUE INDEX IF NOT EXISTS notification_deliveries_one_per_channel
  ON public.notification_deliveries (notification_id, channel)
  WHERE notification_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS notification_deliveries_dedupe
  ON public.notification_deliveries (shop_id, channel, dedupe_key)
  WHERE dedupe_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS notification_deliveries_shop_recent
  ON public.notification_deliveries (shop_id, created_at DESC);

CREATE INDEX IF NOT EXISTS notification_deliveries_open
  ON public.notification_deliveries (shop_id, status)
  WHERE status IN ('pending', 'queued');

ALTER TABLE public.notification_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.notification_deliveries FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE public.notification_deliveries IS
  'One row per notification per channel: what was queued, what was sent, what needs the owner and what failed. Written only by dispatch_customer_update_core and the delivery RPCs; read through list_notification_deliveries. Never a second copy of a message — the farmer app row is written into farmer_notifications (0327).';

-- ── 4. A notification can be generated only once ────────────────────────────────────────────
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS dedupe_key text;

CREATE UNIQUE INDEX IF NOT EXISTS notifications_dedupe
  ON public.notifications (shop_id, dedupe_key)
  WHERE dedupe_key IS NOT NULL;

-- ── 5. The farmer app can carry these kinds too ─────────────────────────────────────────────
-- `farmer_notifications` (0327) allowed only the four conversation kinds and the four visit
-- states. A customer update, a payment reminder and an invoice are the same shape (a title, a
-- body, a payload) and belong in the same outbox the farmer app already pulls.
ALTER TABLE public.farmer_notifications DROP CONSTRAINT IF EXISTS farmer_notifications_kind_check;
ALTER TABLE public.farmer_notifications
  ADD CONSTRAINT farmer_notifications_kind_check
  CHECK (kind IN (
    'message', 'credit_offer', 'visit_scheduled', 'visit_started', 'visit_completed',
    'visit_cancelled', 'customer_update', 'payment_reminder', 'invoice', 'visit_update'
  ));

-- ── 6. Who is calling ───────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.delivery_membership()
RETURNS public.memberships
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_member public.memberships;
BEGIN
  SELECT * INTO v_member FROM public.membership_in_active_shop(NULL);
  IF v_member.id IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: tenant access denied';
  END IF;
  RETURN v_member;
END;
$$;

REVOKE ALL ON FUNCTION public.delivery_membership() FROM PUBLIC, anon, authenticated;

-- The settings group an update kind belongs to. One rule, so the screen, the dispatcher and the
-- default can never read a kind differently.
CREATE OR REPLACE FUNCTION public.delivery_kind_group(p_kind text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_kind IN ('payment_reminder', 'payment')      THEN 'payment_reminder'
    WHEN p_kind IN ('invoice')                          THEN 'invoice'
    WHEN p_kind IN ('farmer_message', 'message')        THEN 'farmer_message'
    WHEN p_kind IN ('visit', 'visit_update', 'farmer_visit') THEN 'visit_update'
    ELSE 'customer_update'
  END;
$$;

CREATE OR REPLACE FUNCTION public.delivery_default_mode(p_channel text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p_channel
    WHEN 'in_app'     THEN 'auto'
    WHEN 'farmer_app' THEN 'auto'
    WHEN 'whatsapp'   THEN 'manual'
    ELSE 'off'
  END;
$$;

-- ── 7. The link, read and written ───────────────────────────────────────────────────────────
/**
 * What this customer record knows about the person behind it.
 *
 * Three states, and the screens render the same card for all three so a customer that is not
 * connected does not look like a different kind of screen:
 *   linked  — a live link to a farmer app profile in this shop;
 *   matched — no link, but a farmer in this shop has the same phone (the owner is offered Connect);
 *   none    — neither.
 */
CREATE OR REPLACE FUNCTION public.customer_farmer_link(p_customer_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
  v_customer public.customers;
  v_link public.customer_farmer_links;
  v_farmer jsonb;
  v_match jsonb;
BEGIN
  v_member := public.delivery_membership();

  SELECT * INTO v_customer FROM public.customers c
   WHERE c.id = p_customer_id AND c.shop_id = v_member.tenant_id;
  IF v_customer.id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: that customer is not part of this business';
  END IF;

  SELECT * INTO v_link FROM public.customer_farmer_links l
   WHERE l.shop_id = v_member.tenant_id AND l.customer_id = p_customer_id
     AND l.unlinked_at IS NULL;

  IF v_link.id IS NOT NULL THEN
    SELECT jsonb_build_object(
             'id', f.id, 'name', f.name, 'phone', f.phone, 'village', f.village,
             'app_ready', EXISTS (SELECT 1 FROM public.marketplace_farmer_tokens t
                                   WHERE t.farmer_id = f.id AND t.revoked_at IS NULL),
             'linked_at', v_link.linked_at)
      INTO v_farmer
      FROM public.marketplace_farmers f WHERE f.id = v_link.farmer_id;
    RETURN jsonb_build_object('state', 'linked', 'farmer', v_farmer, 'match', NULL);
  END IF;

  -- No link: is the same phone already a farmer this shop talks to? The number is compared in the
  -- normal form, and only inside this shop, so a farmer who deals with another business is not
  -- offered as a candidate here.
  SELECT jsonb_build_object(
           'id', f.id, 'name', f.name, 'phone', f.phone, 'village', f.village,
           'app_ready', EXISTS (SELECT 1 FROM public.marketplace_farmer_tokens t
                                 WHERE t.farmer_id = f.id AND t.revoked_at IS NULL))
    INTO v_match
    FROM public.marketplace_farmers f
    JOIN public.marketplace_farmer_links l ON l.farmer_id = f.id
   WHERE l.shop_id = v_member.tenant_id
     AND f.phone_key = public.customer_phone_key(v_customer.phone)
   ORDER BY l.created_at
   LIMIT 1;

  RETURN jsonb_build_object(
    'state', CASE WHEN v_match IS NULL THEN 'none' ELSE 'matched' END,
    'farmer', NULL,
    'match', v_match
  );
END;
$$;

REVOKE ALL ON FUNCTION public.customer_farmer_link(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_farmer_link(uuid) TO authenticated;

/** The same question asked from the farmer's side, for his profile screen. */
CREATE OR REPLACE FUNCTION public.farmer_customer_link(p_farmer_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
  v_link   public.customer_farmer_links;
  v_customer public.customers;
  v_match  public.customers;
BEGIN
  v_member := public.delivery_membership();

  IF NOT EXISTS (SELECT 1 FROM public.marketplace_farmer_links l
                  WHERE l.shop_id = v_member.tenant_id AND l.farmer_id = p_farmer_id) THEN
    RAISE EXCEPTION 'NOT_FOUND: that farmer is not linked to this shop';
  END IF;

  SELECT * INTO v_link FROM public.customer_farmer_links l
   WHERE l.shop_id = v_member.tenant_id AND l.farmer_id = p_farmer_id
     AND l.unlinked_at IS NULL;

  IF v_link.id IS NOT NULL THEN
    SELECT * INTO v_customer FROM public.customers c WHERE c.id = v_link.customer_id;
    RETURN jsonb_build_object(
      'state', 'linked',
      'customer', jsonb_build_object(
        'id', v_customer.id, 'name', v_customer.name, 'phone', v_customer.phone,
        'outstanding_balance', v_customer.outstanding_balance,
        'linked_at', v_link.linked_at),
      'match', NULL);
  END IF;

  -- Not connected: is there already a customer record with this phone in this shop? That is the
  -- one-tap "add this farmer as a customer" the owner asked for — the row exists, it only needs
  -- the link.
  SELECT c.* INTO v_match
    FROM public.customers c
   WHERE c.shop_id = v_member.tenant_id
     AND c.is_archived = false
     AND public.customer_phone_key(c.phone) = (
       SELECT f.phone_key FROM public.marketplace_farmers f WHERE f.id = p_farmer_id)
   LIMIT 1;

  RETURN jsonb_build_object(
    'state', CASE WHEN v_match.id IS NULL THEN 'none' ELSE 'matched' END,
    'customer', NULL,
    'match', CASE WHEN v_match.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', v_match.id, 'name', v_match.name, 'phone', v_match.phone,
      'outstanding_balance', v_match.outstanding_balance) END);
END;
$$;

REVOKE ALL ON FUNCTION public.farmer_customer_link(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.farmer_customer_link(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.link_customer_farmer(p_customer_id uuid, p_farmer_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
  v_existing public.customer_farmer_links;
BEGIN
  v_member := public.delivery_membership();
  IF v_member.role::text NOT IN ('owner', 'admin', 'co_owner')
     AND NOT public.has_effective_permission('customers.edit', v_member.user_id) THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: connecting a profile needs customers.edit';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.customers c
                  WHERE c.id = p_customer_id AND c.shop_id = v_member.tenant_id) THEN
    RAISE EXCEPTION 'NOT_FOUND: that customer is not part of this business';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.marketplace_farmer_links l
                  WHERE l.shop_id = v_member.tenant_id AND l.farmer_id = p_farmer_id) THEN
    RAISE EXCEPTION 'NOT_FOUND: that farmer is not linked to this shop';
  END IF;

  SELECT * INTO v_existing FROM public.customer_farmer_links l
   WHERE l.shop_id = v_member.tenant_id AND l.unlinked_at IS NULL
     AND (l.customer_id = p_customer_id OR l.farmer_id = p_farmer_id)
   LIMIT 1;

  IF v_existing.id IS NOT NULL THEN
    IF v_existing.customer_id = p_customer_id AND v_existing.farmer_id = p_farmer_id THEN
      RETURN jsonb_build_object('linked', true, 'already', true);
    END IF;
    RAISE EXCEPTION 'VALIDATION: one of these profiles is already connected to somebody else';
  END IF;

  INSERT INTO public.customer_farmer_links (shop_id, customer_id, farmer_id, linked_by)
  VALUES (v_member.tenant_id, p_customer_id, p_farmer_id, v_member.user_id);

  INSERT INTO public.audit_events (user_id, action, entity_type, entity_id, tenant_id, details)
  VALUES (v_member.user_id, 'customer_farmer_linked', 'customer', p_customer_id,
          v_member.tenant_id,
          jsonb_build_object('farmer_id', p_farmer_id));

  RETURN jsonb_build_object('linked', true, 'already', false);
END;
$$;

REVOKE ALL ON FUNCTION public.link_customer_farmer(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.link_customer_farmer(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.unlink_customer_farmer(p_customer_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
  v_farmer uuid;
BEGIN
  v_member := public.delivery_membership();
  IF v_member.role::text NOT IN ('owner', 'admin', 'co_owner')
     AND NOT public.has_effective_permission('customers.edit', v_member.user_id) THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: disconnecting a profile needs customers.edit';
  END IF;

  UPDATE public.customer_farmer_links l
     SET unlinked_at = now()
   WHERE l.shop_id = v_member.tenant_id AND l.customer_id = p_customer_id
     AND l.unlinked_at IS NULL
   RETURNING l.farmer_id INTO v_farmer;

  IF v_farmer IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: that customer is not connected to a farmer profile';
  END IF;

  INSERT INTO public.audit_events (user_id, action, entity_type, entity_id, tenant_id, details)
  VALUES (v_member.user_id, 'customer_farmer_unlinked', 'customer', p_customer_id,
          v_member.tenant_id, jsonb_build_object('farmer_id', v_farmer));

  RETURN jsonb_build_object('unlinked', true);
END;
$$;

REVOKE ALL ON FUNCTION public.unlink_customer_farmer(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unlink_customer_farmer(uuid) TO authenticated;

/**
 * Make a farmer a customer of this shop, or connect him to the customer who already has his
 * number. This is the owner's "add this farmer to the credit book" door, and it is the only place
 * a `customers` row is written from a farmer.
 *
 * It does not copy a balance, a limit or a sale: the customer starts where every new customer
 * starts, and the farmer's credit requests stay requests. One person, two records, one link.
 */
CREATE OR REPLACE FUNCTION public.create_customer_from_farmer(p_farmer_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
  v_farmer public.marketplace_farmers;
  v_customer_id uuid;
  v_created boolean := false;
BEGIN
  v_member := public.delivery_membership();
  IF v_member.role::text NOT IN ('owner', 'admin', 'co_owner')
     AND NOT public.has_effective_permission('customers.create', v_member.user_id) THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: adding a customer needs customers.create';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.marketplace_farmer_links l
                  WHERE l.shop_id = v_member.tenant_id AND l.farmer_id = p_farmer_id) THEN
    RAISE EXCEPTION 'NOT_FOUND: that farmer is not linked to this shop';
  END IF;

  SELECT * INTO v_farmer FROM public.marketplace_farmers f WHERE f.id = p_farmer_id;

  -- Already connected? Then this is the same request, answered with the record it connects.
  SELECT l.customer_id INTO v_customer_id
    FROM public.customer_farmer_links l
   WHERE l.shop_id = v_member.tenant_id AND l.farmer_id = p_farmer_id
     AND l.unlinked_at IS NULL
   LIMIT 1;

  IF v_customer_id IS NULL THEN
    -- An unarchived customer with the same number already exists: connect, never duplicate.
    SELECT c.id INTO v_customer_id
      FROM public.customers c
     WHERE c.shop_id = v_member.tenant_id
       AND c.is_archived = false
       AND public.customer_phone_key(c.phone) = v_farmer.phone_key
     LIMIT 1;

    IF v_customer_id IS NULL THEN
      INSERT INTO public.customers (shop_id, name, phone, created_by)
      VALUES (v_member.tenant_id, v_farmer.name, v_farmer.phone,
              v_member.user_id::text)
      RETURNING id INTO v_customer_id;
      v_created := true;
    END IF;

    INSERT INTO public.customer_farmer_links (shop_id, customer_id, farmer_id, linked_by)
    VALUES (v_member.tenant_id, v_customer_id, p_farmer_id, v_member.user_id)
    ON CONFLICT DO NOTHING;
  END IF;

  INSERT INTO public.audit_events (user_id, action, entity_type, entity_id, tenant_id, details)
  VALUES (v_member.user_id, 'customer_created_from_farmer', 'customer', v_customer_id,
          v_member.tenant_id,
          jsonb_build_object('farmer_id', p_farmer_id, 'created', v_created));

  RETURN jsonb_build_object('customer_id', v_customer_id, 'created', v_created);
END;
$$;

REVOKE ALL ON FUNCTION public.create_customer_from_farmer(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_customer_from_farmer(uuid) TO authenticated;

-- ── 8. Delivery preferences, read and written ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_notification_delivery_settings()
RETURNS TABLE (kind_group text, channel text, mode text, is_default boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_member public.memberships;
BEGIN
  v_member := public.delivery_membership();

  RETURN QUERY
  SELECT g.kind_group, c.channel,
         COALESCE(s.mode, public.delivery_default_mode(c.channel)) AS mode,
         s.mode IS NULL AS is_default
    FROM unnest(ARRAY['customer_update', 'payment_reminder', 'invoice',
                      'farmer_message', 'visit_update']) AS g(kind_group)
   CROSS JOIN unnest(ARRAY['in_app', 'farmer_app', 'whatsapp', 'sms']) AS c(channel)
    LEFT JOIN public.notification_delivery_settings s
      ON s.shop_id = v_member.tenant_id
     AND s.kind_group = g.kind_group
     AND s.channel = c.channel
   ORDER BY 1, CASE c.channel WHEN 'in_app' THEN 1 WHEN 'farmer_app' THEN 2
                              WHEN 'whatsapp' THEN 3 ELSE 4 END;
END;
$$;

REVOKE ALL ON FUNCTION public.get_notification_delivery_settings() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_notification_delivery_settings() TO authenticated;

CREATE OR REPLACE FUNCTION public.save_notification_delivery_setting(
  p_kind_group text,
  p_channel    text,
  p_mode       text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_member public.memberships;
BEGIN
  v_member := public.delivery_membership();
  IF v_member.role::text NOT IN ('owner', 'admin', 'co_owner') THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: only the owner sets how updates are delivered';
  END IF;

  IF p_kind_group NOT IN ('customer_update', 'payment_reminder', 'invoice',
                          'farmer_message', 'visit_update') THEN
    RAISE EXCEPTION 'VALIDATION: that is not a kind of update this shop sends';
  END IF;
  IF p_channel NOT IN ('in_app', 'farmer_app', 'whatsapp', 'sms') THEN
    RAISE EXCEPTION 'VALIDATION: expected in_app, farmer_app, whatsapp or sms';
  END IF;
  IF p_mode NOT IN ('off', 'auto', 'manual') THEN
    RAISE EXCEPTION 'VALIDATION: expected off, auto or manual';
  END IF;

  INSERT INTO public.notification_delivery_settings AS s
    (shop_id, kind_group, channel, mode, updated_by, updated_at)
  VALUES (v_member.tenant_id, p_kind_group, p_channel, p_mode, v_member.user_id, now())
  ON CONFLICT (shop_id, kind_group, channel) DO UPDATE
    SET mode = EXCLUDED.mode,
        updated_by = EXCLUDED.updated_by,
        updated_at = now();

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.save_notification_delivery_setting(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_notification_delivery_setting(text, text, text) TO authenticated;

-- ── 9. The one generator ────────────────────────────────────────────────────────────────────
-- Server-only: the shop is passed in because the caller has already resolved it (a signed-in
-- member, or the trigger on the row that happened). Never granted to a client — the member-aware
-- wrapper below is the door.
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

  -- Generated once. The dedupe key is the caller's statement of "this is the same update", and it
  -- is enforced by an index as well, so a race cannot write a second notification.
  IF p_dedupe_key IS NOT NULL THEN
    SELECT n.id INTO v_notif FROM public.notifications n
     WHERE n.shop_id = p_shop_id AND n.dedupe_key = p_dedupe_key;
    IF v_notif IS NOT NULL THEN
      RETURN jsonb_build_object('duplicate', true, 'notification_id', v_notif);
    END IF;
  END IF;

  INSERT INTO public.notifications
    (kind, title, body, message, shop_id, entity_type, entity_id, dedupe_key, actor_name)
  VALUES
    (p_kind, v_title, v_body, v_body, p_shop_id, 'customer', p_customer_id, p_dedupe_key,
     v_customer.name)
  ON CONFLICT DO NOTHING
  RETURNING id INTO v_notif;

  IF v_notif IS NULL THEN
    -- The unique index won the race: the other caller's row is the update.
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

    -- The app channels need the person, not merely the row: a farmer app delivery has nowhere to go
    -- without a connected profile. WhatsApp and SMS only need the phone number, which every
    -- customer already carries, so they are NOT gated on the link.
    IF v_channel = 'in_app' THEN
      v_status := 'sent';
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
      -- WhatsApp and SMS are sent from the shop's own device (the composer the app opens); the
      -- row is the queue, and it is marked sent only when that actually happened.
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

/**
 * Generate one customer update and deliver it on the channels the shop chose.
 *
 * This is the single door the app calls. A screen that wants to tell a customer something calls
 * this once with a dedupe key; it does not send on each channel itself, and it does not need to
 * know which channels are on.
 */
CREATE OR REPLACE FUNCTION public.dispatch_customer_update(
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
DECLARE v_member public.memberships;
BEGIN
  v_member := public.delivery_membership();
  IF NOT public.has_effective_permission('customers.view', v_member.user_id) THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: missing permission customers.view';
  END IF;

  RETURN public.dispatch_customer_update_core(
    v_member.tenant_id, p_customer_id, p_kind, p_title, p_body,
    COALESCE(p_dedupe_key, gen_random_uuid()::text));
END;
$$;

REVOKE ALL ON FUNCTION public.dispatch_customer_update(uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dispatch_customer_update(uuid, text, text, text, text) TO authenticated;

-- ── 10. Approving and sending ───────────────────────────────────────────────────────────────
/**
 * Release one held delivery.
 *
 * The farmer app channel is delivered here (it is a database write the app already pulls). WhatsApp
 * and SMS come back `queued` with the text and number, because they leave from the shop's phone —
 * the screen opens the composer and then calls `mark_notification_delivery_sent`. A row is never
 * reported sent before that.
 */
CREATE OR REPLACE FUNCTION public.approve_notification_delivery(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
  v_row    public.notification_deliveries;
  v_status text;
  v_phone  text;
BEGIN
  v_member := public.delivery_membership();
  IF v_member.role::text NOT IN ('owner', 'admin', 'co_owner') THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: only the owner releases a held update';
  END IF;

  SELECT * INTO v_row FROM public.notification_deliveries d
   WHERE d.id = p_id AND d.shop_id = v_member.tenant_id;
  IF v_row.id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: that delivery is not part of this business';
  END IF;
  IF v_row.status <> 'pending' THEN
    RAISE EXCEPTION 'VALIDATION: that delivery is already %', v_row.status;
  END IF;

  IF v_row.channel = 'farmer_app' THEN
    IF v_row.farmer_id IS NULL THEN
      RAISE EXCEPTION 'VALIDATION: there is no connected farmer to deliver to';
    END IF;
    INSERT INTO public.farmer_notifications
      (shop_id, farmer_id, kind, title, body, payload)
    VALUES
      (v_row.shop_id, v_row.farmer_id,
       CASE v_row.kind
         WHEN 'payment_reminder' THEN 'payment_reminder'
         WHEN 'invoice' THEN 'invoice'
         ELSE 'customer_update' END,
       v_row.title, v_row.body,
       jsonb_build_object('customer_id', v_row.customer_id,
                          'notification_id', v_row.notification_id));
    v_status := 'sent';
  ELSE
    v_status := 'queued';
  END IF;

  UPDATE public.notification_deliveries d
     SET status = v_status, updated_at = now(),
         sent_at = CASE WHEN v_status = 'sent' THEN now() ELSE d.sent_at END,
         last_error = NULL
   WHERE d.id = p_id;

  SELECT COALESCE(f.phone, c.phone) INTO v_phone
    FROM public.notification_deliveries d
    LEFT JOIN public.marketplace_farmers f ON f.id = d.farmer_id
    LEFT JOIN public.customers c ON c.id = d.customer_id
   WHERE d.id = p_id;

  RETURN jsonb_build_object('status', v_status, 'phone', v_phone,
                            'title', v_row.title, 'body', v_row.body);
END;
$$;

REVOKE ALL ON FUNCTION public.approve_notification_delivery(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_notification_delivery(uuid) TO authenticated;

/** Record what actually happened on the shop's phone: sent, failed (with why) or dropped. */
CREATE OR REPLACE FUNCTION public.mark_notification_delivery(
  p_id     uuid,
  p_status text,
  p_error  text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_member public.memberships;
BEGIN
  v_member := public.delivery_membership();
  IF NOT public.has_effective_permission('notifications.view', v_member.user_id) THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: missing permission notifications.view';
  END IF;
  IF p_status NOT IN ('sent', 'failed', 'cancelled') THEN
    RAISE EXCEPTION 'VALIDATION: expected sent, failed or cancelled';
  END IF;

  UPDATE public.notification_deliveries d
     SET status = p_status,
         sent_at = CASE WHEN p_status = 'sent' THEN now() ELSE d.sent_at END,
         attempts = d.attempts + 1,
         last_error = CASE WHEN p_status = 'failed'
                           THEN left(COALESCE(NULLIF(btrim(p_error), ''), 'The send did not complete'), 300)
                           ELSE NULL END,
         updated_at = now()
   WHERE d.id = p_id AND d.shop_id = v_member.tenant_id;

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_notification_delivery(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_notification_delivery(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.list_notification_deliveries(p_limit integer DEFAULT 100)
RETURNS TABLE (
  id           uuid,
  channel      text,
  status       text,
  kind         text,
  kind_group   text,
  title        text,
  body         text,
  customer_id  uuid,
  customer_name text,
  farmer_id    uuid,
  phone        text,
  attempts     integer,
  last_error   text,
  created_at   timestamptz,
  sent_at      timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_member public.memberships;
BEGIN
  v_member := public.delivery_membership();
  IF NOT public.has_effective_permission('notifications.view', v_member.user_id) THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: missing permission notifications.view';
  END IF;

  RETURN QUERY
  -- Casts are not cosmetic: `customers.name`/`phone` are varchar(255) and the declared return
  -- type is text, and Postgres refuses a result whose column types differ even when every value
  -- would fit (the same 42804 that 0353 fixed on the officer list).
  SELECT d.id, d.channel, d.status, d.kind, d.kind_group, d.title, d.body,
         d.customer_id, c.name::text, d.farmer_id,
         COALESCE(f.phone, c.phone)::text,
         d.attempts, d.last_error, d.created_at, d.sent_at
    FROM public.notification_deliveries d
    LEFT JOIN public.customers c ON c.id = d.customer_id
    LEFT JOIN public.marketplace_farmers f ON f.id = d.farmer_id
   WHERE d.shop_id = v_member.tenant_id
   ORDER BY d.created_at DESC
   LIMIT GREATEST(LEAST(COALESCE(p_limit, 100), 300), 1);
END;
$$;

REVOKE ALL ON FUNCTION public.list_notification_deliveries(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_notification_deliveries(integer) TO authenticated;

-- ── 11. The pipeline is used, not merely available ─────────────────────────────────────────
-- A payment reminder written about a customer is a customer update. Generating it here, inside the
-- transaction that saved the reminder, is what makes the system automatic rather than a screen
-- somebody has to remember. The dedupe key is the reminder's own id: editing the reminder does not
-- re-announce it, and a retry of the same save announces nothing twice.
CREATE OR REPLACE FUNCTION public.payment_reminder_dispatches_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.kind IS DISTINCT FROM 'customer' OR NEW.customer_id IS NULL THEN
    RETURN NEW;
  END IF;

  PERFORM public.dispatch_customer_update_core(
    NEW.shop_id,
    NEW.customer_id,
    'payment_reminder',
    'Payment reminder: ' || NEW.title,
    COALESCE(
      NULLIF(btrim(COALESCE(NEW.notes, '')), ''),
      'Due ' || to_char(NEW.due_on, 'DD Mon YYYY')
    ),
    'payment_reminder:' || NEW.id::text
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS payment_reminder_dispatches ON public.payment_reminders;
CREATE TRIGGER payment_reminder_dispatches
  AFTER INSERT ON public.payment_reminders
  FOR EACH ROW EXECUTE FUNCTION public.payment_reminder_dispatches_update();

-- A bill handed to a customer is a customer update too. Written from the invoice that was just
-- issued, with the invoice's own id as the dedupe key, so re-saving the same bill announces
-- nothing new. `party_type`/`party_id` are the current shape (0320); `customer_id` is read first
-- so an older writer still produces the update.
CREATE OR REPLACE FUNCTION public.invoice_dispatches_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_customer uuid := COALESCE(NEW.customer_id, CASE WHEN NEW.party_type = 'customer' THEN NEW.party_id END);
BEGIN
  IF v_customer IS NULL THEN
    RETURN NEW;
  END IF;

  PERFORM public.dispatch_customer_update_core(
    NEW.shop_id,
    v_customer,
    'invoice',
    'Bill ' || NEW.invoice_number,
    'Rs ' || to_char(NEW.total, 'FM999999999990.00')
      || CASE WHEN NEW.due_date IS NOT NULL
              THEN ' · due ' || to_char(NEW.due_date, 'DD Mon YYYY') ELSE '' END,
    'invoice:' || NEW.id::text
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS invoice_dispatches ON public.invoices;
CREATE TRIGGER invoice_dispatches
  AFTER INSERT ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.invoice_dispatches_update();

-- ── 12. Prove the doors ─────────────────────────────────────────────────────────────────────
DO $proof$
BEGIN
  IF has_table_privilege('authenticated', 'public.customer_farmer_links', 'SELECT')
     OR has_table_privilege('anon', 'public.notification_deliveries', 'SELECT') THEN
    RAISE EXCEPTION 'the link and the delivery ledger must stay behind their RPCs';
  END IF;
  IF has_function_privilege('authenticated', 'public.dispatch_customer_update_core(uuid, uuid, text, text, text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'the shop-scoped generator must not be callable from a client';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.dispatch_customer_update(uuid, text, text, text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'the member-aware generator must be callable by a signed-in owner';
  END IF;
END;
$proof$;
