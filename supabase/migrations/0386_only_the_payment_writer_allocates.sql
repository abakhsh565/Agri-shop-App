-- ═══════════════════════════════════════════════════════════════════════════════
-- 0386 — Only the payment writer allocates a payment to bills
--
-- 0385 added `allocate_customer_payment()` and granted EXECUTE to `authenticated`, because that is
-- the role `record_customer_payment()` itself serves. The grant was too wide: the helper is SECURITY
-- DEFINER and lowers `sales.amount_due` for whatever customer and shop the caller names. A
-- signed-in employee could therefore call it straight from the client and clear a bill without
-- recording a payment, without an audit event, and without the customer's balance moving.
--
-- The helper is called from inside `record_customer_payment()`, which is SECURITY DEFINER and owned
-- by the migration role. A nested call runs as that owner, so taking the grant away from every
-- client role does not break the writer: the writer still allocates, and no client can call the
-- helper on its own.
--
-- The name is also added to the retirement set that `tests/unit/writeRpcAnonGuard.test.ts` unions
-- across migrations, so the ledger's server-only set and this declaration cannot drift apart.
--
-- ACL only. No function body, table, column, row or policy change.
-- ═══════════════════════════════════════════════════════════════════════════════

REVOKE ALL ON FUNCTION public.allocate_customer_payment(uuid, uuid, uuid, numeric)
  FROM PUBLIC, anon, authenticated;

DO $server_only$
DECLARE
  v_server_only constant text[] := array[
    'allocate_customer_payment'
  ];
  v_name text;
  v_sig text;
  v_bad text[] := '{}';
BEGIN
  FOREACH v_name IN ARRAY v_server_only LOOP
    FOR v_sig IN
      SELECT p.oid::regprocedure::text
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = v_name
    LOOP
      IF has_function_privilege('anon', v_sig, 'EXECUTE')
         OR has_function_privilege('authenticated', v_sig, 'EXECUTE')
         OR has_function_privilege('public', v_sig, 'EXECUTE') THEN
        v_bad := v_bad || v_sig;
      END IF;
    END LOOP;
  END LOOP;

  IF array_length(v_bad, 1) > 0 THEN
    RAISE EXCEPTION '0386: a retired function is still reachable: %', array_to_string(v_bad, ', ');
  END IF;
END
$server_only$;
