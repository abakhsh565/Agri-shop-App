-- 0371 — a credit request is a products request.
--
-- WHY. The farmer app now builds an order: one or more products from the shop's listed catalogue,
-- with quantities, a payment choice and an optional note ("Buy product"). The shop's side had a
-- single `requested_amount` and a sentence, so a request that named three products reached the
-- owner as one number and a label that said "credit". The owner could not see what was asked for,
-- and the card called it something the farmer never chose.
--
-- WHAT THIS DOES.
--   • `farmer_credit_requests.request_lines` (jsonb array of {name, qty, unit, price}) stores the
--     products the farmer picked. It is deliberately the same shape as `offer_lines`, so the
--     thread can render the ask and the answer with one component.
--   • `farmer_api_create_credit_request` accepts those lines (p_lines, default null so the current
--     farmer app keeps working), relaxes the note requirement when lines are present, writes them
--     on the request and puts them in the thread message. The message is a "Products request",
--     not a "credit request".
--   • `get_farmer_thread` returns `request_lines`, so the shop's card and sheet can show them.
--   • The credit score is 0–900, not 0–100 (staging's scale is 900). The column keeps its name;
--     only the check and the farmer API's validation change.
--
-- Additive: one nullable column, one replacement check, functions restated.

alter table public.farmer_credit_requests
  add column if not exists request_lines jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'farmer_credit_requests_request_lines_check'
  ) then
    alter table public.farmer_credit_requests
      add constraint farmer_credit_requests_request_lines_check
      check (request_lines is null or jsonb_typeof(request_lines) = 'array');
  end if;
end $$;

comment on column public.farmer_credit_requests.request_lines is
  'The products the farmer selected when sending the request: [{name, qty, unit, price}]. Same shape as offer_lines.';

-- The score is out of 900 on staging, not 100.
alter table public.marketplace_farmers
  drop constraint if exists marketplace_farmers_credit_score_check;

alter table public.marketplace_farmers
  add constraint marketplace_farmers_credit_score_check
  check (credit_score is null or (credit_score >= 0 and credit_score <= 900));

comment on column public.marketplace_farmers.credit_score is
  'The farmer''s credit score, 0–900, as reported by the farmer app. Null until reported.';

-- ── The request now carries the products ────────────────────────────────────────────────────
drop function if exists public.farmer_api_create_credit_request(text, numeric, text, uuid, uuid);

create or replace function public.farmer_api_create_credit_request(
  p_token     text,
  p_amount    numeric,
  p_note      text,
  p_shop_id   uuid DEFAULT NULL,
  p_branch_id uuid DEFAULT NULL,
  p_lines     jsonb DEFAULT NULL
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_farmer uuid := public.farmer_by_token(p_token);
  v_shop   uuid := public.farmer_shop_scope(v_farmer, p_shop_id);
  v_branch uuid := p_branch_id;
  v_id     uuid;
  v_lines  text;
  v_body   text;
begin
  if p_amount is null or p_amount <= 0 or p_amount > 1000000000000 then
    raise exception 'VALIDATION: an amount above zero is required';
  end if;
  if p_note is null or length(btrim(p_note)) > 1000 then
    raise exception 'VALIDATION: a note may be up to 1000 characters';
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
    (shop_id, branch_id, farmer_id, requested_amount, requested_note, request_lines)
  values (v_shop, v_branch, v_farmer, p_amount, nullif(btrim(coalesce(p_note, '')), ''), p_lines)
  returning id into v_id;

  v_body := format('Products request: Rs %s%s%s',
                   to_char(p_amount, 'FM999999999990.00'),
                   case when nullif(btrim(coalesce(p_note, '')), '') is not null
                        then ' — ' || btrim(p_note) else '' end,
                   case when v_lines is not null then E'\n' || v_lines else '' end);

  -- The request lands in the thread as a message too, so the owner sees it in the place he reads.
  insert into public.farmer_messages (shop_id, farmer_id, direction, channel, body, delivered_to_app_at)
  values (v_shop, v_farmer, 'farmer', 'app', left(v_body, 2000), now());

  return jsonb_build_object('id', v_id, 'status', 'submitted');
end;
$$;

revoke all on function public.farmer_api_create_credit_request(text, numeric, text, uuid, uuid, jsonb) from public, authenticated;
grant execute on function public.farmer_api_create_credit_request(text, numeric, text, uuid, uuid, jsonb) to anon;

-- ── The shop's thread returns the products that were asked for ──────────────────────────────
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

-- ── The score is out of 900 ────────────────────────────────────────────────────────────────
create or replace function public.farmer_api_report_credit_score(p_token text, p_score integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_farmer uuid := public.farmer_by_token(p_token);
begin
  if p_score is null or p_score < 0 or p_score > 900 then
    raise exception 'VALIDATION: a credit score is a whole number from 0 to 900';
  end if;

  update public.marketplace_farmers f
     set credit_score = p_score,
         updated_at = now()
   where f.id = v_farmer;

  return jsonb_build_object('ok', true, 'credit_score', p_score);
end;
$$;

revoke all on function public.farmer_api_report_credit_score(text, integer) from public;
grant execute on function public.farmer_api_report_credit_score(text, integer) to anon, authenticated;
