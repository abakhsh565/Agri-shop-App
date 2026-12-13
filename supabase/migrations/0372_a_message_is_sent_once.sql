-- 0372_a_message_is_sent_once.sql
--
-- WHY THIS FILE EXISTS. A phone on a rural connection retries. The dealer app already retried, and
-- the farmer app retries whatever it could not confirm — and every retry used to insert a second
-- row, so the same sentence appeared twice in the conversation and rang the other phone twice.
-- A message is now identified by the sender's own `client_id`, and the server answers the first
-- row instead of writing a second one.
--
-- WHAT CHANGES.
--   1. `farmer_messages.client_id` (nullable, so history and the old callers keep working) with a
--      partial unique index over (shop_id, farmer_id, direction, client_id).
--   2. `send_farmer_message` and `farmer_api_send_message` accept `p_client_id` and return
--      `duplicate: true` with the existing row when that key has been seen.
--   3. A catch-up index on (shop_id, farmer_id, created_at) so a reconnecting client can read what
--      it missed in one cheap query.
--
-- WHAT DOES NOT CHANGE. No message body, direction, channel, grant to a role, or policy. The old
-- 3-argument signatures are DROPPED rather than overloaded: two callable functions with the same
-- name and overlapping defaults is how PostgREST starts answering PGRST203 instead of a message.
-- The replacement accepts exactly the old calls (the new argument has a default) plus the new one.

-- ── 1. The key a retry is recognised by ────────────────────────────────────────────────────────

ALTER TABLE public.farmer_messages
  ADD COLUMN IF NOT EXISTS client_id uuid;

COMMENT ON COLUMN public.farmer_messages.client_id IS
  'The sender''s own id for one message. A retry carries the same value, so the unique index below turns it into the same row instead of a second one. Null on history and on callers that do not send one.';

CREATE UNIQUE INDEX IF NOT EXISTS farmer_messages_client_id_key
  ON public.farmer_messages (shop_id, farmer_id, direction, client_id)
  WHERE client_id IS NOT NULL;

-- The catch-up read: "everything in this conversation after the last message I have".
CREATE INDEX IF NOT EXISTS farmer_messages_catch_up_idx
  ON public.farmer_messages (shop_id, farmer_id, created_at);

-- ── 2. The owner's send is replay-safe ─────────────────────────────────────────────────────────

DROP FUNCTION IF EXISTS public.send_farmer_message(uuid, text, text);

CREATE OR REPLACE FUNCTION public.send_farmer_message(
  p_farmer_id  uuid,
  p_body       text,
  p_via        text DEFAULT 'app',
  p_client_id  uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member    public.memberships;
  v_via       text := COALESCE(NULLIF(btrim(COALESCE(p_via, '')), ''), 'app');
  v_app_ready boolean;
  v_id        uuid;
  v_existing  public.farmer_messages;
BEGIN
  v_member := public.owner_membership_for_farmers();

  IF p_body IS NULL OR length(btrim(p_body)) = 0 THEN
    RAISE EXCEPTION 'VALIDATION: a message needs something in it';
  END IF;
  IF length(btrim(p_body)) > 2000 THEN
    RAISE EXCEPTION 'VALIDATION: a message is at most 2000 characters';
  END IF;
  IF v_via NOT IN ('app', 'whatsapp') THEN
    RAISE EXCEPTION 'VALIDATION: expected app or whatsapp';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.marketplace_farmer_links l
                  WHERE l.shop_id = v_member.tenant_id AND l.farmer_id = p_farmer_id) THEN
    RAISE EXCEPTION 'NOT_FOUND: that farmer is not linked to this shop';
  END IF;

  v_app_ready := EXISTS (SELECT 1 FROM public.marketplace_farmer_tokens t
                          WHERE t.farmer_id = p_farmer_id AND t.revoked_at IS NULL);

  IF v_via = 'app' AND NOT v_app_ready THEN
    RAISE EXCEPTION 'VALIDATION: this farmer has not opened the farmer app — send on WhatsApp instead';
  END IF;

  -- A retry is the same message, not a new one. Answered before the insert so a duplicate can
  -- never queue a second push or move the thread's unread count twice.
  IF p_client_id IS NOT NULL THEN
    SELECT * INTO v_existing
      FROM public.farmer_messages m
     WHERE m.shop_id = v_member.tenant_id
       AND m.farmer_id = p_farmer_id
       AND m.direction = 'owner'
       AND m.client_id = p_client_id;
    IF FOUND THEN
      RETURN jsonb_build_object(
        'id', v_existing.id,
        'delivered_to_app', v_existing.delivered_to_app_at IS NOT NULL,
        'channel', v_existing.channel,
        'duplicate', true
      );
    END IF;
  END IF;

  INSERT INTO public.farmer_messages (
    shop_id, farmer_id, direction, channel, body, sent_by, delivered_to_app_at, client_id
  ) VALUES (
    v_member.tenant_id, p_farmer_id, 'owner', v_via, btrim(p_body), v_member.user_id,
    CASE WHEN v_app_ready THEN now() ELSE NULL END, p_client_id
  )
  ON CONFLICT (shop_id, farmer_id, direction, client_id) WHERE client_id IS NOT NULL DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    -- The unique index saw the retry first (two devices, same key). Answer that row.
    SELECT * INTO v_existing
      FROM public.farmer_messages m
     WHERE m.shop_id = v_member.tenant_id
       AND m.farmer_id = p_farmer_id
       AND m.direction = 'owner'
       AND m.client_id = p_client_id;
    RETURN jsonb_build_object(
      'id', v_existing.id,
      'delivered_to_app', v_existing.delivered_to_app_at IS NOT NULL,
      'channel', v_existing.channel,
      'duplicate', true
    );
  END IF;

  RETURN jsonb_build_object(
    'id', v_id,
    'delivered_to_app', v_app_ready,
    'channel', v_via,
    'duplicate', false
  );
END;
$$;

COMMENT ON FUNCTION public.send_farmer_message(uuid, text, text, uuid) IS
  'Records one owner message in the thread. whatsapp is the manual send the owner already does (and is mirrored into the farmer app when a token exists); app is refused without a token. A repeated p_client_id answers the first row instead of writing a second one.';

REVOKE ALL ON FUNCTION public.send_farmer_message(uuid, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_farmer_message(uuid, text, text, uuid) TO authenticated;

-- ── 3. The farmer's send is replay-safe too ────────────────────────────────────────────────────

DROP FUNCTION IF EXISTS public.farmer_api_send_message(text, text, uuid);

CREATE OR REPLACE FUNCTION public.farmer_api_send_message(
  p_token      text,
  p_body       text,
  p_shop_id    uuid DEFAULT NULL,
  p_client_id  uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_farmer   uuid := public.farmer_by_token(p_token);
  v_shop     uuid := public.farmer_shop_scope(v_farmer, p_shop_id);
  v_id       uuid;
  v_existing public.farmer_messages;
BEGIN
  IF p_body IS NULL OR length(btrim(p_body)) = 0 OR length(btrim(p_body)) > 2000 THEN
    RAISE EXCEPTION 'VALIDATION: a message needs 1 to 2000 characters';
  END IF;

  IF p_client_id IS NOT NULL THEN
    SELECT * INTO v_existing
      FROM public.farmer_messages m
     WHERE m.shop_id = v_shop
       AND m.farmer_id = v_farmer
       AND m.direction = 'farmer'
       AND m.client_id = p_client_id;
    IF FOUND THEN
      RETURN jsonb_build_object('id', v_existing.id, 'duplicate', true);
    END IF;
  END IF;

  INSERT INTO public.farmer_messages (shop_id, farmer_id, direction, channel, body,
                                      delivered_to_app_at, client_id)
  VALUES (v_shop, v_farmer, 'farmer', 'app', btrim(p_body), now(), p_client_id)
  ON CONFLICT (shop_id, farmer_id, direction, client_id) WHERE client_id IS NOT NULL DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    SELECT * INTO v_existing
      FROM public.farmer_messages m
     WHERE m.shop_id = v_shop
       AND m.farmer_id = v_farmer
       AND m.direction = 'farmer'
       AND m.client_id = p_client_id;
    RETURN jsonb_build_object('id', v_existing.id, 'duplicate', true);
  END IF;

  RETURN jsonb_build_object('id', v_id, 'duplicate', false);
END;
$$;

COMMENT ON FUNCTION public.farmer_api_send_message(text, text, uuid, uuid) IS
  'Writes one farmer message and lets 0339 broadcast it to the shop in the same transaction. A repeated p_client_id answers the first row instead of writing a second one.';

REVOKE ALL ON FUNCTION public.farmer_api_send_message(text, text, uuid, uuid) FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.farmer_api_send_message(text, text, uuid, uuid) TO anon;

-- ── 4. Prove it, in the apply ──────────────────────────────────────────────────────────────────
-- The index is what makes the promise true, so the migration refuses to finish without it.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
     WHERE schemaname = 'public'
       AND tablename = 'farmer_messages'
       AND indexname = 'farmer_messages_client_id_key'
  ) THEN
    RAISE EXCEPTION '0372: farmer_messages_client_id_key was not created — a retried send would duplicate';
  END IF;
  IF has_function_privilege('anon', 'public.farmer_api_send_message(text,text,uuid,uuid)', 'EXECUTE') IS NOT TRUE THEN
    RAISE EXCEPTION '0372: the farmer app can no longer send — the anon grant is missing';
  END IF;
  IF has_function_privilege('anon', 'public.send_farmer_message(uuid,text,text,uuid)', 'EXECUTE') IS TRUE THEN
    RAISE EXCEPTION '0372: anon can call the owner sender';
  END IF;
END $$;
