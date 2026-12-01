-- 0361 — a sale tells the customer, in plain words, and only if the shop allows it.
--
-- WHY THIS FILE EXISTS. `0354` built one generator (`dispatch_customer_update_core`) that reads
-- the shop's delivery settings per channel and writes the in-app notification, the farmer app row
-- and the WhatsApp/SMS queue. Nothing called it for a sale: the screens could tell a customer
-- something by hand, and the reminder/invoice dispatchers used it, but the most common event in the
-- shop — a sale — said nothing to the person it was about.
--
-- WHAT IT DOES. A deferred constraint trigger runs once per sale at COMMIT, when its lines are
-- already written, and hands the generator a message the customer can read without knowing the
-- shop's vocabulary: what was bought, what it cost, what was paid, what is left, and where the
-- account now stands. The generator is what decides whether anything is sent: a channel set to
-- `off` is skipped, `manual` waits for the owner's approval, and a customer with no farmer app
-- profile simply has no app row (WhatsApp/SMS still queue, because the number is enough).
--
-- WHY DEFERRED. A row trigger on `sales` fires before `create_sale` inserts the lines, so it would
-- describe an empty basket. Deferring to commit means every line exists, and a transaction that
-- fails sends nothing. The dedupe key is the sale id, so a replay cannot write a second message.
--
-- WHY IT CANNOT BREAK THE SALE. The generator is wrapped: a message that cannot be built is a
-- warning in the log, never a failed sale. Money is the shop's business; a notification is not.
--
-- Additive: two functions, one trigger, one function comment. Replayable.

-- ── 1. The words ─────────────────────────────────────────────────────────────────────────────
/**
 * One sale, in the shop's own words. Reads only; no settings, no delivery.
 *
 * Kept separate from the trigger so the sentence can be inspected (and translated later) without
 * touching the delivery path. `items` names the first three lines and counts the rest, because a
 * customer reading a notification does not need the whole bill — the bill is in the app.
 */
CREATE OR REPLACE FUNCTION public.sale_update_message(p_sale_id uuid)
RETURNS TABLE (title text, body text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sale     public.sales;
  v_shop     text;
  v_customer text;
  v_items    text;
  v_lines    integer;
  v_balance  numeric := 0;
  v_money    text;
BEGIN
  SELECT * INTO v_sale FROM public.sales s WHERE s.id = p_sale_id;
  IF v_sale.id IS NULL THEN
    RETURN;
  END IF;

  SELECT s.name INTO v_shop FROM public.shops s WHERE s.id = v_sale.shop_id;
  SELECT c.name, COALESCE(c.outstanding_balance, 0)
    INTO v_customer, v_balance
    FROM public.customers c WHERE c.id = v_sale.customer_id;

  SELECT count(*) INTO v_lines FROM public.sale_items si WHERE si.sale_id = p_sale_id;

  SELECT string_agg(
           si.product_name ||
           CASE WHEN si.qty > 1 THEN ' ×' || trim(to_char(si.qty, 'FM999999990.##')) ELSE '' END,
           ', ' ORDER BY si.created_at, si.id)
    INTO v_items
    FROM (
      SELECT si.*, row_number() OVER (ORDER BY si.created_at, si.id) AS rn
        FROM public.sale_items si WHERE si.sale_id = p_sale_id
    ) si
   WHERE si.rn <= 3;

  IF v_items IS NULL THEN
    v_items := 'your purchase';
  ELSIF v_lines > 3 THEN
    v_items := v_items || ' and ' || (v_lines - 3) || ' more';
  END IF;

  v_money :=
    'Total Rs ' || trim(to_char(v_sale.total_amount, 'FM999999990.##')) ||
    CASE
      WHEN COALESCE(v_sale.amount_due, 0) > 0 THEN
        '; paid Rs ' || trim(to_char(COALESCE(v_sale.amount_paid, 0), 'FM999999990.##')) ||
        '; Rs ' || trim(to_char(v_sale.amount_due, 'FM999999990.##')) || ' on the account'
      WHEN COALESCE(v_sale.amount_paid, 0) > 0 THEN
        '; paid in full'
      ELSE ''
    END ||
    CASE
      -- Only speak about the balance when there IS one. The old tail said "Nothing is owed"
      -- under a bill that had just said 1,500 was on the account.
      WHEN v_balance > 0 THEN '. Balance with ' || COALESCE(v_shop, 'the shop') || ': Rs ' ||
                             trim(to_char(v_balance, 'FM999999990.##'))
      ELSE ''
    END || '.';

  title := COALESCE(v_shop, 'Your shop') || ' — sale recorded';
  body :=
    'Assalam-o-Alaikum ' || COALESCE(split_part(v_customer, ' ', 1), '') || '. ' ||
    'You bought ' || v_items || ' at ' || COALESCE(v_shop, 'the shop') || '. ' || v_money ||
    ' Thank you.';
  RETURN NEXT;
END;
$$;

COMMENT ON FUNCTION public.sale_update_message(uuid) IS
  'One sale as the customer reads it: the first three lines, total, paid, what is left and the balance. Read-only; the generator decides which channels carry it.';

REVOKE ALL ON FUNCTION public.sale_update_message(uuid) FROM PUBLIC, anon, authenticated;

-- ── 2. The trigger ───────────────────────────────────────────────────────────────────────────
/**
 * Tell the customer their sale happened — through the shop's own delivery settings.
 *
 * Deferred to commit: the lines exist by then, and a rolled-back sale says nothing. The exception
 * block is deliberate: a broken message must never turn a completed sale into a failed one.
 */
CREATE OR REPLACE FUNCTION public.notify_customer_of_sale()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_message record;
BEGIN
  IF NEW.customer_id IS NULL OR COALESCE(NEW.is_voided, false) THEN
    RETURN NEW;
  END IF;

  BEGIN
    SELECT * INTO v_message FROM public.sale_update_message(NEW.id);
    IF v_message.body IS NULL THEN
      RETURN NEW;
    END IF;

    PERFORM public.dispatch_customer_update_core(
      NEW.shop_id,
      NEW.customer_id,
      'sale',
      v_message.title,
      v_message.body,
      'sale:' || NEW.id::text
    );
  EXCEPTION WHEN OTHERS THEN
    -- The sale is the shop's record; the message is a courtesy. Never the other way round.
    RAISE WARNING '0361: sale % was not announced to the customer: %', NEW.id, SQLERRM;
  END;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notify_customer_of_sale_trg ON public.sales;
CREATE CONSTRAINT TRIGGER notify_customer_of_sale_trg
  AFTER INSERT ON public.sales
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_customer_of_sale();

REVOKE ALL ON FUNCTION public.notify_customer_of_sale() FROM PUBLIC, anon, authenticated;

-- The ledger's static reader counts a function revoked from `authenticated` as server-only, and
-- `tests/unit/writeRpcAnonGuard.test.ts` requires every such function to be DECLARED by the file
-- that retires it — the same array `0359` carries. Without this, the guard saw two retired names
-- that no file declared.
DO $acl$
DECLARE
  v_server_only constant text[] := array[
    'notify_customer_of_sale',
    'sale_update_message'
  ];
  v_name text;
BEGIN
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
      RAISE EXCEPTION '0361: % is still reachable by an API role', v_name;
    END IF;
  END LOOP;
END;
$acl$;

revoke all on function public.notify_customer_of_sale() from public;
revoke all on function public.notify_customer_of_sale() from anon;
revoke all on function public.notify_customer_of_sale() from authenticated;

revoke all on function public.sale_update_message(uuid) from public;
revoke all on function public.sale_update_message(uuid) from anon;
revoke all on function public.sale_update_message(uuid) from authenticated;

-- ── 3. The proof ─────────────────────────────────────────────────────────────────────────────
DO $proof$
DECLARE
  v_trigger integer;
  v_guard   text;
BEGIN
  SELECT count(*) INTO v_trigger
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relname = 'sales'
     AND t.tgname = 'notify_customer_of_sale_trg' AND NOT t.tgisinternal;
  IF v_trigger <> 1 THEN
    RAISE EXCEPTION '0361: the sale notification trigger is missing';
  END IF;

  SELECT pg_get_functiondef(p.oid) INTO v_guard
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'notify_customer_of_sale';
  IF position('dispatch_customer_update_core' in v_guard) = 0 THEN
    RAISE EXCEPTION '0361: the trigger does not go through the one generator';
  END IF;
  IF position('EXCEPTION WHEN OTHERS' in v_guard) = 0 THEN
    RAISE EXCEPTION '0361: a broken message could fail a sale';
  END IF;
END;
$proof$;
