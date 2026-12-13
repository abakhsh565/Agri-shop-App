import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowRight, Search, SlidersHorizontal, Truck } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import NumberStepper from "@/components/ui/NumberStepper";
import SegmentedTabs from "@/components/ui/SegmentedTabs";
import SelectorField from "@/components/ui/SelectorField";
import { useProductsStore } from "@/stores/productsStore";
import { rpcAdjustStock, rpcCreatePurchase } from "@/lib/db";
import { createNotification } from "@/lib/notifications";
import { useUIStore } from "@/stores/uiStore";
import { useCompaniesStore } from "@/stores/companiesStore";
import { useThemeStore } from "@/stores/themeStore";
import { hasPermission } from "@/lib/tenantContext";
import type { AdjustmentType, PaymentMethod } from "@/types";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";

/**
 * Adjust stock — one question at a time.
 *
 * WHAT WAS WRONG. The old screen was a stack of six equal-weight blocks (variant, type, amount,
 * reason, preview, save) with every control filled in the brand green, so nothing led: the eye had
 * no first stop, the green meant "selected" and "primary" and "brand" at once, and the one number
 * the person came to change sat in a plain text box between two other plain text boxes. The
 * purchase question added on 2026-12-03 was a seventh block underneath.
 *
 * WHAT THIS IS. The screen now reads as the sentence the shopkeeper is saying:
 *
 *     what happened  →  how many  →  why  →  where it goes  →  record
 *
 * The event is a segmented control; the count is the number on the screen (a stepper in a sunken
 * well, with the shelf before and after it); the reason is a chip row; and the accounting question
 * — a stock correction, or stock bought from a supplier — is TWO ROWS, because it is a choice
 * between two outcomes, not a switch to find. Only when the second row is chosen do the supplier,
 * the cost and the payment appear; the app never asks for money it is not about to record.
 *
 * COLOUR. Green is the brand, not the interaction colour: on this screen it appears only in the
 * primary action's label (`Button variant="cta"`), the app-wide standard. Selection is the ink
 * token, the way the segmented tabs and chips already work everywhere else; a decrease is amber,
 * the shelf numbers are text, and the rest is tone. Nothing is filled with the brand.
 */
const TYPES: { key: AdjustmentType; labelKey: string }[] = [
  { key: "add", labelKey: "adjust.arrived" },
  { key: "remove", labelKey: "adjust.gone" },
  { key: "set", labelKey: "adjust.recount" },
];


const REASON_KEYS: Record<AdjustmentType, string[]> = {
  add: ["adjust.reasonReceived", "adjust.reasonFound", "adjust.reasonReturned"],
  remove: ["adjust.reasonDamaged", "adjust.reasonExpired", "adjust.reasonLost", "adjust.reasonSample"],
  set: ["adjust.reasonCounted", "adjust.reasonOpening"],
};

export default function InventoryAdjustPage() {
  const t = useT();
  const base = useShellBase();
  const { productId } = useParams();
  const navigate = useNavigate();
  const { addToast } = useUIStore();
  const { language } = useThemeStore();
  const isUrdu = language === "ur";

  const products = useProductsStore((s) => s.products);
  const product = products.find((p) => p.id === productId);
  const suppliers = useCompaniesStore((s) => s.companies);
  const canPurchase = hasPermission("purchases.create");

  const [variantId, setVariantId] = useState(product?.variants[0]?.id ?? "");
  const [type, setType] = useState<AdjustmentType>("add");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  // The accounting question. `purchase` is only offered when the change is an increase and the
  // person may record purchases at all; a decrease has nothing to buy.
  const [asPurchase, setAsPurchase] = useState(false);
  // A product with no supplier yet is the one case that needs a choice: the purchase has no
  // account to post to. A product that already has one shows it and never asks again.
  const [supplierId, setSupplierId] = useState(product?.companyId ?? "");
  // Cost starts on the price this pack is already bought at, and the payment starts on "all of
  // it paid". Both are prefilled because the record already knows them, and both stay editable
  // because this delivery may have cost something else. An empty field is a question; a filled
  // one is a confirmation, and the shopkeeper only has to answer the ones that changed.
  const [unitCost, setUnitCost] = useState("");
  const [costTouched, setCostTouched] = useState(false);
  const [paidNow, setPaidNow] = useState("");
  const [paidTouched, setPaidTouched] = useState(false);
  const [method, setMethod] = useState<PaymentMethod>("cash");

  // The catalogue arrives after this screen mounts when it is opened by a deep link, so the
  // default supplier is filled the moment the product is known — never overwriting a choice.
  useEffect(() => {
    const linked = product?.companyId;
    if (linked) setSupplierId((current) => current || linked);
  }, [product?.companyId]);

  // One confirm = one write. `loading` only disables the button after React re-renders, so a
  // double tap gets two calls through first; the ref stops the second synchronously, and the key
  // — minted once per attempt and held — makes the database apply it once even if the answer to
  // the first call was lost (0139 for the adjustment, 0369 for the purchase).
  const submittingRef = useRef(false);
  const submissionKeyRef = useRef<string | null>(null);

  const variant = product?.variants.find((v) => v.id === variantId) ?? product?.variants[0];
  const amt = Number(amount) || 0;
  const before = variant?.stockQty ?? product?.stockQty ?? 0;
  const after = type === "add" ? before + amt : type === "remove" ? before - amt : amt;
  const change = after - before;

  // The supplier this product is already filed under. A delivery is posted to that account, so
  // the screen SHOWS it instead of asking for it a second time; the picker only appears for a
  // product that has no supplier yet, where there is nothing to confirm and something to choose.
  const ownSupplierId =
    product?.companyId || suppliers.find((s) => s.name === product?.company)?.id || "";
  // Resolved once, used by the read-only line, the save and the "left to pay" figure, so the
  // name on the screen and the account the money moves on can never be two different suppliers.
  const supplier = suppliers.find((s) => s.id === ownSupplierId)
    ?? suppliers.find((s) => s.name === product?.company)
    ?? suppliers.find((s) => s.id === supplierId)
    ?? null;
  const linkedSupplierName = supplier?.name || product?.company || "";
  const purchaseAllowed = change > 0 && canPurchase;
  const purchasing = purchaseAllowed && asPurchase;
  const total = Math.round((Number(unitCost) || 0) * Math.max(0, change) * 100) / 100;
  const paid = paidNow.trim() === "" ? total : Math.min(Math.max(Number(paidNow) || 0, 0), total);
  const owed = Math.max(0, total - paid);

  // The saved buying price of this pack, offered rather than demanded. Only until the person
  // types: after that the field is theirs, and a change of pack must not overwrite it.
  useEffect(() => {
    const saved = variant?.costPrice ?? 0;
    if (!costTouched && saved > 0) setUnitCost(String(saved));
  }, [variant?.id, variant?.costPrice, costTouched]);

  // Paid now follows the total until it is edited, so "paid in full" is the state on screen and
  // a part-payment is one edit away instead of being invisible behind a placeholder.
  useEffect(() => {
    if (!paidTouched) setPaidNow(total > 0 ? String(total) : "");
  }, [total, paidTouched]);

  if (!product) {
    return (
      <div style={{ background: "var(--background)", color: "var(--text-primary)" }} className="flex flex-col min-h-full">
        <StatusBar />
        <NavHeader title={t("admin.adjustStock")} />
        <div className="flex flex-col items-center py-20 gap-2">
          <Search size={28} className="mx-auto block" style={{ color: "var(--text-tertiary)" }} />
          <p className="text-sm" style={{ color: "var(--text-secondary)" }}>{t("admin.productNotFound")}</p>
        </div>
      </div>
    );
  }

  async function handleSave() {
    if (submittingRef.current || !product) return;
    setError("");
    if (!variant) { setError(t("copy.selectUnitFirst")); return; }
    if (amt <= 0 && type !== "set") { setError(t("copy.enterQty")); return; }
    if (type === "set" && amount === "") { setError(t("copy.enterCountedQty")); return; }
    if (after < 0) { setError(t("copy.stockWouldGoNegative", { have: String(before) })); return; }
    if (change === 0) { setError(t("copy.stockUnchanged")); return; }
    if (purchasing && !supplier) { setError(t("adjust.needSupplier")); return; }
    if (purchasing && !(Number(unitCost) > 0)) { setError(t("adjust.needCost")); return; }

    submittingRef.current = true;
    if (!submissionKeyRef.current) submissionKeyRef.current = crypto.randomUUID();
    setLoading(true);
    try {
      if (purchasing && supplier) {
        // The purchase receives the stock itself, so this must NOT also run adjust_stock: two
        // receipts for one delivery is exactly the double count 0369 removed from Add Product.
        const purchase = await rpcCreatePurchase({
          companyId: supplier.id,
          companyName: supplier.name,
          paymentMethod: method,
          amountPaid: paid,
          note: note.trim() || undefined,
          idempotencyKey: submissionKeyRef.current,
          items: [
            {
              productId: product.id,
              productName: product.name,
              variantId: variant.id,
              variantName: variant.name,
              qty: change,
              costPrice: Number(unitCost) || 0,
              sellingPrice: variant.sellingPrice,
            },
          ],
        });
        submissionKeyRef.current = null;
        // The supplier's payable moved: the screen this one lands on must not show the balance
        // from before the delivery (`supplierPayableFreshness` is the guard for that).
        await useCompaniesStore.getState().load();
        addToast(t("adjust.purchaseSaved", { number: purchase.purchaseNumber }), "success");
        navigate(`${base}/purchases`, { replace: true });
        return;
      }

      const res = await rpcAdjustStock({
        variantId: variant.id,
        productId: product.id,
        productName: product.name,
        adjustmentType: type,
        qty: amt,
        reason: reason.trim() || undefined,
        idempotencyKey: submissionKeyRef.current,
      });
      submissionKeyRef.current = null;

      addToast(t("copy.stockNow", { product: product.name, variant: variant.name, qty: String(res.qtyAfter) }), "success");
      // The app's own notification writer, not a hand-built row: it stamps the person, the shop
      // and the actor the notification feed and push delivery expect, and it queues the write
      // when the phone is offline. The title and body are written in the reader's language, the
      // row names the product so tapping it opens that product instead of the catalogue.
      try {
        await createNotification({
          kind: "stock_adjust",
          title: t("adjust.notifyTitle", { product: product.name }),
          body: t("adjust.notifyBody", {
            variant: variant.name,
            before: String(before),
            after: String(res.qtyAfter),
          }),
          entityId: product.id,
        });
      } catch { /* the notification is best-effort; the adjustment is committed */ }
      navigate(`${base}/products`, { replace: true });
    } catch (err) {
      // The key is KEPT on failure: the write may have landed and only the answer been lost, so
      // the retry must return that one, not apply a second.
      setError(err instanceof Error ? err.message : t("errors.adjustStockFailed"));
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  }


  return (
    <div
      className="flex flex-col w-full min-h-full justify-between"
      style={{ background: "var(--background)", direction: isUrdu ? "rtl" : "ltr" }}
    >
      <div>
        <StatusBar />
        <NavHeader title={t("admin.adjustStock")} />

        <div className="flex flex-col gap-6 p-4">
          {/* What is being counted, and which pack of it. The identity sits on the page, not in a
              card: it is context for every control below, not a record of its own. */}
          <div className="flex flex-col gap-3">
            <p className="text-17 font-semibold" style={{ color: "var(--text-primary)" }}>{product.name}</p>
            {product.variants.length > 1 ? (
              <SelectorField
                value={variant?.id ?? ""}
                options={product.variants.map((v) => ({
                  value: v.id,
                  label: v.name,
                  qualifier: t("common.itemsInStock", { count: String(v.stockQty) }),
                }))}
                placeholder={t("admin.unitVariant")}
                title={t("admin.unitVariant")}
                onChange={setVariantId}
                showTile={false}
              />
            ) : (
              <p className="text-13" style={{ color: "var(--text-secondary)" }}>{variant?.name}</p>
            )}
          </div>

          {/* The event. The app's own segmented control: a sunken track with the raised ink pill,
              never a brand-filled tab. */}
          <div className="flex flex-col gap-2">
            <p className="ds-section-title">{t("adjust.whatHappened")}</p>
            <SegmentedTabs
              items={TYPES.map((tp) => ({ key: tp.key, label: t(tp.labelKey) }))}
              value={type}
              onChange={(key) => { setType(key); setReason(""); setAsPurchase(false); setError(""); }}
              semantics="pressed"
              testId="adjust-type"
            />
          </div>

          {/* The number. One sunken well holds the count, and the shelf's before → after sits
              under it, so the consequence is visible before anything is committed. */}
          <div className="rounded-[var(--radius-card)] p-4 flex flex-col gap-4" style={{ background: "var(--surface-2)" }}>
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="ds-section-title mb-0">
                  {type === "set" ? t("admin.countedQuantity") : t("admin.quantity")}
                </p>
              </div>
              <NumberStepper
                value={amt}
                min={0}
                size="md"
                width={168}
                live
                ariaLabel={type === "set" ? t("admin.countedQuantity") : t("admin.quantity")}
                inputTestId="adjust-qty"
                onChange={(v) => { setAmount(String(v)); setError(""); }}
              />
            </div>

            <div className="flex items-center justify-between gap-2 pt-3" style={{ borderTop: "1px solid var(--divider)" }}>
              <div>
                <p className="text-11" style={{ color: "var(--text-secondary)" }}>{t("adjust.onShelf")}</p>
                <p className="text-17 font-semibold tabular-nums" style={{ color: "var(--text-primary)" }}>{before}</p>
              </div>
              <ArrowRight size={16} style={{ color: "var(--text-tertiary)" }} aria-hidden />
              <div className="text-end">
                <p className="text-11" style={{ color: "var(--text-secondary)" }}>{t("adjust.afterThis")}</p>
                <p
                  className="text-17 font-semibold tabular-nums"
                  style={{ color: after < 0 ? "var(--error)" : change < 0 ? "var(--warning)" : "var(--text-primary)" }}
                >
                  {after}
                </p>
              </div>
            </div>
          </div>

          {/* Why. The reason is a word, so it is chips; the note is a sentence, so it is a field. */}
          <div className="flex flex-col gap-2">
            <p className="ds-section-title">{t("admin.reason")}</p>
            <div className="flex flex-wrap gap-2">
              {(REASON_KEYS[type] ?? []).map((key) => {
                const label = t(key);
                const selected = reason === label;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setReason(selected ? "" : label)}
                    aria-pressed={selected}
                    className="ds-chip"
                    style={
                      selected
                        ? { background: "var(--ink)", color: "var(--ink-fg)", borderColor: "var(--ink)" }
                        : undefined
                    }
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t("inventory.adjustNotePlaceholder")}
              data-testid="adjust-note"
            />
          </div>

          {/* Where it goes. Two outcomes, so two rows — and the cost fields appear only for the
              one that needs them. Nothing here is green: this is a decision, not a celebration. */}
          {purchaseAllowed && (
            <div className="flex flex-col gap-2">
              <p className="ds-section-title">{t("adjust.whereItGoes")}</p>
              <ListCard>
                <ListRow
                  icon={SlidersHorizontal}
                  title={t("adjust.correction")}
                  description={t("adjust.correctionHint")}
                  selected={!asPurchase}
                  trailing={!asPurchase ? <CheckDot /> : undefined}
                  onClick={() => { setAsPurchase(false); setError(""); }}
                  testId="adjust-where-correction"
                />
                <ListRow
                  icon={Truck}
                  title={t("adjust.purchase")}
                  description={t("adjust.purchaseHint")}
                  selected={asPurchase}
                  trailing={asPurchase ? <CheckDot /> : undefined}
                  onClick={() => { setAsPurchase(true); setError(""); }}
                  testId="adjust-where-purchase"
                />
              </ListCard>

              {asPurchase && (
                <div className="flex flex-col gap-3 pt-1">
                  {ownSupplierId ? (
                    <div className="flex flex-col gap-2">
                      <p className="ds-section-title mb-0">{t("adjust.supplier")}</p>
                      <div
                        className="flex items-center gap-2 h-12 px-4 rounded-[var(--radius-field)]"
                        style={{ background: "var(--surface-2)" }}
                        data-testid="adjust-supplier-linked"
                      >
                        <Truck size={16} style={{ color: "var(--text-tertiary)" }} aria-hidden />
                        <span className="text-13 font-medium truncate" style={{ color: "var(--text-primary)" }}>
                          {linkedSupplierName}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2">
                      <p className="ds-section-title mb-0">{t("adjust.supplier")}</p>
                      <SelectorField
                        value={supplierId}
                        options={suppliers.map((s) => ({ value: s.id, label: s.name }))}
                        placeholder={t("adjust.chooseSupplier")}
                        title={t("adjust.supplier")}
                        onChange={(id) => { setSupplierId(id); setError(""); }}
                        searchable
                      />
                    </div>
                  )}
                  {/* The price of the stock comes first, directly under the supplier it was
                      bought from, because it is the figure every amount below is derived from.
                      It is already filled with this pack's saved buying price. */}
                  <Input
                    type="number"
                    inputMode="decimal"
                    label={t("adjust.costPerItem")}
                    hint={t("adjust.totalForGoods", { amount: total.toLocaleString() })}
                    value={unitCost}
                    onChange={(e) => { setCostTouched(true); setUnitCost(e.target.value); setError(""); }}
                    data-testid="adjust-cost"
                  />
                  {/* Then the payment group: paid now (prefilled to the full amount) and what
                      that leaves owing, side by side so the split is one glance. */}
                  <div className="grid grid-cols-2 gap-2 items-start">
                    <Input
                      type="number"
                      inputMode="decimal"
                      label={t("adjust.paidNow")}
                      value={paidNow}
                      placeholder={String(total)}
                      onChange={(e) => { setPaidTouched(true); setPaidNow(e.target.value); }}
                      data-testid="adjust-paid"
                    />
                    <div className="flex flex-col gap-2">
                      <span className="text-11 font-semibold tracking-wide" style={{ color: "var(--text-secondary)" }}>
                        {t("adjust.owedTo", { name: supplier?.name ?? t("adjust.supplier") })}
                      </span>
                      <div
                        className="h-12 flex items-center justify-end px-4 rounded-[var(--radius-field)] text-13 font-semibold tabular-nums"
                        style={{ background: "var(--surface-2)", color: owed > 0 ? "var(--warning)" : "var(--text-primary)" }}
                        data-testid="adjust-owed"
                      >
                        Rs. {owed.toLocaleString()}
                      </div>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    {([{ key: "cash", labelKey: "addProduct.payCash" }, { key: "bank_transfer", labelKey: "addProduct.payBank" }] as const).map((m) => {
                      const selected = method === m.key;
                      return (
                        <button
                          key={m.key}
                          type="button"
                          onClick={() => setMethod(m.key)}
                          aria-pressed={selected}
                          className="flex-1 h-11 rounded-full text-13 font-medium transition-colors"
                          style={{
                            background: selected ? "var(--ink)" : "var(--surface-2)",
                            color: selected ? "var(--ink-fg)" : "var(--text-secondary)",
                          }}
                        >
                          {t(m.labelKey)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {error && (
            <p className="text-12" style={{ color: "var(--error)" }} role="alert" data-testid="adjust-error">{error}</p>
          )}
        </div>
      </div>

      <div className="p-4 pb-6">
        <Button
          variant="cta"
          size="lg"
          fullWidth
          loading={loading}
          onClick={handleSave}
          testId="adjust-save"
        >
          {purchasing ? t("adjust.recordPurchase") : t("adjust.recordAdjustment")}
        </Button>
      </div>
    </div>
  );
}

/** The selected mark in a picking row: a filled ink dot, the app's selection language. */
function CheckDot() {
  return (
    <span
      className="inline-flex items-center justify-center w-5 h-5 rounded-full"
      style={{ background: "var(--ink)" }}
      aria-hidden
    >
      <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
        <path d="M1.5 5.2L4 7.5L8.5 2.5" stroke="var(--ink-fg)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}
