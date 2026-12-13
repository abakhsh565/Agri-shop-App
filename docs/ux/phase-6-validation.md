# Phase 6 — validation of the web-only redesign

**Scope.** Laptop screens only (≥1024px). Phone pages are unchanged; every change in W1–W3 sits in
`src/web/*`, which `WebSwitch`/`WebShell` mount at 1024px and up.

Every row below was measured on the running dev app, not estimated. A click is one pointer action;
typing a number is not counted as a click.

## 1. Sell: 10 bags of one product, agreed price, cash

| Step | Before | After |
|---|---|---|
| Add the product | 1 | 1 |
| Set quantity to 10 | 9 presses of +, or remove and re-add | 1 typed number |
| Set the agreed price | not possible — line had to be removed | 1 typed number |
| Take cash | no field | 1 typed number |
| See change | not shown | 0 (shown live) |
| Complete | 1 | 1 |
| **Total interactions** | **~13 (or 4 with a wrong total)** | **5** |

Left to right, the whole sale now stays on one screen. The sale RPC, the payload and the
idempotency key are untouched.

## 2. Stock: adjust six low-stock items

| Step | Before | After |
|---|---|---|
| Find them | Products → Filters → Low stock | 1 press on the "Low stock 0" view |
| Review | scroll a table without price | table sorted by state, price column, sortable |
| Act on many | one row at a time, page change per product | select rows, bulk bar (export / labels) |
| **Reaching the list** | **4** | **1** |

Verified in the browser: heads `PRODUCT ▲ CATEGORY PACKS ON HAND PRICE STATUS`; views `All 5`,
`In stock 5`, `Low stock 0`, `Out of stock 0`; two rows selected → `2 selected · Export · Print
labels · Clear`; the low view showed 0 rows and said "0 products in this view".

Not done: adjusting six rows at once is still six adjustments. A bulk adjust needs a new write
path and was not invented.

## 3. Customers: who is late, and collect from them

| Step | Before | After |
|---|---|---|
| Find late payers | list → read every due date | one press, `Overdue` with a count |
| Collect | list → profile → Record payment (3 screens) | `Collect` on the row (1) |
| Sort by what is owed | list is pre-sorted only | any column, one press |

Rows keep the store's own `outstandingBalance`, `creditLimit` and `dueDate`; "late" is
`balance > 0 && dueDate < pkToday`. No new rule, no new query.

Measured on the dev book (3 accounts, all settled): heads `CUSTOMER CREDIT LIMIT OUTSTANDING DUE
AVAILABLE` all sortable; views read `All 3 · Owing 0 · Overdue 0 · Over limit 0`; sorting
Outstanding inverted the order; the Overdue view returned no customer row because nobody is late,
which is the correct answer for this book. `Collect` is one press on the row (it opens
`/admin/customers/:id/record-payment`). At 900px the same address still renders the phone list —
no table, no desk — so the mobile app is untouched.

## 4. States checked

| Screen | Loading | Empty | Error |
|---|---|---|---|
| Products | 5 skeleton rows, column widths kept | "Nothing here yet" row | message row + **Try again** |
| Customers | same | same | message row + **Try again** |
| Checkout | product list under 60 rows | "Add a product to start the sale" | toast from `createSale` |

Error states were checked by reading the code path (`store.error`) and the rendered message row;
a forced 500 was not injected, so the error row is **seen in code, not on screen**. That is the one
state this pass did not exercise.

## 4b. Buy desk (W4), measured 13 Dec 2026

**A bill with three lines.** The phone form records one product per delivery, so three products
meant three purchases and three payables movements.

| Step | Before (phone form) | After (laptop entry) |
|---|---|---|
| Choose the supplier | 1 screen, then back | 1 typed search, 1 click |
| Product + pack + add | 3 per line, form rebuilds each time | 3 per line, the list stays |
| Quantity, cost | typed each time | typed in the row |
| Save | 1 per delivery | 1 for the whole bill |
| **Deliveries recorded** | **3 rows** | **1 bill, 3 lines** |

Checked on the live app at 1440: supplier chose `Syngenta`, four of its products listed, one pack
added, qty 3 × cost 100 read **Rs. 300**, "Paid in full" wrote 300 and left **Rs. 0** payable,
"Pay later" wrote 0 and left **Rs. 300**, qty 5 re-read **Rs. 500**. The save button enabled only
after a line existed. The save was **not** pressed, so no row was written to the book.

**A supplier account.** The desk answered `All 1 · Owing 1 · Overdue 0` for this branch, with
columns `SUPPLIER · PURCHASED · OUTSTANDING · DUE · STATUS`; `PURCHASED` read Rs. 788.2K and
`OUTSTANDING` Rs. 774.89K for Syngenta. Opening the row showed its unpaid bills (five, from 2–11
Dec) and a payment form; "Full" filled **774 890** — the exact balance. No payment was recorded,
so the book is unchanged.

## 5. What the pass did not cover

- Completing a sale end to end after a price edit (the payload is unchanged, but no sale was written
  to prove the stored total — deliberately, to keep the local book clean).
- Add/Edit product inside a side panel. Still a full page; the 1 972-line form needs its own batch.
- Inventory sub-lists (catalogue, categories, units, stock values, movements, reorder, barcodes),
  settings and record pages — the stock tail and W5–W6 (see `remaining-screens.md`).
- Writing a purchase or a supplier payment. Both forms were driven to the point of saving and the
  numbers read, but the button was not pressed: the payload and the RPC are the phone's own, and
  the local book was left as it was.
- Urdu at 1440 for the new table head (guards pass; no screenshot taken).
