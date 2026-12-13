# Web redesign — remaining screen inventory

**Updated:** 13 Dec 2026, after W4 (Buy desk).
**Scope:** the owner's admin shell (`/admin/*`) at 1024px and up. Phone pages are out of scope and
must not change; below 1024px every address keeps the phone screen it has today.

## What is done

Twenty addresses now answer with a laptop layout (`WebSwitch web={…}` in `src/router/index.tsx`):

| Module | Screens with a web layout | Route(s) |
|---|---|---|
| Home | Dashboard host, all modules, search | `/admin/dashboard`, `/admin/more`, `/admin/search` |
| Sell | Checkout, sales ledger, invoices | `/admin/sale`, `/admin/sales`, `/admin/invoices` |
| Stock | Products desk | `/admin/products` |
| Buy | Purchase entry, purchase ledger, supplier desk, supplier payments | `/admin/purchases/new`, `/admin/history/purchases`, `/admin/purchases/payables`, `/admin/settings/overview/suppliers`, `/admin/purchases/payments` |
| Customers | Customers desk, credit requests | `/admin/customers`, `/admin/customers/credit-requests` |
| Money | Money statement, finance hub, section hubs | `/admin/payments`, `/admin/settings/hub/finance`, `/admin/settings/hub/:sectionId` |
| People | Employees list, activity | `/admin/employees`, `/admin/activity` |
| Reports | Reports | `/admin/reports` |
| Messages | Farmer messages (list + thread) | `/admin/messages`, `/admin/messages/:farmerId` |
| Alerts | Notifications | `/admin/notifications` |

## What is still a phone page inside a laptop shell

These are the remaining screens. "Phone in shell" means the screen renders its phone layout at
1440 — the exact defect Phase 2 measured. The order below follows the architecture's W5/W6 and the
traffic of each screen.

### Buy & suppliers (W4 leftovers)

| Screen | Route | State | Next |
|---|---|---|---|
| Purchase detail | `/admin/purchases/:purchaseId` | Phone in shell | Desk: bill lines, payments against the supplier, actions |
| Supplier record | `/admin/companies/:companyId` | Phone in shell | Two-pane: account, bills, payments; the desk links here |
| Suppliers directory | `/admin/companies` | Phone in shell | Merge into the supplier desk as the "All" view |
| New supplier | `/admin/companies/new` | Phone in shell | Side panel over the desk |
| Supplier picker | `/admin/purchases/party` | Phone in shell | Not needed on desktop once entry has an inline picker; keep for phone |
| Supplier payment detail | `/admin/purchases/payments/:paymentId` | Phone in shell | Desk receipt view |
| Payables pending / overdue | `/admin/settings/overview/suppliers/{pending,overdue}` | Phone in shell (aliases) | Redirect into the desk's saved views |

### Stock (W1 leftovers)

| Screen | Route | State | Next |
|---|---|---|---|
| Add / edit product | `/admin/inventory/new` | Phone in shell, 1 972-line form | Split form; 420px side panel with two columns |
| Stock values | `/admin/inventory/stockvalues` | Phone in shell | Table with value column, sort, export |
| Stock movements | `/admin/inventory/movements` | Phone in shell | Table with date strip |
| Reorder suggestions | `/admin/inventory/reorder` | Phone in shell | Table + bulk create purchase |
| Barcodes | `/admin/inventory/barcodes` | Phone in shell | Label sheet with print |
| Inventory alerts | `/admin/alerts/inventory` | Phone in shell | Saved view of the products desk |
| Expiry alerts | `/admin/alerts/expiry` | Phone in shell | Saved view with days-to-expiry |
| Categories | `/admin/inventory/categories` | Phone in shell | Master–detail table |
| Units | `/admin/inventory/units` | Phone in shell | Master–detail table |

### Sell (W2 leftovers)

| Screen | Route | State | Next |
|---|---|---|---|
| Sale drafts (carts) | `/admin/sale/carts` | Phone in shell | Table with resume/discard |
| Sales history | `/admin/history`, `/admin/history/sales` | Phone in shell | Covered by the sales ledger; make these redirect |
| Sale detail | `/admin/sales/:saleId` | Phone in shell | Desk receipt, return/void actions |
| Invoice form | `/admin/invoices/new` | Phone in shell | Two-pane form |
| Invoice detail | `/admin/invoices/:invoiceId` | Phone in shell | Desk view with print/share |
| Return / credit note flow | `/admin/sales/:saleId/return` | Phone in shell | Panel over the sale |
| Customer purchase history | `/admin/customers/:id/purchases` | Phone in shell | Tab of the customer panel |

### Customers (W3 leftovers)

| Screen | Route | State | Next |
|---|---|---|---|
| New / edit customer | `/admin/customers/new` | Phone in shell | Side panel over the desk |
| Customer record | `/admin/customers/:id` | Phone in shell | Two-pane: account, sales, payments, reminders |
| Record customer payment | `/admin/customers/:id/record-payment` | Phone in shell | Panel over the desk (W3 did the Collect action only) |
| Outstanding credit | `/admin/customers/outstanding` | Phone in shell | Saved view of the desk |
| Customer payments | `/admin/customers/payments` | Phone in shell | Receipts table |
| Payment reminders | `/admin/customers/reminders`, `/admin/reminders` | Phone in shell | One door + tab (W6) |

### Money (W5)

| Screen | Route | State | Next |
|---|---|---|---|
| Record money (income/expense/drawing) | `/admin/settings/hub/finance/record` | Phone in shell | Desk form with the same fields |
| Daily cash | `/admin/payments/daily-cash` | Phone in shell | Till table, count, close |
| Cash record detail | `/admin/payments/daily-cash/records/:id` | Phone in shell | Desk receipt |
| Receivables | `/admin/settings/overview/customers` | Phone in shell | Saved view of the customers desk |
| Profit report | `/admin/reports/profit` | Phone in shell | Report with saved ranges |
| Report directory | `/admin/reports/directory` | Phone in shell | Grouped cards |

### People

| Screen | Route | State | Next |
|---|---|---|---|
| Add / invite employee | `/admin/employees/new` | Phone in shell | Panel over the employees desk |
| Employee record | `/admin/employees/:id` | Phone in shell | Two-pane profile |
| Roles & access | `/admin/settings/roles` | Phone in shell | Permission matrix table |
| Team activity | `/admin/settings/hub/people/activity` | Phone in shell | Table with filters |
| Ownership transfer | `/admin/people/transfer` | Phone in shell | Guarded wizard |
| Co-owner setup | `/co-owner/*` | Phone in shell | Only if co-owner desks are in scope |

### Setup (W6)

| Screen | Route | State | Next |
|---|---|---|---|
| Settings root | `/admin/settings` | Phone in shell | Two-pane: sections, content |
| Business profile | `/admin/settings/business` | Phone in shell | Two-column form |
| Branches | `/admin/settings/hub/branches` | Phone in shell | Table + branch form |
| Preferences | `/admin/settings/preferences` | Phone in shell | Grouped switches |
| App permissions | `/admin/settings/app-permissions` | Phone in shell | Status list with "Open settings" |
| Guide | `/admin/guide` | Phone in shell | Long-form doc layout |
| Reminders | `/admin/reminders`, `/admin/customers/reminders` | Two doors, one job | One route, other as a tab (W6) |

### Home dashboard

The dashboard host is web, but its content is still the phone's cards in a laptop-wide column:
today's sales, credit, stock alerts and the setup checklist. Next: a 12-column grid — figures row,
charts, recent activity, quick actions.

## Counts

| Status | Count |
|---|---|
| Web desks live | 20 addresses |
| Phone screens still rendered inside the laptop shell | 47 |
| Saved-view conversions (no new screen, one press instead of a filter chain) | 6 |
| New RPCs, routes or permissions added by this redesign | 0 |

## Order to finish

1. **W4 tail** — purchase detail, supplier record, new supplier panel.
2. **W5** — money: record money, daily cash, receipts, profit report.
3. **W6** — setup two-pane, one reminder door.
4. **Dashboard grid** — the last phone-shaped screen on the laptop home.
5. **Stock tail** — product panel, then the nine inventory sub-lists.
6. **Sell tail** — sale detail, invoice form, drafts.

Each step keeps the rules: web only, no route or RPC removed, guards green, EN and UR checked,
states shown, and a fresh measurement in `docs/ux/phase-6-validation.md`.
