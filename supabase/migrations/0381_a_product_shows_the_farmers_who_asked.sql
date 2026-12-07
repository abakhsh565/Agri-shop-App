-- 0381 — a product shows the farmers who asked for it.
--
-- WHY. The Farmer App sends a products request with `request_lines` (0371/0373), but the only
-- screen that could answer it was the farmer's conversation. An owner looking at the product
-- itself could not see that three farmers were waiting on that exact pack, so the request sat
-- in Messages until somebody remembered to open each conversation.
--
-- WHAT THIS DOES. Adds one read-only RPC, `get_product_farmer_requests(p_product_id)`, which
-- resolves the caller's own shop, proves the product belongs to it, and returns every open
-- request that names the product in its lines. The line's `product_id` is the precise match
-- when the Farmer App sends one; the product's own name is the fallback for requests written
-- before that key existed, because the lines are the only product reference the database has.
-- A request with several products appears on each of their pages, with its full line list, so
-- the owner can see the other items before answering the whole order.
--
-- APPROVAL IS NOT REINVENTED. The buttons call the existing
-- `decide_farmer_credit_request(request, accept, note)` (0373), which writes the answer into
-- the conversation, notifies the farmer and audits the decision. This file writes no stock,
-- money, customer or membership row; `create_sale` remains the only writer of a credit sale.
--
-- SECURITY. The table is server-owned and every client grant is revoked. This function is
-- SECURITY DEFINER with a pinned search_path, resolves the shop from the caller's membership
-- (never from a client parameter), refuses a product outside that shop, is revoked from
-- `public`/`anon`, and is granted only to `authenticated`. It returns farmer identity only to
-- the shop that already owns the conversation.
--
-- Additive and replayable; depends on `farmer_credit_requests`, `marketplace_farmers` and
-- `products`.

create or replace function public.get_product_farmer_requests(p_product_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_member  public.memberships;
  v_product public.products;
begin
  if p_product_id is null then
    raise exception 'VALIDATION: a product is required';
  end if;

  -- The shop is the caller's own membership, never a parameter: a product id from another
  -- business must be a NOT_FOUND, not a probe that reveals it exists.
  v_member := public.owner_membership_for_farmers();

  select p.* into v_product
    from public.products p
   where p.id = p_product_id
     and p.shop_id = v_member.tenant_id;

  if v_product.id is null then
    raise exception 'NOT_FOUND: that product is not part of this business';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', r.id,
             'status', r.status,
             'farmer_id', r.farmer_id,
             'farmer_name', f.name,
             'farmer_phone', f.phone,
             'farmer_village', f.village,
             'requested_amount', r.requested_amount,
             'request_lines', r.request_lines,
             'payment_type', r.payment_type,
             'pay_now', r.pay_now,
             'delivery_option', r.delivery_option,
             'created_at', r.created_at
           ) order by r.created_at desc)
      from public.farmer_credit_requests r
      join public.marketplace_farmers f on f.id = r.farmer_id
     where r.shop_id = v_member.tenant_id
       and r.status in ('submitted', 'offer_sent')
       and exists (
         select 1
           from jsonb_array_elements(coalesce(r.request_lines, '[]'::jsonb)) as line
          where line ->> 'product_id' = p_product_id::text
             or lower(btrim(coalesce(line ->> 'name', ''))) = lower(btrim(v_product.name))
       )
  ), '[]'::jsonb);
end;
$$;

comment on function public.get_product_farmer_requests(uuid) is
  'Open Farmer App product requests for one product in the caller''s own shop. Matches a request line by product_id, or by the product name for requests written before that key existed. Read-only; approval goes through decide_farmer_credit_request.';

revoke all on function public.get_product_farmer_requests(uuid) from public, anon;
grant execute on function public.get_product_farmer_requests(uuid) to authenticated;

-- The proof block refuses a promotion that would ship an open door or a half-applied function.
do $$
begin
  if not exists (
    select 1 from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'get_product_farmer_requests'
  ) then
    raise exception '0381: get_product_farmer_requests is missing after the create';
  end if;

  if has_function_privilege('anon', 'public.get_product_farmer_requests(uuid)', 'EXECUTE') then
    raise exception '0381: anon can execute get_product_farmer_requests';
  end if;

  if not has_function_privilege('authenticated', 'public.get_product_farmer_requests(uuid)', 'EXECUTE') then
    raise exception '0381: authenticated cannot execute get_product_farmer_requests';
  end if;
end $$;
