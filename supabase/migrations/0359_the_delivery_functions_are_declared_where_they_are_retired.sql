-- 0359 — the delivery functions are declared where they are retired.
--
-- WHY THIS FILE EXISTS. `0354` created `delivery_membership()` and `dispatch_customer_update_core()`
-- and revoked both from `public`, `anon` and `authenticated`; the ledger's static reader therefore
-- counts them in its "revoked from authenticated (server-only)" set. What `0354` did not carry is the
-- other half of the record — the `v_server_only` array every forward file retiring a function must
-- declare — so `tests/unit/writeRpcAnonGuard.test.ts` found the ledger naming two functions that no
-- file declares (63 declared against 65 retired).
--
-- This is the same shape as `0332` and `0330`, deliberately: a declaration file that re-applies the
-- revokes and then proves them, so it is not a comment that can drift. `0355`–`0358` build on these
-- functions and `0354` was already applied to staging when the gap surfaced, so the correction is a
-- new version rather than an edit. It changes no data, no column and no business rule.

DO $acl$
DECLARE
  v_server_only constant text[] := array[
    'delivery_membership',
    'dispatch_customer_update_core'
  ];
  v_name text;
BEGIN
  -- Asked by OID over every signature: `dispatch_customer_update_core` takes six arguments, and
  -- `has_function_privilege('…', 'public.name()', …)` would test a signature that does not exist.
  FOREACH v_name IN ARRAY v_server_only LOOP
    IF EXISTS (
      SELECT 1
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public'
         AND p.proname = v_name
         AND (has_function_privilege('anon', p.oid, 'EXECUTE')
           OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))
    ) THEN
      RAISE EXCEPTION '0359: % is still reachable by an API role', v_name;
    END IF;
  END LOOP;
END;
$acl$;

-- The same revokes, in the literal form the ledger reads, so a database that applies only the file
-- that declares a function still ends with the ACL this file promises.
revoke all on function public.delivery_membership() from public;
revoke all on function public.delivery_membership() from anon;
revoke all on function public.delivery_membership() from authenticated;

revoke all on function public.dispatch_customer_update_core(uuid, uuid, text, text, text, text) from public;
revoke all on function public.dispatch_customer_update_core(uuid, uuid, text, text, text, text) from anon;
revoke all on function public.dispatch_customer_update_core(uuid, uuid, text, text, text, text) from authenticated;
