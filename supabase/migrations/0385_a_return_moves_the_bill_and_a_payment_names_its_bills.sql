-- 0385 · a return moves the bill, the till knows the date, and a payment names its bills
--
-- Three gaps from docs/ERPNext-REFERENCE-GAPS.md, closed in the writer rather than on a screen:
--
--  1. A return lowered the customer balance but never the sale's own due, and a refund paid in
--     cash left no trace. The refund now settles the bill first and records the cash part.
--  2. Expired stock could be sold: product_variants.expiry_date existed and nothing read it.
--  3. inventory_movements.unit_cost was empty on every sale movement, so the ledger could not
--     say what the goods were worth when they left. It is written from the variant cost at the
--     moment of the move; an unknown cost stays NULL.
--
-- And one addition the reference showed we lacked: customer_payments was customer-level only, so
-- nobody could answer "which bill did this money settle". allocate_customer_payment() records the
-- oldest open bills a payment covers. Money left over stays unapplied, which is the advance.

-- ── 1. what a return did with the money ────────────────────────────────────
ALTER TABLE public.returns
  ADD COLUMN IF NOT EXISTS applied_to_due numeric(14,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS refunded_cash  numeric(14,4) NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.returns.applied_to_due IS
  'Part of total_refund that lowered the sale''s amount_due. The rest was paid out.';
COMMENT ON COLUMN public.returns.refunded_cash IS
  'Part of total_refund handed back to the customer. Never negative.';

-- ── 2. a payment names the bills it settles ────────────────────────────────
CREATE TABLE IF NOT EXISTS public.customer_payment_allocations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES public.customer_payments(id) ON DELETE CASCADE,
  sale_id    uuid NOT NULL REFERENCES public.sales(id) ON DELETE CASCADE,
  amount     numeric(14,2) NOT NULL CHECK (amount > 0),
  shop_id    uuid NOT NULL REFERENCES public.shops(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customer_payment_allocations_once UNIQUE (payment_id, sale_id)
);

CREATE INDEX IF NOT EXISTS idx_customer_payment_allocations_sale
  ON public.customer_payment_allocations(sale_id);

ALTER TABLE public.customer_payment_allocations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS customer_payment_allocations_read ON public.customer_payment_allocations;
CREATE POLICY customer_payment_allocations_read ON public.customer_payment_allocations
  FOR SELECT TO authenticated
  USING (shop_id = current_shop_id());

REVOKE ALL ON public.customer_payment_allocations FROM anon;
GRANT SELECT ON public.customer_payment_allocations TO authenticated;

CREATE OR REPLACE FUNCTION public.allocate_customer_payment(
  p_payment_id uuid, p_customer_id uuid, p_shop_id uuid, p_amount numeric
) RETURNS numeric
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_remaining numeric(14,2) := GREATEST(COALESCE(p_amount, 0), 0);
  v_applied   numeric(14,2);
  v_total     numeric(14,2) := 0;
  v_sale      record;
BEGIN
  IF v_remaining <= 0 OR p_payment_id IS NULL THEN RETURN 0; END IF;
  -- A retry (double submit, timeout) must not allocate the same money twice.
  IF EXISTS (SELECT 1 FROM customer_payment_allocations WHERE payment_id = p_payment_id) THEN
    RETURN 0;
  END IF;

  FOR v_sale IN
    SELECT id, amount_due
      FROM sales
     WHERE customer_id = p_customer_id
       AND shop_id = p_shop_id
       AND COALESCE(is_voided, false) = false
       AND amount_due > 0
     ORDER BY created_at, id
     FOR UPDATE
  LOOP
    EXIT WHEN v_remaining <= 0;

    v_applied := LEAST(v_remaining, v_sale.amount_due);

    INSERT INTO customer_payment_allocations(payment_id, sale_id, amount, shop_id)
    VALUES (p_payment_id, v_sale.id, v_applied, p_shop_id)
    ON CONFLICT (payment_id, sale_id) DO NOTHING;

    UPDATE sales
       SET amount_due = GREATEST(0, ROUND(amount_due - v_applied, 2)),
           updated_at = now()
     WHERE id = v_sale.id;

    v_remaining := ROUND(v_remaining - v_applied, 2);
    v_total := ROUND(v_total + v_applied, 2);
  END LOOP;

  RETURN v_total;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.allocate_customer_payment(uuid, uuid, uuid, numeric) TO authenticated;

-- ── 3. the writers ────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.create_sale_unchecked(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_sale_id uuid; v_sale_number text; v_resolved jsonb; v_shop_id uuid; v_actor uuid;
  v_customer_id uuid; v_total numeric(14,4):=0; v_paid numeric(14,4):=0; v_item jsonb;
  v_credit numeric(14,4):=0; v_outstanding numeric(14,4):=0; v_limit numeric(14,4):=0;
  v_stock_after numeric(14,4); v_stock_change numeric(14,4);
  v_expiry date;
  v_gross numeric(14,4); v_line_discount numeric(14,4); v_line numeric(14,4);
  v_discount numeric(14,4):=GREATEST(COALESCE((payload->>'discount')::numeric,0),0);
  v_due date;
BEGIN
  v_resolved:=resolve_shop_and_actor(NULLIF(payload->>'shopId','')::uuid,NULLIF(payload->>'userId','')::uuid,NULLIF(payload->>'createdBy','')::uuid);
  v_shop_id:=(v_resolved->>'shop_id')::uuid; v_actor:=(v_resolved->>'actor_id')::uuid;
  PERFORM authorize_business_action('sales.create',v_shop_id,NULLIF(payload->>'branchId','')::uuid);
  v_customer_id:=NULLIF(payload->>'customerId','')::uuid;
  v_paid:=COALESCE((payload->>'amountPaid')::numeric,0);
  v_sale_number:='SALE-'||LPAD(FLOOR(RANDOM()*99999)::text,5,'0');

  INSERT INTO sales(id,sale_number,customer_id,customer_name_snapshot,employee_id,employee_name,total_amount,discount,payment_type,payment_method,amount_paid,amount_due,due_date,status,shop_id,created_at,updated_at)
  VALUES(gen_random_uuid(),v_sale_number,v_customer_id,COALESCE((SELECT name FROM customers WHERE id=v_customer_id AND shop_id=v_shop_id),COALESCE(payload->>'customerName','Walk-in')),v_actor,COALESCE(payload->>'employeeName',(SELECT name FROM users WHERE id=v_actor)),0,0,COALESCE(payload->>'paymentType','full')::payment_type,COALESCE(payload->>'paymentMethod','cash')::payment_method,v_paid,0,NULLIF(COALESCE(payload->>'dueDate',payload->>'due_date'),'')::date,'completed',v_shop_id,now(),now()) RETURNING id INTO v_sale_id;
  -- Read back the date the row actually holds, rather than re-deriving it from the payload: the
  -- customer's date is the sale's date, whatever else happens to the payload on the way in.
  SELECT due_date INTO v_due FROM sales WHERE id=v_sale_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(payload->'items','[]'::jsonb)) LOOP
    v_gross:=ROUND((v_item->>'qty')::numeric*(v_item->>'unitPrice')::numeric,2);
    -- A line can never give back more than it is worth, whatever the screen sent.
    v_line_discount:=LEAST(GREATEST(COALESCE((v_item->>'discount')::numeric,0),0),v_gross);
    v_line:=ROUND(v_gross-v_line_discount,2);
    v_total:=v_total+v_line;
    IF NOT EXISTS(SELECT 1 FROM products p WHERE p.id=NULLIF(v_item->>'productId','')::uuid AND p.shop_id=v_shop_id) THEN RAISE EXCEPTION 'NOT_AUTHORIZED: product belongs to another tenant'; END IF;
    INSERT INTO sale_items(id,sale_id,product_id,variant_id,product_name,variant_name,qty,unit_price,unit_size,base_unit,line_total,discount)
    VALUES(gen_random_uuid(),v_sale_id,NULLIF(v_item->>'productId','')::uuid,NULLIF(v_item->>'variantId','')::uuid,v_item->>'productName',COALESCE(v_item->>'variantName',''),(v_item->>'qty')::numeric,(v_item->>'unitPrice')::numeric,COALESCE((v_item->>'unitSize')::numeric,1),COALESCE(v_item->>'baseUnit','piece'),v_line,v_line_discount);
    IF NULLIF(v_item->>'variantId','') IS NOT NULL THEN
      -- An expired pack cannot leave the shelf. The date is the shop's own promise to its
      -- customer, so the writer enforces it, not only the screen that offers the product.
      SELECT v.expiry_date INTO v_expiry FROM product_variants v WHERE v.id=(v_item->>'variantId')::uuid;
      IF v_expiry IS NOT NULL AND v_expiry < current_date THEN
        RAISE EXCEPTION 'EXPIRED_STOCK: % expired on %', COALESCE(v_item->>'productName','This pack'), to_char(v_expiry,'DD Mon YYYY');
      END IF;
      UPDATE product_variants SET stock_qty=stock_qty-(v_item->>'qty')::numeric WHERE id=(v_item->>'variantId')::uuid AND stock_qty >= (v_item->>'qty')::numeric;
      IF NOT FOUND THEN RAISE EXCEPTION 'INSUFFICIENT_STOCK'; END IF;
      -- The row that was missing: this line moved stock, so the ledger records it, with the
      -- values read from the same locked row the UPDATE just wrote.
      SELECT stock_qty INTO v_stock_after FROM product_variants WHERE id=(v_item->>'variantId')::uuid;
      v_stock_change:=-(v_item->>'qty')::numeric;
      -- The cost at the moment the goods left. A later purchase price must not rewrite what
      -- this movement was worth; an unknown cost stays NULL rather than pretending to be zero.
      INSERT INTO inventory_movements(product_id,variant_id,movement_type,qty_before,qty_change,qty_after,
        reference_type,reference_id,created_by,unit_cost)
      VALUES(NULLIF(v_item->>'productId','')::uuid,(v_item->>'variantId')::uuid,'sale',
        v_stock_after-v_stock_change,v_stock_change,v_stock_after,'sale',v_sale_id,v_actor,
        (SELECT NULLIF(v2.cost_price,0) FROM product_variants v2 WHERE v2.id=(v_item->>'variantId')::uuid));
    END IF;
  END LOOP;

  -- The bill's own discount comes off what the lines left, never below zero: a shop may give
  -- away the whole sale but cannot owe the customer money through a discount field.
  v_discount:=LEAST(v_discount,v_total);
  v_total:=ROUND(v_total-v_discount,2);

  -- The credit rule, measured on the part of this sale that is not being paid for now.
  v_credit:=GREATEST(0,v_total-v_paid);
  IF v_credit > 0 AND v_customer_id IS NOT NULL THEN
    SELECT COALESCE(outstanding_balance,0),COALESCE(credit_limit,0)
      INTO v_outstanding,v_limit
      FROM customers WHERE id=v_customer_id AND shop_id=v_shop_id;

    IF v_limit <= 0 THEN
      RAISE EXCEPTION 'CREDIT_LIMIT_REQUIRED: this customer has no credit limit, and a credit sale is measured against one';
    END IF;

    IF v_outstanding + v_credit > v_limit THEN
      IF app_is_admin() THEN
        INSERT INTO audit_events(user_id,action,entity_type,entity_id,details)
        VALUES(app_current_user_id(),'sale_credit_limit_override','sale',v_sale_id,
          jsonb_build_object('credit',v_credit,'outstandingBefore',v_outstanding,'creditLimit',v_limit,
                             'overBy',(v_outstanding+v_credit)-v_limit,'customerId',v_customer_id));
      ELSE
        RAISE EXCEPTION 'CREDIT_LIMIT_EXCEEDED: Rs. % of credit would bring the balance to Rs. %, over the Rs. % limit',
          v_credit, v_outstanding + v_credit, v_limit;
      END IF;
    END IF;
  END IF;

  UPDATE sales SET total_amount=v_total,discount=v_discount,amount_due=GREATEST(0,v_total-v_paid),updated_at=now() WHERE id=v_sale_id;

  IF v_customer_id IS NOT NULL THEN
    -- `total_paid` is the third member of the identity: bought = paid + owed. Without this
    -- line, cash taken at the counter was recorded on the sale and nowhere else.
    --
    -- The due date is the fourth thing this sale knows about the customer: a credit sale agreed
    -- for a date is that customer's due date on every screen that asks (0340).
    UPDATE customers
       SET outstanding_balance = outstanding_balance + (v_total - v_paid),
           total_purchases     = total_purchases + v_total,
           total_paid          = total_paid + v_paid,
           due_date            = CASE WHEN v_credit > 0 AND v_due IS NOT NULL THEN v_due ELSE due_date END,
           updated_at = now()
     WHERE id = v_customer_id AND shop_id = v_shop_id;
  END IF;

  RETURN jsonb_build_object('id',v_sale_id,'saleNumber',v_sale_number,'totalAmount',v_total,'discount',v_discount,'amountPaid',v_paid,'outstandingBalance',GREATEST(0,v_total-v_paid));
END;
$function$;

CREATE OR REPLACE FUNCTION public.process_return(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_id uuid;
  v_return_number text;
  v_sale_id uuid;
  v_customer_id uuid;
  v_total numeric(14,4) := 0;
  v_item jsonb;
  v_shop_id uuid;
  v_sale_shop uuid;
  v_resolution text;
  v_reason text;
  v_processed_by uuid;
  v_idempotency_key text;
  v_sale_is_voided boolean;
  v_sale_created timestamptz;
  v_sale_item_id uuid;
  v_sale_item_sale_id uuid;
  v_original_qty numeric;
  v_sale_item_unit_price numeric;
  v_already_returned numeric;
  v_request_qty numeric;
  v_request_price numeric;
  v_stock_after numeric(14,4);
  v_stock_change numeric(14,4);
  v_due numeric(14,4);
  v_applied numeric(14,4) := 0;
  v_cash numeric(14,4) := 0;
BEGIN
  PERFORM public.guard_operational_request('process_return',payload);
  v_sale_id := COALESCE(NULLIF(payload->>'saleId', '')::uuid, NULLIF(payload->>'sale_id', '')::uuid);
  v_customer_id := COALESCE(NULLIF(payload->>'customerId', '')::uuid, NULLIF(payload->>'customer_id', '')::uuid);
  v_resolution := COALESCE(payload->>'resolution', 'refund_cash');
  v_reason := NULLIF(trim(COALESCE(payload->>'reason', '')), '');
  v_idempotency_key := NULLIF(COALESCE(payload->>'idempotency_key', payload->>'idempotencyKey'), '');
  v_processed_by := COALESCE(
    app_current_user_id(),
    NULLIF(payload->>'processedBy', '')::uuid
  );

  SELECT shop_id INTO v_sale_shop FROM sales WHERE id = v_sale_id;
  PERFORM authorize_business_action('returns.create', COALESCE(v_sale_shop, current_shop_id()));

  IF v_sale_shop IS NULL THEN
    RAISE EXCEPTION 'SALE_NOT_FOUND: Sale does not exist in your organization';
  END IF;

  IF v_idempotency_key IS NOT NULL THEN
    SELECT r.id, r.return_number, r.total_refund
      INTO v_id, v_return_number, v_total
    FROM returns r
    WHERE r.shop_id = v_sale_shop AND r.idempotency_key = v_idempotency_key
    LIMIT 1;
    IF v_id IS NOT NULL THEN
      PERFORM public.guard_operational_request('process_return',payload);
 RETURN jsonb_build_object(
        'id', v_id, 'return_number', v_return_number,
        'total_refund', v_total, 'idempotent', true
      );
    END IF;
  END IF;

  v_total := 0; v_id := NULL; v_return_number := NULL;

  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED';
  END IF;

  SELECT created_at, is_voided INTO v_sale_created, v_sale_is_voided FROM sales WHERE id = v_sale_id;
  IF v_sale_created IS NULL THEN
    RAISE EXCEPTION 'SALE_NOT_FOUND: Sale does not exist in your organization';
  END IF;
  IF v_sale_is_voided THEN
    RAISE EXCEPTION 'SALE_VOIDED: Cannot return items from a voided sale';
  END IF;
  IF (now() - v_sale_created) > interval '30 days' THEN
    RAISE EXCEPTION 'RETURN_WINDOW_EXPIRED';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(payload->'items', '[]'::jsonb))
  LOOP
    v_sale_item_id := COALESCE(
      NULLIF(v_item->>'saleItemId', '')::uuid,
      NULLIF(v_item->>'sale_item_id', '')::uuid
    );
    v_request_qty := COALESCE(
      NULLIF(v_item->>'qty', '')::numeric,
      NULLIF(v_item->>'qty_to_return', '')::numeric
    );
    v_request_price := COALESCE(
      NULLIF(v_item->>'unitPrice', '')::numeric,
      NULLIF(v_item->>'unit_price', '')::numeric
    );

    SELECT si.sale_id, si.qty, si.unit_price
      INTO v_sale_item_sale_id, v_original_qty, v_sale_item_unit_price
    FROM sale_items si WHERE si.id = v_sale_item_id;

    IF v_sale_item_sale_id IS NULL THEN
      RAISE EXCEPTION 'SALE_ITEM_NOT_FOUND';
    END IF;
    IF v_sale_item_sale_id IS DISTINCT FROM v_sale_id THEN
      RAISE EXCEPTION 'ITEM_NOT_OWNED: That item belongs to a different sale';
    END IF;
    IF v_request_qty IS NULL OR v_request_qty <= 0 THEN
      RAISE EXCEPTION 'INVALID_QTY: Return quantity must be greater than zero';
    END IF;

    SELECT COALESCE(SUM(ri.qty_to_return), 0) INTO v_already_returned
    FROM return_items ri JOIN returns r ON r.id = ri.return_id
    WHERE ri.sale_item_id = v_sale_item_id AND r.sale_id = v_sale_id;

    IF v_already_returned + v_request_qty > v_original_qty THEN
      RAISE EXCEPTION 'EXCESS_RETURN: Cannot return more than the sold quantity for this item';
    END IF;

    IF v_request_price IS NOT NULL AND v_request_price > v_sale_item_unit_price THEN
      RAISE EXCEPTION 'REFUND_EXCEEDS_SALE_PRICE: Refund cannot exceed the original sale price for this item';
    END IF;
  END LOOP;

  v_shop_id := v_sale_shop;
  v_return_number := 'RET-' || LPAD(FLOOR(RANDOM()*99999)::text, 5, '0');

  BEGIN
    INSERT INTO returns (
      id, return_number, sale_id, customer_id, customer_name,
      total_refund, resolution, reason, processed_by, processed_by_name,
      shop_id, idempotency_key, created_at, updated_at
    ) VALUES (
      gen_random_uuid(), v_return_number, v_sale_id, v_customer_id,
      COALESCE(payload->>'customerName', 'Customer'),
      0, v_resolution, v_reason, v_processed_by,
      (SELECT name FROM users WHERE id = v_processed_by),
      v_shop_id, v_idempotency_key, now(), now()
    )
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    SELECT r.id, r.return_number, r.total_refund
      INTO v_id, v_return_number, v_total
    FROM returns r
    WHERE r.shop_id = v_shop_id AND r.idempotency_key = v_idempotency_key
    LIMIT 1;
    PERFORM public.guard_operational_request('process_return',payload);
 RETURN jsonb_build_object(
      'id', v_id, 'return_number', v_return_number,
      'total_refund', v_total, 'idempotent', true
    );
  END;

  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(payload->'items', '[]'::jsonb))
  LOOP
    v_total := v_total + ROUND((v_item->>'qty')::numeric * (v_item->>'unitPrice')::numeric, 2);

    INSERT INTO return_items (
      id, return_id, sale_item_id, product_id, product_name,
      variant_id, variant_name, qty_to_return, unit_price, refund_amount,
      created_at
    ) VALUES (
      gen_random_uuid(), v_id,
      NULLIF(v_item->>'saleItemId', '')::uuid,
      NULLIF(v_item->>'productId', '')::uuid,
      v_item->>'productName',
      NULLIF(v_item->>'variantId', '')::uuid,
      COALESCE(v_item->>'variantName', ''),
      (v_item->>'qty')::numeric,
      (v_item->>'unitPrice')::numeric,
      ROUND((v_item->>'qty')::numeric * (v_item->>'unitPrice')::numeric, 2),
      now()
    );

    IF COALESCE((v_item->>'restock')::boolean, false) THEN
      IF (v_item->>'variantId')::uuid IS NOT NULL THEN
        UPDATE product_variants SET stock_qty = stock_qty + (v_item->>'qty')::numeric
          WHERE id = (v_item->>'variantId')::uuid;
        -- Inside `IF restock` on purpose: a return that does NOT put the goods back must not
        -- claim stock came back. The ledger follows the stock, not the paperwork.
        SELECT stock_qty INTO v_stock_after FROM product_variants WHERE id = (v_item->>'variantId')::uuid;
        v_stock_change := (v_item->>'qty')::numeric;
        INSERT INTO inventory_movements (product_id, variant_id, movement_type, qty_before, qty_change, qty_after,
          reference_type, reference_id, created_by)
        VALUES (NULLIF(v_item->>'productId','')::uuid, (v_item->>'variantId')::uuid, 'return',
          v_stock_after - v_stock_change, v_stock_change, v_stock_after, 'return', v_id, v_processed_by);
      END IF;
    END IF;
  END LOOP;

  -- A refund first settles what this sale still owes; only the remainder leaves the till as cash.
  -- Before this, a returned credit sale kept its due on one screen and lost the customer balance
  -- on another, and a cash refund was invisible.
  SELECT COALESCE(amount_due, 0) INTO v_due FROM sales WHERE id = v_sale_id FOR UPDATE;
  v_applied := LEAST(COALESCE(v_due, 0), v_total);
  v_cash := ROUND(v_total - v_applied, 2);

  UPDATE sales
     SET amount_due = GREATEST(0, ROUND(amount_due - v_applied, 2)),
         updated_at = now()
   WHERE id = v_sale_id;

  UPDATE returns
     SET total_refund = v_total, applied_to_due = v_applied, refunded_cash = v_cash
   WHERE id = v_id;

  IF v_customer_id IS NOT NULL THEN
    UPDATE customers SET
      outstanding_balance = GREATEST(0, outstanding_balance - v_applied),
      updated_at = now()
    WHERE id = v_customer_id;
  END IF;

  INSERT INTO audit_events(user_id, action, entity_type, entity_id, details)
  VALUES (v_processed_by, 'return_processed', 'return', v_id,
    jsonb_build_object('saleId', v_sale_id, 'totalRefund', v_total));

  PERFORM public.guard_operational_request('process_return',payload);
 RETURN jsonb_build_object(
    'id', v_id, 'return_number', v_return_number,
    'total_refund', v_total,
    'applied_to_due', v_applied,
    'refunded_cash', v_cash
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.record_customer_payment(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_actor uuid;
  v_customer_id uuid;
  v_total_amount numeric(14,2);
  v_notes text;
  v_new_balance numeric(14,2);
  v_payment_group_id uuid;
  v_single_id uuid;
  v_split jsonb;
  v_split_idx integer := 0;
  v_idempotency_key text;
  v_existing record;
  v_shop uuid;
BEGIN
  PERFORM public.guard_operational_request('record_customer_payment',payload);
  v_actor := app_current_user_id();
  v_customer_id := (payload->>'customerId')::uuid;

  SELECT shop_id INTO v_shop FROM customers WHERE id = v_customer_id;
  PERFORM authorize_business_action('customers.payments', COALESCE(v_shop, current_shop_id()));

  v_notes := payload->>'notes';

  -- Extract idempotency key (accept both snake_case and camelCase)
  v_idempotency_key := NULLIF(COALESCE(
    payload->>'idempotency_key',
    payload->>'idempotencyKey'
  ), '');

  -- ─── IDEMPOTENCY CHECK (fast path) ────────────────────────────────────
  IF v_idempotency_key IS NOT NULL THEN
    SELECT payment_group_id INTO v_payment_group_id
    FROM customer_payments
    WHERE idempotency_key = v_idempotency_key
    LIMIT 1;

    IF FOUND THEN
      SELECT SUM(amount), MAX(balance_after) INTO v_total_amount, v_new_balance
      FROM customer_payments
      WHERE payment_group_id = v_payment_group_id;

      PERFORM public.guard_operational_request('record_customer_payment',payload);
 RETURN jsonb_build_object(
        'id', v_payment_group_id,
        'balanceAfter', COALESCE(v_new_balance, 0),
        'splitCount', (SELECT count(*)::int FROM customer_payments WHERE payment_group_id = v_payment_group_id),
        'totalAmount', COALESCE(v_total_amount, 0),
        'idempotent', true
      );
    END IF;
  END IF;

  -- ─── Validate customer exists ──────────────────────────────────────────
  IF NOT EXISTS (SELECT 1 FROM customers WHERE id = v_customer_id) THEN
    RAISE EXCEPTION 'CUSTOMER_NOT_FOUND: Customer does not exist';
  END IF;

  -- ─── Split payment path ───────────────────────────────────────────────
  IF payload ? 'splits' AND jsonb_array_length(payload->'splits') > 0 THEN

    v_total_amount := 0;
    FOR v_split IN SELECT * FROM jsonb_array_elements(payload->'splits')
    LOOP
      IF (v_split->>'amount')::numeric <= 0 THEN
        RAISE EXCEPTION 'INVALID_SPLIT: Each split amount must be positive';
      END IF;
      IF v_split->>'method' IS NULL OR v_split->>'method' = '' THEN
        RAISE EXCEPTION 'INVALID_SPLIT: Each split must have a payment method';
      END IF;
      v_total_amount := v_total_amount + (v_split->>'amount')::numeric;
    END LOOP;

    IF v_total_amount <= 0 THEN
      RAISE EXCEPTION 'INVALID_SPLIT: Total split amount must be positive';
    END IF;

    v_payment_group_id := gen_random_uuid();
    v_split := payload->'splits'->0;

    BEGIN
      INSERT INTO customer_payments (id, customer_id, amount, method, notes,
        balance_after, payment_group_id, split_index, idempotency_key, created_at)
      VALUES (v_payment_group_id, v_customer_id,
        (v_split->>'amount')::numeric,
        (v_split->>'method')::payment_method,
        v_notes, 0, v_payment_group_id, 0,
        v_idempotency_key, now());

      FOR v_split_idx IN 1 .. jsonb_array_length(payload->'splits') - 1
      LOOP
        v_split := payload->'splits'->v_split_idx;

        INSERT INTO customer_payments (id, customer_id, amount, method, notes,
          balance_after, payment_group_id, split_index, idempotency_key, created_at)
        VALUES (gen_random_uuid(), v_customer_id,
          (v_split->>'amount')::numeric,
          (v_split->>'method')::payment_method,
          v_notes, 0, v_payment_group_id, v_split_idx,
          NULL, now());
      END LOOP;

    EXCEPTION WHEN unique_violation THEN
      SELECT payment_group_id INTO v_payment_group_id
      FROM customer_payments
      WHERE idempotency_key = v_idempotency_key
      LIMIT 1;

      SELECT SUM(amount), MAX(balance_after) INTO v_total_amount, v_new_balance
      FROM customer_payments
      WHERE payment_group_id = v_payment_group_id;

      PERFORM public.guard_operational_request('record_customer_payment',payload);
 RETURN jsonb_build_object(
        'id', v_payment_group_id,
        'balanceAfter', COALESCE(v_new_balance, 0),
        'splitCount', (SELECT count(*)::int FROM customer_payments WHERE payment_group_id = v_payment_group_id),
        'totalAmount', COALESCE(v_total_amount, 0),
        'idempotent', true
      );
    END;

    UPDATE customers
    SET outstanding_balance = GREATEST(0, outstanding_balance - v_total_amount),
        total_paid = total_paid + v_total_amount,
        updated_at = now()
    WHERE id = v_customer_id
    RETURNING outstanding_balance INTO v_new_balance;

    UPDATE customer_payments
    SET balance_after = v_new_balance
    WHERE payment_group_id = v_payment_group_id;

    -- The customer paid; which bills it settles is now a fact, oldest first.
    PERFORM allocate_customer_payment(v_payment_group_id, v_customer_id, v_shop, v_total_amount);

    INSERT INTO audit_events(user_id, action, entity_type, entity_id, details)
    VALUES (v_actor, 'customer_payment_recorded', 'customer', v_customer_id,
      jsonb_build_object('amount', v_total_amount, 'splitCount', jsonb_array_length(payload->'splits')));

    PERFORM public.guard_operational_request('record_customer_payment',payload);
 RETURN jsonb_build_object(
      'id', v_payment_group_id,
      'balanceAfter', COALESCE(v_new_balance, 0),
      'splitCount', jsonb_array_length(payload->'splits'),
      'totalAmount', v_total_amount
    );

  -- ─── Single payment path (backward compatible) ────────────────────────
  ELSE
    v_total_amount := COALESCE((payload->>'amount')::numeric, 0);
    v_single_id := gen_random_uuid();

    BEGIN
      INSERT INTO customer_payments (id, customer_id, amount, method, notes,
        balance_after, payment_group_id, split_index, idempotency_key, created_at)
      VALUES (v_single_id, v_customer_id, v_total_amount,
        COALESCE((payload->>'method')::payment_method, 'cash'),
        v_notes, 0, v_single_id, 0,
        v_idempotency_key, now());

    EXCEPTION WHEN unique_violation THEN
      SELECT payment_group_id, balance_after INTO v_payment_group_id, v_new_balance
      FROM customer_payments
      WHERE idempotency_key = v_idempotency_key
      LIMIT 1;

      SELECT SUM(amount) INTO v_total_amount
      FROM customer_payments
      WHERE payment_group_id = v_payment_group_id;

      PERFORM public.guard_operational_request('record_customer_payment',payload);
 RETURN jsonb_build_object(
        'id', v_payment_group_id,
        'balanceAfter', COALESCE(v_new_balance, 0),
        'idempotent', true
      );
    END;

    UPDATE customers
    SET outstanding_balance = GREATEST(0, outstanding_balance - v_total_amount),
        total_paid = total_paid + v_total_amount,
        updated_at = now()
    WHERE id = v_customer_id
    RETURNING outstanding_balance INTO v_new_balance;

    UPDATE customer_payments
    SET balance_after = v_new_balance
    WHERE id = v_single_id;

    PERFORM allocate_customer_payment(v_single_id, v_customer_id, v_shop, v_total_amount);

    INSERT INTO audit_events(user_id, action, entity_type, entity_id, details)
    VALUES (v_actor, 'customer_payment_recorded', 'customer', v_customer_id,
      jsonb_build_object('amount', v_total_amount));

    PERFORM public.guard_operational_request('record_customer_payment',payload);
 RETURN jsonb_build_object('id', v_single_id, 'balanceAfter', COALESCE(v_new_balance, 0));
  END IF;
END;
$function$;
