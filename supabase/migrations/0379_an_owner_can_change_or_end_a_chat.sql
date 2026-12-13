-- 0379 — an owner can change or end a chat, on every database.
--
-- WHAT WAS BROKEN (measured on the local stack, 2026-12-05).
--   `delete_farmer_chat`, `update_pending_farmer_request` and `delete_pending_farmer_request`
--   opened with:
--
--       IF v_member.role NOT IN ('owner', 'admin', 'co_owner') THEN
--
--   `memberships.role` is the enum `public.membership_role`, so PostgreSQL resolves each literal
--   in that list to the enum BEFORE evaluating the condition. On a database whose enum has no
--   `co_owner` label — this repository's own enum is `owner, admin, employee` — the statement
--   fails immediately with:
--
--       invalid input value for enum membership_role: "co_owner"
--
--   and the client only ever sees "the chat could not be deleted". The same failure made a
--   pending request impossible to edit or withdraw. It is not an authorization answer and not a
--   data problem: the function never reached its own guard.
--
-- WHY TEXT, NOT A NEW ENUM LABEL.
--   0329 already learned this lesson for the push fan-out: a hosted enum can be ahead of a
--   replay, and a cast of a literal the local database does not know turns every business write
--   into an error. Comparing `::text` is correct in both directions — an older database simply
--   never matches a label it does not have. Adding `co_owner` to the enum instead would change
--   the role model to fix a comparison, and the role model is not what was wrong.
--
-- WHAT ELSE CHANGES. Nothing. The bodies are 0377's, verbatim apart from the comparison. The
-- three functions are still shop-scoped, still refuse after the shop has answered, still keep
-- the customer row, and still write the audit event and the farmer's message + notification.
-- Forward-only: 0377 is already recorded and is not edited.

-- ── 1. End a conversation ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.delete_farmer_chat(p_farmer_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
  v_name   text;
BEGIN
  v_member := public.owner_membership_for_farmers();
  -- AS TEXT. See the header: the enum does not carry every role this list names.
  IF v_member.role::text NOT IN ('owner', 'admin', 'co_owner') THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: only the owner can delete a conversation';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.marketplace_farmer_links l
     WHERE l.shop_id = v_member.tenant_id AND l.farmer_id = p_farmer_id
  ) THEN
    RAISE EXCEPTION 'NOT_FOUND: that conversation is not part of this business';
  END IF;

  SELECT f.name INTO v_name FROM public.marketplace_farmers f WHERE f.id = p_farmer_id;

  INSERT INTO public.audit_events (user_id, action, entity_type, entity_id, tenant_id, details)
  VALUES (v_member.user_id, 'farmer_chat_deleted', 'marketplace_farmer', p_farmer_id,
          v_member.tenant_id, jsonb_build_object('farmer_name', v_name));

  DELETE FROM public.notification_deliveries
   WHERE shop_id = v_member.tenant_id AND farmer_id = p_farmer_id;

  DELETE FROM public.notifications
   WHERE shop_id = v_member.tenant_id
     AND entity_type = 'marketplace_farmer'
     AND entity_id = p_farmer_id;

  DELETE FROM public.farmer_notifications
   WHERE shop_id = v_member.tenant_id AND farmer_id = p_farmer_id;

  -- Visit events cascade from their visit.
  DELETE FROM public.farmer_visit_requests
   WHERE shop_id = v_member.tenant_id AND farmer_id = p_farmer_id;

  DELETE FROM public.farmer_credit_requests
   WHERE shop_id = v_member.tenant_id AND farmer_id = p_farmer_id;

  -- Attachments cascade from their message.
  DELETE FROM public.farmer_messages
   WHERE shop_id = v_member.tenant_id AND farmer_id = p_farmer_id;

  -- The two records are no longer one person in this shop. The customer record stays.
  UPDATE public.customer_farmer_links
     SET unlinked_at = now()
   WHERE shop_id = v_member.tenant_id
     AND farmer_id = p_farmer_id
     AND unlinked_at IS NULL;

  DELETE FROM public.marketplace_farmer_links
   WHERE shop_id = v_member.tenant_id AND farmer_id = p_farmer_id;

  RETURN jsonb_build_object('farmer_id', p_farmer_id, 'deleted', true);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_farmer_chat(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_farmer_chat(uuid) TO authenticated;

-- ── 2. Change a request before the shop answers ──────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.update_pending_farmer_request(
  p_kind    text,
  p_id      uuid,
  p_amount  numeric DEFAULT NULL,
  p_note    text DEFAULT NULL,
  p_purpose text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
  v_kind   text := lower(btrim(COALESCE(p_kind, '')));
  v_credit public.farmer_credit_requests;
  v_visit  public.farmer_visit_requests;
  v_farmer uuid;
BEGIN
  v_member := public.owner_membership_for_farmers();
  IF v_member.role::text NOT IN ('owner', 'admin', 'co_owner') THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: only the owner can change a request';
  END IF;

  IF v_kind = 'credit' THEN
    SELECT * INTO v_credit FROM public.farmer_credit_requests r
     WHERE r.id = p_id AND r.shop_id = v_member.tenant_id;
    IF v_credit.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND: that request is not part of this business'; END IF;
    IF v_credit.status <> 'submitted' THEN
      RAISE EXCEPTION 'VALIDATION: this request has already been answered';
    END IF;

    UPDATE public.farmer_credit_requests r
       SET requested_amount = COALESCE(p_amount, r.requested_amount),
           requested_note = COALESCE(NULLIF(btrim(COALESCE(p_note, '')), ''), r.requested_note),
           updated_at = now()
     WHERE r.id = p_id
     RETURNING * INTO v_credit;

    v_farmer := v_credit.farmer_id;
    INSERT INTO public.farmer_messages (shop_id, farmer_id, direction, channel, body, sent_by)
    VALUES (v_credit.shop_id, v_farmer, 'owner', 'app', 'Your product request was updated.', v_member.user_id);
    INSERT INTO public.farmer_notifications (shop_id, farmer_id, kind, title, body, payload)
    VALUES (v_credit.shop_id, v_farmer, 'request_updated', 'Request updated',
            'The shop updated your product request.', jsonb_build_object('request_id', p_id));
    INSERT INTO public.audit_events (user_id, action, entity_type, entity_id, tenant_id, details)
    VALUES (v_member.user_id, 'farmer_request_updated', 'farmer_credit_request', p_id,
            v_member.tenant_id, jsonb_build_object('amount', v_credit.requested_amount));

    RETURN jsonb_build_object('id', v_credit.id, 'status', v_credit.status, 'amount', v_credit.requested_amount);
  ELSIF v_kind = 'visit' THEN
    SELECT * INTO v_visit FROM public.farmer_visit_requests r
     WHERE r.id = p_id AND r.shop_id = v_member.tenant_id;
    IF v_visit.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND: that visit is not part of this business'; END IF;
    IF v_visit.status <> 'requested' THEN
      RAISE EXCEPTION 'VALIDATION: this visit has already been answered';
    END IF;

    UPDATE public.farmer_visit_requests r
       SET purpose = COALESCE(NULLIF(btrim(COALESCE(p_purpose, '')), ''), r.purpose),
           owner_note = COALESCE(NULLIF(btrim(COALESCE(p_note, '')), ''), r.owner_note),
           updated_at = now()
     WHERE r.id = p_id
     RETURNING * INTO v_visit;

    v_farmer := v_visit.farmer_id;
    INSERT INTO public.farmer_messages (shop_id, farmer_id, direction, channel, body, sent_by)
    VALUES (v_visit.shop_id, v_farmer, 'owner', 'app', 'Your visit request was updated.', v_member.user_id);
    INSERT INTO public.farmer_notifications (shop_id, farmer_id, kind, title, body, payload)
    VALUES (v_visit.shop_id, v_farmer, 'visit_updated', 'Visit request updated',
            'The shop updated your visit request.', jsonb_build_object('visit_id', p_id));
    INSERT INTO public.audit_events (user_id, action, entity_type, entity_id, tenant_id, details)
    VALUES (v_member.user_id, 'farmer_visit_request_updated', 'farmer_visit_request', p_id,
            v_member.tenant_id, jsonb_build_object('purpose', v_visit.purpose));

    RETURN jsonb_build_object('id', v_visit.id, 'status', v_visit.status, 'purpose', v_visit.purpose);
  END IF;

  RAISE EXCEPTION 'VALIDATION: expected credit or visit';
END;
$$;

REVOKE ALL ON FUNCTION public.update_pending_farmer_request(text, uuid, numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_pending_farmer_request(text, uuid, numeric, text, text) TO authenticated;

-- ── 3. Withdraw a request before the shop answers ────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.delete_pending_farmer_request(p_kind text, p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
  v_kind   text := lower(btrim(COALESCE(p_kind, '')));
  v_credit public.farmer_credit_requests;
  v_visit  public.farmer_visit_requests;
  v_farmer uuid;
BEGIN
  v_member := public.owner_membership_for_farmers();
  IF v_member.role::text NOT IN ('owner', 'admin', 'co_owner') THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: only the owner can delete a request';
  END IF;

  IF v_kind = 'credit' THEN
    SELECT * INTO v_credit FROM public.farmer_credit_requests r
     WHERE r.id = p_id AND r.shop_id = v_member.tenant_id;
    IF v_credit.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND: that request is not part of this business'; END IF;
    IF v_credit.status <> 'submitted' THEN
      RAISE EXCEPTION 'VALIDATION: this request has already been answered';
    END IF;

    DELETE FROM public.farmer_credit_requests WHERE id = p_id;
    v_farmer := v_credit.farmer_id;
    INSERT INTO public.farmer_messages (shop_id, farmer_id, direction, channel, body, sent_by)
    VALUES (v_credit.shop_id, v_farmer, 'owner', 'app', 'Your product request was withdrawn by the shop.', v_member.user_id);
    INSERT INTO public.farmer_notifications (shop_id, farmer_id, kind, title, body, payload)
    VALUES (v_credit.shop_id, v_farmer, 'request_withdrawn', 'Request withdrawn',
            'The shop withdrew your product request.', '{}'::jsonb);
    INSERT INTO public.audit_events (user_id, action, entity_type, entity_id, tenant_id, details)
    VALUES (v_member.user_id, 'farmer_request_deleted', 'farmer_credit_request', p_id,
            v_member.tenant_id, '{}'::jsonb);
    RETURN jsonb_build_object('id', p_id, 'kind', 'credit', 'deleted', true);
  ELSIF v_kind = 'visit' THEN
    SELECT * INTO v_visit FROM public.farmer_visit_requests r
     WHERE r.id = p_id AND r.shop_id = v_member.tenant_id;
    IF v_visit.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND: that visit is not part of this business'; END IF;
    IF v_visit.status <> 'requested' THEN
      RAISE EXCEPTION 'VALIDATION: this visit has already been answered';
    END IF;

    DELETE FROM public.farmer_visit_requests WHERE id = p_id;
    v_farmer := v_visit.farmer_id;
    INSERT INTO public.farmer_messages (shop_id, farmer_id, direction, channel, body, sent_by)
    VALUES (v_visit.shop_id, v_farmer, 'owner', 'app', 'Your visit request was withdrawn by the shop.', v_member.user_id);
    INSERT INTO public.farmer_notifications (shop_id, farmer_id, kind, title, body, payload)
    VALUES (v_visit.shop_id, v_farmer, 'visit_withdrawn', 'Visit request withdrawn',
            'The shop withdrew your visit request.', '{}'::jsonb);
    INSERT INTO public.audit_events (user_id, action, entity_type, entity_id, tenant_id, details)
    VALUES (v_member.user_id, 'farmer_visit_request_deleted', 'farmer_visit_request', p_id,
            v_member.tenant_id, '{}'::jsonb);
    RETURN jsonb_build_object('id', p_id, 'kind', 'visit', 'deleted', true);
  END IF;

  RAISE EXCEPTION 'VALIDATION: expected credit or visit';
END;
$$;

REVOKE ALL ON FUNCTION public.delete_pending_farmer_request(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_pending_farmer_request(text, uuid) TO authenticated;

-- ── 4. Prove the comparison, not only the definition ─────────────────────────────────────────
-- A replay that kept the old body would still answer this migration's name. Reading the three
-- function bodies back is the only way to know the cast is gone from every one of them.
DO $proof$
DECLARE
  v_bad integer;
BEGIN
  SELECT count(*) INTO v_bad
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname IN ('delete_farmer_chat', 'update_pending_farmer_request', 'delete_pending_farmer_request')
     AND p.prosrc LIKE '%role NOT IN (%''co_owner''%';

  IF v_bad <> 0 THEN
    RAISE EXCEPTION '0379: % function(s) still compare the enum against ''co_owner'' directly', v_bad;
  END IF;
END;
$proof$;

NOTIFY pgrst, 'reload schema';
