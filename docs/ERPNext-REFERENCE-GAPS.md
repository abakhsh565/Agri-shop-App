# ERPNext as a reference — our rule next to theirs

Date: 2026-12-10 · Branch: `dev` · Status: reference note, no code change

ERPNext is GPLv3 and runs on Python and MariaDB. We do **not** copy its code, text or
screens. This note states the rule in our own words, compares it with what Agrishop does
today, and lists the gaps. Everything we build from it is new code on `dev`.

Our rule statements below were read from the live local database
(`pg_get_functiondef`), not from memory: `create_sale_unchecked`, `process_return`,
`record_customer_payment`, plus the tables `inventory_movements`, `sale_items`,
`customer_payments`, `returns`, `product_variants`.

---

## 1. Stock ledger and valuation

**ERPNext.** Stock Ledger Entry keeps, per item and warehouse, the incoming rate, the
valuation rate, and the balance quantity and value after the move. Valuation can be FIFO,
Moving Average, LIFO or Standard Cost. A permitted backdated receipt can trigger a repost
that recalculates later ledger values.

**Ours.** `inventory_movements` records `qty_before`, `qty_change`, `qty_after`, the source
document and branch. It also has a `unit_cost` column, but `create_sale_unchecked` does not
fill it. Stock value is computed as `qty × product_variants.cost_price`, and `cost_price` is
the last purchase price. Profit is safe over time because `trg_stamp_line_cogs` snapshots
`sale_items.cogs_amount` on insert. Backdated receipts do not correct earlier values.

**Gaps.**
1. No valuation method. Stock value is "quantity × last cost", not a ledger value.
2. `inventory_movements.unit_cost` is empty on sales, so the ledger cannot answer "what was
   this stock worth when it left".
3. No repost. A purchase at a new price changes today's stock value and nothing else.

Measured on the local database today: sale movements 7, with a cost 0 · purchase movements
5, with a cost 5 · adjustment movements 11, with a cost 10. The sale path is the one that
leaves the cost empty.

**What we should do.** Keep last-cost; a shop with a few hundred SKUs does not need FIFO.
Write `unit_cost` from the variant cost at the moment of the move, and add a value snapshot
next to `qty_after`. That closes gaps 1 and 2 for the price of one column fill. Gap 3 stays
open by choice and should be written down as a known limit.

**Done in 0385 (gaps 1 and 2).** Every sale movement now carries the variant cost at the
moment of the move; an unknown cost stays NULL. Gap 3 (repost on a backdated price) stays open
by choice.

---

## 2. Returns and credit notes

**ERPNext.** A return is the original document with negative quantities, linked through
"Return Against". Stock comes back only when Update Stock is set. A credit note reduces the
customer's receivable and reverses sales and tax.

**Ours.** `process_return` links to the sale, checks that the returned quantity per
`sale_item_id` never exceeds what was sold, takes a `restock` flag per line, writes a
`return` movement when restocking is true, and lowers
`customers.outstanding_balance` with `GREATEST(0, balance - refund)`.

**Gaps.**
1. **Cash refunds leave no trace.** When a cash sale is returned, the customer balance is
   already 0, so the subtraction is clipped to 0. Money paid out is not recorded anywhere.
2. **`sales.amount_due` is not reduced.** A returned credit sale keeps its full due amount,
   while the customer balance drops. Two screens now disagree.
3. **No tax reversal.** There is no tax column on sales or sale items, so a credit note has
   nothing to reverse. This is fine while we sell tax-free, and a gap the day we need VAT.

Returns are already handled in profit: `src/lib/profit.ts` has `refundedCogs`, the sale page
nets the refund and the returned cost, and `profitConsistency` covers the period case. That
part is not a gap. It is keyed by product name plus pack name, so a renamed product would
lose the link — a small, separate weakness.

**What we should do.** Add a refund record per return (cash out or credit), reduce the
matching sale's `amount_due` by the refund, and decide how profit treats returned lines.
Gap 3 can wait until tax is a real requirement.

**Done in 0385.** A refund now settles the sale's own due first and records the rest as
`refunded_cash`; the return success screen on the phone and in admin shows both parts. Gap 3
(tax) is untouched.

---

## 3. Partial payments and reconciliation

**ERPNext.** A Payment Entry allocates money to one or many invoices through its References
table. Money that is not yet allocated stays as an advance on the party. Payment
Reconciliation later matches an advance or a credit to open invoices. A difference amount
must be explained as a fee, a write-off or similar.

**Ours.** `customer_payments` is customer-level and has no `sale_id`. One payment can be
split by method through `payment_group_id` and `split_index`. `balance_after` is stored per
payment. There is no advance bucket and no write-off.

**Gaps.**
1. No invoice-level allocation. The shop cannot answer "which invoice did this Rs. 5,000
   settle", so per-invoice ageing and invoice history are not possible.
2. No unapplied cash. An overpayment silently lowers the customer balance and cannot be
   carried as an advance.
3. No write-off. Small remainders stay on the books forever.
4. No reconciliation screen.

**What we should do.** Add `customer_payment_allocations` (payment group → sale, amount).
Keep the customer balance as the source of truth so nothing already built changes. Write-off
and advance are small additions on top of that table. This is the largest of the four gaps.

**Done in 0385 (gap 1 and half of gap 2).** A payment now records the oldest open bills it
settles, and the sale page shows "Settled by payments". Money left over stays unapplied, which
is the advance, but there is no screen for it yet. Write-off and a reconciliation screen are
still open.

---

## 4. Batch and expiry

**ERPNext.** Batch tracking is per item. Once an item has Has Batch No, stock transactions
need a batch. Expiry comes from manufacturing date plus shelf life. Expired batches are
excluded from automatic picking. Batch-wise balance reports exist.

**Ours.** `product_variants` has `expiry_date` and `batch_id` columns. There is no batches
table, and `create_sale_unchecked` never reads `expiry_date`.

**Gaps.**
1. Expired goods can be sold. Nothing checks the date at the till.
2. No batch traceability. A recall cannot name the customers who received a batch.
3. `batch_id` is unused, so it reads as support we do not have.

This is not theoretical: the local database holds 6 variants with an expiry date in the past
and stock above zero today. Each of them can go through the till right now.

**What we should do.** At minimum, block a sale line when `expiry_date` is in the past, and
show the date on the till line and the stock screen. A real batches table is only needed if
the owner must trace a purchase lot to customers.

**Done in 0385.** `create_sale_unchecked` refuses an expired pack with `EXPIRED_STOCK`. The
phone's pack list and the web till hide the date-passed packs and say why; the web till shows
the pack's date next to the stock count.

---

## Priority

| # | Gap | Why it matters | Effort | Priority |
|---|---|---|---|---|
| 2 | Return does not move `amount_due`; cash refund unrecorded | Two screens disagree; money out is invisible | Small | Now |
| 4 | Expired stock can be sold | Real risk for pesticides and fertilisers | Small | Now |
| 1 | Ledger has no cost or value snapshot | Stock value is an estimate that moves | Small | Next |
| 3 | No payment allocation, advance or write-off | Per-invoice ageing impossible | Medium | Later |

## Licence line

Rules, workflows and field ideas: fine to learn from. Code, long documentation text, names
and logos: not copied. No file in this repository contains ERPNext source.

## Sources

- Stock Settings, valuation: https://docs.frappe.io/erpnext/stock-settings · https://docs.frappe.io/erpnext/fifo-and-moving-average
- Stock Ledger and repost: https://docs.frappe.io/erpnext/stock-ledger · https://docs.frappe.io/erpnext/repost-item-valuation
- Sales Return and Credit Note: https://docs.frappe.io/erpnext/sales-return · https://docs.frappe.io/erpnext/credit-note
- Payment Entry and Reconciliation: https://docs.frappe.io/erpnext/payment-entry · https://docs.frappe.io/erpnext/payment-reconciliation · https://docs.frappe.io/erpnext/advance-payment-entry
- Batch and expiry: https://docs.frappe.io/erpnext/batch · https://docs.frappe.io/erpnext/managing-batch-wise-inventory
- Licence: https://docs.frappe.io/legal/others/license-and-trademark
