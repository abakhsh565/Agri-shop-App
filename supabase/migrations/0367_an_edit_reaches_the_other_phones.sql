-- ═══════════════════════════════════════════════════════════════════════════════
-- 0367 — An edit reaches the other devices, not just the device that made it
--
-- The owner reported (2026-11-25) that a product photo or a customer photo changed on one phone
-- did not appear on the employee's phone, and that Co-Owner screens went stale the same way. The
-- realtime wiring was there: every store subscribes to its table, and `supabase_realtime` already
-- publishes them (0144/0199). What was missing is the piece RLS needs.
--
-- Supabase Realtime evaluates the table's RLS policies against the subscriber's JWT before it
-- hands over a row. For an UPDATE or a DELETE it needs the WHOLE old row to do that, and a table
-- with the default replica identity only carries the primary key in the WAL. The result is silent:
-- INSERTs arrive, UPDATEs (every image change, every price change, every edit) are never delivered
-- to anybody, on any device — owner, Co-Owner or employee.
--
-- So the tables the app subscribes to are marked REPLICA IDENTITY FULL. That is the documented
-- requirement for row-level security with postgres_changes, and it is what makes a photo saved on
-- one phone appear on another without a reload.
--
-- Cost, stated honestly: a FULL replica identity writes the previous row into the WAL on every
-- UPDATE. These are the tables the shop actually watches live, and the alternative is screens
-- that only look real-time until someone edits something.
--
-- Additive and replayable: setting a replica identity repeatedly is the same as setting it once,
-- and nothing about the rows, policies, grants or functions changes.
-- ═══════════════════════════════════════════════════════════════════════════════

DO $realtime$
DECLARE
  -- Exactly the tables the stores subscribe to (`table: "…"` in src/stores/*.ts).
  v_tables constant text[] := ARRAY[
    'products',
    'product_variants',
    'product_categories',
    'product_units',
    'product_classification_profiles',
    'customers',
    'companies',
    'sales',
    'notifications',
    'users'
  ];
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY v_tables LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relname = v_table AND c.relkind = 'r'
    ) THEN
      CONTINUE;
    END IF;

    EXECUTE format('ALTER TABLE public.%I REPLICA IDENTITY FULL', v_table);

    -- A subscribed table that is not published gets no events at all, whatever its identity is.
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = v_table
    ) THEN
      IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        EXECUTE 'CREATE PUBLICATION supabase_realtime';
      END IF;
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
    END IF;
  END LOOP;
END;
$realtime$;

-- The proof: every visitor of the dashboard, the employee app and the Co-Owner screens reads
-- these through one of these feeds, and an UPDATE on any of them must carry the whole row.
DO $proof$
DECLARE
  v_missing text;
BEGIN
  SELECT string_agg(c.relname, ', ' ORDER BY c.relname) INTO v_missing
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND c.relkind = 'r'
     AND c.relname = ANY (ARRAY['products', 'product_variants', 'product_categories',
                                'product_units', 'product_classification_profiles',
                                'customers', 'companies', 'sales', 'notifications', 'users'])
     AND c.relreplident <> 'f';
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION '0367: an edit would still be silent on these tables: %', v_missing;
  END IF;

  SELECT string_agg(t.name, ', ' ORDER BY t.name) INTO v_missing
    FROM unnest(ARRAY['products', 'product_variants', 'product_categories', 'product_units',
                      'product_classification_profiles', 'customers', 'companies', 'sales',
                      'notifications', 'users']) AS t(name)
   WHERE EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                  WHERE n.nspname = 'public' AND c.relname = t.name AND c.relkind = 'r')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables
                      WHERE pubname = 'supabase_realtime' AND schemaname = 'public'
                        AND tablename = t.name);
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION '0367: a subscribed table is not published, so it carries no events: %', v_missing;
  END IF;
END;
$proof$;
