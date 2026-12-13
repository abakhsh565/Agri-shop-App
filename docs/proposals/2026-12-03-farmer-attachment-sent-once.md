# Proposed `0373` — an attachment is sent once

Status: **proposal only. Not applied, not in `supabase/migrations/`.** Review copy for the owner.
Author: dealer side, 2026-12-03. Companion to `0372` (text messages).

## The gap

`0372` gave `farmer_api_send_message` a `p_client_id` and a unique index, so a retried text message
is the same row. Attachments were left out:

```sql
-- current, 0336
farmer_api_send_attachment(
  p_token text, p_kind text, p_storage_path text, p_mime_type text,
  p_size_bytes integer, p_duration_ms integer DEFAULT NULL,
  p_body text DEFAULT NULL, p_shop_id uuid DEFAULT NULL
)
```

No idempotency key. A voice note recorded on a weak connection, uploaded, sent, and then retried
after a timeout is **two messages with the same file**, and two copies of the file in the bucket
(the second upload writes a new `<uuid>.<ext>` path). The farmer sees his recording twice and the
shop's phone rings twice.

Why it was left out rather than half-done: the message row and the attachment row are written in one
function, so the unique key has to sit on `farmer_messages` (where `client_id` already is) and the
attachment function has to participate in the same conflict path — not a separate constraint on
`farmer_message_attachments`, which would not stop the duplicate message.

## Proposed migration

```sql
-- 0373 — a voice note or a photo is sent once.
--
-- WHY. 0372 gave text messages a client-supplied id so a retry is the same row. Attachments have
-- no such key: a retry after a timeout writes a second message and a second attachment. This file
-- adds the same key to the attachment path, in the same place, so the two senders cannot disagree.
--
-- WHAT. `p_client_id` (uuid, default null) on `farmer_api_send_attachment`, the same early-return
-- and ON CONFLICT as 0372's sender, and the existing partial unique index on
-- (shop_id, farmer_id, direction, client_id) does the work — no new column, no new index, no
-- change to `farmer_message_attachments`.
--
-- COMPATIBLE WITH: every current caller. The parameter defaults to null, which is excluded from
-- the partial index, so an app that does not send a key behaves exactly as it does today.
--
-- Replayable: CREATE OR REPLACE only, and the existing index is reused (created by 0372).

CREATE OR REPLACE FUNCTION public.farmer_api_send_attachment(
  p_token        text,
  p_kind         text,
  p_storage_path text,
  p_mime_type    text,
  p_size_bytes   integer,
  p_duration_ms  integer DEFAULT NULL,
  p_body         text DEFAULT NULL,
  p_shop_id      uuid DEFAULT NULL,
  p_client_id    uuid DEFAULT NULL          -- new, last, defaulted
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_farmer uuid := public.farmer_by_token(p_token);
  v_shop   uuid := public.farmer_shop_scope(v_farmer, p_shop_id);
  v_msg    public.farmer_messages;
  v_att    public.farmer_message_attachments;
BEGIN
  -- A key we have already recorded is answered before anything is validated or stored, so a retry
  -- after a partial success cannot fail on a path the first attempt already took.
  IF p_client_id IS NOT NULL THEN
    SELECT m.* INTO v_msg
      FROM public.farmer_messages m
     WHERE m.shop_id = v_shop
       AND m.farmer_id = v_farmer
       AND m.direction = 'farmer'
       AND m.client_id = p_client_id;

    IF v_msg.id IS NOT NULL THEN
      SELECT a.* INTO v_att
        FROM public.farmer_message_attachments a
       WHERE a.message_id = v_msg.id;

      RETURN jsonb_build_object(
        'id', v_msg.id,
        'created_at', v_msg.created_at,
        'direction', v_msg.direction,
        'duplicate', true,
        'attachment', jsonb_build_object(
          'id', v_att.id, 'kind', v_att.kind,
          'mime_type', v_att.mime_type, 'size_bytes', v_att.size_bytes,
          'duration_ms', v_att.duration_ms, 'storage_path', v_att.storage_path
        )
      );
    END IF;
  END IF;

  -- ... the existing 0336 body, unchanged, except:
  --   (a) the INSERT into farmer_messages names client_id and carries p_client_id;
  --   (b) it ends with
  --         ON CONFLICT (shop_id, farmer_id, direction, client_id)
  --           WHERE client_id IS NOT NULL DO NOTHING
  --         RETURNING * INTO v_msg;
  --       and, when v_msg is null (the index saw a concurrent duplicate first), re-selects the row
  --       by client_id and answers it with duplicate: true, exactly as 0372 does;
  --   (c) the attachment row is inserted only for the row this call actually created, so a
  --       duplicate never writes a second `farmer_message_attachments` row.
END;
$$;

REVOKE ALL ON FUNCTION public.farmer_api_send_attachment(text, text, text, text, integer, integer, text, uuid, uuid) FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.farmer_api_send_attachment(text, text, text, text, integer, integer, text, uuid, uuid) TO anon;

DROP FUNCTION IF EXISTS public.farmer_api_send_attachment(text, text, text, text, integer, integer, text, uuid);
```

## Compatibility

| Caller | Effect |
| --- | --- |
| Current farmer app, 8 positional/named args, no key | Resolves through the default. Behaviour identical to today. |
| Updated app, sends `p_client_id` | Retry returns the same message id with `duplicate: true`. |
| Dealer side (`send_farmer_attachment`) | Unchanged. Out of scope: the dealer's retry is a UI concern and the dealer is authenticated, so a duplicate is visible and correctable. |
| Rollback | `DROP` the 9-arg and re-create the 8-arg from `0336`; no data migration, because `client_id` may be null and nothing was rewritten. |

## Retry behaviour the farmer app should expect

1. Upload the bytes to `farmer-media` **first**, as today. The upload is not idempotent (a new path
   per attempt), so a retried upload leaves an orphan object — harmless, storage only, and the RPC
   refuses a path it did not just accept.
2. Then call the RPC with the `p_client_id` kept from the tap. If the first attempt committed and the
   response was lost, the retry answers the recorded message with `duplicate: true` and the app
   drops the orphan upload.
3. If the RPC refuses (`VALIDATION` on size/mime/path), no row was written; a retry with the same
   key is safe.

## Before this lands

- `docs/PRODUCTION_MIGRATION_PLAN.md` §5 needs a row for `0373` in the **same commit** (the
  migration-plan guard fails otherwise).
- A unit guard in the shape of `tests/unit/farmerMessageIdempotency.test.ts`: the signature carries
  `p_client_id`, the function body contains the conflict clause, and the 8-arg overload is dropped.
- Replay against the local stack; there is no dealer stack on this machine (port 54321 is the farmer
  app's), so the replay has to run where the dealer stack does.
