-- 0380 — an owner can remove one message from a chat they own.
--
-- The chat's long-press actions offered copy, star and forward but no delete, because no function
-- removed a single message: a message could only be lost by deleting the whole conversation.
-- This adds that one door. It is scoped to the caller's own business on the write itself, so an id
-- from another shop's chat deletes nothing and says so, rather than reporting a delete that never
-- happened.
--
-- Deleting for everyone, not just this phone: the row is the conversation both sides read, and
-- leaving it on the farmer's side would make the owner's "deleted" a half-truth. The screen asks
-- before calling this; the function does not second-guess a confirmed tap.
--
-- Function-only and additive: no table shape changes, so it replays on any ledger that already
-- carries farmer_messages (0325 onward).

create or replace function public.delete_farmer_message(p_message_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_member public.memberships;
  v_id     uuid;
begin
  if p_message_id is null then
    raise exception 'VALIDATION: say which message to remove';
  end if;

  v_member := public.owner_membership_for_farmers();

  delete from public.farmer_messages m
   where m.id = p_message_id
     and m.shop_id = v_member.tenant_id
  returning m.id into v_id;

  if v_id is null then
    raise exception 'NOT_FOUND: that message is not part of this business';
  end if;

  return jsonb_build_object('deleted', true, 'id', v_id);
end;
$$;

revoke all on function public.delete_farmer_message(uuid) from public, anon;
grant execute on function public.delete_farmer_message(uuid) to authenticated;

-- The door must exist with the shape the screen calls, or the screen would fail at the first tap.
do $$
begin
  if to_regprocedure('public.delete_farmer_message(uuid)') is null then
    raise exception '0380: delete_farmer_message was not created';
  end if;
end;
$$;
