-- 0357 — Is this number really on the Farmer App?
--
-- WHY THIS EXISTS. The shop can open a chat for any customer now, and the send button has to
-- answer one question honestly: can this message reach that person? A chat screen that guesses —
-- from a matching phone number typed in the customer form, or from a name that looks right — will
-- show "sent" to a person who will never see it. So the check is a real read of the farmer registry
-- and this shop's link to it, made at send time, and the answer distinguishes the three cases the
-- owner needs to tell apart:
--
--   registered      a farmer app identity for this number is linked to THIS shop → a conversation
--                   exists, and the message can be delivered into it.
--   not_in_shop     the number is on the Farmer App, but under another shop → this shop cannot
--                   message them through its own thread.
--   not_on_farmer_app  no farmer app identity for the number at all.
--
-- WHAT IT DOES NOT DO. It creates nothing, links nothing and sends nothing. A check that "fixes"
-- the thing it is checking cannot be trusted to report it.
--
-- ROLLOUT. Function-only, additive and replayable.

CREATE OR REPLACE FUNCTION public.farmer_registration_check(p_phone text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
  v_key    text;
  v_farmer public.marketplace_farmers;
  v_link   boolean;
  v_app    boolean;
BEGIN
  v_member := public.delivery_membership();

  v_key := public.farmer_phone_key(p_phone);
  IF v_key IS NULL OR v_key = '' THEN
    RETURN jsonb_build_object(
      'registered', false, 'farmer_id', NULL, 'name', NULL, 'phone', NULL,
      'app_ready', false, 'reason', 'not_on_farmer_app');
  END IF;

  -- The identity itself. The oldest row wins: a number re-registered later is the same person,
  -- and picking the newest would make the answer change for no reason the shop can see.
  SELECT * INTO v_farmer
    FROM public.marketplace_farmers f
   WHERE f.phone_key = v_key
   ORDER BY f.created_at
   LIMIT 1;

  IF v_farmer.id IS NULL THEN
    RETURN jsonb_build_object(
      'registered', false, 'farmer_id', NULL, 'name', NULL, 'phone', NULL,
      'app_ready', false, 'reason', 'not_on_farmer_app');
  END IF;

  -- The shop's own link is what makes a conversation possible: messages are stored per shop.
  -- The link table is keyed by (shop_id, farmer_id) and carries no id column of its own.
  v_link := EXISTS (
    SELECT 1 FROM public.marketplace_farmer_links l
     WHERE l.shop_id = v_member.tenant_id AND l.farmer_id = v_farmer.id
  );

  v_app := EXISTS (
    SELECT 1 FROM public.marketplace_farmer_tokens t
     WHERE t.farmer_id = v_farmer.id AND t.revoked_at IS NULL
  );

  RETURN jsonb_build_object(
    'registered', v_link,
    'farmer_id', v_farmer.id,
    'name', v_farmer.name,
    'phone', v_farmer.phone,
    'app_ready', v_app,
    'reason', CASE WHEN v_link IS NULL THEN 'not_in_shop' ELSE NULL END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.farmer_registration_check(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.farmer_registration_check(text) TO authenticated;
