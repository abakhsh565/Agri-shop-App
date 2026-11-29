-- 0348 — A farmer needs no shop code to say hello.
--
-- WHY THIS EXISTS. Owner-reported, 2026-11-28: a farmer could not message a shop until he had
-- typed that shop's six-character code. The code was never the only way in *in principle* — 0338
-- added `farmer_api_contact_shop`, which opens a conversation with a branch the farmer can already
-- see — but every farmer-side call needs a credential first, and until today the ONLY doors that
-- issued one were `farmer_api_join_shop` (which demands the shop's code) and an owner invitation.
-- So the practical flow was: see a shop and a price → walk in and ask for the code → join → write.
-- Discovery without a code existed on paper and was unreachable in the app.
--
-- WHAT THIS ADDS. One anonymous function, `farmer_api_start(phone, name, village)`: the farmer
-- identifies himself and receives the same per-farmer credential `0325`/`0328` issue. He then calls
-- `farmer_api_shops` / `farmer_api_products` (0335), and `farmer_api_contact_shop` (0338) to open
-- the conversation with any branch he can see — text, voice and photos all follow that link
-- through `farmer_api_send_message` (0325) and `farmer_api_send_attachment` (0336).
-- `farmer_api_join_shop` and the printed code stay exactly as they are: a manual, optional way in.
--
-- WHY REMOVING THE CODE IS NOT A WEAKENING OF IDENTITY. The code never proved who the farmer is.
-- It proved that the phone holding the app had been near a card printed by that shop, and any
-- stranger could type any shop's code. The farmer's identity was always the phone number, exactly
-- as `0325` says, and that is unchanged here. What is unchanged too is the rule that matters:
--   * a farmer with no live token is minted one, once;
--   * a farmer who already has one is answered `token: null` and `already_connected: true`, and
--     NOTHING is rotated. Rotating on a phone claim — or on a fresh registration — would let anyone
--     who knows a farmer's number mint (or replace) that farmer's credential and read every thread
--     he has. The app keeps the credential it already stores.
--
-- WHAT IS DELIBERATELY ABSENT. No shop code, no code table read, no shop link, no message, no
-- "joined" line (a registration is not a connection — the conversation begins with
-- `farmer_api_contact_shop`, so a farmer who opens the app and browses must not appear in a shop's
-- inbox). No push, no owner identity, no shop data of any kind in the answer. The app is not asked
-- for permission to message anyone; it is asked for one phone number and one name.
--
-- ROLLOUT. Additive: one function, one grant, one declaration. Replayable.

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
  v_key       text := public.farmer_phone_key(p_phone);
  v_name      text := NULLIF(btrim(COALESCE(p_name, '')), '');
  v_village   text := NULLIF(btrim(COALESCE(p_village, '')), '');
  v_farmer    public.marketplace_farmers;
  v_token     text;
  v_has_token boolean;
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

  -- The phone is the identity, exactly as on the owner's side (0325) and at the shop-code join
  -- (0328): 0300…, +92300… and 92300… are one farmer, so opening the app twice does not create a
  -- second person.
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
  ) INTO v_has_token;

  -- NEVER rotate. See the header: a live credential means the app already holds it.
  IF NOT v_has_token THEN
    v_token := encode(extensions.gen_random_bytes(32), 'hex');
    INSERT INTO public.marketplace_farmer_tokens (farmer_id, token_hash, issued_by)
    VALUES (v_farmer.id, encode(extensions.digest(v_token, 'sha256'), 'hex'), NULL);
  END IF;

  RETURN jsonb_build_object(
    'farmer_id', v_farmer.id,
    'token', v_token,
    'name', v_farmer.name,
    'village', v_farmer.village,
    'already_connected', v_has_token
  );
END;
$$;

REVOKE ALL ON FUNCTION public.farmer_api_start(text, text, text) FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.farmer_api_start(text, text, text) TO anon;

COMMENT ON FUNCTION public.farmer_api_start(text, text, text) IS
  'Anonymous farmer registration with no shop code: normalises the phone into 0325''s one identity and returns a one-time credential ONLY when he has no live one. Rotates nothing, links no shop and returns no shop data — the conversation begins with farmer_api_contact_shop.';

-- ── The declaration, then the proof that the door is only the farmer's ──────────────────────
-- Same shape as 0335/0338: a function a signed-in shop session must NOT be able to call is
-- declared in the file that adds it, so the repository's ACL guard (which compares the declared
-- union with the ledger's own revoked set, in both directions) keeps covering the newest door.
DO $acl$
DECLARE
  v_server_only constant text[] := array[
    'farmer_api_start'
  ];
  v_fn  record;
  v_sig text;
BEGIN
  FOR v_fn IN
    SELECT p.oid, p.proname, n.nspname
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname = ANY (v_server_only)
  LOOP
    v_sig := format('%I.%I(%s)', v_fn.nspname, v_fn.proname,
                    pg_get_function_identity_arguments(v_fn.oid));

    EXECUTE format('revoke all on function %s from public, authenticated', v_sig);

    IF has_function_privilege('authenticated', v_fn.oid, 'EXECUTE') THEN
      RAISE EXCEPTION '0348: % is still executable by authenticated', v_sig;
    END IF;
  END LOOP;
END;
$acl$;

DO $proof$
DECLARE
  v_rejected boolean;
  v_def      text := pg_get_functiondef('public.farmer_api_start(text, text, text)'::regprocedure);
BEGIN
  IF NOT has_function_privilege('anon', 'public.farmer_api_start(text, text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION '0348: a farmer cannot start without a shop code';
  END IF;
  IF has_function_privilege('authenticated', 'public.farmer_api_start(text, text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION '0348: a signed-in shop session can call the farmer registration door';
  END IF;

  -- A definer with a pinned search_path, or the caller could shadow `marketplace_farmers`.
  IF EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = 'farmer_api_start'
       AND (p.prosecdef = false OR p.proconfig IS NULL)
  ) THEN
    RAISE EXCEPTION '0348: the registration door is not a definer with a pinned search_path';
  END IF;

  -- THE PROPERTY THIS FILE EXISTS FOR: no shop code is read, anywhere, by any name.
  IF v_def LIKE '%marketplace_shop_join_codes%' THEN
    RAISE EXCEPTION '0348: the registration door still reads the shop code table';
  END IF;
  -- The ARGUMENT LIST, not the body text. `LIKE '%p_code%'` was the first version of this check
  -- and it was wrong twice over: `_` is a wildcard there, so the pattern matched the prose
  -- "shop-code" in the function's own comment, and staging refused a door that takes no code at
  -- all. The signature is the fact that matters — a door that takes a code must name one.
  IF pg_get_function_arguments('public.farmer_api_start(text, text, text)'::regprocedure) ~* 'code' THEN
    RAISE EXCEPTION '0348: the registration door still takes a shop code';
  END IF;

  -- And it cannot take over a live credential: no update of the token table at all.
  IF v_def LIKE '%UPDATE public.marketplace_farmer_tokens%' THEN
    RAISE EXCEPTION '0348: the registration door can rotate an existing credential';
  END IF;

  -- A registration is not a connection. Opening the app must not appear in a shop's inbox.
  IF v_def LIKE '%marketplace_farmer_links%' OR v_def LIKE '%farmer_messages%' THEN
    RAISE EXCEPTION '0348: registering writes a shop link or a message';
  END IF;

  -- Callable with nothing, and refusing a phone it cannot normalise BEFORE it touches a row.
  v_rejected := false;
  BEGIN
    PERFORM public.farmer_api_start('not-a-number', 'x');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'VALIDATION:%' THEN v_rejected := true; ELSE RAISE; END IF;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION '0348: the registration door accepted a phone that is not a number';
  END IF;
END;
$proof$;
