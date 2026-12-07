-- 0376 — a farmer who is already a customer is found, and a customer visit reaches him
--
-- WHY THIS FILE EXISTS. Two owner-reported defects share one root: the app asks the owner to
-- choose a path the database already knows.
--
--   1. "Add as customer" on a farmer whose number belonged to an ARCHIVED customer raised
--      `duplicate key value violates unique constraint "customers_phone_unique"`.
--      `create_customer_from_farmer` (0354) matched only `is_archived = false`, then inserted the
--      farmer's exact phone — which the archived row still owns, because the unique constraint
--      does not care about archiving. `farmer_customer_link` (0356) had the same filter, so the
--      screen could not even show the match and offer Connect.
--
--   2. The three-dot menu on a customer could not book a field visit for a person who had never
--      asked for one. `schedule_farmer_visit` needs an existing visit request, which only the
--      farmer app can create. The shop's own customer is enough context to schedule a visit; the
--      linked farmer profile is the delivery address.
--
-- WHAT CHANGES.
--   * `farmer_customer_link` matches archived customers too (active first), so the screen sees the
--     same record the database will connect.
--   * `create_customer_from_farmer` matches any customer by normalised phone, unarchives the one
--     it connects, and still refuses to write a second row if the unique constraint wins a race.
--   * `schedule_customer_visit` creates a scheduled visit for the customer's linked farmer,
--     writes the officer's notification and the farmer's conversation message + app notification
--     in the same transaction, and audits it. No money, stock, customer balance or membership row
--     is written.
--
-- Additive and replayable: functions only, no table, column, index or policy change.

-- ── 1. The farmer's view finds an archived customer as well ──────────────────────────────────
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
        'address', v_customer.address,
        'outstanding_balance', v_customer.outstanding_balance,
        'credit_limit', v_customer.credit_limit,
        'total_purchases', v_customer.total_purchases,
        'total_paid', v_customer.total_paid,
        'due_date', v_customer.due_date,
        'linked_at', v_link.linked_at),
      'match', NULL);
  END IF;

  -- ANY customer with this number, archived included. An archived customer still owns the phone
  -- number (the unique constraint is on the column, not on the active set), so hiding it here only
  -- pushed the owner into an insert that could not succeed. Active records are offered first; a
  -- connect to an archived one revives it in `create_customer_from_farmer`.
  SELECT c.* INTO v_match
    FROM public.customers c
   WHERE c.shop_id = v_member.tenant_id
     AND public.customer_phone_key(c.phone) = (
       SELECT f.phone_key FROM public.marketplace_farmers f WHERE f.id = p_farmer_id)
   ORDER BY c.is_archived, c.created_at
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

-- ── 2. Adding a farmer as a customer never writes a duplicate ───────────────────────────────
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
    -- A customer with the same number already exists — active or archived. The archived case is
    -- the one the old predicate missed, and the insert then collided with `customers_phone_unique`.
    SELECT c.id INTO v_customer_id
      FROM public.customers c
     WHERE c.shop_id = v_member.tenant_id
       AND public.customer_phone_key(c.phone) = v_farmer.phone_key
     ORDER BY c.is_archived, c.created_at
     LIMIT 1;

    IF v_customer_id IS NULL THEN
      BEGIN
        INSERT INTO public.customers (shop_id, name, phone, created_by)
        VALUES (v_member.tenant_id, v_farmer.name, v_farmer.phone,
                v_member.user_id::text)
        RETURNING id INTO v_customer_id;
        v_created := true;
      EXCEPTION WHEN unique_violation THEN
        -- A number typed differently from the farmer's but stored under the same exact text can
        -- still reach the constraint. The row is the answer; never fail the owner for it.
        SELECT c.id INTO v_customer_id
          FROM public.customers c
         WHERE c.shop_id = v_member.tenant_id
           AND c.phone = v_farmer.phone
         LIMIT 1;
        IF v_customer_id IS NULL THEN
          RAISE;
        END IF;
      END;
    END IF;

    -- Connecting an archived record is the owner saying this person is a customer again.
    UPDATE public.customers c
       SET is_archived = false, archived_at = NULL, archived_by = NULL
     WHERE c.id = v_customer_id AND c.is_archived;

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

-- ── 3. A visit booked from the customer's own record ────────────────────────────────────────
/**
 * Book a field visit for this customer, without waiting for a request from the farmer app.
 *
 * The customer's live link is the delivery address: the visit lands in the linked farmer's
 * conversation and notification outbox, and on the assigned officer's Visits screen. Both writes
 * happen in this transaction, so a visit can never exist on the roster with nobody told.
 *
 * The customer must already be connected. Silently scheduling a visit nobody can receive would
 * look like success on the screen and be a promise to no one.
 */
CREATE OR REPLACE FUNCTION public.schedule_customer_visit(
  p_customer_id uuid,
  p_employee_id uuid,
  p_scheduled   timestamptz,
  p_purpose     text DEFAULT NULL,
  p_note        text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member  public.memberships;
  v_farmer  uuid;
  v_branch  uuid;
  v_purpose text;
  v_visit   public.farmer_visit_requests;
  v_when    text;
  v_name    text;
BEGIN
  v_member := public.owner_membership_for_farmers();

  IF p_scheduled IS NULL THEN
    RAISE EXCEPTION 'VALIDATION: a visit needs a time';
  END IF;

  SELECT l.farmer_id INTO v_farmer
    FROM public.customer_farmer_links l
   WHERE l.shop_id = v_member.tenant_id AND l.customer_id = p_customer_id
     AND l.unlinked_at IS NULL
   LIMIT 1;

  IF v_farmer IS NULL THEN
    RAISE EXCEPTION 'VALIDATION: connect this customer to a farmer app profile first';
  END IF;

  -- The roster rule is the one the officer picker already uses: an unplaced person works in the
  -- main branch, and a placed person works in their own.
  SELECT b.id INTO v_branch FROM public.branches b
   WHERE b.tenant_id = v_member.tenant_id AND b.is_active
   ORDER BY b.is_default DESC, b.created_at, b.id
   LIMIT 1;

  IF v_branch IS NULL THEN
    RAISE EXCEPTION 'VALIDATION: this business has no active branch';
  END IF;

  IF NOT public.member_is_placed_in_branch(p_employee_id, v_member.tenant_id, v_branch) THEN
    RAISE EXCEPTION 'VALIDATION: that person is not placed in this branch';
  END IF;

  v_purpose := COALESCE(NULLIF(btrim(COALESCE(p_purpose, '')), ''), 'Customer visit');

  INSERT INTO public.farmer_visit_requests
    (shop_id, branch_id, farmer_id, status, purpose, assigned_to, scheduled_for, owner_note)
  VALUES
    (v_member.tenant_id, v_branch, v_farmer, 'scheduled', left(v_purpose, 500),
     p_employee_id, p_scheduled, NULLIF(left(btrim(COALESCE(p_note, '')), 500), ''))
  RETURNING * INTO v_visit;

  INSERT INTO public.farmer_visit_events (visit_id, actor, actor_user_id, status, note)
  VALUES (v_visit.id, 'owner', v_member.user_id, 'scheduled', v_visit.owner_note);

  v_when := to_char(p_scheduled AT TIME ZONE 'Asia/Karachi', 'DD Mon YYYY, HH12:MI AM');

  SELECT f.name INTO v_name FROM public.marketplace_farmers f WHERE f.id = v_farmer;
  v_name := COALESCE(v_name, 'A farmer');

  -- The farmer's side: one line in the conversation and one notification for the app's outbox.
  INSERT INTO public.farmer_messages (shop_id, farmer_id, direction, channel, body, sent_by)
  VALUES (v_visit.shop_id, v_farmer, 'owner', 'app',
          left(format('Visit scheduled for %s%s', v_when,
                      CASE WHEN v_visit.owner_note IS NOT NULL THEN E'\n' || v_visit.owner_note ELSE '' END), 2000),
          v_member.user_id);

  INSERT INTO public.farmer_notifications (shop_id, farmer_id, kind, title, body, payload)
  VALUES (v_visit.shop_id, v_farmer, 'visit_scheduled',
          'Visit scheduled',
          left('Your visit is scheduled for ' || v_when, 500),
          jsonb_build_object('visit_id', v_visit.id, 'scheduled_for', p_scheduled));

  -- The officer's own row, exactly as `schedule_farmer_visit` writes it.
  IF p_employee_id <> v_member.user_id THEN
    INSERT INTO public.notifications
      (kind, title, message, body, shop_id, branch_id, user_id, audience,
       entity_type, entity_id, context_id, actor_id, actor_name)
    VALUES
      ('visit_assigned', 'Visit scheduled: ' || v_name,
       'You are going on a field visit',
       left(v_when || ' · ' || v_visit.purpose, 300),
       v_visit.shop_id, v_visit.branch_id, p_employee_id, 'staff',
       'marketplace_farmer', v_farmer, v_visit.id, v_member.user_id,
       (SELECT u.name FROM public.users u WHERE u.id = v_member.user_id));
  END IF;

  INSERT INTO public.audit_events (user_id, action, entity_type, entity_id, tenant_id, details)
  VALUES (v_member.user_id, 'customer_visit_scheduled', 'farmer_visit_request', v_visit.id,
          v_member.tenant_id,
          jsonb_build_object('customer_id', p_customer_id, 'farmer_id', v_farmer,
                             'employee_id', p_employee_id, 'scheduled_for', p_scheduled));

  RETURN jsonb_build_object(
    'id', v_visit.id, 'status', v_visit.status,
    'assigned_to', v_visit.assigned_to, 'scheduled_for', v_visit.scheduled_for
  );
END;
$$;

REVOKE ALL ON FUNCTION public.schedule_customer_visit(uuid, uuid, timestamptz, text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.schedule_customer_visit(uuid, uuid, timestamptz, text, text)
  TO authenticated;
