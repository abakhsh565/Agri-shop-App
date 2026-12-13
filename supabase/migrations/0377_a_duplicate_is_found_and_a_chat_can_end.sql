-- 0377 — a duplicate customer is found, and a chat can be closed without touching the books
--
-- WHY THIS FILE EXISTS.
--   · The customer form could fail on a number that already existed, including a row archived in
--     this shop. `create_customer` now normalises the number, serialises concurrent creates for the
--     same number, returns the existing customer (restoring an archived one) and never surfaces a
--     raw unique-constraint error.
--   · Deleting a conversation is not deleting the customer. This adds one owner-only call that
--     clears the shop's side of one farmer thread and removes the link that puts the person in the
--     Messages list. The customer row, its sales and its payments are untouched.
--   · A request can be withdrawn or corrected only before the shop acts on it. The status check is
--     in the database, so a screen that hides the buttons cannot bypass it.
--
-- ROLLOUT. Additive functions plus one index replacement. No table, column or row is removed.

-- ── 1. A customer identity belongs to one branch ────────────────────────────────────────────
-- The old index was global on `phone`, so the same number could exist only once in the whole
-- database. A customer is a branch's customer now: the same number can be X in Branch A and Y in
-- Branch B, with two independent records and two independent ledgers. The branch is stamped on
-- the row itself, so uniqueness has a column to stand on rather than a join.
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES public.branches(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS customers_branch_idx ON public.customers (branch_id);

-- Every insert path — the app's RPC, a farmer becoming a customer, a service call — gets a
-- branch before the row is written. The column is the identity; the join table stays the read
-- boundary that existing policies already use.
CREATE OR REPLACE FUNCTION public.set_customer_branch_on_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.branch_id IS NULL THEN
    SELECT b.id INTO NEW.branch_id FROM public.branches b
     WHERE b.id = public.current_branch_id() AND b.tenant_id = NEW.shop_id AND b.is_active;
  END IF;
  IF NEW.branch_id IS NULL THEN
    SELECT b.id INTO NEW.branch_id FROM public.branches b
     WHERE b.tenant_id = NEW.shop_id AND b.is_active
     ORDER BY b.is_default DESC, b.created_at, b.id LIMIT 1;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS set_customer_branch_on_insert_trg ON public.customers;
CREATE TRIGGER set_customer_branch_on_insert_trg
  BEFORE INSERT ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.set_customer_branch_on_insert();

-- Existing rows get the branch where their latest real activity happened. A branch that belongs
-- to another shop is excluded, so messy legacy activity cannot move a customer out of its own
-- business. A customer with no activity falls back to its recorded branch membership, then to the
-- shop's main branch. Nothing is duplicated and no money moves.
WITH activity AS (
  SELECT c.id AS customer_id, x.branch_id, x.at
    FROM public.customers c
    JOIN (
      SELECT s.customer_id, s.branch_id, s.created_at AS at FROM public.sales s
       WHERE s.customer_id IS NOT NULL AND s.branch_id IS NOT NULL
      UNION ALL
      SELECT p.customer_id, p.branch_id, p.created_at FROM public.customer_payments p
       WHERE p.customer_id IS NOT NULL AND p.branch_id IS NOT NULL
      UNION ALL
      SELECT r.customer_id, r.branch_id, r.created_at FROM public.returns r
       WHERE r.customer_id IS NOT NULL AND r.branch_id IS NOT NULL
    ) x ON x.customer_id = c.id
    JOIN public.branches b ON b.id = x.branch_id AND b.tenant_id = c.shop_id AND b.is_active
), picked AS (
  SELECT DISTINCT ON (customer_id) customer_id, branch_id
    FROM activity
   ORDER BY customer_id, at DESC, branch_id
)
UPDATE public.customers c
   SET branch_id = COALESCE(
     (SELECT p.branch_id FROM picked p WHERE p.customer_id = c.id),
     (SELECT cb.branch_id
        FROM public.customer_branches cb
        JOIN public.branches b ON b.id = cb.branch_id AND b.tenant_id = c.shop_id AND b.is_active
       ORDER BY cb.created_at, cb.branch_id
       LIMIT 1),
     (SELECT b.id FROM public.branches b
       WHERE b.tenant_id = c.shop_id AND b.is_active
       ORDER BY b.is_default DESC, b.created_at, b.id
       LIMIT 1)
   )
 WHERE c.branch_id IS NULL;

ALTER TABLE public.customers DROP CONSTRAINT IF EXISTS customers_phone_unique;
DROP INDEX IF EXISTS public.customers_phone_unique;
DROP INDEX IF EXISTS public.customers_shop_phone_unique;
CREATE UNIQUE INDEX IF NOT EXISTS customers_shop_branch_phone_unique
  ON public.customers (shop_id, branch_id, phone)
  WHERE phone IS NOT NULL AND branch_id IS NOT NULL;

-- The create trigger stamps the branch the row itself declares, not whichever branch happened to
-- be active in the session. Activity in another branch is a different identity now, so it must
-- not silently attach that branch's ledger to this customer row.
CREATE OR REPLACE FUNCTION public.stamp_customer_branch_on_create()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_branch uuid := NEW.branch_id;
BEGIN
  IF v_branch IS NULL THEN
    SELECT b.id INTO v_branch FROM public.branches b
     WHERE b.id = public.current_branch_id() AND b.tenant_id = NEW.shop_id AND b.is_active;
  END IF;
  IF v_branch IS NULL THEN
    SELECT b.id INTO v_branch FROM public.branches b
     WHERE b.tenant_id = NEW.shop_id AND b.is_active
     ORDER BY b.is_default DESC, b.created_at, b.id LIMIT 1;
  END IF;
  IF v_branch IS NOT NULL THEN
    INSERT INTO public.customer_branches (customer_id, branch_id)
    VALUES (NEW.id, v_branch) ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.stamp_customer_branch_from_activity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.customer_id IS NOT NULL AND NEW.branch_id IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM public.customers c
        WHERE c.id = NEW.customer_id
          AND (c.branch_id IS NULL OR c.branch_id = NEW.branch_id)
     ) THEN
    INSERT INTO public.customer_branches (customer_id, branch_id)
    VALUES (NEW.customer_id, NEW.branch_id) ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.create_customer(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_id        uuid;
  v_phone     text;
  v_key       text;
  v_resolved  jsonb;
  v_shop_id   uuid;
  v_actor     uuid;
  v_branch    uuid;
  v_existing  public.customers;
  v_restored  boolean := false;
BEGIN
  v_resolved := resolve_shop_and_actor(
    NULLIF(payload->>'shopId','')::uuid,
    NULLIF(payload->>'userId','')::uuid,
    NULLIF(payload->>'createdBy','')::uuid
  );
  v_shop_id := (v_resolved->>'shop_id')::uuid;
  v_actor := (v_resolved->>'actor_id')::uuid;
  v_branch := COALESCE(NULLIF(payload->>'branchId','')::uuid, public.current_branch_id());

  IF v_branch IS NULL THEN
    SELECT b.id INTO v_branch FROM public.branches b
     WHERE b.tenant_id = v_shop_id AND b.is_active
     ORDER BY b.is_default DESC, b.created_at, b.id LIMIT 1;
  END IF;
  IF v_branch IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.branches b
     WHERE b.id = v_branch AND b.tenant_id = v_shop_id AND b.is_active
  ) THEN
    RAISE EXCEPTION 'VALIDATION: this business has no active branch';
  END IF;

  PERFORM authorize_business_action('customers.create', v_shop_id, v_branch);

  v_phone := NULLIF(btrim(COALESCE(payload->>'phone', '')), '');

  IF v_phone IS NOT NULL THEN
    v_key := public.customer_phone_key(v_phone);

    -- Two phones creating the same customer at once: one creates, the other finds that row. The
    -- lock is scoped to this shop and this normalised number, so unrelated creates never wait.
    IF v_key IS NOT NULL THEN
      PERFORM pg_advisory_xact_lock(
        hashtextextended(v_shop_id::text || ':' || v_branch::text || ':' || v_key, 0)
      );
    END IF;

    SELECT * INTO v_existing
      FROM public.customers c
     WHERE c.shop_id = v_shop_id
       AND c.branch_id = v_branch
       AND v_key IS NOT NULL
       AND public.customer_phone_key(c.phone) = v_key
     ORDER BY c.is_archived, c.created_at
     LIMIT 1;

    IF FOUND THEN
      IF v_existing.is_archived THEN
        UPDATE public.customers c
           SET is_archived = false,
               archived_at = NULL,
               archived_by = NULL,
               updated_at = now()
         WHERE c.id = v_existing.id
         RETURNING * INTO v_existing;
        v_restored := true;
      END IF;

      RETURN jsonb_build_object(
        'id', v_existing.id,
        'name', v_existing.name,
        'phone', v_existing.phone,
        'address', v_existing.address,
        'credit_limit', v_existing.credit_limit,
        'existing', true,
        'restored', v_restored
      );
    END IF;
  END IF;

  BEGIN
    INSERT INTO public.customers(
      id, name, phone, address, credit_limit, created_by, shop_id, branch_id, created_at, updated_at,
      latitude, longitude, location_label, location_source
    ) VALUES (
      gen_random_uuid(), payload->>'name', v_phone, NULLIF(payload->>'address',''),
      COALESCE((payload->>'credit_limit')::numeric, 0), v_actor, v_shop_id, v_branch, now(), now(),
      NULLIF(payload->>'latitude','')::double precision,
      NULLIF(payload->>'longitude','')::double precision,
      NULLIF(payload->>'locationLabel',''),
      NULLIF(payload->>'locationSource','')
    )
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    -- A direct writer or a retry beat the advisory lock. Answer the row that exists rather than
    -- showing a constraint name to the person adding a customer.
    SELECT * INTO v_existing
      FROM public.customers c
     WHERE c.shop_id = v_shop_id
       AND c.branch_id = v_branch
       AND v_key IS NOT NULL
       AND public.customer_phone_key(c.phone) = v_key
     ORDER BY c.is_archived, c.created_at
     LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object(
        'id', v_existing.id, 'name', v_existing.name, 'phone', v_existing.phone,
        'address', v_existing.address, 'credit_limit', v_existing.credit_limit,
        'existing', true, 'restored', false
      );
    END IF;

    IF v_phone IS NOT NULL THEN
      SELECT * INTO v_existing
        FROM public.customers c
       WHERE c.shop_id = v_shop_id AND c.branch_id = v_branch AND c.phone = v_phone
       LIMIT 1;
      IF FOUND THEN
        RETURN jsonb_build_object(
          'id', v_existing.id, 'name', v_existing.name, 'phone', v_existing.phone,
          'address', v_existing.address, 'credit_limit', v_existing.credit_limit,
          'existing', true, 'restored', false
        );
      END IF;
    END IF;
    RAISE;
  END;

  RETURN jsonb_build_object('id', v_id, 'name', payload->>'name', 'existing', false);
END;
$$;

COMMENT ON FUNCTION public.create_customer(jsonb) IS
  'Creates a customer unless this shop already has one with the same normalised phone; an archived match is restored and returned. Existing rows are never deleted or overwritten by this call.';

-- ── 2. Closing one conversation ─────────────────────────────────────────────────────────────
/**
 * Remove one farmer conversation and the profile row from the Messages screen.
 *
 * This is deliberately NOT a customer delete. The `customers` row, its sales, payments and khata
 * history are not mentioned here. It deletes only the shop's conversation records, unlinks the
 * two identities, and removes the link that lists the person in Messages. The farmer app identity
 * and its token stay in `marketplace_farmers`, so the same person reconnecting later keeps one app
 * account rather than being duplicated.
 */
CREATE OR REPLACE FUNCTION public.delete_farmer_chat(p_farmer_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
  v_name   text;
BEGIN
  v_member := public.owner_membership_for_farmers();
  IF v_member.role NOT IN ('owner', 'admin', 'co_owner') THEN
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

-- ── 3. A request is editable only before the first answer ───────────────────────────────────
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
  IF v_member.role NOT IN ('owner', 'admin', 'co_owner') THEN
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
  IF v_member.role NOT IN ('owner', 'admin', 'co_owner') THEN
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

NOTIFY pgrst, 'reload schema';
