# HisabPay web UX architecture — Phase 3

**Basis.** `docs/ux/square-benchmark.md` (behaviour benchmark) and `docs/ux/hisabpay-ux-audit.md`
(measured state). **No URL is removed in this phase.** Routes, permissions and RPCs stay as they
are; what changes is grouping, hierarchy, and the desktop expression of each screen.

---

## 1. Principles (5)

1. **A list is a workspace.** Every admin list answers with columns, filters, sort, saved views and
   actions — not one title per row.
2. **A record is a page with a summary.** Open on the four numbers and three actions a shopkeeper
   needs; details live below, in tabs.
3. **Actions are contextual.** A row action belongs to that row; a global create belongs to the
   work area. No screen should make the user travel to a hub to do the obvious next thing.
4. **Editing happens beside the record, not on top of the list.** Side panel for create/edit; full
   page only for long forms (purchase entry, invoice).
5. **The frame never changes.** Sidebar, command bar, table, panel, form — five surfaces, used
   everywhere. Density comes from those five, never from per-screen styling.

---

## 2. Sitemap (navigation regroup; addresses unchanged)

```
Home ──────────────── Dashboard · All modules · Notifications · Activity
Sell ──────────────── New sale · Sales · Invoices · Open sale drafts
Stock ─────────────── Products (table) · Low stock · Expiring · Stock value
                       Movements · Reorder · Categories · Units · Barcodes · Add product
Buy ───────────────── Purchases (history) · Record purchase · Suppliers · Payables
Money ─────────────── Payments (statement) · Daily cash · Customer payments
                       Supplier payments · Receivables · Profit
People ────────────── Customers · Credit requests · Reminders · Employees · Roles
Setup ─────────────── Business · Branches · Preferences · Invoice settings · Guide
```

Rules applied from the audit:

- **One door per job.** The duplicated "Reminders" (Action Center vs Customers) and "Payables"
  (Purchases vs Finance) rows collapse to one door each; the other address stays reachable and
  keeps working as a redirect target or a tab.
- **Five work areas, not eleven.** Groups open in place; the current area opens automatically.
- **Employees** see Sell, Stock (read), Buy (read), People (customers only) — the shell already
  filters owner groups; the new grouping keeps that filter.

---

## 3. Screen hierarchy

```
Work area list  ──►  Record page  ──►  Side panel (create / edit / act)
      │                  │
      └── Saved view     └── Tabs: Overview · History · Documents
```

- **List** (level 1): columns, filter bar, saved views, row actions, bulk bar. URL keeps filters in
  the query string so a view is shareable and survives reload.
- **Record** (level 2): summary strip (4 KPIs), primary actions top-right, tabs below.
- **Panel** (level 3): 420px side panel for create/edit; the list or record stays visible.

---

## 4. Action model

| Kind | Where | Example |
|---|---|---|
| **Primary** | One per screen, top-right, filled | "New sale", "Add product", "Record purchase" |
| **Secondary** | Row-level, icon + label on hover/focus | "Adjust", "Edit", "View" |
| **Bulk** | Appears when rows are selected | "Set category", "Print barcodes", "Mark paid" |
| **Contextual** | Inside a panel or record header | "Add reminder for this customer" |
| **Destructive** | Overflow menu, always confirmed | "Archive", "Void sale", "Delete" |

No primary action repeats in the sidebar *and* in the page header (today "New sale" and "Add
product" appear in both).

---

## 5. Interaction patterns

| Pattern | Specification |
|---|---|
| Table | Sticky header, 44px rows, right-aligned numbers, zebra-free, hover tint, row click opens record, checkbox column appears on hover |
| Search | One field per list, "search + filter chips", saved as a view |
| Command bar | Results grouped: Screens → Records → Actions ("New sale with QA Product A") |
| Side panel | 420px, slides from the end side (logical, so RTL mirrors), keeps context, Esc closes |
| Forms | Two-column on ≥1280 (label left of field), 1 column below; inline validation; Enter submits |
| Empty state | Says what would be here and offers the one action that creates it |
| Loading | Skeleton rows with the same column widths as the table (no layout jump) |
| Keyboard | `/` focus search, `n` primary action, `Esc` close panel, arrows move row focus |
| Money | Tabular numerals everywhere, currency fixed to the shop's, no abbreviations inside tables |

All patterns reuse the existing token layer and primitives; the only new primitive is `DataTable`.

---

## 6. Journeys (after)

**Sell** — `Sell › New sale` → type or scan → qty stepper in the cart → customer search inline
(optional) → tender (cash/credit/part) → Complete. 4 interactions for a known product.

**Stock** — `Stock › Products` → filter "Low stock" (saved view) → select 6 rows → "Reorder" or
"Adjust" in the bulk bar → panel → save. No page changes.

**Buy** — `Buy › Record purchase` → supplier search in the page → add lines with qty/cost → post.
One screen; the party picker becomes a panel, not a route.

**Money** — `Money › Receivables` → row action "Record payment" → panel with amount prefilled from
the balance → save. No detour through the customer profile.

**People** — `People › Customers` → row → record page with KPIs, tabs (Sales, Payments, Credit,
Reminders) and the reminder action in the header.

---

## 7. Implementation order (one workflow at a time)

| # | Workflow | Delivers | Why first |
|---|---|---|---|
| **W1** | **Stock desk** | `DataTable` primitive; Products as a table with saved views (all, low stock, expiring, out), row actions, bulk bar; Add/Edit product as a 420px panel with two-column form | Biggest audit finding (F5, F6, F7); unlocks the table for every later screen |
| W2 | Sell desk | Quantity stepper, line editing, inline customer search, tender + change, walk-in amount path | F1–F4, the highest-traffic journey |
| W3 | Customers & credit | Record page summary, row action "Record payment", credit tab | F8, F13 |
| W4 | Buy desk | Purchase entry on one screen; suppliers table; payables row actions | F9 |
| W5 | Money & reports | Receipts table, daily cash, saved report ranges | M5 |
| W6 | Setup & reminders | Two-pane settings; one reminder door with the other as a tab | F10, F11, F14 |

### Progress (13 Dec 2026)

- **W1 — partly done.** `WebDataTable` (sort, selection, sticky head, loading/error rows) added;
  Products is now a desk: four saved views with counts, a price column, sortable head, row
  actions (edit / adjust / open), a bulk bar (export CSV, print labels, clear), and skeleton and
  failed states. **Not done:** Add/Edit product is still the full page (single column); moving it
  into a side panel needs the 1 972-line form split, which is its own batch.
- **W2 — done.** Cart line price edit (`cartStore.setUnitPrice`), cash tendered with change and
  quick notes, "Exact" one-press. The sale RPC, the payment logic and the sale payload are
  unchanged.
- **W3 — done.** Customer desk: four saved views with counts (All / Owing / Overdue / Over
  limit), due column with late highlighting, sortable head, exact money, `Collect` on the row,
  loading/empty/error states. `WebDataTable` reused, no new query.
- **W4 — done.** Buy desk on the laptop: purchase entry at `/admin/purchases/new` (supplier search,
  several lines, qty / cost / sell / markup, paid-now with "paid in full" and "pay later", method,
  note, live new-payable, one reentrancy-guarded `create_purchase`) and a supplier desk at
  `/admin/purchases/payables` and `/admin/settings/overview/suppliers` (All / Owing / Overdue with
  counts, purchased and outstanding columns, due with days late/early, unpaid bills and recent
  payments in a side panel, and a payment form that calls `record_supplier_payment` with the same
  idempotency key as the phone). No RPC, route or permission added. Full state: see
  `remaining-screens.md`.
- **W5–W6, dashboard grid, stock and sell tails — open.** The complete list of what is left, with
  routes and next steps, lives in `remaining-screens.md`.
- **Audit correction.** The dashboard N/A was a date window, not a defect; the rail width figure
  and five "phone page" claims were wrong. See `hisabpay-ux-audit.md` §0.

**Definition of done per workflow:** builds; guards pass; loading, empty, error and success states
shown; EN and UR at 1440 and 1024; journey click count recorded in this folder; no route, RPC or
permission removed.

---

## 8. Success measures (from Phase 6)

| Metric | Today | Target |
|---|---|---|
| Sell 10 bags, part payment | 5–7 interactions | 4 |
| Add a product | 6+ steps, 1 column | 3 steps, 2 columns, panel |
| Adjust 6 low-stock items | ~18 steps | 3 (select, adjust, save) |
| Record a customer payment | 4 screens | 2 (list → panel) |
| Desktop-native admin routes | ~20 of ~90 | 100% of list and record routes |
| Font sizes per screen | 5–9 | 4 (title, body, meta, number) |
