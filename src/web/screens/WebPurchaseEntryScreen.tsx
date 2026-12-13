import { useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Plus, Search, Trash2 } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useCompaniesStore } from "@/stores/companiesStore";
import { useProductsStore } from "@/stores/productsStore";
import { useUIStore } from "@/stores/uiStore";
import { rpcCreatePurchase } from "@/lib/db";
import { formatCurrency } from "@/lib/formatters";
import { markupPercent } from "@/lib/profit";
import type { PaymentMethod, Product } from "@/types";
import { WebButton, WebPage, WebPill } from "@/web/ui";

/**
 * A purchase bill, entered on a laptop.
 *
 * WHY A SECOND LAYOUT. The phone form takes one line at a time — supplier, then product, then pack,
 * then quantity, then two prices — because a phone has one column. A delivery note usually carries
 * several lines, and reading one back on a laptop is how a shopkeeper checks a supplier's bill, so
 * this screen keeps the whole bill in view: the lines table on the left, the money on the right,
 * the save always reachable.
 *
 * ONE WRITE, THE SAME ONE. Everything the phone shows is here, nothing extra: it calls
 * `rpcCreatePurchase` with the same payload shape (the database iterates `items`), the same
 * idempotency key rule and the same reentrancy guard (a ref, not the loading flag). No RPC, no
 * table and no balance rule was added — stock and the supplier payable move exactly as before.
 *
 * THE SUPPLIER OWNS THE PRODUCT LIST. A product names its supplier in `products.company`, so
 * choosing a supplier narrows the picker to what that supplier actually delivered before. That
 * rule is the phone's, kept here so both forms offer the same products.
 */

interface Line {
  key: string;
  productId: string;
  productName: string;
  variantId: string;
  variantName: string;
  qty: string;
  cost: string;
  sell: string;
}

export default function WebPurchaseEntryScreen() {
  const t = useT();
  const navigate = useNavigate();
  const addToast = useUIStore((s) => s.addToast);
  const [params] = useSearchParams();

  const companies = useCompaniesStore((s) => s.companies);
  const products = useProductsStore((s) => s.products);

  const [companyId, setCompanyId] = useState(params.get("companyId") ?? "");
  const [supplierQuery, setSupplierQuery] = useState("");
  const [supplierOpen, setSupplierOpen] = useState(false);

  const [productQuery, setProductQuery] = useState("");
  const [picking, setPicking] = useState<Product | null>(null);
  const [pickedVariant, setPickedVariant] = useState("");

  const [lines, setLines] = useState<Line[]>([]);
  const [note, setNote] = useState("");
  const [amountPaid, setAmountPaid] = useState("");
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const submissionKeyRef = useRef<string | null>(null);

  const company = companies.find((row) => row.id === companyId) ?? null;

  const supplierMatches = useMemo(() => {
    const term = supplierQuery.trim().toLowerCase();
    const list = companies.filter((row) =>
      !term
        ? true
        : row.name.toLowerCase().includes(term) ||
          (row.phone ?? "").includes(term) ||
          (row.contactPerson ?? "").toLowerCase().includes(term),
    );
    return [...list].sort((a, b) => a.name.localeCompare(b.name)).slice(0, 8);
  }, [companies, supplierQuery]);

  const companyProducts = useMemo(
    () =>
      company
        ? products.filter((product) => product.company === company.name)
        : [],
    [company, products],
  );

  const productMatches = useMemo(() => {
    const term = productQuery.trim().toLowerCase();
    return companyProducts
      .filter((product) => (!term ? true : product.name.toLowerCase().includes(term)))
      .slice(0, 8);
  }, [companyProducts, productQuery]);

  const total = lines.reduce(
    (sum, line) => sum + (Number(line.qty) || 0) * (Number(line.cost) || 0),
    0,
  );
  const paid = amountPaid === "" ? total : Math.min(Number(amountPaid) || 0, total);
  const payable = Math.max(0, total - paid);

  function chooseSupplier(id: string) {
    setCompanyId(id);
    setSupplierOpen(false);
    setSupplierQuery("");
    setPicking(null);
    setPickedVariant("");
    // The lines belong to the old supplier's products; keeping them would mix two suppliers on
    // one bill, which the database cannot represent.
    setLines([]);
  }

  function addLine() {
    if (!picking || !pickedVariant) return;
    const variant = picking.variants.find((row) => row.id === pickedVariant);
    if (!variant) return;
    setLines((current) => [
      ...current,
      {
        key: `${picking.id}:${variant.id}:${current.length}`,
        productId: picking.id,
        productName: picking.name,
        variantId: variant.id,
        variantName: variant.name,
        qty: "1",
        cost: String(variant.costPrice || ""),
        sell: String(variant.sellingPrice || ""),
      },
    ]);
    setPicking(null);
    setPickedVariant("");
    setProductQuery("");
  }

  function changeLine(key: string, patch: Partial<Line>) {
    setLines((current) =>
      current.map((line) => {
        if (line.key !== key) return line;
        const next = { ...line, ...patch };
        // The two prices and the markup are one number said two ways, as on the phone: typing a
        // cost or a sell price re-states the markup, never the other price.
        return next;
      }),
    );
  }

  async function save() {
    if (savingRef.current) return;
    setError("");
    if (!company) {
      setError(t("workspace.buy.needSupplier"));
      return;
    }
    const clean = lines.filter(
      (line) => (Number(line.qty) || 0) > 0 && (Number(line.cost) || 0) > 0,
    );
    if (clean.length === 0) {
      setError(t("workspace.buy.needLines"));
      return;
    }
    savingRef.current = true;
    if (!submissionKeyRef.current) submissionKeyRef.current = crypto.randomUUID();
    setSaving(true);
    try {
      await rpcCreatePurchase({
        companyId: company.id,
        companyName: company.name,
        paymentMethod: method,
        amountPaid: paid,
        note: note.trim(),
        idempotencyKey: submissionKeyRef.current,
        items: clean.map((line) => ({
          productId: line.productId,
          productName: line.productName,
          variantId: line.variantId,
          variantName: line.variantName,
          qty: Number(line.qty),
          costPrice: Number(line.cost),
          ...(Number(line.sell) > 0 ? { sellingPrice: Number(line.sell) } : {}),
        })),
      });
      submissionKeyRef.current = null;
      // The payable lives in a store the shell loaded once; the ledger this returns to refetches,
      // but alerts, payables and the supplier page read the store.
      await useCompaniesStore.getState().load();
      addToast(
        t("workspace.buy.saved", { amount: formatCurrency(total), name: company.name }),
        "success",
      );
      navigate("/admin/history/purchases", { replace: true });
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : t("workspace.buy.saveFailed"));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <WebPage
      title={t("workspace.buy.title")}
      subtitle={t("workspace.buy.subtitle")}
      actions={
        <WebButton onClick={() => navigate("/admin/history/purchases")}>
          {t("workspace.purchases.title")}
        </WebButton>
      }
    >
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-w-0 flex-col gap-4">
          {/* Supplier */}
          <section className="rounded-2xl border border-border bg-card p-4">
            <p className="mb-2 text-10 font-semibold uppercase tracking-wide text-muted-foreground">
              {t("workspace.buy.supplier")}
            </p>
            {company ? (
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-12 font-bold text-muted-foreground">
                    {company.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-13 font-semibold">{company.name}</span>
                    <span className="block truncate text-11 text-muted-foreground">
                      {company.phone ?? company.contactPerson ?? t("supplier.supplier")}
                    </span>
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {company.outstandingPayable > 0 && (
                    <WebPill tone="warning">
                      {formatCurrency(company.outstandingPayable)} {t("workspace.payables.balance")}
                    </WebPill>
                  )}
                  <WebButton onClick={() => setCompanyId("")}>
                    {t("common.change")}
                  </WebButton>
                </div>
              </div>
            ) : (
              <div className="relative">
                <label className="relative block">
                  <Search
                    size={14}
                    className="pointer-events-none absolute inset-y-0 start-3 my-auto text-muted-foreground"
                  />
                  <input
                    value={supplierQuery}
                    onChange={(event) => {
                      setSupplierQuery(event.target.value);
                      setSupplierOpen(true);
                    }}
                    onFocus={() => setSupplierOpen(true)}
                    placeholder={t("workspace.buy.searchSupplier")}
                    aria-label={t("workspace.buy.searchSupplier")}
                    data-testid="buy-supplier-search"
                    className="h-10 w-full rounded-lg border border-border bg-background ps-9 pe-3 text-12 outline-none focus:border-[var(--brand)]"
                  />
                </label>
                {supplierOpen && (
                  <ul className="absolute start-0 top-11 z-20 max-h-72 w-full overflow-y-auto rounded-xl border border-border bg-card p-1 shadow-lg">
                    {supplierMatches.length === 0 && (
                      <li className="px-3 py-3 text-11 text-muted-foreground">
                        {t("supplier.noMatches")}
                      </li>
                    )}
                    {supplierMatches.map((row) => (
                      <li key={row.id}>
                        <button
                          type="button"
                          onClick={() => chooseSupplier(row.id)}
                          data-testid={`buy-supplier-${row.id}`}
                          className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-start hover:bg-muted"
                        >
                          <span className="min-w-0">
                            <span className="block truncate text-12 font-medium">{row.name}</span>
                            <span className="block truncate text-10 text-muted-foreground">
                              {row.phone ?? row.contactPerson ?? ""}
                            </span>
                          </span>
                          {row.outstandingPayable > 0 && (
                            <span className="shrink-0 text-10 tabular-nums text-muted-foreground">
                              {formatCurrency(row.outstandingPayable)}
                            </span>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </section>

          {/* Lines */}
          <section className="rounded-2xl border border-border bg-card">
            <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
              <p className="text-13 font-semibold">
                {t("workspace.buy.lines")}{" "}
                <span className="text-11 font-normal text-muted-foreground">{lines.length}</span>
              </p>
              {company && (
                <span className="text-11 text-muted-foreground">
                  {companyProducts.length} {t("workspace.buy.productsLinked")}
                </span>
              )}
            </div>

            {lines.length === 0 ? (
              <p className="px-4 py-8 text-center text-12 text-muted-foreground">
                {company ? t("workspace.buy.emptyLines") : t("workspace.buy.needSupplier")}
              </p>
            ) : (
              <div className="w-full overflow-x-auto">
                <table className="w-full min-w-full border-collapse">
                  <thead>
                    <tr className="border-b border-border">
                      {[
                        t("workspace.buy.product"),
                        t("workspace.buy.qty"),
                        t("workspace.buy.cost"),
                        t("workspace.buy.sell"),
                        t("workspace.buy.markup"),
                        t("workspace.web.total"),
                        "",
                      ].map((label, index) => (
                        <th
                          key={`${label}-${index}`}
                          scope="col"
                          className={`px-3 py-2 text-10 font-semibold uppercase tracking-wide text-muted-foreground ${
                            index > 0 ? "text-end" : "text-start"
                          }`}
                        >
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((line) => {
                      const lineTotal = (Number(line.qty) || 0) * (Number(line.cost) || 0);
                      const pct = markupPercent(Number(line.cost) || 0, Number(line.sell) || 0);
                      return (
                        <tr key={line.key} className="border-b border-border last:border-b-0">
                          <td className="px-3 py-2">
                            <span className="block max-w-[16rem] truncate text-12 font-medium">
                              {line.productName}
                            </span>
                            <span className="block text-10 text-muted-foreground">
                              {line.variantName}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-end">
                            <input
                              type="number"
                              min={1}
                              value={line.qty}
                              aria-label={`${t("workspace.buy.qty")} ${line.productName}`}
                              onChange={(event) => changeLine(line.key, { qty: event.target.value })}
                              className="h-8 w-16 rounded-md border border-border bg-background px-2 text-end text-12 tabular-nums outline-none focus:border-[var(--brand)]"
                            />
                          </td>
                          <td className="px-3 py-2 text-end">
                            <input
                              type="number"
                              min={0}
                              value={line.cost}
                              aria-label={`${t("workspace.buy.cost")} ${line.productName}`}
                              onChange={(event) => changeLine(line.key, { cost: event.target.value })}
                              className="h-8 w-24 rounded-md border border-border bg-background px-2 text-end text-12 tabular-nums outline-none focus:border-[var(--brand)]"
                            />
                          </td>
                          <td className="px-3 py-2 text-end">
                            <input
                              type="number"
                              min={0}
                              value={line.sell}
                              aria-label={`${t("workspace.buy.sell")} ${line.productName}`}
                              onChange={(event) => changeLine(line.key, { sell: event.target.value })}
                              className="h-8 w-24 rounded-md border border-border bg-background px-2 text-end text-12 tabular-nums outline-none focus:border-[var(--brand)]"
                            />
                          </td>
                          <td className="px-3 py-2 text-end text-11 tabular-nums text-muted-foreground">
                            {pct === "" ? "—" : `${pct}%`}
                          </td>
                          <td className="px-3 py-2 text-end text-12 font-semibold tabular-nums">
                            {formatCurrency(lineTotal)}
                          </td>
                          <td className="px-3 py-2 text-end">
                            <button
                              type="button"
                              onClick={() =>
                                setLines((current) => current.filter((row) => row.key !== line.key))
                              }
                              aria-label={t("common.remove")}
                              className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-[var(--error)]"
                            >
                              <Trash2 size={13} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Product picker */}
            {company && (
              <div className="flex flex-col gap-2 border-t border-border p-3">
                {picking ? (
                  <div className="rounded-xl bg-muted/60 p-3">
                    <p className="text-12 font-semibold">{picking.name}</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {picking.variants.map((variant) => (
                        <button
                          key={variant.id}
                          type="button"
                          onClick={() => setPickedVariant(variant.id)}
                          data-testid={`buy-variant-${variant.id}`}
                          className={`rounded-lg border px-2.5 py-1.5 text-11 ${
                            pickedVariant === variant.id
                              ? "border-[var(--brand)] bg-[var(--brand-tint)] font-semibold"
                              : "border-border hover:bg-card"
                          }`}
                        >
                          {variant.name} · {formatCurrency(variant.costPrice)}
                        </button>
                      ))}
                    </div>
                    <div className="mt-3 flex items-center gap-2">
                      <WebButton tone="brand" onClick={addLine} disabled={!pickedVariant}>
                        <Plus size={14} /> {t("workspace.buy.addLine")}
                      </WebButton>
                      <WebButton onClick={() => { setPicking(null); setPickedVariant(""); }}>
                        {t("common.cancel")}
                      </WebButton>
                    </div>
                  </div>
                ) : (
                  <>
                    <label className="relative block">
                      <Search
                        size={14}
                        className="pointer-events-none absolute inset-y-0 start-3 my-auto text-muted-foreground"
                      />
                      <input
                        value={productQuery}
                        onChange={(event) => setProductQuery(event.target.value)}
                        placeholder={t("workspace.buy.searchProduct")}
                        aria-label={t("workspace.buy.searchProduct")}
                        data-testid="buy-product-search"
                        className="h-9 w-full rounded-lg border border-border bg-background ps-9 pe-3 text-12 outline-none focus:border-[var(--brand)]"
                      />
                    </label>
                    {companyProducts.length === 0 ? (
                      <p className="px-1 py-2 text-11 text-muted-foreground">
                        {t("purchases.noProductsForSupplier", { name: company.name })}
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {productMatches.map((product) => (
                          <button
                            key={product.id}
                            type="button"
                            onClick={() => { setPicking(product); setPickedVariant(""); }}
                            data-testid={`buy-product-${product.id}`}
                            className="rounded-lg border border-border px-2.5 py-1.5 text-11 hover:bg-muted"
                          >
                            {product.name}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </section>
        </div>

        {/* Money rail */}
        <aside className="rounded-2xl border border-border bg-card p-4 xl:sticky xl:top-4">
          <p className="text-10 font-semibold uppercase tracking-wide text-muted-foreground">
            {t("workspace.buy.thisBill")}
          </p>
          <dl className="mt-3 flex flex-col gap-2">
            <div className="flex items-baseline justify-between">
              <dt className="text-12 text-muted-foreground">{t("workspace.buy.total")}</dt>
              <dd className="text-20 font-semibold tabular-nums" data-testid="buy-total">
                {formatCurrency(total)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-12 text-muted-foreground">{t("workspace.buy.paidNow")}</dt>
              <dd>
                <input
                  type="number"
                  min={0}
                  value={amountPaid}
                  onChange={(event) => setAmountPaid(event.target.value)}
                  placeholder={String(total)}
                  aria-label={t("workspace.buy.paidNow")}
                  data-testid="buy-paid"
                  className="h-9 w-32 rounded-lg border border-border bg-background px-2 text-end text-12 tabular-nums outline-none focus:border-[var(--brand)]"
                />
              </dd>
            </div>
            <div className="flex items-baseline justify-between">
              <dt className="text-12 text-muted-foreground">{t("supplier.newPayable")}</dt>
              <dd
                className="text-13 font-semibold tabular-nums"
                style={{ color: payable > 0 ? "var(--error)" : "var(--brand-dark)" }}
                data-testid="buy-payable"
              >
                {formatCurrency(payable)}
              </dd>
            </div>
          </dl>

          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => setAmountPaid(String(total))}
              className="flex-1 rounded-full border border-border py-1.5 text-11 font-semibold hover:bg-muted"
            >
              {t("workspace.buy.payFull")}
            </button>
            <button
              type="button"
              onClick={() => setAmountPaid("0")}
              className="flex-1 rounded-full border border-border py-1.5 text-11 font-semibold hover:bg-muted"
            >
              {t("workspace.buy.payLater")}
            </button>
          </div>

          <p className="mt-4 text-10 font-semibold uppercase tracking-wide text-muted-foreground">
            {t("workspace.buy.method")}
          </p>
          <div className="mt-1.5 flex gap-2">
            {(
              [
                { value: "cash" as const, label: t("workspace.web.methodCash") },
                { value: "bank_transfer" as const, label: t("workspace.web.methodBank") },
              ]
            ).map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setMethod(option.value)}
                className={`flex-1 rounded-lg border px-2 py-2 text-11 font-semibold ${
                  method === option.value
                    ? "border-[var(--brand)] bg-[var(--brand-tint)]"
                    : "border-border hover:bg-muted"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>

          <label className="mt-4 block">
            <span className="block text-10 font-semibold uppercase tracking-wide text-muted-foreground">
              {t("workspace.buy.note")}
            </span>
            <input
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder={t("workspace.buy.notePlaceholder")}
              aria-label={t("workspace.buy.note")}
              className="mt-1.5 h-9 w-full rounded-lg border border-border bg-background px-2.5 text-12 outline-none focus:border-[var(--brand)]"
            />
          </label>

          {error && (
            <p role="alert" className="mt-3 text-11" style={{ color: "var(--error)" }}>
              {error}
            </p>
          )}

          <button
            type="button"
            onClick={() => void save()}
            disabled={saving || !company || lines.length === 0}
            data-testid="buy-save"
            className="mt-4 h-10 w-full rounded-full bg-[var(--brand)] text-12 font-bold text-[var(--brand-fg)] disabled:opacity-50"
          >
            {saving ? t("common.saving") : t("workspace.buy.save")}
          </button>
          <p className="mt-2 text-center text-10 text-muted-foreground">
            {t("workspace.buy.saveNote")}
          </p>
        </aside>
      </div>
    </WebPage>
  );
}
