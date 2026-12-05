-- 0378 — A customer is not "connectable" just because a farmer shares the number.
--
-- WHY THIS EXISTS. The customer list's phone is both the customer's number and, when the person
-- uses the Farmer App, the farmer's number. 0356 treated any same-phone farmer linked to the shop
-- as a match, so every customer whose number happened to belong to a farmer offered Connect even
-- when the shop had never received a message from that farmer. The owner's rule is narrower: a
-- customer-side connection is offered only when a conversation actually arrived from the Farmer
-- App on that number. Outbound messages the shop typed do not prove the person is on the app.
--
-- WHAT IT CHANGES. Only the matched branch of `customer_farmer_link`:
--   * the farmer must have at least one `farmer_messages` row for this shop with direction
--     'farmer' (an incoming message), and
--   * the phone comparison stays normalised and shop-scoped, exactly as before.
--
-- ROLLOUT. Function-only, additive and replayable. No table, column, index or policy changes.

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

  -- No link: offer Connect only when the Farmer App has actually written to this shop from the
  -- same number. A farmer profile with the same phone but no incoming message is background, not
  -- a relationship; treating it as one made ordinary customers look unfinished.
  SELECT jsonb_build_object(
           'id', f.id, 'name', f.name, 'phone', f.phone, 'village', f.village,
           'app_ready', EXISTS (SELECT 1 FROM public.marketplace_farmer_tokens t
                                 WHERE t.farmer_id = f.id AND t.revoked_at IS NULL))
    INTO v_match
    FROM public.marketplace_farmers f
    JOIN public.marketplace_farmer_links l ON l.farmer_id = f.id
   WHERE l.shop_id = v_member.tenant_id
     AND f.phone_key = public.customer_phone_key(v_customer.phone)
     AND EXISTS (
       SELECT 1 FROM public.farmer_messages m
        WHERE m.shop_id = v_member.tenant_id
          AND m.farmer_id = f.id
          AND m.direction = 'farmer'
     )
     -- A farmer already connected to another record in this shop is not offered again: the link
     -- is one per farmer and one per customer, so a second Connect would only fail on that rule.
     AND NOT EXISTS (
       SELECT 1 FROM public.customer_farmer_links lk
        WHERE lk.shop_id = v_member.tenant_id
          AND lk.farmer_id = f.id
          AND lk.unlinked_at IS NULL
     )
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
