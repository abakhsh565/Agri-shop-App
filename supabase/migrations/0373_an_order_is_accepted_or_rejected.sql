-- 0373 — an order is accepted or rejected, and it says how it will be paid.
--
-- WHY. The farmer app now sends a real order: the products, the total, HOW the farmer will pay
-- (full or credit), how much he pays now, a delivery choice and a note. The dealer's screen only
-- ever showed an amount and a sentence, then asked the shop to invent an offer, send it back, and
-- wait for the farmer to answer again. That is a negotiation the farmer never asked for: he has
-- already said what he wants and how he will pay, so the shop's decision is one word — accept or
-- reject.
--
-- WHAT THIS DOES.
--   • `farmer_credit_requests.payment_type`  `full` or `credit`.
--   • `farmer_credit_requests.pay_now`       what the farmer pays at the counter (0 on full credit).
--   • `farmer_credit_requests.delivery_option` how he wants it delivered ("Standard", picked up…).
--   • `farmer_api_create_credit_request` takes the three, validates them and stores them.
--   • `get_farmer_thread` returns them, so the dealer's card can show the decision it is making.
--   • NEW `decide_farmer_credit_request(request, accept, note)`: the shop answers in one tap.
--     It moves the request to `accepted`/`declined`, writes the answer into the conversation (the
--     0329 trigger then queues it for the farmer and pushes it), and audits the decision. Repeating
--     the same answer is idempotent — a double tap is one decision, not two.
--
-- WHAT IT DOES NOT DO. No stock, money, customer or membership row is written: accepting an order
-- is a promise, and `create_sale` stays the only writer of a credit sale. The older offer pair
-- (`revise_farmer_credit_request` / `farmer_api_answer_offer`) is left in place so a build that
-- still sends an offer keeps working; the dealer app no longer opens that path.
--
-- Additive and replayable: three nullable columns, one replacement check, functions restated.

alter table public.farmer_credit_requests
  add column if not exists payment_type text;

alter table public.farmer_credit_requests
  add column if not exists pay_now numeric(14, 2);

alter table public.farmer_credit_requests
  add column if not exists delivery_option text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'farmer_credit_requests_payment_type_check'
  ) then
    alter table public.farmer_credit_requests
      add constraint farmer_credit_requests_payment_type_check
      check (payment_type is null or payment_type in ('full', 'credit'));
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'farmer_credit_requests_pay_now_check'
  ) then
    alter table public.farmer_credit_requests
      add constraint farmer_credit_requests_pay_now_check
      check (
        pay_now is null
        or (pay_now >= 0 and (requested_amount is null or pay_now <= requested_amount))
      );
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'farmer_credit_requests_delivery_check'
  ) then
    alter table public.farmer_credit_requests
      add constraint farmer_credit_requests_delivery_check
      check (delivery_option is null or length(btrim(delivery_option)) between 1 and 60);
  end if;
end $$;

comment on column public.farmer_credit_requests.payment_type is
  'How the farmer said he will pay: full at the counter, or part now and the rest on credit.';
comment on column public.farmer_credit_requests.pay_now is
  'The part the farmer pays now. Equal to requested_amount on a full payment, zero on full credit.';
comment on column public.farmer_credit_requests.delivery_option is
  'The delivery the farmer picked in the app (e.g. Standard). Free text so a new option needs no migration.';

-- ── The request carries how it will be paid ─────────────────────────────────────────────────
drop function if exists public.farmer_api_create_credit_request(text, numeric, text, uuid, uuid, jsonb);

create or replace function public.farmer_api_create_credit_request(
  p_token           text,
  p_amount          numeric,
  p_note            text,
  p_shop_id         uuid DEFAULT NULL,
  p_branch_id       uuid DEFAULT NULL,
  p_lines           jsonb DEFAULT NULL,
  p_payment_type    text DEFAULT NULL,
  p_pay_now         numeric DEFAULT NULL,
  p_delivery_option text DEFAULT NULL
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_farmer   uuid := public.farmer_by_token(p_token);
  v_shop     uuid := public.farmer_shop_scope(v_farmer, p_shop_id);
  v_branch   uuid := p_branch_id;
  v_id       uuid;
  v_lines    text;
  v_body     text;
  v_payment  text := nullif(btrim(coalesce(p_payment_type, '')), '');
  v_delivery text := nullif(btrim(coalesce(p_delivery_option, '')), '');
  v_pay_now  numeric := p_pay_now;
begin
  if p_amount is null or p_amount <= 0 or p_amount > 1000000000000 then
    raise exception 'VALIDATION: an amount above zero is required';
  end if;
  if p_note is null or length(btrim(p_note)) > 1000 then
    raise exception 'VALIDATION: a note may be up to 1000 characters';
  end if;
  if v_payment is not null and v_payment not in ('full', 'credit') then
    raise exception 'VALIDATION: payment must be full or credit';
  end if;
  if v_pay_now is not null and (v_pay_now < 0 or v_pay_now > p_amount) then
    raise exception 'VALIDATION: the amount paid now must be between zero and the total';
  end if;
  if v_delivery is not null and length(v_delivery) > 60 then
    raise exception 'VALIDATION: a delivery option may be up to 60 characters';
  end if;
  if p_lines is not null then
    if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
      raise exception 'VALIDATION: product lines must be a non-empty list';
    end if;
    if jsonb_array_length(p_lines) > 50 then
      raise exception 'VALIDATION: a request carries at most 50 products';
    end if;
    if exists (
      select 1 from jsonb_array_elements(p_lines) as line
       where nullif(btrim(coalesce(line ->> 'name', '')), '') is null
    ) then
      raise exception 'VALIDATION: every product line needs a name';
    end if;
  end if;
  if p_lines is null and (p_note is null or btrim(p_note) = '') then
    raise exception 'VALIDATION: say what the request is for, in up to 1000 characters';
  end if;

  -- A full payment is paid in full unless the app says otherwise; a credit order defaults to
  -- nothing paid yet, which is the honest reading of "credit".
  if v_pay_now is null then
    v_pay_now := case v_payment when 'full' then p_amount when 'credit' then 0 else null end;
  end if;

  if v_branch is null then
    select b.id into v_branch from public.branches b
     where b.tenant_id = v_shop and b.is_active
     order by b.is_default desc, b.created_at limit 1;
  end if;
  if v_branch is null then
    raise exception 'VALIDATION: that shop has no branch to serve the request';
  end if;

  select string_agg(
           format('%s%s%s',
             btrim(line ->> 'name'),
             case when nullif(line ->> 'qty', '') is not null
                  then format(' × %s%s', line ->> 'qty',
                              case when nullif(btrim(coalesce(line ->> 'unit', '')), '') is not null
                                   then ' ' || btrim(line ->> 'unit') else '' end)
                  else '' end,
             case when nullif(line ->> 'price', '') is not null
                  then format(' — Rs %s', line ->> 'price') else '' end),
           E'\n')
    into v_lines
    from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) as line;

  insert into public.farmer_credit_requests
    (shop_id, branch_id, farmer_id, requested_amount, requested_note, request_lines,
     payment_type, pay_now, delivery_option)
  values (v_shop, v_branch, v_farmer, p_amount, nullif(btrim(coalesce(p_note, '')), ''), p_lines,
          v_payment, v_pay_now, v_delivery)
  returning id into v_id;

  v_body := format('Products request: Rs %s%s%s',
                   to_char(p_amount, 'FM999999999990.00'),
                   case when nullif(btrim(coalesce(p_note, '')), '') is not null
                        then ' — ' || btrim(p_note) else '' end,
                   case when v_lines is not null then E'\n' || v_lines else '' end);

  insert into public.farmer_messages (shop_id, farmer_id, direction, channel, body, delivered_to_app_at)
  values (v_shop, v_farmer, 'farmer', 'app', left(v_body, 2000), now());

  return jsonb_build_object('id', v_id, 'status', 'submitted');
end;
$$;

revoke all on function public.farmer_api_create_credit_request(text, numeric, text, uuid, uuid, jsonb, text, numeric, text) from public, authenticated;
grant execute on function public.farmer_api_create_credit_request(text, numeric, text, uuid, uuid, jsonb, text, numeric, text) to anon;

-- ── The dealer's card can show how the order will be paid ────────────────────────────────────
create or replace function public.get_farmer_thread(p_farmer_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_member  public.memberships;
  v_farmer  public.marketplace_farmers;
  v_link    public.marketplace_farmer_links;
begin
  v_member := public.owner_membership_for_farmers();

  select f.* into v_farmer
    from public.marketplace_farmers f
    join public.marketplace_farmer_links l on l.farmer_id = f.id
   where l.shop_id = v_member.tenant_id and f.id = p_farmer_id;
  if v_farmer.id is null then
    raise exception 'NOT_FOUND: that farmer is not linked to this shop';
  end if;

  select * into v_link from public.marketplace_farmer_links l
   where l.shop_id = v_member.tenant_id and l.farmer_id = p_farmer_id;

  return jsonb_build_object(
    'farmer', jsonb_build_object(
      'id', v_farmer.id,
      'name', v_farmer.name,
      'phone', v_farmer.phone,
      'village', v_farmer.village,
      'latitude', v_farmer.latitude,
      'longitude', v_farmer.longitude,
      'credit_score', v_farmer.credit_score,
      'app_ready', exists (select 1 from public.marketplace_farmer_tokens t
                            where t.farmer_id = v_farmer.id and t.revoked_at is null),
      'whatsapp_opted_in', v_link.whatsapp_opted_in,
      'since', v_link.created_at
    ),
    'messages', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', m.id, 'direction', m.direction, 'channel', m.channel,
               'body', m.body, 'delivered_to_app_at', m.delivered_to_app_at,
               'created_at', m.created_at
             ) order by m.created_at)
        from (select * from public.farmer_messages
               where shop_id = v_member.tenant_id and farmer_id = p_farmer_id
               order by created_at desc limit 200) m
    ), '[]'::jsonb),
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', r.id, 'status', r.status, 'requested_amount', r.requested_amount,
               'requested_note', r.requested_note, 'request_lines', r.request_lines,
               'payment_type', r.payment_type, 'pay_now', r.pay_now,
               'delivery_option', r.delivery_option,
               'offer_lines', r.offer_lines,
               'offer_total', r.offer_total, 'offer_due_on', r.offer_due_on,
               'offer_note', r.offer_note, 'revision', r.revision,
               'created_at', r.created_at, 'decided_at', r.decided_at
             ) order by r.created_at desc)
        from public.farmer_credit_requests r
       where r.shop_id = v_member.tenant_id and r.farmer_id = p_farmer_id
    ), '[]'::jsonb),
    'visits', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', v.id, 'status', v.status, 'purpose', v.purpose,
               'preferred_window', v.preferred_window,
               'assigned_to', v.assigned_to,
               'assigned_name', (select u.name from public.users u where u.id = v.assigned_to),
               'scheduled_for', v.scheduled_for, 'owner_note', v.owner_note,
               'created_at', v.created_at,
               'timeline', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'status', e.status, 'actor', e.actor, 'note', e.note,
                          'created_at', e.created_at) order by e.created_at)
                   from public.farmer_visit_events e where e.visit_id = v.id
               ), '[]'::jsonb)
             ) order by v.created_at desc)
        from public.farmer_visit_requests v
       where v.shop_id = v_member.tenant_id and v.farmer_id = p_farmer_id
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_farmer_thread(uuid) from public, anon;
grant execute on function public.get_farmer_thread(uuid) to authenticated;

-- ── One tap: accept or reject ───────────────────────────────────────────────────────────────
create or replace function public.decide_farmer_credit_request(
  p_request_id uuid,
  p_accept     boolean,
  p_note       text DEFAULT NULL
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_member  public.memberships;
  v_request public.farmer_credit_requests;
  v_status  text;
  v_body    text;
  v_total   numeric;
begin
  if p_accept is null then
    raise exception 'VALIDATION: say whether the order is accepted or rejected';
  end if;
  if p_note is not null and length(btrim(p_note)) > 500 then
    raise exception 'VALIDATION: a note may be up to 500 characters';
  end if;

  v_member := public.owner_membership_for_farmers();

  select * into v_request from public.farmer_credit_requests r
   where r.id = p_request_id and r.shop_id = v_member.tenant_id;
  if v_request.id is null then
    raise exception 'NOT_FOUND: that request is not part of this business';
  end if;

  v_status := case when p_accept then 'accepted' else 'declined' end;

  -- A repeated tap is the same decision, not an error and not a second message.
  if v_request.status = v_status then
    return jsonb_build_object('id', v_request.id, 'status', v_request.status, 'duplicate', true);
  end if;
  if v_request.status in ('accepted', 'declined', 'cancelled') then
    raise exception 'VALIDATION: that request is already %', v_request.status;
  end if;

  update public.farmer_credit_requests r
     set status = v_status,
         decided_at = now(),
         updated_at = now()
   where r.id = p_request_id
   returning * into v_request;

  v_total := coalesce(v_request.requested_amount, v_request.offer_total, 0);
  v_body := case
    when p_accept then format('آرڈر منظور ہو گیا — Rs %s', to_char(v_total, 'FM999999999990.00'))
    else format('آرڈر مسترد ہو گیا — Rs %s', to_char(v_total, 'FM999999999990.00'))
  end;
  if nullif(btrim(coalesce(p_note, '')), '') is not null then
    v_body := v_body || ' — ' || btrim(p_note);
  end if;

  -- The farmer learns the answer in the place he reads, and 0329 queues it for push.
  insert into public.farmer_messages
    (shop_id, farmer_id, direction, channel, body, sent_by, delivered_to_app_at)
  values (v_request.shop_id, v_request.farmer_id, 'owner', 'app', left(v_body, 2000),
          v_member.user_id, now());

  insert into public.audit_events (user_id, action, entity_type, entity_id, tenant_id, details)
  values (v_member.user_id,
          case when p_accept then 'farmer_credit_request_accepted' else 'farmer_credit_request_declined' end,
          'farmer_credit_request', p_request_id, v_member.tenant_id,
          jsonb_build_object('total', v_total, 'note', nullif(btrim(coalesce(p_note, '')), '')));

  return jsonb_build_object('id', v_request.id, 'status', v_status, 'duplicate', false);
end;
$$;

revoke all on function public.decide_farmer_credit_request(uuid, boolean, text) from public, anon;
grant execute on function public.decide_farmer_credit_request(uuid, boolean, text) to authenticated;
