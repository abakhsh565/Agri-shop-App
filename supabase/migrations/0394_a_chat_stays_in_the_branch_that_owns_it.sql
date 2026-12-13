-- 0394 — a chat stays in the branch that owns it, on every path that touches it.
--
-- WHY. 0390 put `branch_id` on `farmer_messages` and on `marketplace_farmer_links`, and scoped the
-- four reads and sends the Messages screen uses. Three paths were left open, and each one let a
-- second branch see, change or delete the first branch's conversation:
--
--   • `send_farmer_attachment` inserted a message with NO branch at all, so a voice note or a
--     photo sent from Branch A was not owned by any branch. Every reader that folds "no branch"
--     into "visible" showed it in Branch B's thread.
--   • `delete_farmer_chat` deleted the whole shop's messages, visits and credit requests for a
--     farmer, so a co-owner working in one branch could erase another branch's conversation.
--   • `delete_farmer_message` removed any message of the shop by id.
--
-- It also closes the older `send_farmer_message(uuid, text, text)` overload. 0390 replaced it with
-- the four-argument version that stamps the branch; the three-argument one still existed and still
-- wrote a message with no branch, which is a second door to the same room.
--
-- `farmer_api_thread` is the farmer's own view. A link belongs to one branch, so the farmer reads
-- that branch's messages, requests and visits — not every row the shop ever wrote to that number.

-- ── 1. Every insert is stamped with its conversation's branch ────────────────────────────────
-- A trigger rather than a line in each RPC: there are four insert paths today and a fifth will be
-- written later. A message with no branch is invisible at best and visible to every branch at
-- worst, so the stamp cannot be optional. A farmer with no link yet (0348 lets a stranger say
-- hello) keeps NULL — there is no branch to own that message until a link exists.
CREATE OR REPLACE FUNCTION public.farmer_message_stamp_branch()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.branch_id IS NULL THEN
    SELECT l.branch_id INTO NEW.branch_id
      FROM public.marketplace_farmer_links l
     WHERE l.shop_id = NEW.shop_id AND l.farmer_id = NEW.farmer_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS farmer_message_stamp_branch ON public.farmer_messages;
CREATE TRIGGER farmer_message_stamp_branch
  BEFORE INSERT ON public.farmer_messages
  FOR EACH ROW EXECUTE FUNCTION public.farmer_message_stamp_branch();

-- The rows written by the attachment path before this file have no branch. Give them their
-- conversation's branch, so a history does not split in two when the shop upgrades.
UPDATE public.farmer_messages m
   SET branch_id = l.branch_id
  FROM public.marketplace_farmer_links l
 WHERE m.branch_id IS NULL
   AND l.shop_id = m.shop_id
   AND l.farmer_id = m.farmer_id;

-- ── 2. An attachment is a message, and it belongs to the branch that sent it ──────────────────
CREATE OR REPLACE FUNCTION public.send_farmer_attachment(
  p_farmer_id    uuid,
  p_kind         text,
  p_storage_path text,
  p_mime_type    text,
  p_size_bytes   integer,
  p_duration_ms  integer DEFAULT NULL,
  p_body         text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
  v_branch uuid := public.current_branch_id();
  v_kind   text := lower(btrim(coalesce(p_kind, '')));
  v_body   text := btrim(coalesce(p_body, ''));
  v_id     uuid;
  v_att    uuid;
  v_at     timestamptz;
BEGIN
  v_member := public.owner_membership_for_farmers();

  IF NOT EXISTS (SELECT 1 FROM public.marketplace_farmer_links l
                  WHERE l.shop_id = v_member.tenant_id
                    AND l.branch_id = v_branch
                    AND l.farmer_id = p_farmer_id) THEN
    RAISE EXCEPTION 'NOT_FOUND: that conversation belongs to another branch';
  END IF;
  IF v_kind NOT IN ('voice', 'image') THEN
    RAISE EXCEPTION 'VALIDATION: a file is voice or image';
  END IF;
  IF p_storage_path IS NULL OR position(v_member.tenant_id::text || '/' || p_farmer_id::text || '/' IN p_storage_path) <> 1 THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: that object is not in this conversation';
  END IF;
  IF p_size_bytes IS NULL OR p_size_bytes <= 0 OR p_size_bytes > 10485760 THEN
    RAISE EXCEPTION 'VALIDATION: a file is 1 byte to 10 MB';
  END IF;
  IF v_kind = 'voice' AND (p_duration_ms IS NULL OR p_duration_ms < 1 OR p_duration_ms > 600000) THEN
    RAISE EXCEPTION 'VALIDATION: a voice note needs a duration under 10 minutes';
  END IF;
  IF v_kind = 'image' AND p_duration_ms IS NOT NULL THEN
    RAISE EXCEPTION 'VALIDATION: an image has no duration';
  END IF;
  IF length(v_body) > 2000 THEN
    RAISE EXCEPTION 'VALIDATION: a message is at most 2000 characters';
  END IF;

  INSERT INTO public.farmer_messages
    (shop_id, branch_id, farmer_id, direction, channel, body, sent_by, delivered_to_app_at)
  VALUES (v_member.tenant_id, v_branch, p_farmer_id, 'owner', 'app', v_body, v_member.user_id, now())
  RETURNING id, created_at INTO v_id, v_at;

  INSERT INTO public.farmer_message_attachments
    (message_id, shop_id, farmer_id, kind, storage_path, mime_type, size_bytes, duration_ms)
  VALUES (v_id, v_member.tenant_id, p_farmer_id, v_kind, btrim(p_storage_path), p_mime_type, p_size_bytes, p_duration_ms)
  RETURNING id INTO v_att;

  RETURN jsonb_build_object(
    'id', v_id,
    'created_at', v_at,
    'direction', 'owner',
    'attachment', jsonb_build_object(
      'id', v_att, 'kind', v_kind, 'mime_type', p_mime_type,
      'size_bytes', p_size_bytes, 'duration_ms', p_duration_ms, 'storage_path', btrim(p_storage_path)
    )
  );
END;
$$;

COMMENT ON FUNCTION public.send_farmer_attachment(uuid, text, text, text, integer, integer, text) IS
  'Records one owner attachment in the working branch''s thread and stamps that branch. Refuses a farmer whose conversation belongs to another branch (0394).';

-- ── 3. Deleting a chat deletes THIS branch's side of it ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.delete_farmer_chat(p_farmer_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
  v_branch uuid := public.current_branch_id();
  v_name   text;
BEGIN
  v_member := public.owner_membership_for_farmers();
  -- AS TEXT. See the header: the enum does not carry every role this list names.
  IF v_member.role::text NOT IN ('owner', 'admin', 'co_owner') THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: only the owner can delete a conversation';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.marketplace_farmer_links l
     WHERE l.shop_id = v_member.tenant_id
       AND l.branch_id = v_branch
       AND l.farmer_id = p_farmer_id
  ) THEN
    RAISE EXCEPTION 'NOT_FOUND: that conversation belongs to another branch';
  END IF;

  SELECT f.name INTO v_name FROM public.marketplace_farmers f WHERE f.id = p_farmer_id;

  INSERT INTO public.audit_events (user_id, action, entity_type, entity_id, tenant_id, branch_id, details)
  VALUES (v_member.user_id, 'farmer_chat_deleted', 'marketplace_farmer', p_farmer_id,
          v_member.tenant_id, v_branch, jsonb_build_object('farmer_name', v_name));

  -- Deliveries carry no branch of their own (they are the farmer's rows, per person), so they go
  -- with the conversation the branch is deleting.
  DELETE FROM public.notification_deliveries
   WHERE shop_id = v_member.tenant_id AND farmer_id = p_farmer_id;

  DELETE FROM public.notifications
   WHERE shop_id = v_member.tenant_id
     AND branch_id = v_branch
     AND entity_type = 'marketplace_farmer'
     AND entity_id = p_farmer_id;

  DELETE FROM public.farmer_notifications
   WHERE shop_id = v_member.tenant_id AND farmer_id = p_farmer_id;

  -- Visit events cascade from their visit.
  DELETE FROM public.farmer_visit_requests
   WHERE shop_id = v_member.tenant_id AND branch_id = v_branch AND farmer_id = p_farmer_id;

  DELETE FROM public.farmer_credit_requests
   WHERE shop_id = v_member.tenant_id AND branch_id = v_branch AND farmer_id = p_farmer_id;

  -- Attachments cascade from their message.
  DELETE FROM public.farmer_messages
   WHERE shop_id = v_member.tenant_id AND branch_id = v_branch AND farmer_id = p_farmer_id;

  -- The two records are no longer one person in this shop. The customer record stays.
  UPDATE public.customer_farmer_links
     SET unlinked_at = now()
   WHERE shop_id = v_member.tenant_id
     AND farmer_id = p_farmer_id
     AND unlinked_at IS NULL;

  DELETE FROM public.marketplace_farmer_links
   WHERE shop_id = v_member.tenant_id
     AND branch_id = v_branch
     AND farmer_id = p_farmer_id;

  RETURN jsonb_build_object('farmer_id', p_farmer_id, 'deleted', true, 'branch_id', v_branch);
END;
$$;

COMMENT ON FUNCTION public.delete_farmer_chat(uuid) IS
  'Removes the working branch''s conversation with one farmer. Another branch''s messages, visits and requests are not touched and its conversation cannot be addressed (0394).';

-- ── 4. Removing one message stays inside the branch that holds it ────────────────────────────
CREATE OR REPLACE FUNCTION public.delete_farmer_message(p_message_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
  v_branch uuid := public.current_branch_id();
  v_id     uuid;
BEGIN
  IF p_message_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION: say which message to remove';
  END IF;

  v_member := public.owner_membership_for_farmers();

  IF v_member.role::text NOT IN ('owner', 'admin', 'co_owner') THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: only the owner can delete a message';
  END IF;

  DELETE FROM public.farmer_messages m
   WHERE m.id = p_message_id
     AND m.shop_id = v_member.tenant_id
     AND m.branch_id = v_branch
  RETURNING m.id INTO v_id;

  IF v_id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: that message belongs to another branch';
  END IF;

  RETURN jsonb_build_object('deleted', true, 'id', v_id);
END;
$$;

COMMENT ON FUNCTION public.delete_farmer_message(uuid) IS
  'Removes one message of the working branch only (0394).';

-- ── 5. The farmer reads the branch that owns his conversation, and no other ──────────────────
CREATE OR REPLACE FUNCTION public.farmer_api_thread(p_token text, p_shop_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_farmer   uuid := public.farmer_by_token(p_token);
  v_shop     uuid := public.farmer_shop_scope(v_farmer, p_shop_id);
  v_branch   uuid;
  v_shop_row public.shops;
BEGIN
  SELECT l.branch_id INTO v_branch
    FROM public.marketplace_farmer_links l
   WHERE l.shop_id = v_shop AND l.farmer_id = v_farmer;

  UPDATE public.marketplace_farmer_links l
     SET farmer_last_read_at = now()
   WHERE l.shop_id = v_shop AND l.farmer_id = v_farmer;

  SELECT * INTO v_shop_row FROM public.shops s WHERE s.id = v_shop;

  RETURN jsonb_build_object(
    'shop_id', v_shop,
    'shop_name', v_shop_row.name,
    'shop', public.farmer_shop_profile(v_shop_row),
    'realtime_topic', public.farmer_realtime_topic(v_farmer),
    'messages', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', m.id, 'direction', m.direction, 'channel', m.channel,
               'body', m.body, 'created_at', m.created_at) ORDER BY m.created_at)
        FROM (SELECT * FROM public.farmer_messages
               WHERE shop_id = v_shop AND farmer_id = v_farmer AND branch_id = v_branch
               ORDER BY created_at DESC LIMIT 200) m
    ), '[]'::jsonb),
    'requests', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', r.id, 'status', r.status,
               'requested_amount', r.requested_amount, 'requested_note', r.requested_note,
               'offer_lines', r.offer_lines, 'offer_total', r.offer_total,
               'offer_due_on', r.offer_due_on, 'offer_note', r.offer_note,
               'revision', r.revision, 'created_at', r.created_at) ORDER BY r.created_at DESC)
        FROM public.farmer_credit_requests r
       WHERE r.shop_id = v_shop AND r.branch_id = v_branch AND r.farmer_id = v_farmer
    ), '[]'::jsonb),
    'visits', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', v.id, 'status', v.status, 'purpose', v.purpose,
               'preferred_window', v.preferred_window,
               'assigned_name', (SELECT u.name FROM public.users u WHERE u.id = v.assigned_to),
               'scheduled_for', v.scheduled_for, 'owner_note', v.owner_note,
               'created_at', v.created_at) ORDER BY v.created_at DESC)
        FROM public.farmer_visit_requests v
       WHERE v.shop_id = v_shop AND v.branch_id = v_branch AND v.farmer_id = v_farmer
    ), '[]'::jsonb)
  );
END;
$$;

COMMENT ON FUNCTION public.farmer_api_thread(text, uuid) IS
  'The farmer''s thread with the ONE branch that owns his conversation: that branch''s messages, requests and visits only (0394).';

-- ── 6. The branchless send is retired ────────────────────────────────────────────────────────
-- 0390's four-argument version is what the app calls, and it stamps the branch. Keeping the old
-- three-argument signature was keeping a second way to write a message with no branch on it.
DROP FUNCTION IF EXISTS public.send_farmer_message(uuid, text, text);

-- ── 7. The apply checks itself ───────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
     WHERE tgrelid = 'public.farmer_messages'::regclass
       AND tgname = 'farmer_message_stamp_branch'
  ) THEN
    RAISE EXCEPTION '0394: the branch stamp trigger is missing — an insert could write an unowned message';
  END IF;

  IF to_regprocedure('public.send_farmer_message(uuid,text,text)') IS NOT NULL THEN
    RAISE EXCEPTION '0394: the branchless send_farmer_message overload still exists';
  END IF;

  IF position('branch_id = v_branch' IN pg_get_functiondef('public.farmer_api_thread(text,uuid)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION '0394: farmer_api_thread is not scoped to one branch';
  END IF;

  IF position('current_branch_id' IN pg_get_functiondef('public.delete_farmer_chat(uuid)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION '0394: delete_farmer_chat could delete another branch''s conversation';
  END IF;

  IF position('current_branch_id' IN pg_get_functiondef('public.delete_farmer_message(uuid)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION '0394: delete_farmer_message is not scoped to the working branch';
  END IF;
END $$;
