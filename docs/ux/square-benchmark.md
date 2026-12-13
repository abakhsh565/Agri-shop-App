# Square as a UX benchmark — Phase 1 research

**Purpose.** This is a benchmark for *behaviour*, not a visual template. It records what Square
actually documents about its structure and flows, then states what HisabPay adopts, adapts, or
rejects. Nothing here is a reason to copy a Square screen.

**Method.** Public Square help-centre and Square Design articles, read in December 2026. Where a
statement is the researcher's inference it is marked **(inference)**. Square's own documentation
warns that menu labels vary by account ("Items & services / Items & menu / Items & inventory"), so
no single navigation tree is claimed.

## 1. What Square documents

| Area | Documented structure | Source |
|---|---|---|
| Dashboard areas | Home (overview, gross sales, breakdowns), Reports, Banking, Items, Customers, Payments | [Dashboard app](https://my.squareup.com/help/us/en/article/5618-get-started-with-the-square-dashboard-app) |
| Item library | One editor whose fields adapt to item type: name, price, SKU, stock, category, image, modifiers, location, channels | [Create and edit items](https://squareup.com/help/us/en/article/8335-create-and-edit-items) |
| Variations | Fixed versions (size/colour) with own price, cost, SKU; option sets generate them in bulk | [Item options](https://squareup.com/help/us/en/article/6689-item-options) |
| Stock | Stock list filterable by location, category, inventory, vendor; adjustments and actions from that view; low-stock thresholds and alerts | [Inventory tracking](https://squareup.com/help/us/en/article/8331-set-up-inventory-tracking), [Inventory alerts](https://squareup.com/help/us/en/article/8333-create-inventory-alerts) |
| Bulk editing | Multi-item bulk edit across categories, fulfilment, low-stock alerts; up to 250 variations | [Bulk edit items](https://squareup.com/help/us/en/article/8228-bulk-edit-items-in-square-dashboard) |
| Customers | One directory; profiles combine buyer summary (average spend, visits, frequency), contact, payment on file, notes, activity | [Customer directory](https://squareup.com/help/us/en/article/5498-manage-your-customer-directory-online), [Profiles](https://squareup.com/help/us/en/article/8401-edit-merge-or-delete-customer-profiles) |
| Groups | Filters saved as groups; manual and dynamic "smart" groups | [Groups and filters](https://squareup.com/help/us/en/article/6245-manage-customer-groups-and-filters) |
| Checkout | Two documented doors: catalog-led cart (grid, barcode, keyword/UPC/SKU search) and keypad-led custom amount | [Build a cart](https://squareup.com/help/us/en/article/8238-build-your-customer-s-cart-in-the-square-retail-pos-app), [Custom amounts](https://squareup.com/help/us/en/article/5429-process-custom-sale-amounts) |
| Cart editing | Item editable from the live cart, running total, multi-select comp/void/move (specific POS modes only) | [Real Time Check View](https://squareup.com/help/us/en/article/8633-set-up-and-manage-real-time-check-view-for-restaurants) |
| Reports | Standard reports by sales, payment method, item/category/modifier, discounts, taxes, drawers; saved multi-block custom reports; separate report builder | [Reporting](https://squareup.com/help/us/en/article/5072-summaries-and-reports-from-the-online-dashboard), [Custom reports](https://squareup.com/help/us/en/article/6104-creating-custom-reports-in-the-online-dashboard) |
| Design system | "Market": tokens, components, patterns | [Designing at scale](https://design.squareup.com/us/en/articles/designing-at-scale-part-one) |
| Writing | Clear, consistent, careful | [Design, content and UX at Square](https://design.squareup.com/us/en/articles/design-content-user-experience-at-square) |
| Flow principle | One focal task, with contextual micro-flows (create customer, create item) inside it | [Functional flow](https://design.squareup.com/us/en/articles/paradigm-of-a-functional-flow) |

**Not documented, so not claimed:** a Dashboard-wide command palette; a universal keyboard
shortcut system; one fixed navigation tree. (Square documents keyboard movement only inside the
Manage-stock modal.)

## 2. Patterns worth adopting

| # | Pattern | Why it works | How HisabPay adopts it |
|---|---|---|---|
| P1 | **Job-based navigation**, not table-based | A shopkeeper thinks "sell", "stock", "money", not "inventory_adjustments" | Regroup the sidebar into 5 work areas (see architecture doc). URLs stay. |
| P2 | **List is a workspace, not a menu** | Square's stock and item views filter, adjust and act in place | Every admin list becomes a real table: search, filter, sort, row actions, bulk select. |
| P3 | **Record = profile with a summary block** | Buyer summary answers "who is this" before any action | Customer and supplier record pages open with 4 numbers and 3 actions, above the tabs. |
| P4 | **Two checkout doors** | Catalog-led and amount-led cover different counters | Keep the product-led cart; add an amount-led path for a walk-in sale. |
| P5 | **Cart is editable in place** | Changing quantity is the most common correction | Quantity stepper, price edit, remove — inside the order panel, no page change. |
| P6 | **Saved views** | Repeating the same filter every morning is waste | "Low stock", "Overdue", "Unpaid purchases" ship as saved views on the list. |
| P7 | **Thresholds and alerts set where the stock is** | The alert belongs to the item, not to a settings page | Low-stock threshold editable on the product row and on the product page. |
| P8 | **One focal task per screen, micro-flows inside it** | Creating a customer mid-sale must not lose the sale | Side panel for "new customer" over the cart; the cart stays mounted. |

## 3. Patterns to reject or adapt

- **Reject:** Square's payment-hardware reliance (reader pairing, tap-to-pay) — HisabPay records
  money; it does not process cards.
- **Reject:** Square's tile-grid POS as the primary desktop surface. On a laptop a dense table
  beats a tile grid for 50+ products; tiles stay for the phone.
- **Reject:** copying Square's visual language. Tokens, type scale and green usage stay ours.
- **Adapt:** Square's "instant profiles" (auto-created customers) — HisabPay's credit book needs a
  deliberate customer record, so auto-creation would corrupt balances. Not adopted.
- **Adapt:** multi-block custom reports — useful later; Phase 4 ships saved views first.

## 4. Benchmark table used in later phases

| Question | Square's answer | HisabPay today |
|---|---|---|
| Where do I start work? | Home + quick actions | Dashboard + Quick actions (good) |
| How do I sell fast? | Search/scan → cart → charge | Search → Add → Complete sale (no qty step) |
| Where is stock edited? | In the stock list | Phone form on a new page |
| Where is a customer's history? | Profile tabs + summary | Profile tabs (no summary block) |
| How do I repeat last week's report? | Saved report | Re-pick dates each time |
| How do I act on 20 rows? | Bulk select | One row at a time |
