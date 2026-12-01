-- 0358 — a returning farmer gets a fresh key, and no door asks for a shop code
--
-- WHY. The owner's phone test (2026-12-01): a farmer who had used the app before reinstalled it,
-- opened it, and was BLOCKED. `farmer_api_start` (0348) deliberately answered `token: null` with
-- `already_connected: true` for anyone who still had a live credential, so a phone that had lost
-- its copy of the key had no way to get another one: the only doors that minted were the shop code
-- (0328) and an owner invitation. That is the restriction the owner asked to remove twice.
--
-- WHAT CHANGES.
--   1. `farmer_api_start` rotates. Every successful call retires the farmer's live credentials and
--      returns a NEW token in the clear, so a returning phone is never holding a dead key. The
--      phone number is still the identity (0325/0300 linking is untouched), the name is still
--      required, and no shop code is read anywhere.
--   2. `farmer_api_join_shop` no longer needs a code. With a code it behaves exactly as 0328 did;
--      with no code it registers the farmer and issues a credential and links nothing — the
--      conversation still begins with `farmer_api_contact_shop` (0338) from the shop he picks.
--
-- THE TRADE-OFF, STATED PLAINLY. 0348 refused to rotate because anyone who knows a farmer's number
-- and name could then replace his credential and read his threads. The owner has weighed that and
-- chosen reachability: a farmer who cannot get back in cannot use the app at all. What is kept
-- from the old rule is the audit trail — every rotation writes an `audit_events` row — and the
-- fact that the OLD key stops working the moment a new one is issued, so a stolen copy of an old
-- key dies at the next sign-in rather than living forever. This is a decision, not an oversight;
-- if identity verification is ever added to the farmer app, the rotation belongs behind it.
--
-- ROLLOUT. Two `CREATE OR REPLACE FUNCTION` bodies, one grant re-statement, one proof. Additive,
-- replayable, no table, column, index or policy change.

CREATE OR REPLACE FUNCTION public.farmer_api_start(
  p_phone   text,
  p_name    text,
  p_village text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_key        text := public.farmer_phone_key(p_phone);
  v_name       text := NULLIF(btrim(COALESCE(p_name, '')), '');
  v_village    text := NULLIF(btrim(COALESCE(p_village, '')), '');
  v_farmer     public.marketplace_farmers;
  v_token      text;
  v_had_token  boolean;
BEGIN
  -- No shop is named and no code is read: the only thing this door wants is a person.
  IF v_key IS NULL OR v_key !~ '^92[0-9]{9,11}$' THEN
    RAISE EXCEPTION 'VALIDATION: that phone number is not a usable Pakistani mobile number';
  END IF;
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'VALIDATION: a farmer needs a name';
  END IF;
  IF length(v_name) > 80 THEN
    RAISE EXCEPTION 'VALIDATION: a name is at most 80 characters';
  END IF;
  IF v_village IS NOT NULL AND length(v_village) > 120 THEN
    RAISE EXCEPTION 'VALIDATION: a village is at most 120 characters';
  END IF;

  INSERT INTO public.marketplace_farmers (phone_key, phone, name, village)
  VALUES (v_key, btrim(p_phone), v_name, v_village)
  ON CONFLICT (phone_key) DO UPDATE
    SET name = EXCLUDED.name,
        village = COALESCE(EXCLUDED.village, public.marketplace_farmers.village),
        updated_at = now()
  RETURNING * INTO v_farmer;

  SELECT EXISTS (
    SELECT 1 FROM public.marketplace_farmer_tokens t
     WHERE t.farmer_id = v_farmer.id AND t.revoked_at IS NULL
  ) INTO v_had_token;

  -- ROTATE, not reuse. A returning phone must come away with a key it can actually send with;
  -- the previous key is retired in the same statement, so nothing that held the old copy keeps
  -- working after this call.
  UPDATE public.marketplace_farmer_tokens
     SET revoked_at = now()
   WHERE farmer_id = v_farmer.id AND revoked_at IS NULL;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  INSERT INTO public.marketplace_farmer_tokens (farmer_id, token_hash, issued_by)
  VALUES (v_farmer.id, encode(extensions.digest(v_token, 'sha256'), 'hex'), NULL);

  IF v_had_token THEN
    INSERT INTO public.audit_events (user_id, action, entity_type, entity_id, tenant_id, details)
    VALUES (NULL, 'farmer_token_rotated', 'marketplace_farmer', v_farmer.id, NULL,
            jsonb_build_object('reason', 'farmer app returned'));
  END IF;

  RETURN jsonb_build_object(
    'farmer_id', v_farmer.id,
    'token', v_token,
    'name', v_farmer.name,
    'village', v_farmer.village,
    'already_connected', v_had_token,
    'token_rotated', true
  );
END;
$$;

REVOKE ALL ON FUNCTION public.farmer_api_start(text, text, text) FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.farmer_api_start(text, text, text) TO anon;

COMMENT ON FUNCTION public.farmer_api_start(text, text, text) IS
  'The farmer app''s front door: phone + name, no shop code anywhere. Always returns a fresh token and retires the previous one, so a reinstalled phone can send again (owner, 2026-12-01).';

-- ── 2. Joining needs no code ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.farmer_api_join_shop(
  p_code    text,
  p_phone   text,
  p_name    text,
  p_village text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_shop      uuid;
  v_key       text := public.farmer_phone_key(p_phone);
  v_name      text := NULLIF(btrim(COALESCE(p_name, '')), '');
  v_village   text := NULLIF(btrim(COALESCE(p_village, '')), '');
  v_farmer    public.marketplace_farmers;
  v_token     text;
  v_had_token boolean;
  v_new_link  integer := 0;
BEGIN
  -- The code is optional now. When it is given it still names the shop and still links him to it;
  -- when it is absent nothing is linked, and the farmer opens a conversation from the shops he can
  -- see (0338/0339) exactly as a phone that never had a code would.
  IF NULLIF(btrim(COALESCE(p_code, '')), '') IS NOT NULL THEN
    SELECT c.shop_id INTO v_shop
      FROM public.marketplace_shop_join_codes c
     WHERE upper(c.code) = upper(regexp_replace(p_code, '[^A-Za-z0-9]', '', 'g'));
    IF v_shop IS NULL THEN
      RAISE EXCEPTION 'NOT_FOUND: that shop code is not valid — check the code and try again';
    END IF;
  END IF;

  IF v_key IS NULL OR v_key !~ '^92[0-9]{9,11}$' THEN
    RAISE EXCEPTION 'VALIDATION: that phone number is not a usable Pakistani mobile number';
  END IF;
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'VALIDATION: a farmer needs a name';
  END IF;
  IF length(v_name) > 80 THEN
    RAISE EXCEPTION 'VALIDATION: a name is at most 80 characters';
  END IF;
  IF v_village IS NOT NULL AND length(v_village) > 120 THEN
    RAISE EXCEPTION 'VALIDATION: a village is at most 120 characters';
  END IF;

  INSERT INTO public.marketplace_farmers (phone_key, phone, name, village)
  VALUES (v_key, btrim(p_phone), v_name, v_village)
  ON CONFLICT (phone_key) DO UPDATE
    SET name = EXCLUDED.name,
        village = COALESCE(EXCLUDED.village, public.marketplace_farmers.village),
        updated_at = now()
  RETURNING * INTO v_farmer;

  IF v_shop IS NOT NULL THEN
    INSERT INTO public.marketplace_farmer_links (shop_id, farmer_id)
    VALUES (v_shop, v_farmer.id)
    ON CONFLICT (shop_id, farmer_id) DO NOTHING;
    GET DIAGNOSTICS v_new_link = ROW_COUNT;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.marketplace_farmer_tokens t
     WHERE t.farmer_id = v_farmer.id AND t.revoked_at IS NULL
  ) INTO v_had_token;

  -- The same rule as the front door: the phone in front of the farmer leaves with a working key.
  UPDATE public.marketplace_farmer_tokens
     SET revoked_at = now()
   WHERE farmer_id = v_farmer.id AND revoked_at IS NULL;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  INSERT INTO public.marketplace_farmer_tokens (farmer_id, token_hash, issued_by)
  VALUES (v_farmer.id, encode(extensions.digest(v_token, 'sha256'), 'hex'), NULL);

  IF v_new_link = 1 THEN
    INSERT INTO public.farmer_messages
      (shop_id, farmer_id, direction, channel, body, delivered_to_app_at)
    VALUES (v_shop, v_farmer.id, 'farmer', 'app', 'Joined the shop from the shop code.', now());
  END IF;

  RETURN jsonb_build_object(
    'farmer_id', v_farmer.id,
    'token', v_token,
    'shop_id', v_shop,
    'shop_name', (SELECT s.name FROM public.shops s WHERE s.id = v_shop),
    'name', v_farmer.name,
    'village', v_farmer.village,
    'already_connected', v_had_token,
    'token_rotated', true
  );
END;
$$;

REVOKE ALL ON FUNCTION public.farmer_api_join_shop(text, text, text, text) FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.farmer_api_join_shop(text, text, text, text) TO anon;

COMMENT ON FUNCTION public.farmer_api_join_shop(text, text, text, text) IS
  'Joins with an optional shop code: a code still links that shop, no code registers the farmer and links nothing. Always returns a fresh token, retiring the previous one.';

-- ── 3. Prove the two doors are the doors they claim to be ────────────────────────────────────
DO $proof$
BEGIN
  IF NOT has_function_privilege('anon', 'public.farmer_api_start(text, text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'a farmer app that is not signed in must be able to start';
  END IF;
  IF has_function_privilege('authenticated', 'public.farmer_api_start(text, text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'the farmer front door must not be callable by a signed-in owner session';
  END IF;
  IF NOT has_function_privilege('anon', 'public.farmer_api_join_shop(text, text, text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'a farmer app that is not signed in must be able to join';
  END IF;
  IF has_table_privilege('anon', 'public.marketplace_shop_join_codes', 'SELECT')
     OR has_table_privilege('authenticated', 'public.marketplace_shop_join_codes', 'SELECT') THEN
    RAISE EXCEPTION 'the farmer join code table must not be readable by a client role';
  END IF;
END;
$proof$;
