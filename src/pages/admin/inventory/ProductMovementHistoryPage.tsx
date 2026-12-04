import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  ArrowDownToLine,
  ArrowLeftRight,
  Package,
  RefreshCw,
  ShoppingCart,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import { SkeletonList } from "@/components/ui/Skeleton";
import MissingRecord from "@/components/ui/MissingRecord";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { useProductsStore } from "@/stores/productsStore";
import { useSalesStore } from "@/stores/salesStore";
import { fetchPurchases } from "@/lib/db";
import { useProductMovements, type MovementType } from "@/lib/inventoryMovements";
import { signedQty, unitWord } from "@/lib/inventoryView";
import { formatCurrency, formatSmartDateTime } from "@/lib/formatters";
import { useCurrentTime } from "@/lib/useCurrentTime";
import type { BaseUnit, Purchase } from "@/types";

/**
 * One product's stock ledger.
 *
 * The shop-wide Stock movements screen deliberately hides sale and return rows because the
 * receipt already records those. A product's own page is the other question: "what happened to
 * THIS pack?" — and there every row matters, including the sale that took units out and the
 * return that put them back. So this screen reads the same ledger and filters it to one product,
 * then shows the document behind each row: the sale with its payment state, the purchase number,
 * the adjustment or the transfer.
 *
 * The money figures come from the movement's own `unit_cost` snapshot, so a value is what the
 * goods cost at that moment, not today's cost applied backwards.
 */
const TYPE_LABEL_KEY: Record<string, string> = {
  purchase: "moves.purchase",
  sale: "moves.sale",
  adjustment: "moves.adjustment",
  return: "moves.return",
  transfer: "moves.transfer",
};

const TYPE_ICON: Record<string, LucideIcon> = {
  purchase: ArrowDownToLine,
  sale: ShoppingCart,
  adjustment: RefreshCw,
  return: Undo2,
  transfer: ArrowLeftRight,
};

export default function ProductMovementHistoryPage() {
  const { productId } = useParams();
  const base = useShellBase();
  const navigate = useNavigate();
  const t = useT();
  const now = useCurrentTime();
  const productsReady = useProductsStore((s) => s.ready);
  const product = useProductsStore((s) => s.products.find((p) => p.id === productId));
  const sales = useSalesStore((s) => s.sales);
  const { movements, ready, hasMore, loadingMore, loadMore } = useProductMovements(productId);
  const [purchasesById, setPurchasesById] = useState<Record<string, Purchase>>({});

  useEffect(() => {
    let active = true;
    fetchPurchases()
      .then((rows) => {
        if (active) setPurchasesById(Object.fromEntries(rows.map((p) => [p.id, p])));
      })
      .catch(() => {
        // A purchase list this account may not read is not an error worth a screen; the row
        // then says what it knows and no more.
      });
    return () => {
      active = false;
    };
  }, []);

  if (!product) {
    return productsReady
      ? <MissingRecord title={t("products.movementHistory")} backTo={`${base}/products`} />
      : <SkeletonList rows={5} />;
  }

  const unit = unitWord((product.baseUnit ?? "piece") as BaseUnit, t);
  const onHand = product.variants.reduce((sum, variant) => sum + variant.stockQty, 0);
  const lastActivity = movements[0] ? formatSmartDateTime(movements[0].createdAt, now, t) : null;

  function packName(variantId: string): string {
    return product!.variants.find((variant) => variant.id === variantId)?.name ?? "";
  }

  function referenceOf(movement: (typeof movements)[number]): string {
    if (movement.referenceType === "purchase") {
      const purchase = purchasesById[movement.referenceId];
      return purchase ? t("moves.purchaseRef", { number: purchase.purchaseNumber }) : "";
    }
    if (movement.referenceType === "sale") {
      const sale = sales.find((row) => row.id === movement.referenceId);
      return sale ? t("moves.saleRef", { number: sale.saleNumber }) : "";
    }
    if (movement.referenceType === "return") return t("moves.returnRef");
    if (movement.referenceType === "adjustment") return t("moves.adjustmentRef");
    if (movement.referenceType === "transfer") return t("moves.transferRef");
    return "";
  }

  /** What the document behind this row still owes, or what it was paid — the money half. */
  function paymentOf(movement: (typeof movements)[number]): string {
    if (movement.referenceType === "sale") {
      const sale = sales.find((row) => row.id === movement.referenceId);
      if (!sale) return "";
      return sale.outstandingBalance > 0
        ? t("moves.saleDue", { amount: formatCurrency(sale.outstandingBalance) })
        : t("moves.salePaid", { amount: formatCurrency(sale.amountPaid) });
    }
    if (movement.referenceType === "purchase") {
      const purchase = purchasesById[movement.referenceId];
      if (!purchase) return "";
      return purchase.outstandingPayable > 0
        ? t("moves.saleDue", { amount: formatCurrency(purchase.outstandingPayable) })
        : t("moves.salePaid", { amount: formatCurrency(purchase.amountPaid) });
    }
    return "";
  }

  return (
    <div
      className="flex flex-col w-full min-h-full"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid="product-movements-page"
    >
      <StatusBar />
      <NavHeader
        title={t("products.movementHistory")}
        backTo={`${base}/products/${product.id}`}
      />

      <div className="px-4 pt-3">
        <div
          className="rounded-[var(--radius-card)] p-4 flex items-start justify-between gap-3"
          style={{ background: "var(--surface)", border: "1px solid var(--border-light)" }}
        >
          <div className="min-w-0">
            <p className="text-16 font-bold truncate">{product.name}</p>
            <p className="text-12 mt-1" style={{ color: "var(--text-secondary)" }}>
              {t("moves.productHistoryHint")}
            </p>
            <p className="text-11 mt-1" style={{ color: "var(--text-tertiary)" }}>
              {t(hasMore ? "moves.entryCountMore" : "moves.entryCount", { count: String(movements.length) })}
              {lastActivity ? ` · ${lastActivity}` : ""}
            </p>
          </div>
          <div className="text-end shrink-0">
            <p className="ds-section-label" style={{ color: "var(--text-secondary)" }}>
              {t("moves.currentStock")}
            </p>
            <p className="text-16 font-bold mt-0.5">
              {onHand} {unit}
            </p>
          </div>
        </div>
      </div>

      {!ready ? (
        <SkeletonList rows={5} tile />
      ) : movements.length === 0 ? (
        <div className="px-4 py-14 flex flex-col items-center gap-2">
          <Package size={26} style={{ color: "var(--text-tertiary)" }} />
          <p className="text-13 font-semibold text-center">{t("moves.noProductMovements")}</p>
        </div>
      ) : (
        <div className="pb-8">
          <ListCard className="mx-4 mt-4">
            {movements.map((movement) => {
              const variant = packName(movement.variantId);
              const reference = referenceOf(movement);
              const payment = paymentOf(movement);
              const value =
                movement.unitCost != null && movement.unitCost > 0
                  ? t("moves.value", {
                      amount: formatCurrency(Math.abs(movement.qtyChange) * movement.unitCost),
                    })
                  : "";
              const stockIn = movement.qtyChange > 0;
              const Icon = TYPE_ICON[movement.type] ?? RefreshCw;
              const relatedRoute =
                movement.referenceType === "sale" && movement.referenceId
                  ? `${base}/sales/${movement.referenceId}`
                  : movement.referenceType === "purchase" && movement.referenceId
                    ? `${base}/purchases/${movement.referenceId}`
                    : null;
              return (
                <ListRow
                  key={movement.id}
                  testId={`product-movement-${movement.id}`}
                  icon={Icon}
                  onClick={relatedRoute ? () => navigate(relatedRoute) : undefined}
                  trailing={
                    <div className="text-end shrink-0">
                      <p
                        className="text-13 font-bold whitespace-nowrap"
                        style={{ color: stockIn ? "var(--brand-dark)" : "var(--error)" }}
                      >
                        {signedQty(movement.qtyChange, unit)}
                      </p>
                      <p className="text-10 mt-0.5" style={{ color: "var(--text-secondary)" }}>
                        {formatSmartDateTime(movement.createdAt, now, t)}
                      </p>
                    </div>
                  }
                >
                  <div className="flex flex-col gap-0.5">
                    <p className="text-13 font-bold truncate">
                      {t(TYPE_LABEL_KEY[movement.type] ?? "moves.adjustment")}
                      {variant ? ` · ${variant}` : ""}
                    </p>
                    <p className="text-11 mt-0.5 truncate" style={{ color: "var(--text-secondary)" }}>
                      {t("moves.before")} {movement.qtyBefore} · {t("moves.after")} {movement.qtyAfter}
                    </p>
                    {(reference || movement.notes) && (
                      <p className="text-11 mt-0.5 truncate" style={{ color: "var(--text-tertiary)" }}>
                        {[reference, movement.notes].filter(Boolean).join(" · ")}
                      </p>
                    )}
                    {(value || payment) && (
                      <p className="text-11 mt-0.5 truncate" style={{ color: "var(--text-tertiary)" }}>
                        {[value, payment].filter(Boolean).join(" · ")}
                      </p>
                    )}
                  </div>
                </ListRow>
              );
            })}
          </ListCard>
          {hasMore && (
            <div className="px-4 mt-3">
              <button
                type="button"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                className="w-full h-11 rounded-[var(--radius-card)] text-13 font-semibold disabled:opacity-60"
                style={{
                  background: "var(--surface)",
                  border: "1px solid var(--border-light)",
                  color: "var(--text-primary)",
                }}
                data-testid="product-movements-load-older"
              >
                {loadingMore ? t("common.loading") : t("moves.loadOlder")}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
