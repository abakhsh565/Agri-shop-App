-- 0369 — the shelf starts with a bill.
--
-- TWO HOLES, ONE MIGRATION.
--
-- 1. Adding a product asked for opening stock and a cost price, then wrote the stock as an
--    `adjustment` movement carrying the cost — and nothing else. The shop had bought that stock
--    from the supplier named on the form, but no purchase bill, no payment and no payable were
--    ever recorded, so `companies.outstanding_payable` was short by every first delivery and the
--    supplier's ledger could not explain where the stock came from. This file adds one function
--    that creates the product and its bill in a single transaction: `create_product` writes the
--    catalogue, `create_purchase` receives the stock. Either both happen or neither does.
--
-- 2. 0304 restated `create_purchase` from 0224 to fix a uuid column, and in doing so it dropped
--    two things 0258 had added: the delivery advance is no longer written into
--    `supplier_payments`, and `purchases.payment_method` is no longer written at all. The
--    balance function still subtracts that advance (0258), so the money is counted but invisible
--    in every payments screen — the exact defect 0258 fixed. The function is restated here with
--    0258's behaviour and 0304's uuid fix together.
--
-- Nothing here invents a debt: a bill is recorded only when the caller asked for one, only for a
-- saved supplier, and only with `purchases.create`. Without it the product is created exactly as
-- before — opening stock as a movements-only beginning, no payable invented.

-- ── 1. Purchase takes the advance, and remembers how it was paid ──────────────────────────────
CREATE OR REPLACE FUNCTION public.create_purchase(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_id uuid;
  v_number text;
  v_total numeric(14,4):=0;
  v_paid numeric(14,4);
  v_item jsonb;
  v_company_name text;
  v_shop_id uuid;
  v_resolved jsonb;
  v_actor uuid;
  v_key text;
  v_existing record;
  v_qty numeric(14,4);
  v_unit numeric(14,4);
  v_line numeric(14,4);
  v_sell numeric(14,4);
  v_before numeric(14,4);
  v_after numeric(14,4);
  v_method public.payment_method := 'cash';
  v_branch uuid;
BEGIN
  PERFORM public.guard_operational_request('create_purchase',payload);
  v_actor := app_current_user_id();
  v_resolved:=resolve_shop_and_actor(NULLIF(payload->>'shopId','')::uuid,NULLIF(payload->>'userId','')::uuid,NULLIF(payload->>'createdBy','')::uuid);
  v_shop_id:=(v_resolved->>'shop_id')::uuid;
  PERFORM authorize_business_action('purchases.create',v_shop_id,NULLIF(payload->>'branchId','')::uuid);

  v_key := NULLIF(COALESCE(payload->>'idempotencyKey', payload->>'idempotency_key'), '');
  IF v_key IS NOT NULL THEN
    SELECT p.id, p.purchase_number, p.total_amount, p.amount_due
      INTO v_existing
      FROM purchases p
     WHERE p.idempotency_key = v_key AND p.shop_id = v_shop_id
     LIMIT 1;

    IF v_existing.id IS NOT NULL THEN
      PERFORM public.guard_operational_request('create_purchase',payload);
      RETURN jsonb_build_object(
        'id', v_existing.id,
        'purchaseNumber', v_existing.purchase_number,
        'totalAmount', v_existing.total_amount,
        'outstandingPayable', COALESCE(v_existing.amount_due, 0),
        'idempotent', true
      );
    END IF;
  END IF;

  -- How the advance was handed over. A word the enum does not know is treated as cash: the
  -- delivery is the job, and refusing it over a label would leave the stock uncounted.
  BEGIN
    v_method := COALESCE(NULLIF(payload->>'paymentMethod',''), 'cash')::public.payment_method;
  EXCEPTION WHEN invalid_text_representation THEN
    v_method := 'cash';
  END;

  v_number:='PUR-'||LPAD(FLOOR(RANDOM()*99999)::text,5,'0');
  v_paid:=COALESCE((payload->>'amountPaid')::numeric,0);
  SELECT name INTO v_company_name FROM companies WHERE id=(payload->>'companyId')::uuid AND shop_id=v_shop_id;

  BEGIN
    INSERT INTO purchases(id,purchase_number,company_id,company_name,total_amount,amount_paid,amount_due,status,notes,shop_id,recorded_by,payment_method,idempotency_key,created_at,updated_at)
    VALUES(gen_random_uuid(),v_number,NULLIF(payload->>'companyId','')::uuid,COALESCE(v_company_name,'Unknown'),0,v_paid,0,'completed',payload->>'note',v_shop_id,v_actor,v_method,v_key,now(),now())
    RETURNING id, branch_id INTO v_id, v_branch;
  EXCEPTION WHEN unique_violation THEN
    SELECT p.id, p.purchase_number, p.total_amount, p.amount_due
      INTO v_existing
      FROM purchases p
     WHERE p.idempotency_key = v_key AND p.shop_id = v_shop_id
     LIMIT 1;

    PERFORM public.guard_operational_request('create_purchase',payload);
    RETURN jsonb_build_object(
      'id', v_existing.id,
      'purchaseNumber', v_existing.purchase_number,
      'totalAmount', v_existing.total_amount,
      'outstandingPayable', COALESCE(v_existing.amount_due, 0),
      'idempotent', true
    );
  END;

  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(payload->'items','[]'::jsonb)) LOOP
    v_qty := COALESCE((v_item->>'qty')::numeric, 0);
    v_unit := COALESCE((v_item->>'costPrice')::numeric, 0);
    v_line := COALESCE((v_item->>'lineTotal')::numeric, v_qty * v_unit);
    v_total := v_total + v_line;

    INSERT INTO purchase_items(id,purchase_id,product_id,product_name,variant_id,variant_name,qty,unit_price,unit_size,base_unit,line_total)
    VALUES(gen_random_uuid(),v_id,NULLIF(v_item->>'productId','')::uuid,v_item->>'productName',NULLIF(v_item->>'variantId','')::uuid,COALESCE(v_item->>'variantName',''),v_qty,v_unit,COALESCE((v_item->>'unitSize')::numeric,1),COALESCE(v_item->>'baseUnit','piece'),v_line);

    IF NULLIF(v_item->>'variantId','') IS NOT NULL THEN
      v_sell := COALESCE((v_item->>'sellingPrice')::numeric, 0);
      SELECT stock_qty INTO v_before FROM product_variants WHERE id = (v_item->>'variantId')::uuid FOR UPDATE;
      v_before := COALESCE(v_before, 0);
      v_after := v_before + v_qty;
      UPDATE product_variants
         SET stock_qty = v_after,
             cost_price    = CASE WHEN v_unit > 0 THEN v_unit ELSE cost_price END,
             selling_price = CASE WHEN v_sell > 0 THEN v_sell ELSE selling_price END
       WHERE id = (v_item->>'variantId')::uuid;

      INSERT INTO inventory_movements (product_id, variant_id, movement_type, qty_before, qty_change, qty_after,
        reference_type, reference_id, unit_cost, created_by, created_at)
      VALUES (NULLIF(v_item->>'productId','')::uuid, (v_item->>'variantId')::uuid, 'purchase', v_before, v_qty, v_after,
        'purchase', v_id, v_unit, v_actor, now());
    END IF;
  END LOOP;

  -- A bill cannot be paid more than it is worth: the surplus belongs in a payment of its own.
  v_paid := LEAST(GREATEST(COALESCE(v_paid, 0), 0), v_total);

  UPDATE purchases
     SET total_amount=v_total,
         amount_paid=v_paid,
         amount_due=GREATEST(0,v_total-v_paid),
         updated_at=now()
   WHERE id=v_id
   RETURNING branch_id INTO v_branch;

  -- Money that left the shop is written where every other supplier payment lives, linked to the
  -- bill it settled. The unique index on `purchase_id` is what makes a replay unable to pay it
  -- twice; the idempotency key above only guards the purchase row itself.
  IF v_paid > 0 AND NULLIF(payload->>'companyId','') IS NOT NULL THEN
    -- `supplier_payments.recorded_by` is uuid on staging and production and varchar on a
    -- development database that was adopted before 0303. The value is the same actor either
    -- way; only the column type decides whether it travels as uuid or as its text form, so
    -- read the type rather than assuming one and failing on the other environment.
    IF (SELECT data_type FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'supplier_payments'
           AND column_name = 'recorded_by') = 'uuid' THEN
      INSERT INTO supplier_payments (id, company_id, amount, method, recorded_by, branch_id,
                                     purchase_id, created_at)
      VALUES (gen_random_uuid(), (payload->>'companyId')::uuid, v_paid, v_method, v_actor,
              v_branch, v_id, now())
      ON CONFLICT DO NOTHING;
    ELSE
      INSERT INTO supplier_payments (id, company_id, amount, method, recorded_by, branch_id,
                                     purchase_id, created_at)
      VALUES (gen_random_uuid(), (payload->>'companyId')::uuid, v_paid, v_method, v_actor::text,
              v_branch, v_id, now())
      ON CONFLICT DO NOTHING;
    END IF;
  END IF;

  IF NULLIF(payload->>'companyId','') IS NOT NULL THEN
    UPDATE companies
       SET outstanding_payable=GREATEST(0, COALESCE(outstanding_payable,0)+(v_total-v_paid)),
           total_purchases=COALESCE(total_purchases,0)+v_total,
           updated_at=now()
     WHERE id=(payload->>'companyId')::uuid AND shop_id=v_shop_id;
  END IF;

  INSERT INTO audit_events(user_id, action, entity_type, entity_id, details)
  VALUES (v_actor, 'purchase_recorded', 'purchase', v_id,
          jsonb_build_object('purchaseNumber', v_number, 'totalAmount', v_total, 'amountPaid', v_paid, 'shopId', v_shop_id));

  PERFORM public.guard_operational_request('create_purchase',payload);
  RETURN jsonb_build_object('id',v_id,'purchaseNumber',v_number,'totalAmount',v_total,
                            'amountPaid',v_paid,'outstandingPayable',GREATEST(0,v_total-v_paid));
END; $function$
;

GRANT EXECUTE ON FUNCTION public.create_purchase(jsonb) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.create_purchase(jsonb) FROM public, anon;

COMMENT ON FUNCTION public.create_purchase(jsonb) IS
  'Records a purchase bill: items, stock, the advance (as a supplier_payments row linked to the bill), the payment method and the supplier payable. Idempotent by key.';

-- ── 2. A product and its first bill, together or not at all ──────────────────────────────────
CREATE OR REPLACE FUNCTION public.create_product_with_opening_purchase(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_resolved jsonb;
  v_shop_id uuid;
  v_branch_id uuid;
  v_bill jsonb;
  v_billing boolean := false;
  v_company_id uuid;
  v_key text;
  v_existing record;
  v_existing_product uuid;
  v_variants jsonb;
  v_product jsonb;
  v_product_id uuid;
  v_item jsonb;
  v_variant record;
  v_qty numeric(14,4);
  v_cost numeric(14,4);
  v_sell numeric(14,4);
  v_size numeric(14,4);
  v_total numeric(14,4) := 0;
  v_paid numeric(14,4) := 0;
  v_method public.payment_method := 'cash';
  v_items jsonb := '[]'::jsonb;
  v_purchase jsonb := NULL;
BEGIN
  v_resolved := resolve_shop_and_actor(NULLIF(payload->>'shopId','')::uuid, NULLIF(payload->>'userId','')::uuid, NULLIF(payload->>'createdBy','')::uuid);
  v_shop_id := (v_resolved->>'shop_id')::uuid;
  v_branch_id := NULLIF(payload->>'branchId','')::uuid;

  v_bill := CASE WHEN jsonb_typeof(payload->'bill') = 'object' THEN payload->'bill' ELSE NULL END;
  v_billing := v_bill IS NOT NULL;

  IF v_billing THEN
    -- Checked before anything is written, so a caller who may add products but not record
    -- purchases gets a clean refusal instead of a product that quietly has no bill.
    PERFORM authorize_business_action('purchases.create', v_shop_id, v_branch_id);

    IF NULLIF(payload->>'companyId','') IS NOT NULL THEN
      SELECT id INTO v_company_id FROM companies WHERE id = (payload->>'companyId')::uuid AND shop_id = v_shop_id;
    ELSIF NULLIF(payload->>'company','') IS NOT NULL THEN
      SELECT id INTO v_company_id
        FROM companies
       WHERE shop_id = v_shop_id AND lower(btrim(name)) = lower(btrim(payload->>'company'))
       LIMIT 1;
    END IF;

    -- A bill is a debt to a real supplier. Recording it against "Unknown" would invent money
    -- owed to somebody who cannot be paid.
    IF v_company_id IS NULL THEN
      RAISE EXCEPTION 'SUPPLIER_SAVED_REQUIRED: save this supplier before recording the bill against them';
    END IF;

    v_key := NULLIF(COALESCE(v_bill->>'idempotencyKey', payload->>'idempotencyKey'), '');
    IF v_key IS NOT NULL THEN
      SELECT p.id, p.purchase_number, p.total_amount, p.amount_due
        INTO v_existing
        FROM purchases p
       WHERE p.idempotency_key = v_key AND p.shop_id = v_shop_id
       LIMIT 1;

      IF v_existing.id IS NOT NULL THEN
        -- A retry after a lost response must not create the product a second time.
        SELECT pi.product_id INTO v_existing_product
          FROM purchase_items pi WHERE pi.purchase_id = v_existing.id LIMIT 1;
        RETURN jsonb_build_object(
          'id', v_existing_product,
          'purchaseNumber', v_existing.purchase_number,
          'totalAmount', v_existing.total_amount,
          'outstandingPayable', COALESCE(v_existing.amount_due, 0),
          'idempotent', true
        );
      END IF;
    END IF;
  END IF;

  -- When a bill is being recorded the purchase counts the stock in. `create_product` is told
  -- zero opening stock so the shelf cannot be received twice, once as an adjustment and once
  -- as a delivery.
  v_variants := COALESCE(payload->'variants','[]'::jsonb);
  IF v_billing THEN
    SELECT COALESCE(jsonb_agg(jsonb_set(v, '{stockQty}', '0'::jsonb) ORDER BY ord), '[]'::jsonb)
      INTO v_variants
      FROM jsonb_array_elements(v_variants) WITH ORDINALITY AS t(v, ord);
  END IF;

  v_product := public.create_product_with_classification(
    jsonb_set(payload, '{variants}', v_variants, true)
  );
  v_product_id := (v_product->>'id')::uuid;

  IF v_billing THEN
    FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(payload->'variants','[]'::jsonb)) LOOP
      v_qty := GREATEST(COALESCE((v_item->>'stockQty')::numeric, 0), 0);
      CONTINUE WHEN v_qty <= 0;
      v_cost := COALESCE((v_item->>'costPrice')::numeric, 0);
      v_sell := COALESCE((v_item->>'sellingPrice')::numeric, 0);
      v_size := GREATEST(COALESCE(NULLIF((v_item->>'unitSize')::numeric, 0), 1), 0.001);

      -- A pack is identified by its size inside its own product — the form refuses two packs of
      -- one size — so the variant the purchase should receive is exactly that row.
      v_variant := NULL;
      SELECT pv.id, pv.name, pv.unit_size INTO v_variant
        FROM product_variants pv
       WHERE pv.product_id = v_product_id AND pv.unit_size = v_size
       ORDER BY pv.id
       LIMIT 1;
      IF v_variant.id IS NULL THEN
        SELECT pv.id, pv.name, pv.unit_size INTO v_variant
          FROM product_variants pv
         WHERE pv.product_id = v_product_id AND pv.name = COALESCE(v_item->>'name','')
         ORDER BY pv.id
         LIMIT 1;
      END IF;
      IF v_variant.id IS NULL THEN
        RAISE EXCEPTION 'VARIANT_NOT_FOUND: the opening stock could not be matched to a pack';
      END IF;

      v_total := v_total + v_qty * v_cost;
      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'productId', v_product_id,
        'productName', v_product->>'name',
        'variantId', v_variant.id,
        'variantName', v_variant.name,
        'qty', v_qty,
        'costPrice', v_cost,
        'sellingPrice', v_sell,
        'unitSize', v_variant.unit_size,
        'baseUnit', COALESCE(payload->>'baseUnit','piece'),
        'lineTotal', v_qty * v_cost
      ));
    END LOOP;

    IF v_total > 0 THEN
      -- Nothing paid is a statement, not an omission: absent means the whole bill was paid.
      v_paid := LEAST(GREATEST(COALESCE((v_bill->>'amountPaid')::numeric, v_total), 0), v_total);
      BEGIN
        v_method := COALESCE(NULLIF(v_bill->>'method',''), 'cash')::public.payment_method;
      EXCEPTION WHEN invalid_text_representation THEN
        v_method := 'cash';
      END;

      v_purchase := public.create_purchase(jsonb_build_object(
        'companyId', v_company_id,
        'amountPaid', v_paid,
        'paymentMethod', v_method,
        'note', NULLIF(v_bill->>'note',''),
        'branchId', payload->>'branchId',
        'idempotencyKey', v_key,
        'items', v_items
      ));
    END IF;
  END IF;

  RETURN v_product || jsonb_build_object(
    'purchase', v_purchase,
    'billTotal', v_total,
    'amountPaid', v_paid,
    'outstandingPayable', CASE WHEN v_purchase IS NULL THEN 0 ELSE COALESCE((v_purchase->>'outstandingPayable')::numeric, 0) END
  );
END;
$function$
;

COMMENT ON FUNCTION public.create_product_with_opening_purchase(jsonb) IS
  'Creates a product and, when `bill` is given, records its opening stock as a purchase bill with the amount paid, method and supplier payable — in one transaction. Opening stock is counted once, by the purchase. Requires products.create and, for a bill, purchases.create; an unsaved supplier is refused (SUPPLIER_SAVED_REQUIRED).';

REVOKE ALL ON FUNCTION public.create_product_with_opening_purchase(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_product_with_opening_purchase(jsonb) TO authenticated;

-- ── 3. Self-checks: the two properties this file exists to guarantee ────────────────────────
DO $$
DECLARE
  v_src text;
BEGIN
  SELECT pg_get_functiondef(oid) INTO v_src FROM pg_proc
   WHERE proname = 'create_purchase' AND pg_function_is_visible(oid);
  IF v_src IS NULL THEN
    RAISE EXCEPTION '0369: create_purchase missing after restatement';
  END IF;
  IF v_src NOT LIKE '%v_shop_id,v_actor,v_method%' THEN
    RAISE EXCEPTION '0369: purchases.recorded_by no longer receives the uuid actor (0304 regression)';
  END IF;
  IF v_src NOT LIKE '%INSERT INTO supplier_payments%' THEN
    RAISE EXCEPTION '0369: create_purchase no longer writes the advance into supplier_payments';
  END IF;
  -- The payment ledger's actor column is uuid on staging/production and varchar on an adopted
  -- development stack; the function must handle both rather than pick one and break the other.
  IF v_src NOT LIKE '%information_schema.columns%' OR v_src NOT LIKE '%v_actor::text%' THEN
    RAISE EXCEPTION '0369: create_purchase does not branch on supplier_payments.recorded_by type';
  END IF;
  IF v_src NOT LIKE '%payment_method%' THEN
    RAISE EXCEPTION '0369: create_purchase no longer records how the advance was paid';
  END IF;

  SELECT pg_get_functiondef(oid) INTO v_src FROM pg_proc
   WHERE proname = 'create_product_with_opening_purchase' AND pg_function_is_visible(oid);
  IF v_src IS NULL THEN
    RAISE EXCEPTION '0369: create_product_with_opening_purchase was not created';
  END IF;
  IF v_src NOT LIKE '%purchases.create%' THEN
    RAISE EXCEPTION '0369: the new RPC does not check purchases.create';
  END IF;
  RAISE NOTICE '0369: opening stock can be a bill, and an advance is a payment again';
END $$;
