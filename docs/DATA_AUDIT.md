# Data audit — every figure comes from a row

Date: 2026-12-11 · Branch: `dev` · Scope: the whole app (web shell, phone pages, shared stores)

The question this audit answers: **can a number, a name or a bill appear on a screen without a row
behind it in the database, and can two screens show two answers for the same thing?**

## How it was checked

1. Every store and library that holds business data was read and classified by its source: a table,
   an RPC, or device storage.
2. Every `localStorage` / `sessionStorage` write under `src/lib` and `src/stores` was traced to the
   data it holds.
3. The figures were compared against the database for the same shop, branch and day (SQL against the
   local Supabase container, then the same numbers on screen).
4. A bill outside the current branch's feed was opened from the list to prove the record read works.
5. `tests/unit/dataSourceGuard.test.ts` now fails when one of the fixed gaps comes back.

## What is database-backed

| Domain | Where it is read | Source |
| --- | --- | --- |
| Dashboard totals, series, setup progress | `src/lib/branchReports.ts` | `get_branch_period_report`, `get_sales_series`, setup counts (0322, 0323, 0387, 0388) |
| Transactions list (web) | `useTransactions` | `get_transactions` (0388) — every readable branch |
| A bill opened from any listed branch | `SaleDetailView` | store first, then `get_sale_record` (0389) |
| Sales, sale lines, returns | `salesStore`, `create_sale` RPC | `sales`, `sale_items`, `returns` |
| Products, variants, categories, units | `productsStore`, catalogue store | product tables |
| Customers, credit limits | `customersStore` | `customers` |
| Companies / suppliers, purchases, supplier payments | `companiesStore` + RPCs | `companies`, `purchases`, `supplier_payments` |
| Employees, roles, permissions | employee and role stores | `employees`, `roles`, permission tables |
| Credit limit requests | `localGroupRegistry` (file name only) | `credit_limit_requests`, `create_/approve_/reject_credit_limit_request` |
| Reminder configs and groups | `localGroupRegistry` (file name only) | `reminder_configs.group_id` / `.group_name` |
| Farmer messages | `farmerMessagesStore` | RPCs over `farmer_messages` |
| Notifications | `notificationStore` | `notifications` (Realtime, polling fallback) |
| Finance, payables, stock, customers screens | shared stores | the same tables above |

## Gaps found and fixed

### 1. Reminder groups lived only in the browser

`localGroupRegistry.ts` kept the group list (name, settings, members) under `agri_group_registry`
in `localStorage`, on the belief that `reminder_configs` had no `group_id`. It has had
`group_id`/`group_name` since 0060 and 0228 re-checks it. So a group created on the laptop existed
only on the laptop: no other device, employee or branch saw it, clearing site data lost it, and the
reminder rows it wrote to the database had no group to belong to.

Now: a group is a set of `reminder_configs` rows carrying `group_id` and `group_name`. Loading is one
read; saving stamps the id and the name on every row; deleting removes by `group_id`; the old
registry key and its read/write helpers are gone. Proven against the local database: two rows
inserted with a group id came back as one group of two customers, and the delete removed both
(rolled back).

### 2. Credit limit requests had a local-only life

Three paths wrote or changed a request without the database:

- create fell back to a local row with an invented `cr-<time>` id when the RPC failed;
- approve fell back to updating `customers.credit_limit` directly and marking the request approved
  in localStorage — the customer's limit moved while the request row stayed pending for everyone
  else, and no review was recorded;
- reject fell back to a local status change, leaving no rejection anywhere but that device.

Now: every one of those actions is a database call that throws on failure. A failed read returns an
empty list instead of the old cached rows, so a request approved on another device cannot be
reviewed twice here. The device copy is only a mirror of a confirmed read.

### 3. The reports screen read one branch and spoke for the business

`WebReportsScreen` sums the branch-scoped sales feed, while the dashboard and the transactions list
read every readable branch. In a session standing in an empty branch the report showed
Rs. 0 / 0 bills while the dashboard showed Rs. 9,800 / 1 bill — two screens, one day, two answers.
The figures are real; the missing part was the scope. The title now states the branch it is reading.

### 4. An unsent bill was counted as a bill, and could be counted twice

When the connection dropped, `createSale` queued the sale and also put an `OFF-…` row into the
sales list **and its cache**. The queue still held the payload, so when the connection returned the
database gained the real bill while the phone kept the offline copy: two rows for one sale, and
until then a bill in the list that no other device — and no ledger total — could see.

Now: the offline bill carries `syncPending`, the list marks it **Not sent yet**, and it is no longer
written to the cache. The queue is the only record of a bill the database has not accepted; the
next read of the ledger replaces the list with what the database holds.

### 5. Messages were one inbox for every branch

`farmer_messages` and `marketplace_farmer_links` had no branch column: a dealer with two branches
shared one conversation list, one unread count and one send path, and 0338's heading promised a
branch the table never got. Migration `0390` adds `branch_id` to both (backfilled from the farmer's
newest credit request or visit, else the shop's default branch), scopes `list_farmer_threads`,
`get_farmer_thread` and `send_farmer_message` to `current_branch_id()`, and stamps the farmer's own
send with the link's branch. Proven in the database: a message written in one branch is the only
one its thread returns, the other branch sees no thread, and a send from it is refused with
"not linked to this branch".

### 6. The report's rankings explained a smaller business than its totals

`get_business_rankings` (`0391`) returns top products and top customers for the same window and
the same readable-branch rule as `get_transactions`. The report now draws all four figures and both
lists from database reads; on screen the list totals matched the header: Rs. 11.8K / 4 bills, and
the two ranked customers added to the same figure.

## Device storage that stays (and why it is not a business row)

| Key | What it holds | Why it is not a data point |
| --- | --- | --- |
| `localCache` | last confirmed rows per shop/branch | a cache, never written before the server answers, and only served for the same owner, shop and branch |
| `offlineQueue` | sales waiting for a connection | work not yet accepted; the queue is the honest state of an unsent bill |
| drafts, cart, product draft | typing in progress | not a record until saved |
| session, device session, permissions | who is signed in and what this device may show | identity, not business data |
| language, theme, nav, education and guide progress | preferences | not business data |
| `localGroupRegistry` file | the credit-request mirror only | mirror of a confirmed read; groups no longer use it |

## Rules kept by a guard

`tests/unit/dataSourceGuard.test.ts` (3 tests):

1. reminder groups read and write `reminder_configs` by `group_id`; the old registry key and helpers
   cannot return;
2. no credit request is minted on the device, no review falls back to storage, and approval cannot
   write `credit_limit` around the request;
3. a new module in `src/lib` or `src/stores` cannot start writing to `localStorage` without being
   added to the allowlist — adding one is a deliberate decision, not an accident.

## Open risks (not fixed here)

- **Phone screens are branch-scoped by design.** They follow the branch the session stands in, so a
  phone signed into a branch with no bills shows none while the laptop shows the business. This is
  correct for shelves and drawers; the money screens should keep saying which branch they read.
- **A failed read can leave the last confirmed rows on screen.** The cache is scoped, but there is no
  "last updated" mark. Worth adding a stale hint if a slow connection is common.
- **Rankings on the reports screen** (top products, top customers) come from the branch feed, so they
  match the branch line but not the whole business. An all-branch ranking needs a new read
  (bill lines grouped by product) before it can be offered.
