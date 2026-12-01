-- 0356 — A connected person reads as one screen from either door.
--
-- WHY THIS EXISTS. The owner's rule: disconnected, a customer page and a farmer page are two
-- screens, each with its own purpose, and neither leads to the other. Connected, they are one
-- person and one screen — the same content whether it was opened from the customer list or from
-- the conversation. For that to be true the screen has to be able to answer for the OTHER record
-- from whichever record was opened. 0354's link functions returned only a name, a phone and a
-- balance, which is not enough to draw the partner's section.
--
-- WHAT IT ADDS. No table, no column, no index, no policy. The two link readers are re-created with
-- the same names, the same arguments and the same shape, plus the facts the partner's section
-- needs:
--   * `customer_farmer_link` → the farmer gains `since`, `whatsapp_opted_in`, `open_asks`,
--     `open_visits` and `last_message_at`.
--   * `farmer_customer_link` → the customer gains `address`, `credit_limit`, `total_purchases`,
--     `total_paid` and `due_date`.
-- Both stay read-only and shop-scoped, so a connected pair shows the same numbers from either
-- side, and a disconnected record shows only its own.
--
-- ROLLOUT. Function-only, additive and replayable.

-- ── 1. The customer's view of his farmer ────────────────────────────────────────────────────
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
             'since', ml.created_at,
             'whatsapp_opted_in', ml.whatsapp_opted_in,
             'open_asks', (SELECT count(*)::integer FROM public.farmer_credit_requests r
                            WHERE r.shop_id = v_member.tenant_id AND r.farmer_id = f.id
                              AND r.status IN ('submitted', 'offer_sent')),
             'open_visits', (SELECT count(*)::integer FROM public.farmer_visit_requests v
                              WHERE v.shop_id = v_member.tenant_id AND v.farmer_id = f.id
                                AND v.status IN ('requested', 'scheduled', 'in_progress')),
             'last_message_at', (SELECT max(m.created_at) FROM public.farmer_messages m
                                  WHERE m.shop_id = v_member.tenant_id AND m.farmer_id = f.id),
             'linked_at', v_link.linked_at)
      INTO v_farmer
      FROM public.marketplace_farmers f
      LEFT JOIN public.marketplace_farmer_links ml
        ON ml.shop_id = v_member.tenant_id AND ml.farmer_id = f.id
     WHERE f.id = v_link.farmer_id;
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

-- ── 2. The farmer's view of his customer ────────────────────────────────────────────────────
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
