import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import Photo from "@/components/ui/Photo";
import Button from "@/components/ui/Button";
import QuantityCounter from "@/components/ui/QuantityCounter";
import { useCartStore } from "@/stores/cartStore";
import { useProductsStore } from "@/stores/productsStore";
import { formatCurrency } from "@/lib/formatters";
import { expiryLabel, isExpired } from "@/lib/expiry";
import { useUIStore } from "@/stores/uiStore";
import { useShellBase } from "@/lib/useShellBase";
import { useT } from "@/lib/i18n";
import { SkeletonList } from "@/components/ui/Skeleton";
import MissingRecord from "@/components/ui/MissingRecord";
import type { ProductVariant } from "@/types";

/**
 * Available units of a variant = its own stock of record (the level sales deduct
 * from), floored to the sale step so the counter can never exceed real stock.
 */
function availableUnits(variant: { stockQty: number; qtyStep: number }): number {
  const step = variant.qtyStep > 0 ? variant.qtyStep : 1;
  return Math.floor(variant.stockQty / step) * step;
}

/**
 * The product page's pack list, one counter per pack.
 *
 * The screen used to be a radio group with a single quantity under it: four packs meant picking
 * one, adding it, coming back and doing the whole thing again for the second pack. A shopkeeper
 * selling three of the 250ml and one of the litre was doing four trips for one sale (owner,
 * 2026-11-17). So each pack now carries its own counter, every pack can hold a number at once,
 * and one Add to Cart takes all of them.
 *
 * The counters start at what the cart already holds for that pack — the page is the same sale,
 * so opening a pack that is already in the basket should not read zero and silently duplicate it.
 */
export default function VariantSelectorPage() {
  const t = useT();
  const { productId } = useParams();
  const navigate = useNavigate();
  const base = useShellBase();
  const addItem = useCartStore((s) => s.addItem);
  const startSale = useCartStore((s) => s.startSale);
  const cartItems = useCartStore((s) => s.items);
  const location = useLocation();
  const startedRef = useRef(false);
  const isNewSale = (location.state as { newSale?: boolean } | null)?.newSale === true;
  const { addToast } = useUIStore();

  const products = useProductsStore((s) => s.products);
  const productsReady = useProductsStore((s) => s.ready);
  const product = products.find((p) => p.id === productId);

  /** Every pack's number, keyed by variant id. Zero means "not in this sale". */
  const [staged, setStaged] = useState<Record<string, number>>(() => {
    const seed: Record<string, number> = {};
    // A sale started from the product page is a new draft, so the counters start at zero even
    // if another draft on this phone already holds the same pack.
    if (isNewSale) return seed;
    for (const item of cartItems) {
      if (item.productId === productId) seed[item.variantId] = item.qty;
    }
    return seed;
  });

  /**
   * "New sale" on a product opens this screen with the product already chosen, so the draft is
   * started here — a walk-in, because no customer has been picked. Without this the packs would
   * be added to whichever draft happened to be on screen, which could be another customer's sale.
   * It runs once per mount; returning from the cart does not start a second draft.
   */
  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    const state = location.state as { newSale?: boolean } | null;
    if (state?.newSale) startSale(null);
  }, [location.state, startSale]);

  const stagedVariants = useMemo(
    () =>
      (product?.variants ?? [])
        .map((v) => ({ variant: v, qty: staged[v.id] ?? 0 }))
        .filter((row) => row.qty > 0 && !isExpired(row.variant.expiryDate)),
    [product?.variants, staged],
  );

  const stagedUnits = stagedVariants.reduce((sum, row) => sum + row.qty, 0);
  const stagedTotal = stagedVariants.reduce(
    (sum, row) => sum + row.qty * row.variant.sellingPrice,
    0,
  );

  if (!product) {
    return productsReady
      ? <MissingRecord title={t("sale.productDetails")} backTo={`${base}/products`} />
      : <SkeletonList rows={4} />;
  }

  function setQty(variant: ProductVariant, qty: number) {
    // An expired pack has no sellable quantity, whatever the counter sends.
    if (isExpired(variant.expiryDate)) return;
    setStaged((prev) => ({ ...prev, [variant.id]: qty }));
  }

  function handleAdd() {
    if (!product || stagedVariants.length === 0) return;
    for (const { variant, qty } of stagedVariants) {
      const maxUnits = availableUnits(variant);
      addItem({
        productId: product.id,
        productName: product.name,
        variantId: variant.id,
        variantName: variant.name,
        qty,
        unitPrice: variant.sellingPrice,
        unitSize: variant.unitSize,
        baseUnit: product.baseUnit,
        lineTotal: variant.sellingPrice * qty,
        maxQty: maxUnits,
        qtyStep: variant.qtyStep,
      });
    }
    addToast(
      stagedVariants.length === 1
        ? t("sale.addedOnePack")
        : t("sale.addedPacks", { count: String(stagedVariants.length) }),
      "success",
    );
    navigate(`${base}/sale/cart`);
  }

  return (
    <div className="flex flex-col w-full min-h-full pb-32" style={{ background: "var(--background)" }}>
      <StatusBar />
      <NavHeader title={t("sale.productDetails")} />

      {/* Product header card */}
      <div className="mx-4 mt-3 rounded-[var(--radius-tile)] p-4 flex items-center gap-3 justify-between" style={{ background: "var(--surface-2)" }}>
        <Photo
          src={product.imageUrl}
          alt={product.name}
          className="w-12 h-12 rounded-[var(--radius-tile)] object-cover shrink-0"
          fallback={null}
        />
        <div className="flex-1 min-w-0">
          <p className="text-lg font-bold truncate" style={{ color: "var(--text-primary)" }}>{product.name}</p>
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>{product.company}</p>
        </div>
        <button
          onClick={() => navigate(`${base}/sale/products`)}
          className="h-8 px-3 rounded-full text-xs font-medium"
          style={{ border: "1px solid var(--divider)", color: "var(--text-primary)" }}
        >
          {t("common.change")}
        </button>
      </div>

      {/* Packs — one card each, a counter on the trailing side */}
      <div className="px-4 pt-4">
        <p className="text-13 font-semibold mb-2" style={{ color: "var(--text-secondary)" }}>
          {t("common.selectSellableUnit")}
        </p>

        <div className="flex flex-col gap-2">
          {product.variants.map((v) => {
            const units = availableUnits(v);
            const oos = units === 0;
            const expired = isExpired(v.expiryDate);
            const unusable = oos || expired;
            const qty = unusable ? 0 : staged[v.id] ?? 0;
            const chosen = qty > 0;
            return (
              <div
                key={v.id}
                className="rounded-[var(--radius-tile)] p-3 flex items-center gap-3"
                style={{
                  background: "var(--surface)",
                  border: `1px solid ${chosen ? "var(--brand)" : "var(--divider)"}`,
                  opacity: unusable ? 0.45 : 1,
                }}
              >
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold truncate" style={{ color: "var(--text-primary)" }}>
                    {v.name}
                  </p>
                  <p className="text-xs mt-0.5" style={{ color: "var(--text-secondary)" }}>
                    {formatCurrency(v.sellingPrice)} ·{" "}
                    {expired
                      ? `${t("sale.expiredOn")} ${expiryLabel(v.expiryDate) ?? ""}`
                      : oos
                        ? t("products.outOfStock")
                        : `${units} ${t("common.units")}`}
                  </p>
                  {product.baseUnit !== "piece" && (
                    <p className="text-11 mt-0.5" style={{ color: "var(--text-tertiary)" }}>
                      {v.unitSize} {product.baseUnit}
                    </p>
                  )}
                </div>
                {/* Named by the pack it counts, not by its position: a lane (and a person reading
                    the DOM) has to be able to say which pack's number it is addressing. */}
                <div className="shrink-0 w-[132px]" data-testid={`pack-counter-${v.id}`}>
                  <QuantityCounter
                    size="sm"
                    min={0}
                    qty={qty}
                    onChange={(next) => setQty(v, next)}
                    max={unusable ? 0 : units || undefined}
                    step={v.qtyStep}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex-1 min-h-4" />

      {/* One Add to Cart for every pack that has a number, pinned to the bottom of the phone: it
          is the commit for this screen, so it stays under the thumb however long the pack list
          runs rather than sitting wherever the list happens to end (owner, 2026-11-17). */}
      <div
        className="fixed start-0 end-0 bottom-0 max-w-[480px] mx-auto p-4 pb-6"
        style={{ background: "var(--background)", borderTop: "1px solid var(--divider)" }}
      >
        <p className="text-12 mb-2 px-1" style={{ color: "var(--text-secondary)" }}>
          {stagedUnits > 0
            ? `${stagedVariants.length} ${stagedVariants.length === 1 ? t("sale.packOne") : t("sale.packMany")} · ${stagedUnits} ${stagedUnits === 1 ? t("sale.unitOne") : t("common.units")}`
            : t("sale.pickVariantsEmpty")}
        </p>
        {/* The amount rides on the button (owner, 2026-11-17): the one control that commits the
            sale is also the one place the total belongs, instead of a figure floating above it. */}
        <div className="rounded-full overflow-hidden">
          <Button
            fullWidth
            size="lg"
            onClick={handleAdd}
            disabled={stagedVariants.length === 0}
          >
            {stagedVariants.length > 0
              ? `${t("sale.addToCart")} · ${formatCurrency(stagedTotal)}`
              : t("sale.addToCart")}
          </Button>
        </div>
      </div>
    </div>
  );
}
