-- 0384 — the farmer app's key cannot read the dealer's thread.
--
-- WHAT WAS WRONG. 0325 created `get_farmer_thread(uuid)` for signed-in shop members and revoked it
-- from PUBLIC and `anon`. Production's later restatements of that function (recorded there through
-- 0371) re-created it without the revoke, so the live ACL still lets the anonymous key execute it.
-- Measured read-only on production 2026-12-07 while preparing the 0338–0383 batch: 0338's own
-- proof refuses the schema with
--   `0338: the dealer thread is readable with the farmer app's key`
-- and the rehearsal therefore refuses the whole batch before writing anything.
--
-- WHY A FORWARD FILE. 0325 and 0371 are recorded in staging's ledger and production's, so they are
-- not edited. This is the one statement that restores what those files intended, with a proof that
-- fails if either role's access is not exactly right afterwards.
--
-- Not additive to any row: ACL only. Replayable, and a no-op where the grant is already absent.

revoke all on function public.get_farmer_thread(uuid) from public, anon;
grant execute on function public.get_farmer_thread(uuid) to authenticated;

do $$
begin
  if to_regprocedure('public.get_farmer_thread(uuid)') is null then
    raise exception '0384: get_farmer_thread is missing';
  end if;
  if has_function_privilege('anon', 'public.get_farmer_thread(uuid)', 'EXECUTE') then
    raise exception '0384: the farmer app''s key can still read the dealer thread';
  end if;
  if not has_function_privilege('authenticated', 'public.get_farmer_thread(uuid)', 'EXECUTE') then
    raise exception '0384: a signed-in shop member can no longer read the thread';
  end if;
end;
$$;
