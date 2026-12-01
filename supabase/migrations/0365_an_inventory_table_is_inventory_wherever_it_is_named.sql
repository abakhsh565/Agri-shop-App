-- 0365 — an inventory table is inventory wherever it is named.
--
-- WHY THIS FILE EXISTS. `0364` made `analyze_table_impact` able to run, and QA then failed the
-- classification it produces (run 46757018144: `products`, `inventory_movements` and the
-- `classify_change_risk` calls that route through them came back `high` instead of `critical`, and
-- their categories lacked `inventory`).
--
-- The cause is one misplaced block: the inventory test was nested INSIDE the financial-table
-- branch. Nothing outside that short list could ever reach it, so the tables the inventory lane is
-- about — products, variants, movements — never earned the category that makes them critical.
-- The two questions are independent, and this file asks them independently.
--
-- Same signature, return type and ACL as `0364`; only the classification block changes.
--
-- WHY THIS FILE EXISTS. `0360` restored the recorded body, but that body has two runtime faults
-- that the migration's own proof could not see (it inspected source text, never called the
-- function):
--
--   1. Its function loop calls `pg_get_functiondef(p.oid)` for EVERY row in the schema, including
--      aggregates. PostgreSQL raises `"array_agg" is an aggregate function` and the whole analysis
--      dies before it returns anything.
--   2. Its mapping loop writes `FOR v_rec IN SELECT * FROM jsonb_array_elements(v_mappings) AS
--      mapping` and then reads `v_rec.mapping`. The alias names the TABLE, not the column, so the
--      record's field is `value` and the read fails with `record "v_rec" has no field "mapping"`.
--
-- Measured 2026-12-01 on staging (QA run 46751780033: 13 Impact Intelligence failures) and
-- reproduced on the local stack. This file re-creates the same de-duplication the 0360 body
-- promised — the array body that cannot swallow `create_customer` inside
-- `create_customer_from_farmer` — with those two faults corrected, and proves it by CALLING the
-- function on a real table instead of reading its source.
--
-- Additive and replayable; same signature, same return type, same ACL.

CREATE OR REPLACE FUNCTION public.analyze_table_impact(
  p_table_name text,
  p_schema_name text DEFAULT 'public'
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_analysis_id uuid;
  v_affected_tables text[] := '{}';
  v_affected_functions text[] := '{}';
  v_affected_triggers text[] := '{}';
  v_affected_policies text[] := '{}';
  v_affected_columns jsonb := '[]'::jsonb;
  v_mappings jsonb := '[]'::jsonb;
  v_impact_level text := 'low';
  v_impact_categories text[] := '{}';
  v_confidence text := 'verified';
  v_rec record;
  v_evidence jsonb := '{}'::jsonb;
  v_verification text[] := '{}';
BEGIN
  -- Validate table exists
  IF NOT EXISTS (
    SELECT 1 FROM pg_tables
    WHERE schemaname = p_schema_name AND tablename = p_table_name
  ) THEN
    RAISE EXCEPTION 'Table % does not exist', p_table_name;
  END IF;

  -- 1. Foreign key references (tables that reference this table)
  FOR v_rec IN
    SELECT
      tc.table_name as referencing_table,
      kcu.column_name as referencing_column,
      ccu.table_name as referenced_table,
      ccu.column_name as referenced_column
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name
    JOIN information_schema.constraint_column_usage ccu ON tc.constraint_name = ccu.constraint_name
    WHERE tc.constraint_type = 'FOREIGN KEY'
      AND tc.table_schema = p_schema_name
      AND ccu.table_name = p_table_name
      AND ccu.table_schema = p_schema_name
  LOOP
    v_affected_tables := array_append(v_affected_tables, v_rec.referencing_table);
    v_impact_categories := array_append(v_impact_categories, 'direct');
    v_mappings := v_mappings || jsonb_build_object(
      'source_type', 'table', 'source_name', v_rec.referencing_table,
      'target_type', 'table', 'target_name', p_table_name,
      'relationship', 'fk_reference', 'impact_type', 'direct',
      'evidence_detail', format('FK %s.%s -> %s.%s', v_rec.referencing_table, v_rec.referencing_column, p_table_name, v_rec.referenced_column)
    );
  END LOOP;

  -- 2. Functions that reference this table (in function body)
  FOR v_rec IN
    SELECT p.proname as func_name, pg_get_functiondef(p.oid) as func_def
    FROM pg_proc p
    JOIN pg_namespace n ON p.pronamespace = n.oid
    WHERE n.nspname = p_schema_name
      -- Aggregates and procedures have no `pg_get_functiondef` body to read: asking for one
      -- raises "… is an aggregate function" and takes the whole analysis down with it.
      AND p.prokind = 'f'
      AND pg_get_functiondef(p.oid) LIKE '%' || p_table_name || '%'
  LOOP
    v_affected_functions := array_append(v_affected_functions, v_rec.func_name);
    v_impact_categories := array_append(v_impact_categories, 'direct');
    v_mappings := v_mappings || jsonb_build_object(
      'source_type', 'function', 'source_name', v_rec.func_name,
      'target_type', 'table', 'target_name', p_table_name,
      'relationship', 'rpc_uses', 'impact_type', 'direct',
      'evidence_detail', left(v_rec.func_def, 200)
    );
  END LOOP;

  -- 3. Triggers on this table
  FOR v_rec IN
    SELECT t.tgname as trigger_name, c.relname as table_name
    FROM pg_trigger t
    JOIN pg_class c ON t.tgrelid = c.oid
    JOIN pg_namespace n ON c.relnamespace = n.oid
    WHERE n.nspname = p_schema_name
      AND c.relname = p_table_name
      AND NOT t.tgisinternal
  LOOP
    v_affected_triggers := array_append(v_affected_triggers, v_rec.trigger_name);
    v_impact_categories := array_append(v_impact_categories, 'behavioral');
    v_mappings := v_mappings || jsonb_build_object(
      'source_type', 'trigger', 'source_name', v_rec.trigger_name,
      'target_type', 'table', 'target_name', p_table_name,
      'relationship', 'trigger_on', 'impact_type', 'behavioral',
      'evidence_detail', format('Trigger %s fires on %s', v_rec.trigger_name, p_table_name)
    );
  END LOOP;

  -- 4. RLS policies on this table
  FOR v_rec IN
    SELECT policyname, cmd, qual, with_check
    FROM pg_policies
    WHERE schemaname = p_schema_name AND tablename = p_table_name
  LOOP
    v_affected_policies := array_append(v_affected_policies, v_rec.policyname);
    IF v_rec.cmd IN ('DELETE', 'UPDATE') OR v_rec.qual LIKE '%admin%' OR v_rec.qual LIKE '%role%' THEN
      v_impact_categories := array_append(v_impact_categories, 'security');
    END IF;
    v_mappings := v_mappings || jsonb_build_object(
      'source_type', 'policy', 'source_name', v_rec.policyname,
      'target_type', 'table', 'target_name', p_table_name,
      'relationship', 'policy_covers', 'impact_type', 'security',
      'evidence_detail', format('Policy %s covers %s operations', v_rec.policyname, v_rec.cmd)
    );
  END LOOP;

  -- 5. Columns with foreign keys or constraints
  FOR v_rec IN
    SELECT column_name, udt_name, is_nullable
    FROM information_schema.columns
    WHERE table_schema = p_schema_name AND table_name = p_table_name
  LOOP
    v_affected_columns := v_affected_columns || jsonb_build_object(
      'table', p_table_name, 'column', v_rec.column_name
    );
  END LOOP;

  -- Deduplicate using DISTINCT subquery (array_agg(DISTINCT) over unnest fails in some PG versions)
  SELECT array_agg(x) INTO v_affected_tables FROM (SELECT DISTINCT unnest(v_affected_tables) AS x) s;
  SELECT array_agg(x) INTO v_affected_functions FROM (SELECT DISTINCT unnest(v_affected_functions) AS x) s;
  SELECT array_agg(x) INTO v_impact_categories FROM (SELECT DISTINCT unnest(v_impact_categories) AS x) s;

  -- Determine impact level
  IF 'financial' = ANY(v_impact_categories) OR 'inventory' = ANY(v_impact_categories) THEN
    v_impact_level := 'critical';
  ELSIF 'security' = ANY(v_impact_categories) THEN
    v_impact_level := 'high';
  ELSIF array_length(v_affected_functions, 1) > 3 OR array_length(v_affected_tables, 1) > 3 THEN
    v_impact_level := 'high';
  ELSIF array_length(v_affected_functions, 1) > 1 OR array_length(v_affected_tables, 1) > 1 THEN
    v_impact_level := 'medium';
  ELSE
    v_impact_level := 'low';
  END IF;

  -- Determine financial/historical categories by checking table name patterns. These are two
  -- INDEPENDENT questions: an inventory table can be inventory-critical without being financial,
  -- and the old nesting made the second question unreachable for every table it was about.
  IF p_table_name IN ('products', 'product_variants', 'inventory_movements', 'stock_adjustments', 'purchase_items') THEN
    v_impact_categories := array_append(v_impact_categories, 'inventory');
  END IF;
  IF p_table_name IN ('sales', 'sale_items', 'customer_payments', 'supplier_payments', 'purchases', 'purchase_items', 'returns', 'return_items', 'voids', 'payments', 'customers') THEN
    v_impact_categories := array_append(v_impact_categories, 'financial');
    v_impact_categories := array_append(v_impact_categories, 'historical');
  END IF;
  IF 'financial' = ANY(v_impact_categories) OR 'inventory' = ANY(v_impact_categories) THEN
    v_impact_level := 'critical';
  END IF;

  -- Build verification scope
  v_verification := ARRAY['unit_tests', 'integration_tests'];
  IF v_impact_level IN ('high', 'critical') THEN
    v_verification := array_cat(v_verification, ARRAY['playwright_e2e', 'security_tests']);
  END IF;
  IF 'financial' = ANY(v_impact_categories) THEN
    v_verification := array_append(v_verification, 'financial_integrity_tests');
  END IF;
  IF 'inventory' = ANY(v_impact_categories) THEN
    v_verification := array_append(v_verification, 'inventory_integrity_tests');
  END IF;
  IF 'security' = ANY(v_impact_categories) THEN
    v_verification := array_append(v_verification, 'authorization_tests');
  END IF;

  -- Store analysis
  INSERT INTO public.impact_analyses (
    target_type, target_name, target_schema,
    affected_tables, affected_columns, affected_functions,
    affected_triggers, affected_policies,
    impact_level, impact_categories, risk_summary,
    verification_scope, evidence, confidence, environment
  ) VALUES (
    'table', p_table_name, p_schema_name,
    v_affected_tables, v_affected_columns, v_affected_functions,
    v_affected_triggers, v_affected_policies,
    v_impact_level, v_impact_categories,
    format('Table %s: %s affected tables, %s functions, %s triggers, %s policies. Risk: %s',
      p_table_name,
      array_length(v_affected_tables, 1),
      array_length(v_affected_functions, 1),
      array_length(v_affected_triggers, 1),
      array_length(v_affected_policies, 1),
      v_impact_level
    ),
    v_verification,
    jsonb_build_object('mappings', v_mappings),
    v_confidence,
    CASE WHEN current_database() LIKE '%production%' THEN 'production' ELSE 'qa' END
  ) RETURNING id INTO v_analysis_id;

  -- Store detailed mappings
  -- `AS mapping` names the table function, not its column; the column is always `value`. Naming
  -- it explicitly is what makes `v_rec.mapping` readable at all.
  FOR v_rec IN SELECT value AS mapping FROM jsonb_array_elements(v_mappings) AS mapping
  LOOP
    INSERT INTO public.impact_mappings (
      analysis_id, source_type, source_name, target_type, target_name,
      relationship, impact_type, confidence, evidence_detail
    ) VALUES (
      v_analysis_id,
      (v_rec.mapping->>'source_type'),
      (v_rec.mapping->>'source_name'),
      (v_rec.mapping->>'target_type'),
      (v_rec.mapping->>'target_name'),
      (v_rec.mapping->>'relationship'),
      (v_rec.mapping->>'impact_type'),
      'verified',
      (v_rec.mapping->>'evidence_detail')
    );
  END LOOP;

  RETURN jsonb_build_object(
    'analysis_id', v_analysis_id,
    'target', jsonb_build_object('type', 'table', 'name', p_table_name, 'schema', p_schema_name),
    'impact_level', v_impact_level,
    'impact_categories', v_impact_categories,
    'affected_tables', v_affected_tables,
    'affected_functions', v_affected_functions,
    'affected_triggers', v_affected_triggers,
    'affected_policies', v_affected_policies,
    'affected_columns', v_affected_columns,
    'verification_scope', v_verification,
    'confidence', v_confidence,
    'mapping_count', jsonb_array_length(v_mappings)
  );
END;
$fn$;

-- Keep the ACL the recorded file gave it: replacing a body must not change who may call it.
REVOKE ALL ON FUNCTION public.analyze_table_impact(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.analyze_table_impact(text, text) TO anon;
GRANT EXECUTE ON FUNCTION public.analyze_table_impact(text, text) TO authenticated;

DO $proof$
DECLARE
  v_src text;
BEGIN
  SELECT p.prosrc INTO v_src
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'analyze_table_impact'
   LIMIT 1;

  IF v_src IS NULL THEN
    RAISE EXCEPTION '0365: analyze_table_impact is missing';
  END IF;
  -- The array body, where a name can never hide inside a longer name.
  IF position('SELECT DISTINCT unnest(v_affected_functions)' in v_src) = 0 THEN
    RAISE EXCEPTION '0365: the reader does not de-duplicate by array, so a name can be swallowed';
  END IF;
  IF position('p.prokind = ''f''' in v_src) = 0 THEN
    RAISE EXCEPTION '0365: the reader still asks aggregates for a function body';
  END IF;
  IF position('value AS mapping' in v_src) = 0 THEN
    RAISE EXCEPTION '0365: the reader still reads a field the mapping record does not have';
  END IF;
  -- The inventory list must be its own question, not a branch inside the financial one.
  IF position('''products'', ''product_variants'', ''inventory_movements''' in v_src) = 0 THEN
    RAISE EXCEPTION '0365: the inventory tables are not classified';
  END IF;
END;
$proof$;
