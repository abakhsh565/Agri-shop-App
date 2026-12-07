# Talking to the shop — the farmer app contract

This is the whole surface between AgriShop and the farmer app. Nothing in the farmer app needs
the shop's database, its service key, or a login: it needs one credential and a handful of calls.

**Status by environment (2026-12-03).** Staging (`bpybjrjenwccowvtrevu`, ledger through `0372`)
carries everything below and is the environment to build and test against. Production
(`gkswcfljxlutkfdvvqng`) does **not** yet have the farmer live layer — it is missing `0338`,
`0339`, `0341`, `0348` and `0354`–`0358` — so a production farmer build has no `realtime_topic`
and no `farmer_api_contact_shop`. See *Which environment to test against* at the end.

## What the shop needs from the farmer app

Three things, and only three:

1. **The farmer's credential** (`token`, 64 characters). There is no farmer login. Since `0358`
   the farmer can mint his own credential from his phone number (`farmer_api_start`), and the shop
   can still issue one by invitation or by the shop code. Every call carries the token as a
   **parameter**, never as the bearer.
2. **A phone token** for push, registered once after the credential is stored (see below).
3. **A pull on open.** Push is best-effort; the outbox is the truth. On launch, on resume and on
   every reconnect, read the thread and the notifications once, then render. A farmer must see his
   conversation even if he never granted notification permission.

## Three requirements added 2026-12-03 (dealer `0372` / `0339` / `0358`)

Text chat keeps working without these; reliability does not. Each is explained where it applies
below, and these three are the only changes the farmer app must make:

1. **Send a `p_client_id` on every message** — one UUID generated when the farmer taps send, reused
   on every retry and across app restarts. The server answers the first row with `duplicate: true`
   instead of writing a second one. Without it, a retry on a flaky connection is a second message.
2. **Subscribe to `me.realtime_topic`** (a public channel) for `message`, `request` and `visit`,
   and pull the thread on launch, resume, reconnect and after `online`. Merge by message `id`.
3. **Call `farmer_api_start` only at first registration or after `NOT_AUTHORIZED`** — never on an
   ordinary launch. It retires the live token on every call (`0358`), so a launch-time call
   knocks the farmer's other device offline.

## Getting in

Three doors; all of them end with the same credential.

| How | What the farmer does | Result |
| --- | --- | --- |
| His own phone | Enters phone number and name. | `farmer_api_start` returns `{ farmer_id, token, name, village, already_connected, token_rotated }`. **It always rotates**: the previous token is retired in the same statement, so a reinstall is never stuck with a dead key. That is why it must not be called on launch. |
| Shop code | Owner: Messages → `+` → *Show shop code* (6 characters, QR `agrishop://join?code=XXXXXX`). Farmer enters it once. | `farmer_api_join_shop` returns `{ token, farmer_id, shop_id, … }`. He is connected to that shop immediately — no approval step. Since `0358` the code may also be empty, in which case it registers him and links nothing. |
| Invitation | Owner: farmer profile → *Invite to farmer app* → QR `agrishop://farmer?token=…` or WhatsApp share. | The same token, already tied to the farmer the owner was looking at. |

Re-issuing an invitation rotates the token and the old one stops working (`NOT_AUTHORIZED`).
A second join with the same code and phone returns `token: null` with `already_connected: true` —
keep the token already stored; do not overwrite it with null.

The conversation itself starts with `farmer_api_contact_shop` (branch he can already see, **no
code**). Registering and joining link nothing; opening the chat is what creates the link.

## The calls

All are `POST {SUPABASE_URL}/rest/v1/rpc/{name}` with headers `apikey: <anon key>` and
`Authorization: Bearer <anon key>` — the farmer's token is a **parameter**, never the bearer.
Every door below is granted to `anon` and explicitly revoked from `authenticated`: a signed-in
Supabase JWT cannot call them, so the farmer app must use the anon key even if it also has a
signed-in session for its own features.

| Call | Parameters | What it does |
| --- | --- | --- |
| `farmer_api_start` | `p_phone`, `p_name`, `p_village` | The front door since `0358`. Normalises the phone into one identity and returns a **fresh** token, retiring the previous one (`token_rotated: true`). No shop code is read. Call at first registration, or after a `NOT_AUTHORIZED`, never on every launch. |
| `farmer_api_me` | `p_token` | The farmer, `shops[]` (`shop_id`, `shop_name` — the branches he is linked to) and `realtime_topic`. Use on launch to validate a stored token. |
| `farmer_api_thread` | `p_token`, `p_shop_id` (null = his only shop) | The conversation: `messages` (last 200), open credit asks with `request_lines`, visit asks, the branch's public profile (`shop`), and `realtime_topic`. Marks the branch as read. |
| `farmer_api_send_message` | `p_token`, `p_body`, `p_shop_id`, **`p_client_id`** | Writes one chat message **and** notifies the shop in the same transaction. Returns `{ id, duplicate }`. A repeated `p_client_id` returns the first row with `duplicate: true` and writes nothing. `p_body` is 1–2000 characters. |
| `farmer_api_send_attachment` | `p_token`, `p_kind` (`voice`/`image`), `p_storage_path`, `p_mime_type`, `p_size_bytes`, `p_duration_ms`, `p_body`, `p_shop_id` | Records a message for a file already uploaded through `farmer-media`. **Has no `p_client_id` yet** — a retried attachment is still a second message (see *Known gap* below). |
| `farmer_api_create_credit_request` | `p_token`, `p_amount`, `p_note`, `p_shop_id`, `p_branch_id`, `p_lines`, `p_payment_type`, `p_pay_now`, `p_delivery_option` | The order. Since `0371`, `p_lines` is the product list `[{name, qty, unit, price}]`; when it is present the note is optional and the thread shows a "Products request". Since `0373` it also carries how the farmer will pay (`full` or `credit`), what he pays at the counter (`p_pay_now`, defaulting to the whole total on `full` and to zero on `credit`), and the delivery he picked (e.g. `Standard`). The dealer sees those three plus the products and answers with **one tap — accept or reject**; there is no offer to wait for. |
| `farmer_api_request_visit` | `p_token`, `p_purpose`, `p_window`, `p_shop_id`, `p_branch_id` | A field-visit ask. |
| `farmer_api_answer_offer` | `p_token`, `p_request_id`, `p_accept`, `p_note` | Accept or decline the shop's offer. The owner is told immediately. |
| `farmer_api_report_credit_score` | `p_token`, `p_score` | Stores the farmer's credit score, **0–900** since `0371`. Null until reported. |
| `farmer_api_notifications` | `p_token` | The shop→farmer outbox: replies, offers, visit changes (`kind`, `title`, `body`, `payload`, `created_at`). Pulling marks them delivered, so it is a drain, not a re-read. |
| `farmer_api_register_device` | `p_token`, `p_device_token`, `p_platform` | Registers this phone for push. `p_platform` is `android`, `ios` or `web`. |
| `farmer_api_contact_shop` | `p_token`, `p_shop_id` | Opens the conversation with one branch the farmer discovered — **no shop code** (`0338`). Needs the credential and a branch that opted into the marketplace; creates at most one link and one "Started a conversation from the marketplace." line per branch, and answers `is_new_link: false` when it already existed. It never rotates a credential and never creates a second link. The shop code stays as an optional way in, never the only one. |
| `farmer_api_shops` | `p_token` | The dealers he can see: every shop that opted into the marketplace, plus every shop he is already linked to (`is_linked`). Public profile only — name, city, address, phone, WhatsApp, type, logo, coordinates rounded to ~11 m, owner display name, `is_verified`. No staff code, email or documents. |
| `farmer_api_products` | `p_token`, `p_shop_id` (null = his own shop), `p_search`, `p_limit` (1–100, default 50), `p_offset` | That shop's active catalogue: `product_id`, name, category, base unit, image, `featured`, `price_from`/`price_to`, and `variants[]` with `price`, `in_stock`, `low_stock`. Answers `count` so the app can page. |

### The dealer's answer is one tap

An order is not negotiated. `farmer_api_create_credit_request` already states the products, the
total, the payment (`full` or `credit`), what the farmer pays now and the delivery; the dealer's
screen shows exactly that and answers with `decide_farmer_credit_request` (accept or reject) from
the shop's own session. That answer is written into the conversation as an owner message, so the
farmer learns it through the path that already exists — the `message` notification, its push, and
the `message` broadcast on his realtime topic. There is nothing new to poll and no offer to answer:
pull `farmer_api_thread`, read the request's `status` (`accepted` / `declined`), and show the
message the dealer's answer produced.

### Idempotency, exactly

```ts
const clientId = crypto.randomUUID();     // once per composed message

await rpc('farmer_api_send_message', {
  p_token: token, p_body: body, p_shop_id: shopId, p_client_id: clientId,
});
// { id: "<uuid>", duplicate: false | true }
```

The database keeps `farmer_messages.client_id` with a unique index over
`(shop_id, farmer_id, direction, client_id)`. The same key returns the first row; a new key is a
new message. Generate the key at tap time, store it beside the pending message, and reuse it until
the row is confirmed. The old three-argument call still resolves (the parameter defaults to null)
and returns `{ id }` with no `duplicate` key — so an un-updated build keeps working, it just
duplicates on retry.

### Realtime: subscribe to the topic, and still pull

`farmer_api_me` answers `realtime_topic` — `farmer:` followed by the first 40 hex characters of the
farmer's live token hash (`0339`). It is derived from his own credential, so it is unguessable
without it, and rotating the token changes the topic. Subscribe as a **public** channel:

```ts
const me = await rpc('farmer_api_me', { p_token: token });
const channel = supabase.channel(me.realtime_topic);
channel.on('broadcast', { event: 'message' }, ({ payload }) => upsertById(payload));
channel.on('broadcast', { event: 'request' }, ({ payload }) => upsertRequest(payload));
channel.on('broadcast', { event: 'visit' },   ({ payload }) => upsertVisit(payload));
channel.subscribe();
```

- The database broadcasts in the same transaction as the write, so a dealer's reply arrives as a
  WebSocket frame, not on a poll interval.
- `message` payloads carry `id, shop_id, farmer_id, direction, channel, body, delivered_to_app_at,
  created_at`. Use `direction === 'owner'` for the shop's side.
- Never build the topic yourself from an id, and never subscribe to `farmer:<farmer_id>` or
  `shop:<shop_id>` — those are not this app's topics.
- Push is best-effort; the pull (`farmer_api_thread`, `farmer_api_notifications`) is the truth. Do
  both, and merge by `id` so a message that arrives twice renders once.
- A backgrounded Android app loses its socket. Reconnect with backoff, re-subscribe after a token
  change, and pull on `online` and on return to foreground.

### Rendering the catalogue honestly

`in_stock` / `low_stock` are STATES, never quantities — the shop does not publish how many bags it
holds, and a farmer token must not become a way to count a competitor's shelves. Show "in stock" /
"running low" / "out", not a number. Since `0339` a pack is sellable only when it is active, in
stock **and** priced above zero, which is the same rule discovery applies.

The two calls answer `count` and echo `limit`/`offset`; page with them instead of loading everything.
`farmer_api_products` with no `p_shop_id` uses the farmer's only shop, so a one-shop app needs one
call. A shop that is not in the marketplace and is not linked to this farmer is `NOT_FOUND` — treat
it as "that dealer is not available", not as a crash.

### One branch, one conversation

`farmer_api_me`, `farmer_api_contact_shop`, `farmer_api_thread`, `farmer_api_send_message`,
`farmer_api_send_attachment` and `farmer_api_media` all take `p_shop_id`, and they are what keeps
two branches apart. Pass the branch the farmer is looking at, always — `farmer_shop_scope` refuses
a farmer who deals with two shops and names none
(`VALIDATION: this farmer deals with more than one shop — name the shop`) rather than guessing and
landing a message in the wrong conversation. The dealer side is scoped the same way: his thread is
the branch he is standing in, and the payload now says which one.

### Photos: 400 KB before upload

The bucket accepts up to 10 MB, but a chat photo is expected to arrive at **400 KB or less**. The
dealer app resizes and re-encodes to that ceiling before uploading (JPEG/WebP, keeping the aspect
ratio and as much edge resolution as fits). The farmer app should do the same before calling
`farmer_api_send_attachment`: the server validates size, kind and duration, and will refuse an
object outside the farmer's own `shop/farmer` folder, but it cannot shrink a file after the fact.

### Voice notes: send the container, not the codec

`MediaRecorder.mimeType` reports `audio/webm;codecs=opus`, and that label is **not** a container
name. Send the bare type in `p_mime_type` (`audio/webm`, `audio/ogg`, `audio/mp4`, `audio/mpeg`) —
the dealer app and the media function now strip a codec parameter for older builds, but the stored
row and the bucket allowlist want the bare type. A record-then-refuse loop costs the farmer the
clip he just spoke.

Errors come back as `{ code: "P0001", message: "NOT_AUTHORIZED: …" }`. Treat `NOT_AUTHORIZED` as
"the credential is gone — call `farmer_api_start` to get a fresh one" (`0358`), `NOT_FOUND` as "that
dealer is not available", and `VALIDATION` as something to show the farmer.

### Known gap: attachments are not yet idempotent

`farmer_api_send_attachment` takes no `p_client_id`, so a retried voice note or photo after a
network failure is recorded twice. Proposed migration `0373` (review copy at
`docs/proposals/2026-12-03-farmer-attachment-sent-once.md`) adds the same column and unique index
to the attachment path. Until it is applied, the farmer app should retry an attachment only after
re-checking the thread for the `storage_path` it just uploaded.

## Push on the farmer's phone

1. The farmer app is built with its own Firebase project (or the same one, a different app id).
   Its `google-services.json` belongs to the **farmer app's** package.
2. After the credential is stored and notification permission is granted, get the FCM token and
   call `farmer_api_register_device`. Re-register on every launch: the token rotates, and the
   shop moves the row instead of duplicating it.
3. Every push the shop sends carries the outbox row's own words:

```json
{
  "notification": { "title": "دکان کا نیا پیغام", "body": "…" },
  "data": {
    "route": "/",
    "notification_id": "…",
    "kind": "message | credit_offer | visit_scheduled | visit_rescheduled"
  }
}
```

Since `0370`, a credit offer and a visit change also write a thread message and queue their own
notification, so the farmer app receives those kinds without polling the request row.

`data.route` is `/` for the farmer — open the conversation. `notification_id` is the outbox row,
so a tap can mark exactly that row read locally.

Android 8+ needs a notification channel before the first push arrives; create it at startup with
the id `agrishop` (the shop app uses the same id, so one channel name in the OS settings).

## How the owner talks to a farmer

One composer, and the channel is a choice at send time:

- **In the app** → `send_farmer_message(farmer_id, body, 'app')`. The message lands in the farmer's
  thread, the outbox gets a `message` row, and his phone gets a push. This is the default. Since
  `0372` it also accepts `p_client_id` and answers `{ id, duplicate }`, so the dealer's own retry
  cannot double-send either.
- **On WhatsApp** → the same call with `'whatsapp'` records what was said *and* opens WhatsApp with
  the text, for a farmer who has not installed the app yet. The thread is still the record.

The rest happens in the conversation, never in a separate module:

- a credit ask → *Send offer* → the farmer accepts or declines in the app (`farmer_api_answer_offer`),
  and the owner's thread moves to `accepted`/`declined` on its own;
- a visit ask → *Schedule* → the farmer sees the day and any reschedule.

So: **the shop never needs the farmer app to send him something.** WhatsApp works today; the app
adds the read receipt, the offer answer and the push.

## Which environment to test against

| Environment | Dealer project | Farmer live layer | Use |
| --- | --- | --- | --- |
| development | local Docker stack | present | the dealer app is built here |
| **staging** | `bpybjrjenwccowvtrevu` | **present, ledger through `0372`** | **the farmer app's test target** |
| production | `gkswcfljxlutkfdvvqng` | **missing `0338`, `0339`, `0341`, `0348`, `0354`–`0358`** | not ready for the farmer app |

What staging was measured to do on 2026-12-03, with a real farmer account:

- four test farmers created through `farmer_api_start` (`923001110001`–`923001110004`);
- `farmer_api_contact_shop` opened a branch with **no code** and answered `is_new_link: true`;
- `farmer_api_me` returned a non-empty `realtime_topic`;
- the same `p_client_id` sent twice returned the same `id` with `duplicate: true`, and a new key
  created a new row;
- each round trip took roughly 210 ms.

Production is a **gated** step, not a configuration choice: the batch has to be replayed against a
recaptured production baseline and applied through
`Apply migrations to production (gated batch)`. A production build of the farmer app pointed at
production today gets `404` on `farmer_api_contact_shop` and no topic to subscribe to. Point the
test build at staging and leave the production build alone until that dispatch is authorised.

## What still has to be switched on (owner/server side)

Push delivery leaves this repository in one piece: `supabase/functions/send-push`. It is the only
code that talks to Firebase, and it needs three things this repo must not contain:

1. Firebase **service-account JSON** — one per Firebase project, because an FCM token is only
   addressable by the project that minted it. The farmer app lives in `farmer-app-c4590`; the
   shop app's `android/app/google-services.json` names `project-b3c00275-631c-4f53-85d`. So:
   - `FCM_SERVICE_ACCOUNT_FARMER` — `farmer-app-c4590`'s key (already supplied).
   - `FCM_SERVICE_ACCOUNT_OWNER` — the key of whichever project has `com.agrishop.app`
     registered. If the shop app is instead added as a second Android app to
     `farmer-app-c4590`, one `FCM_SERVICE_ACCOUNT` covers both and this variable is unnecessary.
   The shop app's key cannot be minted from the farmer app's key — IAM does not cross projects.
   A key from the wrong project makes FCM answer 404/UNREGISTERED, which is indistinguishable
   from an uninstalled app; that is why the sender picks the key by recipient.
2. `PUSH_DISPATCH_SECRET` — any random string; the caller must send it as `x-push-secret`.
3. A schedule: run the function every minute (`pg_cron` + `pg_net`, or the Supabase dashboard's
   scheduled functions). Until it runs, notifications queue in `push_deliveries` and nothing is
   lost. Since `0339` an insert into `push_deliveries` also wakes the dispatcher immediately, and
   the cron stays as the safety net.

Deploy: `supabase functions deploy send-push --no-verify-jwt`, then set the two secrets with
`supabase secrets set`. Test without Firebase first:

```bash
curl -X POST "$SUPABASE_URL/functions/v1/send-push" \
  -H "x-push-secret: $PUSH_DISPATCH_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"dryRun": true}'
```

It returns what it *would* send and marks nothing. When the service account is set, the same call
without `dryRun` delivers and stamps `sent_at`.

## Verified, and not

Verified against the local database (2026-11-22): a farmer joins with the shop code; his message,
credit ask and visit ask each produce exactly one owner notification and one queued push addressed
to the owner's registered phone; the owner's reply produces one farmer outbox row and one queued
push addressed to the farmer's phone; an employee's sale stamps `sale` with the employee's name and
queues a push for the owner. Routes are `/admin/messages/<farmerId>`, `/admin/sales/<saleId>`,
`/admin/notifications`.

Verified against **staging** (2026-12-03): the five bullets under *Which environment to test
against*. Duplicate-suppression is a database guarantee (unique index), not a client one.

Not verified here: an actual FCM delivery (no Firebase service-account key in this environment, and
the Android build needs Java), so "FCM accepted the message" is the sender's contract, not an
observed banner. The sender's dry run needs the edge runtime to exercise. No Android device test of
the farmer app has been run from this repository; `adb` is not available here.
