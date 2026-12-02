-- 0370 — an answer is a message and a notification, not only a status.
--
-- WHY. `revise_farmer_credit_request`, `schedule_farmer_visit` and `advance_farmer_visit` changed
-- the request's status and wrote an audit row, and stopped there. The shop's thread showed the new
-- status, but nothing appeared on the shop's own side of the conversation, and the farmer app was
-- never told: `farmer_notifications` carries kinds `credit_offer`, `visit_scheduled`,
-- `visit_started`, `visit_completed` and `visit_cancelled` since 0325, and 0329 already pushes
-- those rows to FCM — no function ever wrote one.
--
-- WHAT THIS DOES.
--   • Sending or changing a credit offer writes the shop's answer into `farmer_messages` (the
--     thread's right-hand side) and queues a `credit_offer` notification carrying the offer's
--     total, due date and lines, so the farmer app can show the same offer without polling the
--     request row.
--   • Scheduling, starting, completing or cancelling a visit writes the same pair for the visit.
--   • The farmer app may report the farmer's credit score through a token-scoped RPC; it is stored
--     on `marketplace_farmers.credit_score` (0–100) and read by the shop's thread header.
--
-- The message body is built from the offer itself, never from a typed sentence, so the thread and
-- the request cannot disagree. `left(..., 2000)` and `left(..., 500)` respect the column checks.

alter table public.marketplace_farmers
  add column if not exists credit_score smallint;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'marketplace_farmers_credit_score_check'
  ) then
    alter table public.marketplace_farmers
      add constraint marketplace_farmers_credit_score_check
      check (credit_score is null or (credit_score >= 0 and credit_score <= 100));
  end if;
end $$;

comment on column public.marketplace_farmers.credit_score is
  'The farmer''s credit score, 0–100, as reported by the farmer app. Null until reported.';

-- ── One offer, one answer in the thread and one queued notification ─────────────────────────
create or replace function public.revise_farmer_credit_request(
  p_request_id uuid,
  p_lines      jsonb,
  p_total      numeric,
  p_due_on     date    default null,
  p_note       text    default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_member  public.memberships;
  v_request public.farmer_credit_requests;
  v_lines   text;
  v_due     text;
  v_body    text;
begin
  v_member := public.owner_membership_for_farmers();

  select * into v_request from public.farmer_credit_requests r
   where r.id = p_request_id and r.shop_id = v_member.tenant_id;
  if v_request.id is null then
    raise exception 'NOT_FOUND: that request is not part of this business';
  end if;
  if v_request.status not in ('submitted', 'offer_sent') then
    raise exception 'VALIDATION: that request is already %', v_request.status;
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'VALIDATION: an offer needs at least one line';
  end if;
  if p_total is null or p_total <= 0 then
    raise exception 'VALIDATION: an offer needs a total above zero';
  end if;

  update public.farmer_credit_requests r
     set status = 'offer_sent',
         offer_lines = p_lines,
         offer_total = p_total,
         offer_due_on = p_due_on,
         offer_note = nullif(btrim(coalesce(p_note, '')), ''),
         revision = r.revision + 1,
         updated_at = now()
   where r.id = p_request_id
   returning * into v_request;

  -- The products the shop is offering, as one readable line per product. A line is either
  -- {name, qty, unit, price} (what the officer screen writes) or anything with a `name`.
  select string_agg(
           format('%s%s%s',
             coalesce(nullif(btrim(line ->> 'name'), ''), 'Item'),
             case when nullif(line ->> 'qty', '') is not null
                  then format(' × %s%s', line ->> 'qty',
                              case when nullif(btrim(coalesce(line ->> 'unit', '')), '') is not null
                                   then ' ' || btrim(line ->> 'unit') else '' end)
                  else '' end,
             case when nullif(line ->> 'price', '') is not null
                  then format(' — Rs %s', line ->> 'price') else '' end),
           E'\n')
    into v_lines
    from jsonb_array_elements(p_lines) as line;

  v_due := case when p_due_on is null then '' else ' · due ' || to_char(p_due_on, 'DD Mon YYYY') end;
  v_body := format('Credit offer: Rs %s%s%s%s',
                   p_total,
                   v_due,
                   case when nullif(btrim(coalesce(p_note, '')), '') is not null
                        then E'\n' || btrim(p_note) else '' end,
                   case when v_lines is not null then E'\n' || v_lines else '' end);

  insert into public.farmer_messages (shop_id, farmer_id, direction, channel, body, sent_by)
  values (v_request.shop_id, v_request.farmer_id, 'owner', 'app', left(v_body, 2000), v_member.user_id);

  insert into public.farmer_notifications (shop_id, farmer_id, kind, title, body, payload)
  values (v_request.shop_id, v_request.farmer_id, 'credit_offer',
          'Credit offer from your shop',
          left(format('Rs %s%s', p_total, v_due), 500),
          jsonb_build_object(
            'request_id', v_request.id,
            'revision', v_request.revision,
            'total', p_total,
            'due_on', p_due_on,
            'lines', p_lines
          ));

  insert into public.audit_events (user_id, action, entity_type, entity_id, tenant_id, details)
  values (v_member.user_id, 'farmer_credit_offer_sent', 'farmer_credit_request', p_request_id,
          v_member.tenant_id,
          jsonb_build_object('revision', v_request.revision, 'total', p_total));

  return jsonb_build_object(
    'id', v_request.id, 'status', v_request.status,
    'revision', v_request.revision, 'offer_total', v_request.offer_total
  );
end;
$$;

revoke all on function public.revise_farmer_credit_request(uuid, jsonb, numeric, date, text) from public, anon;
grant execute on function public.revise_farmer_credit_request(uuid, jsonb, numeric, date, text) to authenticated;

-- ── A visit, answered in the same two places ────────────────────────────────────────────────
create or replace function public.schedule_farmer_visit(
  p_visit_id    uuid,
  p_employee_id uuid,
  p_scheduled   timestamptz,
  p_note        text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_member public.memberships;
  v_visit  public.farmer_visit_requests;
  v_when   text;
begin
  v_member := public.owner_membership_for_farmers();

  select * into v_visit from public.farmer_visit_requests v
   where v.id = p_visit_id and v.shop_id = v_member.tenant_id;
  if v_visit.id is null then
    raise exception 'NOT_FOUND: that visit is not part of this business';
  end if;
  if v_visit.status in ('completed', 'cancelled') then
    raise exception 'VALIDATION: that visit is already %', v_visit.status;
  end if;
  if p_scheduled is null then
    raise exception 'VALIDATION: a visit needs a time';
  end if;
  if not exists (
    select 1 from public.memberships m
     where m.tenant_id = v_member.tenant_id
       and m.user_id = p_employee_id
       and m.status = 'active'
  ) then
    raise exception 'VALIDATION: that person is not an active member of this business';
  end if;

  update public.farmer_visit_requests v
     set status = 'scheduled',
         assigned_to = p_employee_id,
         scheduled_for = p_scheduled,
         owner_note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), v.owner_note),
         updated_at = now()
   where v.id = p_visit_id
   returning * into v_visit;

  insert into public.farmer_visit_events (visit_id, actor, actor_user_id, status, note)
  values (p_visit_id, 'owner', v_member.user_id, 'scheduled', v_visit.owner_note);

  v_when := to_char(p_scheduled at time zone 'Asia/Karachi', 'DD Mon YYYY, HH12:MI AM');

  insert into public.farmer_messages (shop_id, farmer_id, direction, channel, body, sent_by)
  values (v_visit.shop_id, v_visit.farmer_id, 'owner', 'app',
          left(format('Visit scheduled for %s%s', v_when,
                      case when v_visit.owner_note is not null then E'\n' || v_visit.owner_note else '' end), 2000),
          v_member.user_id);

  insert into public.farmer_notifications (shop_id, farmer_id, kind, title, body, payload)
  values (v_visit.shop_id, v_visit.farmer_id, 'visit_scheduled',
          'Visit scheduled',
          left('Your visit is scheduled for ' || v_when, 500),
          jsonb_build_object('visit_id', v_visit.id, 'scheduled_for', p_scheduled));

  insert into public.audit_events (user_id, action, entity_type, entity_id, tenant_id, details)
  values (v_member.user_id, 'farmer_visit_scheduled', 'farmer_visit_request', p_visit_id,
          v_member.tenant_id,
          jsonb_build_object('employee_id', p_employee_id, 'scheduled_for', p_scheduled));

  return jsonb_build_object(
    'id', v_visit.id, 'status', v_visit.status,
    'assigned_to', v_visit.assigned_to, 'scheduled_for', v_visit.scheduled_for
  );
end;
$$;

revoke all on function public.schedule_farmer_visit(uuid, uuid, timestamptz, text) from public, anon;
grant execute on function public.schedule_farmer_visit(uuid, uuid, timestamptz, text) to authenticated;

create or replace function public.advance_farmer_visit(p_visit_id uuid, p_status text, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_member public.memberships;
  v_visit  public.farmer_visit_requests;
  v_status text := btrim(coalesce(p_status, ''));
  v_actor  text;
  v_kind   text;
  v_title  text;
  v_body   text;
begin
  v_member := public.owner_membership_for_farmers();

  select * into v_visit from public.farmer_visit_requests v
   where v.id = p_visit_id and v.shop_id = v_member.tenant_id;
  if v_visit.id is null then
    raise exception 'NOT_FOUND: that visit is not part of this business';
  end if;
  if v_status not in ('scheduled', 'in_progress', 'completed', 'cancelled') then
    raise exception 'VALIDATION: expected scheduled, in_progress, completed or cancelled';
  end if;

  if v_visit.assigned_to = v_member.user_id and v_member.role <> 'owner' then
    v_actor := 'officer';
  elsif v_member.role in ('owner', 'admin') then
    v_actor := 'owner';
  else
    raise exception 'NOT_AUTHORIZED: only the owner or the assigned officer moves a visit';
  end if;

  update public.farmer_visit_requests v
     set status = v_status,
         updated_at = now(),
         owner_note = case when v_actor = 'owner'
                           then coalesce(nullif(btrim(coalesce(p_note, '')), ''), v.owner_note)
                           else v.owner_note end
   where v.id = p_visit_id
   returning * into v_visit;

  insert into public.farmer_visit_events (visit_id, actor, actor_user_id, status, note)
  values (p_visit_id, v_actor, v_member.user_id, v_status, nullif(btrim(coalesce(p_note, '')), ''));

  v_kind := case v_status
              when 'in_progress' then 'visit_started'
              when 'completed'   then 'visit_completed'
              when 'cancelled'   then 'visit_cancelled'
              else 'visit_update'
            end;
  v_title := case v_status
               when 'in_progress' then 'Visit started'
               when 'completed'   then 'Visit completed'
               when 'cancelled'   then 'Visit cancelled'
               else 'Visit updated'
             end;
  v_body := case v_status
              when 'in_progress' then 'Your visit has started.'
              when 'completed'   then 'Your visit is complete.'
              when 'cancelled'   then 'Your visit was cancelled.'
              else 'Your visit was updated.'
            end;

  insert into public.farmer_messages (shop_id, farmer_id, direction, channel, body, sent_by)
  values (v_visit.shop_id, v_visit.farmer_id, 'owner', 'app',
          left(v_body || case when nullif(btrim(coalesce(p_note, '')), '') is not null
                              then E'\n' || btrim(p_note) else '' end, 2000),
          v_member.user_id);

  insert into public.farmer_notifications (shop_id, farmer_id, kind, title, body, payload)
  values (v_visit.shop_id, v_visit.farmer_id, v_kind, v_title,
          left(v_body, 500),
          jsonb_build_object('visit_id', v_visit.id, 'status', v_status));

  return jsonb_build_object('id', v_visit.id, 'status', v_visit.status, 'actor', v_actor);
end;
$$;

revoke all on function public.advance_farmer_visit(uuid, text, text) from public, anon;
grant execute on function public.advance_farmer_visit(uuid, text, text) to authenticated;

-- ── The farmer's credit score, reported by the farmer app ───────────────────────────────────
-- Token-scoped like every other farmer call: the farmer is resolved from the token, never named.
create or replace function public.farmer_api_report_credit_score(p_token text, p_score integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_farmer uuid := public.farmer_by_token(p_token);
begin
  if v_farmer is null then
    raise exception 'NOT_AUTHORIZED: this token does not belong to a farmer';
  end if;
  if p_score is null or p_score < 0 or p_score > 100 then
    raise exception 'VALIDATION: a credit score is a whole number from 0 to 100';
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

comment on function public.farmer_api_report_credit_score(text, integer) is
  'Writes the farmer''s 0–100 credit score from the farmer app, resolved from the farmer token.';
