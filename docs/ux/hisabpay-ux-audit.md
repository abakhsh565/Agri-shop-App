# HisabPay UX audit — Phase 2

**Scope.** The laptop experience (≥1024px) only, as asked ("just on web"). Phone layouts are
recorded where they leak into the desktop, not redesigned here.

**Method.** Route table (`src/router/index.tsx`), web screens (`src/web/screens/*`), shell
(`src/web/WebShell.tsx`), navigation (`src/web/webNav.ts`), and measured screenshots of the running
dev app at 1440×900. Each finding carries its evidence type: **[code]**, **[measure]**, **[screen]**.

---

## 0. Corrections after verification (13 Dec 2026)

Each contested claim was checked against the database and the code. What was wrong is named, and
the finding above is rewritten rather than deleted.

| Original claim | Verdict | Evidence |
|---|---|---|
| F12: dashboard says N/A while sales exist — *defect* | **WRONG** | Latest sale in the local database is **2026-12-10 20:46 UTC** (11 Dec 01:46 PKT). The current day is **13 Dec**. The dashboard's "Today" window is correct; Team activity lists older rows. Not a defect, not a branch problem. |
| F1: "no quantity control in the cart" | **WRONG** | The cart already has a − / + stepper, a per-line discount and a bill discount (`WebCheckoutScreen`). The real gap was **no price edit**. |
| F3: "payment has one state" | **Partly wrong** | Full/part payment, cash/bank and a due date all exist. The gap was **cash tendered and change**. |
| F5: "Add product is a phone form" | **WRONG about phone** | `AddProductPage` already has a laptop layout: `isLaptop` hides `StatusBar`, puts the header sticky and the Save control in it. It is **one column**, which is the real finding. |
| F6: "inventory lists are phone lists" | **Partly wrong** | `Products` is already a table (Product / Category / Packs / On hand / Status) via `WebTable`. **Catalogue, categories, units, stock values, movements, reorder, barcodes** are still phone pages — confirmed by screenshot of `/admin/inventory/catalogue`. |
| F7: "no table primitive" | **WRONG** | `WebTable` exists in `src/web/ui.tsx`. It is **presentational only**: no selection, sort, sticky head, or loading/empty/error rows. |
| M2: "right rail 374px" | **Measurement error** | 374px was the widest control, not the rail. The rail is a fixed **400px** column (`xl:grid-cols-[minmax(0,1fr)_400px]`). The density point stands; the figure was wrong. |
| M4: "no column model" | **WRONG** | The products table has a column model; it lacks price, sort and selection. |
| F11: duplicated sidebar doors | **CONFIRMED** | `workspace.item.reminders` = "Payment reminders" on `/admin/reminders` (Action center) and on `/admin/customers/reminders` (Customers). `workspace.item.payables` = "Supplier payables" on `/admin/purchases/payables` (Purchases) and `/admin/settings/overview/suppliers` (Finance). Two labels, two destinations each. |

---

## 1. Coverage: how much of the app is actually a web app

The shell is web-native from 1024px: grouped sidebar, command bar, notifications, account menu
**[code: `WebShell.tsx`]**. The **screens** are not all web-native. Only routes wrapped in
`WebSwitch` get a desktop layout:

| Desktop layout exists (`WebSwitch` → `Web*Screen`) | Still the phone page on a laptop |
|---|---|
| Dashboard, sale/checkout, sales, invoices, products (stock), customers, credit requests, credit-overrides? no, payments, payables, supplier payments, purchases payments, employees, reports, messages, notifications, activity, all modules, search, section hubs | **Add product**, **catalogue, categories, units, stock values, movements, reorder, barcodes, adjust**, product detail, **purchases/new**, **purchase detail**, **sales/:id**, **invoice form/detail/print**, **customer profile and all customer sub-pages**, **company list/detail**, **employee add/detail/role/branches/salary/performance**, **purchase party picker**, **all settings**, **reports detail pages**, **reminders pages**, **returns flow** |

**Measured:** `/admin/inventory/catalogue` keeps a back arrow, a full-width search and 56px rows
with no columns **[screen: audit-inventory-catalogue.png]**. `/admin/inventory/new` renders the
phone form (no page title in the shell) **[measure: h1 empty]**.

**Finding A1 — the app changes shape mid-journey.** A user goes from a desktop table (Products) to a
phone form (Add product) in one click. This is the single biggest source of "it feels like a
stretched phone".

---

## 2. Measured findings (1440×900, content column 1184px)

| # | Screen | Measure | Reading |
|---|---|---|---|
| M1 | Dashboard | 51 controls, 7 under 32px tall, 9 font sizes | Busy and inconsistent; small hit areas |
| M2 | Checkout | 12 controls; fixed 400px order rail | The 400px rail is the right split; the *content* (no price edit, no tender) was thin |
| M3 | Sales list | 7 controls; max control width 126px | Almost no list tooling: no filters, no bulk, no export |
| M4 | Products | 15 controls | Real table, but no price column, sort, selection or bulk bar |
| M5 | Reports | 6 controls; min control height 36px | Report screen is a reader, not a workspace |
| M6 | Customers | 14 controls, min 32px | Reasonable, but no summary metrics |
| M7 | Catalogue | 10 controls, H1 empty | Phone list inside the desktop shell |

## 3. Findings (impact ordered)

**F1 — No price edit in the cart (medium).** Quantity already steps (− / +) and a line discount
exists. A negotiated price, however, meant deleting the line and adding it again
**[code: `WebCheckoutScreen`]**. Fixed in W2.

**F2 — The order panel shows no line items before the first product only; after adding, each line
has no price or qty edit** **[screen]**; discount is a free number with a % toggle, no per-line
discount.

**F3 — No cash tender or change.** Full/part payment, cash/bank and a due date exist, but a counter
still needs "received 2 000 for a 1 850 bill → change 150", and there was no field for it
**[code, screen]**. Fixed in W2.

**F4 — Customer is optional and opaque.** The rail shows "Walk-in sale". Attaching a customer is
one click away only if you know the card is clickable; there is no search field in the rail
**[screen]**.

**F5 — Add product is one column on a laptop (high).** The page already adapts (`isLaptop`: sticky
header, Save in the header), but every field is in one 720px column, with no side-by-side
price/cost/stock and no "save and add another" **[code: `AddProductPage` render root]**. Not a
phone form — a single-column form.

**F6 — Inventory sub-lists are phone lists.** Products is a table; **catalogue, categories, units,
stock values, movements, reorder and barcodes** are phone pages with a back arrow and 56px rows
**[screen: `/admin/inventory/catalogue`]**. Products itself gained price, sort, selection and a bulk
bar in W1.

**F7 — The table primitive was presentational only.** `WebTable` draws a frame and a head, but has
no sort, no selection, no sticky head and no loading/empty/error rows **[code: `src/web/ui.tsx`]**, so
each screen that needed those would have hand-rolled them. `WebDataTable` now carries them (W1).

**F8 — Detail pages are phone pages.** `customers/:id`, `companies/:id`, `products/:id`,
`sales/:id`, `employees/:id` render `NavHeader` + stacked cards, on desktop, at full width
**[code]**.

**F9 — Purchase entry is split across screens.** `/admin/purchases/new` and a separate
`/admin/purchases/party` picker screen; the form is phone-shaped **[code]**.

**F10 — Settings are a phone tree.** `/admin/settings` and its `/hub/*` sections use the phone
layout; on desktop a settings area is expected as a two-pane (sections | form) **[code]**.

**F11 — The sidebar is an accordion of 11 groups with duplicated labels.** "Reminders" appears twice
(Action Center and Customers) with different destinations, and "Payables" appears twice (Purchases
and Finance) **[code: `webNav.ts`]**.

**F12 — REMOVED (was wrong).** The dashboard showed "N/A — no data for this period" and Team
activity showed sales, which looked contradictory. Checked: the newest sale is **10 Dec 20:46 UTC**
and the window is **13 Dec**, so the N/A is correct. The two panels read different windows by design.
The real usability point is smaller: the window is not stated next to the N/A, which invites this
exact misreading. Suggested fix: label the empty figure "No sales today".

**F13 — Command bar is a destination search plus records, but has no actions.** Typing "QA Product
A" finds the product; there is no "new sale with this product" **[code]**. Square's flow principle
says the focal task should accept micro-flows; ours starts a new journey instead.

**F14 — Reminders live in three places** (Action Center, Payment reminders, Reminders) with
overlapping content and different creation rules **[code]**; the unified page exists, the older
doors stayed.

## 4. Journey cost (clicks, desktop)

| Journey | Steps today | Friction |
|---|---|---|
| Sell 10 bags to a known customer, part payment | Search product → Add → (find customer) → set part payment → Complete = **5–7** | No qty, no tender, no change |
| Add a product | Nav → Add product → supplier → 8 fields → Save = **6+**, one-column phone form | No photo-first flow, no save-and-next |
| Receive stock (purchase) | Nav → Record purchase → supplier screen → items → save = **6–8** | Two screens, no barcode flow |
| Customer payment | Customers → row → profile → Record payment | The list has no "record payment" row action |
| Find last week's sales total | Reports → pick range → read | No saved view, no period memory |
| Act on 20 low-stock items | Alerts → item → product → edit | No bulk |

## 5. What is already good (do not break)

- One shell, one sidebar, one command bar for every screen — consistency of frame.
- Permission-aware navigation built from the same route table (no dead doors).
- EN + UR with RTL on every screen, guarded.
- Design tokens and list primitives; no ad-hoc styling.
- Checkout's two-column split is the right *idea*; it needs density, not replacement.
- Confirmation + idempotency on destructive actions.

---

## 6. Verdict

The frame is a web app. The **pages** are still a phone app with a desktop frame around them, and
the **primitives** cannot express a table. Phase 3 therefore targets three things, in this order:

1. a desktop **table primitive** and the list screens that use it;
2. **record pages** that open with a summary and act in a side panel;
3. **checkout** density: quantity, tender, customer search, line editing.
