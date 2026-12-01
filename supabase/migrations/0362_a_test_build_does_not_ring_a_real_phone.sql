-- 0362 — a test build does not ring a real phone.
--
-- WHY THIS FILE EXISTS. Owner-reported 2026-12-01: every time the GitHub QA/E2E run exercised
-- staging, a notification arrived on his own phone. The targeting itself was correct — `0329`
-- stores one device token per account, and `send-push` asks for exactly that recipient's live
-- devices and nothing else; there is no FCM topic and no all-devices call anywhere in the
-- pipeline. What was missing is the other half of the rule: a STAGING backend uses the same
-- Firebase project as production, so any device signed into an account whose events the tests
-- generate is a real phone. The data shows exactly that: staging's queue holds thousands of rows
-- marked sent to test accounts (`Perm Test Admin`, `Destruct Test Admin`, `QA Admin`), which is
-- only possible if a real installation's token had been moved onto those accounts by a sign-in
-- on that phone. The events were test events; the phone was not.
--
-- WHAT CHANGES. A delivery row can now be SUPPRESSED: `skipped_at` plus a reason. Suppression is
-- not delivery (`sent_at` still means FCM accepted it) and it is not failure (`attempts` still
-- counts FCM refusals), so the log stops lying in either direction. The sender writes this state
-- when it is running on a non-production backend; the cron tick stops waking the queue for rows
-- that are already settled.
--
-- WHY A COLUMN AND NOT A DELETE. The row is the evidence of what a test run did. Deleting it
-- would hide the very leak this file closes; keeping it visible with a reason is what makes the
-- next audit answerable.
--
-- WHY THE SENDER DECIDES. The database cannot tell which Firebase project it is: the same schema
-- is restored into dev, staging and production. The edge function CAN — `SUPABASE_URL` names the
-- project it runs against — so the environment rule lives with the only process that talks to
-- Google. The switch is `PUSH_ALLOW_NON_PRODUCTION=true`, for the deliberate case of testing the
-- push pipeline itself on staging; unset, a non-production backend sends nothing to a phone.
--
-- Additive and replayable: two nullable columns, one replaced partial index, one replaced tick.

-- ── 1. The column that says "not sent, and not going to be" ─────────────────────────────────
ALTER TABLE public.push_deliveries
  ADD COLUMN IF NOT EXISTS skipped_at  timestamptz,
  ADD COLUMN IF NOT EXISTS skip_reason text;

COMMENT ON COLUMN public.push_deliveries.skipped_at IS
  'Settled without sending (a non-production backend, or an explicitly suppressed recipient). Never delivered, never to be retried; distinct from sent_at, which means FCM accepted the message.';
COMMENT ON COLUMN public.push_deliveries.skip_reason IS
  'Why the row was suppressed — shown to the owner and kept as evidence of what an environment did.';

-- The tick and the sender both read "still worth sending". A partial index on the exact predicate
-- keeps that lookup cheap after a long staging run fills the table with suppressed test rows.
DROP INDEX IF EXISTS public.push_deliveries_pending;
CREATE INDEX IF NOT EXISTS push_deliveries_pending
  ON public.push_deliveries (created_at)
  WHERE sent_at IS NULL AND skipped_at IS NULL;

-- ── 2. The tick stops waking for settled rows ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.push_dispatch_tick()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_url     text;
  v_secret  text;
  v_request bigint;
BEGIN
  -- Nothing waiting: no request, no row touched. Suppressed rows are settled and must not keep a
  -- test environment POSTing every minute for the rest of its life.
  IF NOT EXISTS (
    SELECT 1
      FROM public.push_deliveries
     WHERE sent_at IS NULL
       AND skipped_at IS NULL
       AND attempts < 5
  ) THEN
    RETURN NULL;
  END IF;

  IF to_regclass('vault.decrypted_secrets') IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT decrypted_secret INTO v_url
    FROM vault.decrypted_secrets
   WHERE name = 'push_dispatch_url';
  SELECT decrypted_secret INTO v_secret
    FROM vault.decrypted_secrets
   WHERE name = 'push_dispatch_secret';

  IF v_url IS NULL OR v_secret IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT net.http_post(
    url                  := v_url,
    headers              := jsonb_build_object(
                              'Content-Type',   'application/json',
                              'x-push-secret',  v_secret
                            ),
    body                 := '{}'::jsonb,
    timeout_milliseconds := 15000
  ) INTO v_request;

  RETURN v_request;
END;
$$;

COMMENT ON FUNCTION public.push_dispatch_tick() IS
  'Cron entry point: POSTs to send-push only when an unsent, unsuppressed delivery is waiting. Reads the URL and x-push-secret from Vault; returns null and sends nothing when the queue is empty, fully settled, or the environment is not configured.';

-- ── 3. The proof ────────────────────────────────────────────────────────────────────────────
DO $proof$
DECLARE
  v_predicate text;
  v_tick      text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'push_deliveries'
       AND column_name = 'skipped_at'
  ) THEN
    RAISE EXCEPTION '0362: push_deliveries has no skipped_at column';
  END IF;

  SELECT pg_get_expr(i.indpred, i.indrelid) INTO v_predicate
    FROM pg_index i
    JOIN pg_class c ON c.oid = i.indexrelid
   WHERE c.relname = 'push_deliveries_pending';
  IF v_predicate IS NULL OR position('skipped_at' in v_predicate) = 0 THEN
    RAISE EXCEPTION '0362: the pending index still wakes suppressed rows';
  END IF;

  SELECT pg_get_functiondef(p.oid) INTO v_tick
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'push_dispatch_tick';
  IF position('skipped_at IS NULL' in v_tick) = 0 THEN
    RAISE EXCEPTION '0362: the dispatcher tick still counts suppressed rows as waiting';
  END IF;

  IF has_table_privilege('anon', 'public.push_deliveries', 'SELECT')
     OR has_table_privilege('authenticated', 'public.push_deliveries', 'SELECT') THEN
    RAISE EXCEPTION '0362: a client role can read the delivery queue';
  END IF;
END;
$proof$;
