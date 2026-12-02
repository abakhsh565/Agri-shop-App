-- 0355 — A profile can be connected even when the two numbers were typed differently.
--
-- WHY THIS EXISTS. 0354's `link_customer_farmer` has never required the numbers to match — it
-- writes one link row and nothing else. But the screen that offers the choice could only list the
-- farmers who already had a conversation (`list_farmer_threads`), so a farmer this shop knows but
-- has never messaged could not be connected at all, and the picker read as "the numbers must be
-- the same" even though the database would have accepted it. That is the owner's report: the
-- same number connects, a different number cannot.
--
-- WHAT IT ADDS. Two read-only listings, one per side of the relationship:
--   * `list_linkable_farmers(p_customer_id, p_search)` — every farmer this shop talks to, with
--     `same_phone` saying whether his number is the customer's, and `linked_customer_name` saying
--     that he is already somebody else's farmer app profile.
--   * `list_linkable_customers(p_farmer_id, p_search)` — the same list from the farmer's side,
--     so "merge this farmer into that customer" is one pick instead of a new customer row.
--
-- WHY THE MATCH IS STILL SHOWN. The number is the strongest evidence that two records are one
-- person, so `same_phone` sorts first and the screen says so. Differing numbers are not refused:
-- they are shown as a difference and the owner confirms, because the owner knows whether
-- "0300 1234567" and "0301 1234567" are the same man.
--
-- WHAT IT DOES NOT DO. It writes nothing. No link, no customer, no balance, no message. The write
-- stays in 0354's `link_customer_farmer` / `create_customer_from_farmer`.
--
-- ROLLOUT. Two functions, two grants. Additive and replayable.

-- ── 1. The farmers this shop can connect to a customer ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.list_linkable_farmers(
  p_customer_id uuid DEFAULT NULL,
  p_search      text DEFAULT NULL
)
RETURNS TABLE (
  farmer_id            uuid,
  name                 text,
  phone                text,
  village              text,
  app_ready            boolean,
  same_phone           boolean,
  linked_customer_id   uuid,
  linked_customer_name text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member          public.memberships;
  v_q               text := NULLIF(btrim(COALESCE(p_search, '')), '');
  v_key             text;
  v_customer_phone  text;
BEGIN
  v_member := public.delivery_membership();
  IF v_member.role::text NOT IN ('owner', 'admin', 'co_owner')
     AND NOT public.has_effective_permission('customers.edit', v_member.user_id) THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: connecting a profile needs customers.edit';
  END IF;

  v_key := CASE WHEN v_q IS NULL THEN NULL ELSE public.farmer_phone_key(v_q) END;

  IF p_customer_id IS NOT NULL THEN
    SELECT c.phone INTO v_customer_phone
      FROM public.customers c
     WHERE c.id = p_customer_id AND c.shop_id = v_member.tenant_id;
  END IF;

  RETURN QUERY
  SELECT
    f.id,
    f.name,
    f.phone,
    f.village,
    EXISTS (SELECT 1 FROM public.marketplace_farmer_tokens t
             WHERE t.farmer_id = f.id AND t.revoked_at IS NULL) AS app_ready,
    (v_customer_phone IS NOT NULL
      AND f.phone_key = public.customer_phone_key(v_customer_phone)) AS same_phone,
    lk.customer_id AS linked_customer_id,
    c2.name::text AS linked_customer_name
  FROM public.marketplace_farmer_links l
  JOIN public.marketplace_farmers f ON f.id = l.farmer_id
  LEFT JOIN public.customer_farmer_links lk
    ON lk.shop_id = v_member.tenant_id
   AND lk.farmer_id = f.id
   AND lk.unlinked_at IS NULL
  LEFT JOIN public.customers c2 ON c2.id = lk.customer_id
  WHERE l.shop_id = v_member.tenant_id
    AND (
      v_q IS NULL
      OR f.name ILIKE '%' || v_q || '%'
      OR f.village ILIKE '%' || v_q || '%'
      OR f.phone ILIKE '%' || v_q || '%'
      OR (v_key IS NOT NULL AND f.phone_key = v_key)
    )
  ORDER BY
    (v_customer_phone IS NOT NULL
      AND f.phone_key = public.customer_phone_key(v_customer_phone)) DESC,
    f.name
  LIMIT 50;
END;
$$;

COMMENT ON FUNCTION public.list_linkable_farmers(uuid, text) IS
  'Every farmer this shop talks to, for the connect picker. `same_phone` says whether his number is the customer''s; the numbers do not have to match to connect. `linked_customer_name` marks a farmer already connected to somebody else.';

REVOKE ALL ON FUNCTION public.list_linkable_farmers(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_linkable_farmers(uuid, text) TO authenticated;

-- ── 2. The customers a farmer can be merged into ────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.list_linkable_customers(
  p_farmer_id uuid DEFAULT NULL,
  p_search    text DEFAULT NULL
)
RETURNS TABLE (
  customer_id        uuid,
  name               text,
  phone              text,
  outstanding_balance numeric,
  same_phone         boolean,
  linked_farmer_id   uuid,
  linked_farmer_name text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member      public.memberships;
  v_q           text := NULLIF(btrim(COALESCE(p_search, '')), '');
  v_key         text;
  v_farmer_key  text;
BEGIN
  v_member := public.delivery_membership();
  IF v_member.role::text NOT IN ('owner', 'admin', 'co_owner')
     AND NOT public.has_effective_permission('customers.edit', v_member.user_id) THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: connecting a profile needs customers.edit';
  END IF;

  v_key := CASE WHEN v_q IS NULL THEN NULL ELSE public.farmer_phone_key(v_q) END;

  IF p_farmer_id IS NOT NULL THEN
    SELECT f.phone_key INTO v_farmer_key FROM public.marketplace_farmers f WHERE f.id = p_farmer_id;
  END IF;

  RETURN QUERY
  SELECT
    c.id,
    c.name::text,
    c.phone::text,
    c.outstanding_balance,
    (v_farmer_key IS NOT NULL AND public.customer_phone_key(c.phone) = v_farmer_key) AS same_phone,
    lk.farmer_id AS linked_farmer_id,
    f2.name::text AS linked_farmer_name
  FROM public.customers c
  LEFT JOIN public.customer_farmer_links lk
    ON lk.shop_id = v_member.tenant_id
   AND lk.customer_id = c.id
   AND lk.unlinked_at IS NULL
  LEFT JOIN public.marketplace_farmers f2 ON f2.id = lk.farmer_id
  WHERE c.shop_id = v_member.tenant_id
    AND c.is_archived = false
    AND (
      v_q IS NULL
      OR c.name ILIKE '%' || v_q || '%'
      OR c.phone ILIKE '%' || v_q || '%'
      OR (v_key IS NOT NULL AND public.customer_phone_key(c.phone) = v_key)
    )
  ORDER BY
    (v_farmer_key IS NOT NULL AND public.customer_phone_key(c.phone) = v_farmer_key) DESC,
    c.name
  LIMIT 50;
END;
$$;

COMMENT ON FUNCTION public.list_linkable_customers(uuid, text) IS
  'The shop''s customer records for the "connect this farmer to a customer" picker. `same_phone` marks the record with the farmer''s number; `linked_farmer_name` marks a customer already connected to somebody else. Reads only.';

REVOKE ALL ON FUNCTION public.list_linkable_customers(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_linkable_customers(uuid, text) TO authenticated;
