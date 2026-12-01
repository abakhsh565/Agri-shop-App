-- 0350 — A cash count can be removed, by the owner, through one door.
--
-- WHY THIS EXISTS. `0308` restored the write path for a day's till count, but there was no way to
-- take back a count recorded by mistake. The owner asked for edit and delete on the cash records
-- screen; editing is the same `record_cash_reconciliation` call (the table is unique per shop and
-- day), and deleting needs a door that names the shop and the person.
--
-- WHY NOT A CLIENT DELETE. `cash_reconciliations` has been readable to the owner directly, but a
-- bare table delete is a tenant-blind statement waiting to be written by a future caller. This is
-- the owner-only, shop-scoped path, and it records nothing else: removing a count does not move
-- money, because the count never did — it describes what was in the till.
--
-- ROLLOUT. Additive: one function and its grants. Replayable.

CREATE OR REPLACE FUNCTION public.delete_cash_reconciliation(p_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.memberships;
  v_count  integer;
BEGIN
  SELECT * INTO v_member FROM public.membership_in_active_shop(NULL);
  IF v_member.id IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: tenant access denied';
  END IF;
  IF v_member.role <> 'owner' THEN
    RAISE EXCEPTION 'NOT_AUTHORIZED: only the owner removes a cash count';
  END IF;

  DELETE FROM public.cash_reconciliations c
   WHERE c.id = p_id AND c.shop_id = v_member.tenant_id;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count > 0;
END;
$$;

COMMENT ON FUNCTION public.delete_cash_reconciliation(uuid) IS
  'Removes one saved till count of the session shop. Owner only; the shop is derived from the session, never from the caller. Removing a count moves no money.';

REVOKE ALL ON FUNCTION public.delete_cash_reconciliation(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_cash_reconciliation(uuid) TO authenticated;
