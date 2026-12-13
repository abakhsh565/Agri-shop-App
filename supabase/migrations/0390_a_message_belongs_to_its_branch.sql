-- 0390 — A message belongs to the branch that answered it, and only that branch reads it.
--
-- WHY. Messages were scoped to the shop (`farmer_messages.shop_id`), so a dealer with two
-- branches had one inbox: both branches read the same farmers, both counted the same unread
-- messages, and a reply sent from one branch appeared as if the other had said it. 0338's heading
-- promised a branch; the table never got the column. This file adds it, stamps every row, and
-- scopes the three reads and the two sends to `current_branch_id()` — the branch the session is
-- actually working in.
--
-- THE BACKFILL IS A BEST GUESS AND IT IS WRITTEN DOWN. An existing conversation is put in the
-- branch of its newest credit request or visit; if the farmer has neither, in the shop's default
-- branch. No message is deleted. A conversation whose branch cannot be resolved is left for the
-- branch that opens it to claim on its next send.

-- ── 1. The column, on both sides of the conversation ─────────────────────────────────────────
ALTER TABLE public.marketplace_farmer_links
  ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES public.branches(id) ON DELETE RESTRICT;

ALTER TABLE public.farmer_messages
  ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES public.branches(id) ON DELETE RESTRICT;

UPDATE public.marketplace_farmer_links l
   SET branch_id = COALESCE(
         l.branch_id,
         (SELECT r.branch_id FROM public.farmer_credit_requests r
           WHERE r.shop_id = l.shop_id AND r.farmer_id = l.farmer_id
           ORDER BY r.created_at DESC LIMIT 1),
         (SELECT v.branch_id FROM public.farmer_visit_requests v
           WHERE v.shop_id = l.shop_id AND v.farmer_id = l.farmer_id
           ORDER BY v.created_at DESC LIMIT 1),
         (SELECT b.id FROM public.branches b
           WHERE b.tenant_id = l.shop_id
           ORDER BY b.is_default DESC, b.created_at LIMIT 1))
 WHERE l.branch_id IS NULL;

UPDATE public.farmer_messages m
   SET branch_id = l.branch_id
  FROM public.marketplace_farmer_links l
 WHERE m.branch_id IS NULL
   AND l.shop_id = m.shop_id
   AND l.farmer_id = m.farmer_id;

CREATE INDEX IF NOT EXISTS farmer_messages_branch_idx
  ON public.farmer_messages (shop_id, branch_id, farmer_id, created_at);

CREATE INDEX IF NOT EXISTS marketplace_farmer_links_branch_idx
  ON public.marketplace_farmer_links (shop_id, branch_id);

-- ── 2. The list: this branch's conversations ─────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.list_farmer_threads(p_search text DEFAULT NULL)
RETURNS TABLE (
  farmer_id       uuid,
  name            text,
  phone           text,
  village         text,
  app_ready       boolean,
  last_message    text,
  last_message_at timestamptz,
  unread_count    integer,
  open_requests   integer,
  open_visits     integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
  v_branch uuid := public.current_branch_id();
  v_q      text := NULLIF(btrim(COALESCE(p_search, '')), '');
  v_key    text;
BEGIN
  v_member := public.owner_membership_for_farmers();
  v_key := CASE WHEN v_q IS NULL THEN NULL ELSE public.farmer_phone_key(v_q) END;

  RETURN QUERY
  SELECT
    f.id,
    f.name,
    f.phone,
    f.village,
    EXISTS (SELECT 1 FROM public.marketplace_farmer_tokens t
             WHERE t.farmer_id = f.id AND t.revoked_at IS NULL) AS app_ready,
    (SELECT m.body FROM public.farmer_messages m
      WHERE m.shop_id = v_member.tenant_id AND m.branch_id = v_branch AND m.farmer_id = f.id
      ORDER BY m.created_at DESC LIMIT 1) AS last_message,
    (SELECT m.created_at FROM public.farmer_messages m
      WHERE m.shop_id = v_member.tenant_id AND m.branch_id = v_branch AND m.farmer_id = f.id
      ORDER BY m.created_at DESC LIMIT 1) AS last_message_at,
    (SELECT count(*)::integer FROM public.farmer_messages m
      WHERE m.shop_id = v_member.tenant_id AND m.branch_id = v_branch AND m.farmer_id = f.id
        AND m.direction = 'farmer'
        AND m.created_at > COALESCE(l.owner_last_read_at, TIMESTAMPTZ '1970-01-01')) AS unread_count,
    (SELECT count(*)::integer FROM public.farmer_credit_requests r
      WHERE r.shop_id = v_member.tenant_id AND r.branch_id = v_branch AND r.farmer_id = f.id
        AND r.status IN ('submitted', 'offer_sent')) AS open_requests,
    (SELECT count(*)::integer FROM public.farmer_visit_requests v
      WHERE v.shop_id = v_member.tenant_id AND v.branch_id = v_branch AND v.farmer_id = f.id
        AND v.status IN ('requested', 'scheduled', 'in_progress')) AS open_visits
  FROM public.marketplace_farmer_links l
  JOIN public.marketplace_farmers f ON f.id = l.farmer_id
  WHERE l.shop_id = v_member.tenant_id
    AND l.branch_id = v_branch
    AND (
      v_q IS NULL
      OR f.name ILIKE '%' || v_q || '%'
      OR f.village ILIKE '%' || v_q || '%'
      OR (v_key IS NOT NULL AND f.phone_key = v_key)
      OR f.phone ILIKE '%' || v_q || '%'
    )
  ORDER BY COALESCE(
    (SELECT m.created_at FROM public.farmer_messages m
      WHERE m.shop_id = v_member.tenant_id AND m.branch_id = v_branch AND m.farmer_id = f.id
      ORDER BY m.created_at DESC LIMIT 1),
    l.created_at
  ) DESC;
END;
$$;

COMMENT ON FUNCTION public.list_farmer_threads(text) IS
  'The working branch''s Messages tab: only the farmers whose conversation belongs to `current_branch_id()`, each with the counts read for that branch (0390).';

-- ── 3. The thread: one branch's side of it ───────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_farmer_thread(p_farmer_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
  v_branch uuid := public.current_branch_id();
  v_farmer public.marketplace_farmers;
  v_link   public.marketplace_farmer_links;
BEGIN
  v_member := public.owner_membership_for_farmers();

  SELECT * INTO v_link
    FROM public.marketplace_farmer_links l
   WHERE l.shop_id = v_member.tenant_id
     AND l.farmer_id = p_farmer_id
     AND l.branch_id = v_branch;
  IF v_link.farmer_id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: that farmer is not linked to this branch';
  END IF;

  SELECT * INTO v_farmer FROM public.marketplace_farmers f WHERE f.id = p_farmer_id;
  IF v_farmer.id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: that farmer is not linked to this shop';
  END IF;

  RETURN jsonb_build_object(
    -- The branch this conversation is, so a two-branch dealer can tell which side answered.
    'branch', jsonb_build_object('id', v_branch),
    'farmer', jsonb_build_object(
      'id', v_farmer.id,
      'name', v_farmer.name,
      'phone', v_farmer.phone,
      'village', v_farmer.village,
      'latitude', v_farmer.latitude,
      'longitude', v_farmer.longitude,
      'credit_score', v_farmer.credit_score,
      'app_ready', EXISTS (SELECT 1 FROM public.marketplace_farmer_tokens t
                            WHERE t.farmer_id = v_farmer.id AND t.revoked_at IS NULL),
      'whatsapp_opted_in', v_link.whatsapp_opted_in,
      'since', v_link.created_at
    ),
    'messages', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', m.id, 'direction', m.direction, 'channel', m.channel,
               'body', m.body, 'delivered_to_app_at', m.delivered_to_app_at,
               'created_at', m.created_at
             ) ORDER BY m.created_at)
        FROM (SELECT * FROM public.farmer_messages
               WHERE shop_id = v_member.tenant_id AND branch_id = v_branch
                 AND farmer_id = p_farmer_id
               ORDER BY created_at DESC LIMIT 200) m
    ), '[]'::jsonb),
    'requests', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', r.id, 'status', r.status, 'requested_amount', r.requested_amount,
               'requested_note', r.requested_note, 'request_lines', r.request_lines,
               'payment_type', r.payment_type, 'pay_now', r.pay_now,
               'delivery_option', r.delivery_option,
               'offer_lines', r.offer_lines,
               'offer_total', r.offer_total, 'offer_due_on', r.offer_due_on,
               'offer_note', r.offer_note, 'revision', r.revision,
               'created_at', r.created_at, 'decided_at', r.decided_at
             ) ORDER BY r.created_at DESC)
        FROM public.farmer_credit_requests r
       WHERE r.shop_id = v_member.tenant_id AND r.branch_id = v_branch
         AND r.farmer_id = p_farmer_id
    ), '[]'::jsonb),
    'visits', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', v.id, 'status', v.status, 'purpose', v.purpose,
               'preferred_window', v.preferred_window,
               'assigned_to', v.assigned_to,
               'assigned_name', (SELECT u.name FROM public.users u WHERE u.id = v.assigned_to),
               'scheduled_for', v.scheduled_for, 'owner_note', v.owner_note,
               'created_at', v.created_at,
               'timeline', COALESCE((
                 SELECT jsonb_agg(jsonb_build_object(
                          'status', e.status, 'actor', e.actor, 'note', e.note,
                          'created_at', e.created_at) ORDER BY e.created_at)
                   FROM public.farmer_visit_events e WHERE e.visit_id = v.id
               ), '[]'::jsonb)
             ) ORDER BY v.created_at DESC)
        FROM public.farmer_visit_requests v
       WHERE v.shop_id = v_member.tenant_id AND v.branch_id = v_branch
         AND v.farmer_id = p_farmer_id
    ), '[]'::jsonb)
  );
END;
$$;

COMMENT ON FUNCTION public.get_farmer_thread(uuid) IS
  'One branch''s whole conversation with one farmer: the messages, credit asks and visits of `current_branch_id()` only. A branch cannot open, read or answer another branch''s thread (0390).';

-- ── 4. The owner's send is stamped with the branch that sent it ──────────────────────────────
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
  v_branch    uuid := public.current_branch_id();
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
                  WHERE l.shop_id = v_member.tenant_id
                    AND l.branch_id = v_branch
                    AND l.farmer_id = p_farmer_id) THEN
    RAISE EXCEPTION 'NOT_FOUND: that farmer is not linked to this branch';
  END IF;

  v_app_ready := EXISTS (SELECT 1 FROM public.marketplace_farmer_tokens t
                          WHERE t.farmer_id = p_farmer_id AND t.revoked_at IS NULL);

  IF v_via = 'app' AND NOT v_app_ready THEN
    RAISE EXCEPTION 'VALIDATION: this farmer has not opened the farmer app — send on WhatsApp instead';
  END IF;

  IF p_client_id IS NOT NULL THEN
    SELECT * INTO v_existing
      FROM public.farmer_messages m
     WHERE m.shop_id = v_member.tenant_id
       AND m.branch_id = v_branch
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
    shop_id, branch_id, farmer_id, direction, channel, body, sent_by,
    delivered_to_app_at, client_id
  ) VALUES (
    v_member.tenant_id, v_branch, p_farmer_id, 'owner', v_via, btrim(p_body),
    v_member.user_id,
    CASE WHEN v_app_ready THEN now() ELSE NULL END, p_client_id
  )
  ON CONFLICT (shop_id, farmer_id, direction, client_id) WHERE client_id IS NOT NULL DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    SELECT * INTO v_existing
      FROM public.farmer_messages m
     WHERE m.shop_id = v_member.tenant_id
       AND m.branch_id = v_branch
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
  'Records one owner message in the working branch''s thread and stamps that branch. Refuses a farmer whose conversation belongs to another branch. A repeated p_client_id answers the first row (0390).';

-- ── 5. The farmer's send arrives in the branch that owns the link ────────────────────────────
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
  v_farmer  uuid := public.farmer_by_token(p_token);
  v_shop    uuid := public.farmer_shop_scope(v_farmer, p_shop_id);
  v_branch  uuid;
  v_id      uuid;
  v_existing public.farmer_messages;
BEGIN
  IF p_body IS NULL OR length(btrim(p_body)) = 0 OR length(btrim(p_body)) > 2000 THEN
    RAISE EXCEPTION 'VALIDATION: a message needs 1 to 2000 characters';
  END IF;

  SELECT l.branch_id INTO v_branch
    FROM public.marketplace_farmer_links l
   WHERE l.shop_id = v_shop AND l.farmer_id = v_farmer;
  IF v_branch IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: this conversation has no branch yet';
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

  INSERT INTO public.farmer_messages (shop_id, branch_id, farmer_id, direction, channel, body,
                                      delivered_to_app_at, client_id)
  VALUES (v_shop, v_branch, v_farmer, 'farmer', 'app', btrim(p_body), now(), p_client_id)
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

REVOKE ALL ON FUNCTION public.farmer_api_send_message(text, text, uuid, uuid) FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.farmer_api_send_message(text, text, uuid, uuid) TO anon;

-- ── 6. The apply checks itself ───────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'farmer_messages'
                    AND column_name = 'branch_id') THEN
    RAISE EXCEPTION '0390: farmer_messages.branch_id is missing — messages would be unscoped';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes
                  WHERE schemaname = 'public' AND indexname = 'farmer_messages_branch_idx') THEN
    RAISE EXCEPTION '0390: the branch index was not created';
  END IF;
END $$;
