-- 0363 — the service role can still read the impact.
--
-- WHY THIS FILE EXISTS. `0360` re-created `analyze_table_impact(text, text)` with its recorded
-- `0077` body. A replaced function keeps its OWNER but not the grants that an environment had
-- added out of band; on staging the function now answers `permission denied` to `service_role`,
-- which broke QA's Impact Intelligence scenarios (measured 2026-12-01, run 46745272306:
-- "permission denied for function analyze_table_impact", 14 integration failures).
--
-- The local stack still had the grant, which is why the suite was green there: a privilege
-- difference between two environments is invisible to a test that runs on one of them. This file
-- makes the intended contract explicit in the repository instead.
--
-- WHAT IT GRANTS. EXECUTE to `service_role` only — the server-side suite and the assistant's
-- internal reads. It does not widen `anon` (must stay refused) and does not touch the signed-in
-- role, which already holds EXECUTE. Additive and replayable; one grant and one proof.

GRANT EXECUTE ON FUNCTION public.analyze_table_impact(text, text) TO service_role;

DO $proof$
BEGIN
  IF NOT has_function_privilege('service_role', 'public.analyze_table_impact(text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION '0363: the service role still cannot read the impact';
  END IF;
  -- The signed-in role keeps the read door it already had; this file only restores the
  -- server-side one. It deliberately does not change any other role's access.
  IF NOT has_function_privilege('authenticated', 'public.analyze_table_impact(text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION '0363: the signed-in role lost the impact reader';
  END IF;
END;
$proof$;
