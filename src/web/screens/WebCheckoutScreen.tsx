import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Minus, Plus, Search, Trash2, UserRound, X } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useCartStore } from "@/stores/cartStore";
import { useSalesStore } from "@/stores/salesStore";
import { useProductsStore } from "@/stores/productsStore";
import { useCustomersStore } from "@/stores/customersStore";
import { useAuthStore } from "@/stores/authStore";
import { useUIStore } from "@/stores/uiStore";
import { formatCurrency, formatCurrencyExact, getCreditHealth } from "@/lib/formatters";
import { discountFor, type DiscountMode } from "@/lib/discount";
import { expiryLabel, isExpired } from "@/lib/expiry";
import { checkAndNotifyLowStock } from "@/lib/notifications";
import { matchesSearch } from "@/lib/searchText";
import type { Product, ProductVariant } from "@/types";
import { WebButton, WebEmpty, WebPage } from "@/web/ui";

/**
 * The till, as one web screen.
 *
 * The phone needs four screens for a sale — who it is for, which products, which pack, then the
 * review — because a thumb can only carry one decision at a time. A laptop has room for the
 * product list and the order side by side, which is how a counter is actually worked: search,
 * add, keep an eye on the running total. So this is one screen with two panes, not four screens
 * with a back button.
 *
 * Everything underneath is the phone's own machinery: the same `cartStore` draft, the same
 * `createSale` write (idempotency key, credit rules, stock notification), so a sale started here
 * and one started on a phone are the same sale and sync the same way.
 */

/** How many sellable units the shelf holds, in whole steps. Same rule as the phone's pack list. */
function availableUnits(variant: { stockQty: number; qtyStep: number }): number {
  const step = variant.qtyStep > 0 ? variant.qtyStep : 1;
  return Math.floor(variant.stockQty / step) * step;
}

export default function WebCheckoutScreen() {
  const t = useT();
  const navigate = useNavigate();

  const {
    customer,
    items,
    draftId,
    discount,
    setCustomer,
    startSale,
    addItem,
    updateQty,
    setUnitPrice,
    removeItem,
    setDiscount,
    setLineDiscount,
    subtotal: cartSubtotal,
    total: cartTotal,
    clearCart,
  } = useCartStore();

  const createSale = useSalesStore((s) => s.createSale);
  const products = useProductsStore((s) => s.products);
  const customers = useCustomersStore((s) => s.customers);
  const liveCustomer = useCustomersStore((s) =>
    customer?.id ? s.customers.find((c) => c.id === customer.id) ?? null : null,
  );
  const user = useAuthStore((s) => s.user);
  const addToast = useUIStore((s) => s.addToast);

  // The store exposes these as functions so they always read the live draft; the screen needs the
  // two numbers a plain render can add up.
  const subtotal = cartSubtotal();
  const total = cartTotal();

  const [query, setQuery] = useState("");
  const [variantChoice, setVariantChoice] = useState<Record<string, string>>({});
  const [customerOpen, setCustomerOpen] = useState(false);
  const [customerQuery, setCustomerQuery] = useState("");
  const [paymentType, setPaymentType] = useState<"full" | "partial">("full");
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "bank_transfer">("cash");
  const [amountReceived, setAmountReceived] = useState("");
  // Cash tendered at the counter. It never reaches the sale: the sale records what was owed and
  // what was paid, and the change is counting, not a figure to store.
  const [cashTyped, setCashTyped] = useState("");
  const [dueDate, setDueDate] = useState(customer?.dueDate ?? "");
  // A discount is typed either way a shop says it: "ten percent" or "two hundred rupees". The
  // store keeps rupees (the only thing the sale records), so the mode lives here and every typed
  // value is converted at the moment it is applied.
  const [discountMode, setDiscountMode] = useState<DiscountMode>("amount");
  const [billTyped, setBillTyped] = useState("");
  const [lineTyped, setLineTyped] = useState<Record<string, string>>({});
  const [completing, setCompleting] = useState(false);
  const completingRef = useRef(false);
  const submissionKeyRef = useRef<string | null>(null);

  // A sale needs a draft before anything can be added to it. Arriving at the till without one is
  // a walk-in sale, not an error.
  useEffect(() => {
    if (!draftId) startSale(null);
  }, [draftId, startSale]);

  // A draft that already carries a discount opens on the number the shop applied, not on an
  // empty field that would clear it the moment the reader typed somewhere else.
  useEffect(() => {
    setBillTyped(discount > 0 ? String(discount) : "");
    // Keyed on the draft: an in-place edit of the same draft must not overwrite the field.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftId]);

  /** A percent bill discount follows the subtotal; an amount is the amount. */
  useEffect(() => {
    if (discountMode !== "percent" || !billTyped) return;
    const next = discountFor(subtotal, "percent", Number(billTyped) || 0);
    if (Math.abs(next - discount) > 0.009) setDiscount(next);
  }, [subtotal, discountMode, billTyped, discount, setDiscount]);

  const sellable = useMemo(
    () =>
      products
        // A shelf row stays visible even when every pack on it has expired: a product that
        // silently disappears sends the shopkeeper looking for a bug. The row says Expired and
        // the writer would refuse the sale anyway.
        .filter((product) => product.variants.some((variant) => variant.stockQty > 0))
        .filter((product) => matchesSearch(query, [product.name, product.company]))
        .slice(0, 60),
    [products, query],
  );

  function chosenVariant(product: Product): ProductVariant | null {
    const inStock = product.variants.filter(
      (variant) => variant.stockQty > 0 && !isExpired(variant.expiryDate),
    );
    if (inStock.length === 0) return null;
    const chosen = variantChoice[product.id];
    return inStock.find((variant) => variant.id === chosen) ?? inStock[0];
  }

  /** The packs on this shelf that the date has already taken out of sale. */
  function expiredPacks(product: Product): ProductVariant[] {
    return product.variants.filter((variant) => variant.stockQty > 0 && isExpired(variant.expiryDate));
  }

  function add(product: Product) {
    const variant = chosenVariant(product);
    if (!variant) {
      const dead = expiredPacks(product)[0];
      if (dead) {
        addToast(
          t("sale.expiredPack", {
            name: product.name,
            date: expiryLabel(dead.expiryDate) ?? "",
          }),
          "warning",
        );
      }
      return;
    }
    addItem({
      productId: product.id,
      productName: product.name,
      variantId: variant.id,
      variantName: variant.name,
      qty: 1,
      unitPrice: variant.sellingPrice,
      unitSize: variant.unitSize,
      baseUnit: product.baseUnit,
      lineTotal: variant.sellingPrice,
      maxQty: availableUnits(variant),
      qtyStep: variant.qtyStep,
    });
  }

  /** A walk-in is paid at the counter: no account to owe the difference, so credit is not offered. */
  const isWalkIn = !customer;
  const parsedAmount = amountReceived === "" ? null : Number(amountReceived);
  const amountPaid = isWalkIn || paymentType === "full" ? total : Math.min(parsedAmount ?? 0, total);
  const creditAfterSale =
    (customer?.outstandingBalance ?? 0) + (paymentType === "full" ? 0 : total - amountPaid);
  const creditHealth = customer ? getCreditHealth(creditAfterSale, customer.creditLimit) : "good";
  const creditOverLimit = customer
    ? customer.creditLimit > 0 && creditAfterSale > customer.creditLimit
    : false;
  const hasCreditPortion = !isWalkIn && paymentType === "partial" && total - amountPaid > 0;
  const creditLimitNotSet = hasCreditPortion && !!customer && customer.creditLimit <= 0;
  const dueDateNotSet = hasCreditPortion && !dueDate;
  const creditSaleBlocked = hasCreditPortion && (creditLimitNotSet || dueDateNotSet || creditOverLimit);

  async function completeSale() {
    if (completingRef.current) return;
    if (!items.length) {
      addToast(t("sale.addAtLeastOne"), "warning");
      return;
    }
    if (paymentType === "partial" && parsedAmount !== null && parsedAmount < 0) {
      addToast(t("sale.amountCannotBeNegative"), "warning");
      return;
    }
    if (creditSaleBlocked) return;

    completingRef.current = true;
    if (!submissionKeyRef.current) submissionKeyRef.current = crypto.randomUUID();
    setCompleting(true);
    try {
      const sale = await createSale({
        idempotencyKey: submissionKeyRef.current,
        dueDate: isWalkIn ? undefined : dueDate || undefined,
        customerId: customer?.id ?? "",
        customerName: customer?.name ?? t("sale.walkIn"),
        customerPhone: customer?.phone,
        customerAddress: customer?.address,
        employeeId: user?.id ?? "",
        employeeName: user?.name ?? t("employees.active"),
        items: items.map((item) => ({
          productId: item.productId,
          productName: item.productName,
          variantId: item.variantId,
          variantName: item.variantName,
          qty: item.qty,
          unitPrice: item.unitPrice,
          unitSize: item.unitSize,
          baseUnit: item.baseUnit,
          lineTotal: item.lineTotal,
          discount: item.discount ?? 0,
        })),
        subtotal: total + discount,
        taxAmount: 0,
        totalAmount: total,
        discount,
        amountPaid,
        outstandingBalance: total - amountPaid,
        paymentMethod,
        paymentType: isWalkIn ? "full" : paymentType,
      });

      // Low stock is a per-variant condition and the till is where it crosses, so the same check
      // the phone runs runs here.
      const shelf = useProductsStore.getState().products;
      const soldByVariant = new Map<string, number>();
      for (const item of items) {
        soldByVariant.set(item.variantId, (soldByVariant.get(item.variantId) ?? 0) + item.qty);
      }
      for (const [variantId, soldQty] of soldByVariant) {
        const product = shelf.find((row) => row.variants.some((v) => v.id === variantId));
        const variant = product?.variants.find((v) => v.id === variantId);
        if (product && variant) {
          checkAndNotifyLowStock(
            product.id,
            product.name,
            variant.stockQty - soldQty,
            variant.lowStockThreshold,
            variant.stockQty,
          );
        }
      }

      submissionKeyRef.current = null;
      clearCart();
      addToast(t("sale.completed"), "success");
      navigate(`/admin/sales/${sale.id}`);
    } catch (error) {
      completingRef.current = false;
      addToast(error instanceof Error ? error.message : t("sale.failedToComplete"), "error");
    } finally {
      setCompleting(false);
    }
  }

  /** What the shop typed, as rupees. One function for the bill and for a line. */
  function moneyOf(base: number, typed: string, mode: DiscountMode = discountMode): number {
    return discountFor(base, mode, Number(typed) || 0);
  }

  function changeDiscountMode(mode: DiscountMode) {
    setDiscountMode(mode);
    // Each typed number keeps its digits and is read again in the new unit: 10 means ten
    // rupees or ten percent, and the rupee figures on screen say which one is in force.
    setDiscount(moneyOf(subtotal, billTyped, mode));
    for (const item of items) {
      const typed = lineTyped[item.variantId] ?? "";
      if (typed) setLineDiscount(item.variantId, moneyOf(item.qty * item.unitPrice, typed, mode));
    }
  }

  const itemCount = items.reduce((sum, item) => sum + item.qty, 0);
  // Only the line-level money is summed here: the bill's own discount already has its row in
  // the ledger, and showing it twice made the totals look wrong at a glance.
  const lineDiscountTotal = items.reduce((sum, item) => sum + (item.discount ?? 0), 0);
  const balanceDue = Math.max(0, total - amountPaid);
  const cashNumber = cashTyped === "" ? null : Number(cashTyped);
  const change = cashNumber !== null && Number.isFinite(cashNumber) ? Math.max(0, cashNumber - amountPaid) : 0;
  // The notes a counter actually has, rounded up from the bill: 1 850 asks for 2 000.
  const quickNotes = [
    Math.ceil(total / 500) * 500,
    Math.ceil(total / 1000) * 1000,
    Math.ceil(total / 5000) * 5000,
  ].filter((value, index, list) => value > 0 && list.indexOf(value) === index);

  const filteredCustomers = customers
    .filter((row) => !row.isArchived)
    .filter((row) => !customerQuery.trim() || matchesSearch(customerQuery, [row.name, row.phone]))
    .slice(0, 30);

  return (
    <WebPage
      title={t("workspace.checkout.title")}
      subtitle={t("workspace.checkout.subtitle")}
      actions={
        <WebButton onClick={() => navigate("/admin/sales")}>{t("workspace.checkout.sales")}</WebButton>
      }
    >
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
        {/* ── Products ─────────────────────────────────────────────────────── */}
        <section className="min-w-0 rounded-2xl border border-border bg-card">
          <div className="flex items-center gap-2 border-b border-border p-3">
            <label className="relative min-w-0 flex-1">
              <Search
                size={14}
                className="pointer-events-none absolute inset-y-0 start-3 my-auto text-muted-foreground"
              />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t("workspace.checkout.searchProducts")}
                aria-label={t("workspace.checkout.searchProducts")}
                className="h-10 w-full rounded-lg border border-border bg-background ps-9 pe-3 text-13 outline-none focus:border-[var(--brand)]"
              />
            </label>
          </div>

          <div className="max-h-[560px] overflow-y-auto">
            {sellable.length === 0 && (
              <WebEmpty>{t("workspace.checkout.noProducts")}</WebEmpty>
            )}
            <ul>
              {sellable.map((product) => {
                const variant = chosenVariant(product);
                const inStock = product.variants.filter(
                  (row) => row.stockQty > 0 && !isExpired(row.expiryDate),
                );
                const expired = expiredPacks(product);
                const expiring = variant?.expiryDate ? expiryLabel(variant.expiryDate) : null;
                return (
                  <li
                    key={product.id}
                    className="flex items-center gap-3 border-b border-border px-3 py-2.5 last:border-b-0 hover:bg-muted"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-13 font-medium">{product.name}</span>
                      <span className="flex min-w-0 items-center gap-1.5 text-10 text-muted-foreground">
                        <span className="truncate">
                          {product.company || "—"} · {t("workspace.checkout.inStock", {
                            count: String(variant ? availableUnits(variant) : 0),
                          })}
                        </span>
                        {/* A date the owner should see before the goods leave, not after. */}
                        {expiring && (
                          <span className="shrink-0 rounded bg-muted px-1 py-0.5 tabular-nums">
                            {expiring}
                          </span>
                        )}
                      </span>
                    </span>

                    {inStock.length > 1 && (
                      <select
                        value={variant?.id ?? ""}
                        onChange={(event) =>
                          setVariantChoice((prev) => ({ ...prev, [product.id]: event.target.value }))
                        }
                        aria-label={t("workspace.checkout.variant")}
                        className="h-8 max-w-[9rem] rounded-lg border border-border bg-background px-2 text-11"
                      >
                        {inStock.map((row) => (
                          <option key={row.id} value={row.id}>
                            {row.name}
                          </option>
                        ))}
                      </select>
                    )}

                    <span className="w-24 text-end text-12 font-semibold tabular-nums">
                      {formatCurrency(variant?.sellingPrice ?? 0)}
                    </span>
                    {/*
                      A neutral row action. A list of forty products with forty green buttons
                      spends the whole screen's green on "add", and then the one action that
                      finishes the sale has nothing left to stand out with.
                    */}
                    <button
                      type="button"
                      onClick={() => add(product)}
                      disabled={!variant}
                      title={
                        expired.length
                          ? t("sale.expiredPack", {
                              name: product.name,
                              date: expiryLabel(expired[0].expiryDate) ?? "",
                            })
                          : undefined
                      }
                      className="flex h-8 items-center gap-1 rounded-lg border border-border px-3 text-11 font-semibold text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Plus size={13} />
                      {variant ? t("workspace.checkout.add") : t("workspace.checkout.expired")}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>

        {/* ── Order ────────────────────────────────────────────────────────── */}
        <aside className="flex min-w-0 flex-col gap-4 xl:sticky xl:top-6">
          <section className="rounded-2xl border border-border bg-card">
            <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
              <p className="text-10 font-semibold uppercase tracking-wide text-muted-foreground">
                {t("workspace.checkout.customer")}
              </p>
              {customer && (
                <button
                  type="button"
                  onClick={() => setCustomer(null)}
                  className="flex h-7 items-center gap-1 rounded-lg px-2 text-11 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X size={12} />
                  {t("workspace.checkout.removeCustomer")}
                </button>
              )}
            </div>

            <div className="relative p-3">
              <button
                type="button"
                onClick={() => setCustomerOpen((open) => !open)}
                className="flex w-full items-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-start"
              >
                <UserRound size={15} className="shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-13 font-medium">
                    {customer ? customer.name : t("sale.walkIn")}
                  </span>
                  <span className="block truncate text-10 text-muted-foreground">
                    {customer
                      ? `${formatCurrency(liveCustomer?.outstandingBalance ?? customer.outstandingBalance)} ${t("workspace.checkout.owed")}`
                      : t("sale.walkInHint")}
                  </span>
                </span>
              </button>

              {customerOpen && (
                <>
                  <div
                    className="fixed inset-0 z-30 cursor-default"
                    onClick={() => setCustomerOpen(false)}
                  />
                  <div className="absolute inset-x-3 top-full z-40 mt-1 overflow-hidden rounded-2xl border border-border bg-card shadow-lg">
                    <input
                      autoFocus
                      value={customerQuery}
                      onChange={(event) => setCustomerQuery(event.target.value)}
                      placeholder={t("workspace.checkout.searchCustomer")}
                      aria-label={t("workspace.checkout.searchCustomer")}
                      className="h-9 w-full border-b border-border bg-card px-3 text-12 outline-none"
                    />
                    <ul className="max-h-64 overflow-y-auto">
                      {!customerQuery.trim() && (
                        <li>
                          <button
                            type="button"
                            onClick={() => {
                              setCustomer(null);
                              setCustomerOpen(false);
                            }}
                            className="flex w-full items-center gap-2 px-3 py-2 text-start text-12 hover:bg-muted"
                          >
                            {t("sale.walkIn")}
                          </button>
                        </li>
                      )}
                      {filteredCustomers.length === 0 && customerQuery.trim() && (
                        <li className="px-3 py-2 text-11 text-muted-foreground">
                          {t("workspace.checkout.noCustomer")}
                        </li>
                      )}
                      {filteredCustomers.map((row) => (
                        <li key={row.id}>
                          <button
                            type="button"
                            onClick={() => {
                              setCustomer(row);
                              setDueDate(row.dueDate ?? "");
                              setCustomerOpen(false);
                              setCustomerQuery("");
                            }}
                            className="flex w-full items-center gap-2 px-3 py-2 text-start hover:bg-muted"
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-12 font-medium">{row.name}</span>
                              <span className="block truncate text-10 text-muted-foreground">
                                {row.phone}
                              </span>
                            </span>
                            <span className="shrink-0 text-11 tabular-nums text-muted-foreground">
                              {formatCurrency(row.outstandingBalance)}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                </>
              )}

              {customer && (
                <p
                  className={`mt-2 text-11 ${
                    creditHealth === "good"
                      ? "text-muted-foreground"
                      : creditHealth === "warning"
                        ? "text-[var(--warning,var(--brand))]"
                        : "text-[var(--error)]"
                  }`}
                >
                  {t("sale.creditHealth")}:{" "}
                  {creditHealth === "good"
                    ? t("sale.good")
                    : creditHealth === "warning"
                      ? t("sale.warning")
                      : t("sale.overLimit")}
                </p>
              )}
            </div>
          </section>

          <section className="rounded-2xl border border-border bg-card">
            <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
              <p className="text-10 font-semibold uppercase tracking-wide text-muted-foreground">
                {t("workspace.checkout.order")}
              </p>
              {itemCount > 0 && (
                <span className="text-10 tabular-nums text-muted-foreground">
                  {itemCount === 1
                    ? t("workspace.checkout.itemsCountOne")
                    : t("workspace.checkout.itemsCount", { count: String(itemCount) })}
                </span>
              )}
            </div>

            {items.length === 0 ? (
              <p className="px-3 py-6 text-center text-12 text-muted-foreground">
                {t("workspace.checkout.empty")}
              </p>
            ) : (
              <ul className="max-h-[300px] overflow-y-auto">
                {items.map((item) => (
                  <li key={item.variantId} className="border-b border-border px-3 py-2.5 last:border-b-0">
                    {/* Name and line total share the top line, so the money column reads down
                        the card's own right edge instead of stopping short of the trash. */}
                    <div className="flex items-baseline gap-2">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-12 font-medium">{item.productName}</span>
                        <span className="block truncate text-10 text-muted-foreground">
                          {item.variantName} · {formatCurrency(item.unitPrice)}
                        </span>
                      </span>
                      <span className="shrink-0 text-12 font-semibold tabular-nums">
                        {formatCurrency(item.lineTotal)}
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span className="flex h-7 items-center rounded-lg border border-border">
                        <button
                          type="button"
                          onClick={() => updateQty(item.variantId, item.qty - (item.qtyStep || 1))}
                          aria-label={t("workspace.checkout.fewer")}
                          className="flex h-7 w-7 items-center justify-center text-muted-foreground hover:text-foreground"
                        >
                          <Minus size={12} />
                        </button>
                        <span className="w-8 text-center text-12 font-semibold tabular-nums">
                          {item.qty}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            updateQty(
                              item.variantId,
                              Math.min(item.qty + (item.qtyStep || 1), item.maxQty || item.qty + 1),
                            )
                          }
                          aria-label={t("workspace.checkout.more")}
                          className="flex h-7 w-7 items-center justify-center text-muted-foreground hover:text-foreground"
                        >
                          <Plus size={12} />
                        </button>
                      </span>
                      <label className="ms-auto flex items-center gap-1.5 text-10 text-muted-foreground">
                        {t("workspace.checkout.price")}
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          inputMode="decimal"
                          value={item.unitPrice}
                          onChange={(event) => {
                            const typed = Number(event.target.value);
                            setUnitPrice(item.variantId, Number.isFinite(typed) && typed > 0 ? typed : 0);
                          }}
                          aria-label={t("workspace.checkout.price")}
                          data-testid={`checkout-price-${item.variantId}`}
                          className="ds-quiet-field h-7 w-20 rounded-md border border-border bg-background px-1.5 text-end text-11 tabular-nums outline-none"
                        />
                      </label>
                      <label className="flex items-center gap-1.5 text-10 text-muted-foreground">
                        {t("workspace.checkout.lineDiscount")}
                        <input
                          type="number"
                          min={0}
                          inputMode="decimal"
                          value={
                            lineTyped[item.variantId] ??
                            (item.discount ? String(item.discount) : "")
                          }
                          onChange={(event) => {
                            const typed = event.target.value;
                            setLineTyped((prev) => ({ ...prev, [item.variantId]: typed }));
                            setLineDiscount(
                              item.variantId,
                              moneyOf(item.qty * item.unitPrice, typed),
                            );
                          }}
                          placeholder={discountMode === "percent" ? "0%" : "0"}
                          aria-label={t("workspace.checkout.lineDiscount")}
                          className="ds-quiet-field h-7 w-14 rounded-md border border-border bg-background px-1.5 text-end text-11 tabular-nums outline-none"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => removeItem(item.variantId)}
                        aria-label={t("workspace.checkout.remove")}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-[var(--error)]"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {/*
              THE SUMS, AS A SHORT LEDGER. Subtotal, the bill's discount, what was saved, the
              total, and — only when part of it is owed — the balance. Each line is its own row
              with 8px of air, so a figure is never read as part of the line above it.
            */}
            <div className="flex flex-col gap-2 border-t border-border px-3 py-3 text-12">
              <p className="flex items-baseline justify-between gap-3">
                <span className="text-muted-foreground">{t("workspace.checkout.subtotal")}</span>
                <span className="tabular-nums">{formatCurrency(subtotal)}</span>
              </p>

              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">{t("workspace.checkout.billDiscount")}</span>
                <span className="flex items-center gap-1.5">
                  <span className="flex h-7 overflow-hidden rounded-md border border-border bg-background">
                    {(["amount", "percent"] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => changeDiscountMode(mode)}
                        aria-pressed={discountMode === mode}
                        className={`px-2 text-10 font-semibold transition-colors ${
                          discountMode === mode
                            ? "bg-foreground text-background"
                            : "text-muted-foreground hover:bg-muted"
                        }`}
                      >
                        {mode === "amount"
                          ? t("workspace.checkout.currency")
                          : t("workspace.checkout.percent")}
                      </button>
                    ))}
                  </span>
                  <input
                    type="number"
                    min={0}
                    inputMode="decimal"
                    value={billTyped}
                    onChange={(event) => {
                      const typed = event.target.value;
                      setBillTyped(typed);
                      setDiscount(moneyOf(subtotal, typed));
                    }}
                    placeholder={discountMode === "percent" ? "0%" : "0"}
                    aria-label={t("workspace.checkout.billDiscount")}
                    className="ds-quiet-field h-7 w-20 rounded-md border border-border bg-background px-1.5 text-end text-11 tabular-nums outline-none"
                  />
                </span>
              </div>

              {lineDiscountTotal > 0 && (
                <p className="flex items-baseline justify-between gap-3">
                  <span className="text-muted-foreground">{t("workspace.checkout.lineSaved")}</span>
                  <span className="tabular-nums">−{formatCurrency(lineDiscountTotal)}</span>
                </p>
              )}

              <p className="flex items-baseline justify-between gap-3 border-t border-border pt-2 text-14 font-bold">
                <span>{t("workspace.checkout.total")}</span>
                <span className="tabular-nums">{formatCurrency(total)}</span>
              </p>
            </div>
          </section>

          <section className="rounded-2xl border border-border bg-card">
            <p className="border-b border-border px-3 py-2 text-10 font-semibold uppercase tracking-wide text-muted-foreground">
              {t("workspace.checkout.payment")}
            </p>
            <div className="flex flex-col gap-2.5 p-3">
            <div className="flex gap-1.5">
              {(["full", "partial"] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  disabled={isWalkIn && option === "partial"}
                  onClick={() => setPaymentType(option)}
                  aria-pressed={paymentType === option}
                  className={`h-8 flex-1 rounded-lg text-11 font-semibold transition-colors disabled:opacity-40 ${
                    paymentType === option
                      ? "bg-foreground text-background"
                      : "bg-muted text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {option === "full" ? t("workspace.checkout.full") : t("workspace.checkout.partial")}
                </button>
              ))}
            </div>

            {paymentType === "partial" && !isWalkIn && (
              <div className="flex gap-2">
                <label className="min-w-0 flex-1">
                  <span className="mb-1 block text-10 text-muted-foreground">
                    {t("workspace.checkout.amount")}
                  </span>
                  <input
                    type="number"
                    min={0}
                    value={amountReceived}
                    onChange={(event) => setAmountReceived(event.target.value)}
                    className="ds-quiet-field h-8 w-full rounded-lg border border-border bg-background px-2 text-12"
                  />
                </label>
                <label className="min-w-0 flex-1">
                  <span className="mb-1 block text-10 text-muted-foreground">
                    {t("workspace.checkout.dueDate")}
                  </span>
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(event) => setDueDate(event.target.value)}
                    className="ds-quiet-field h-8 w-full rounded-lg border border-border bg-background px-2 text-12"
                  />
                </label>
              </div>
            )}

            {amountPaid > 0 && (
              <div className="flex gap-1.5">
                {(["cash", "bank_transfer"] as const).map((method) => (
                  <button
                    key={method}
                    type="button"
                    onClick={() => setPaymentMethod(method)}
                    aria-pressed={paymentMethod === method}
                    className={`h-8 flex-1 rounded-lg text-11 font-semibold transition-colors ${
                      paymentMethod === method
                        ? "bg-foreground text-background"
                        : "bg-muted text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {method === "cash" ? t("workspace.checkout.cash") : t("workspace.checkout.bank")}
                  </button>
                ))}
              </div>
            )}

            {creditSaleBlocked && (
              <p className="rounded-lg bg-[var(--error-soft)] px-2 py-1.5 text-11 text-[var(--error)]">
                {creditLimitNotSet
                  ? t("workspace.checkout.creditNoLimit")
                  : dueDateNotSet
                    ? t("workspace.checkout.creditNoDue")
                    : t("workspace.checkout.creditOverLimit")}
              </p>
            )}

            {/* Cash at the counter: what the customer puts down, and what goes back. Clearing the
                field leaves the old behaviour untouched; "Exact" is one press. */}
            {paymentMethod === "cash" && (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-end gap-2">
                  <label className="min-w-0 flex-1">
                    <span className="mb-1 block text-10 text-muted-foreground">
                      {t("workspace.checkout.cashReceived")}
                    </span>
                    <input
                      type="number"
                      min={0}
                      inputMode="decimal"
                      value={cashTyped}
                      onChange={(event) => setCashTyped(event.target.value)}
                      placeholder={String(Math.round(amountPaid))}
                      data-testid="checkout-cash"
                      className="ds-quiet-field h-8 w-full rounded-lg border border-border bg-background px-2 text-12 tabular-nums"
                    />
                  </label>
                  <WebButton onClick={() => setCashTyped(String(Math.round(amountPaid * 100) / 100))}>
                    {t("workspace.checkout.exact")}
                  </WebButton>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {quickNotes.map((note) => (
                    <button
                      key={note}
                      type="button"
                      onClick={() => setCashTyped(String(note))}
                      className="h-7 rounded-lg border border-border px-2 text-11 font-semibold tabular-nums text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      {formatCurrencyExact(note)}
                    </button>
                  ))}
                </div>
                {change > 0 && (
                  <p className="flex justify-between gap-3 rounded-lg bg-muted px-2.5 py-1.5 text-11 font-semibold text-foreground">
                    <span>{t("workspace.checkout.change")}</span>
                    <span className="tabular-nums" data-testid="checkout-change">
                      {formatCurrencyExact(change)}
                    </span>
                  </p>
                )}
              </div>
            )}

            <div className="flex flex-col gap-1.5 rounded-lg bg-muted px-2.5 py-2">
              <p className="flex justify-between gap-3 text-11">
                <span className="text-muted-foreground">{t("workspace.checkout.paid")}</span>
                <span className="tabular-nums">{formatCurrency(amountPaid)}</span>
              </p>
              {balanceDue > 0 && (
                <p className="flex justify-between gap-3 text-11 font-semibold">
                  <span>{t("workspace.checkout.balance")}</span>
                  <span className="tabular-nums">{formatCurrency(balanceDue)}</span>
                </p>
              )}
            </div>

            <WebButton
              tone="brand"
              className="w-full justify-center"
              disabled={items.length === 0 || completing || creditSaleBlocked}
              onClick={() => void completeSale()}
            >
              {completing ? t("workspace.checkout.completing") : t("workspace.checkout.complete")}
            </WebButton>
            </div>
          </section>
        </aside>
      </div>
    </WebPage>
  );
}
