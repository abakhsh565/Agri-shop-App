import { useState } from "react";
import { useNavigate } from "react-router-dom";
import StatusBar from "@/components/ui/StatusBar";
import Photo from "@/components/ui/Photo";
import NavHeader from "@/components/ui/NavHeader";
import { expiryLabel, isExpired } from "@/lib/expiry";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import SearchBar from "@/components/ui/SearchBar";
import { StockBadge } from "@/components/ui/Badge";
import { useCartStore } from "@/stores/cartStore";
import { useProductsStore } from "@/stores/productsStore";
import { useUIStore } from "@/stores/uiStore";
import { useShellBase } from "@/lib/useShellBase";
import EmptyState from "@/components/ui/EmptyState";
import { dependencyHint } from "@/lib/dependencyGraph";
import { useT } from "@/lib/i18n";
import { getStockStatus, productLowStockThreshold } from "@/lib/formatters";
import { ChevronRight, Package } from "lucide-react";
import ScanButton from "@/components/ui/ScanButton";
import { SkeletonList } from "@/components/ui/Skeleton";
import { useCatalogueStore } from "@/stores/catalogueStore";

const CATEGORY_LABEL_KEY: Record<string, string> = {
  pesticide: "category.pesticide",
  // The old name for the same shelf, still on older rows (0162).
  spray: "category.pesticide",
  seed: "category.seed",
  fertilizer: "category.fertilizer",
  other: "category.other",
};

const CATEGORY_COLOR: Record<string, { bg: string; fg: string }> = {
  pesticide: { bg: "rgba(59,130,246,0.1)", fg: "#3b82f6" },
  spray: { bg: "rgba(59,130,246,0.1)", fg: "#3b82f6" },
  seed: { bg: "rgba(132,204,22,0.1)", fg: "#65a30d" },
  fertilizer: { bg: "rgba(245,158,11,0.1)", fg: "#d97706" },
  other: { bg: "rgba(139,92,246,0.1)", fg: "#8b5cf6" },
};

export default function BrowseProductsPage() {
  const navigate = useNavigate();
  const base = useShellBase();
  const t = useT();
  const { customer } = useCartStore();
  const { addToast } = useUIStore();
  const [search, setSearch] = useState("");
  // The shelf ids are the inventory's own shelves, not a second list written into this screen:
  // a category the owner made in Products is the category a sale is filed under (owner,
  // 2026-11-17). The seven fixed kinds survive only on rows written before shelves existed.
  const [category, setCategory] = useState<string>("all");
  const shelves = useCatalogueStore((s) => s.categories);
  const products = useProductsStore((s) => s.products);
  const ready = useProductsStore((s) => s.ready);
  const findByBarcode = useProductsStore((s) => s.findByBarcode);

  // The sale is blocked on stock. `returnTo` is this exact step, so creating a product
  // brings the user back to the product list with the cart and customer intact rather
  // than dropping them in the inventory section to find their way back.
  const missingProduct = dependencyHint("product", t, {
    base,
    returnTo: `${base}/sale/products`,
  });

  function handleBarcodeScan(code: string) {
    const product = findByBarcode(code);
    if (!product) {
      addToast(t("sale.noProductForCode", { code }), "error");
      return;
    }
    if (product.stockQty <= 0) {
      addToast(t("sale.outOfStock", { name: product.name }), "warning");
      return;
    }
    // A variant is sellable when ITS OWN stock of record is positive AND the date has not
    // taken it out of sale; sales deduct from that level, so the product total must not
    // gate an individual variant.
    const inStockVariants = product.variants.filter(
      (v) => v.stockQty > 0 && !isExpired(v.expiryDate),
    );
    if (inStockVariants.length === 0) {
      const dead = product.variants.find((v) => v.stockQty > 0 && isExpired(v.expiryDate));
      addToast(
        dead
          ? t("sale.expiredPack", { name: product.name, date: expiryLabel(dead.expiryDate) ?? "" })
          : t("sale.outOfStock", { name: product.name }),
        "warning",
      );
      return;
    }
    if (inStockVariants.length === 1) {
      const v = inStockVariants[0];
      const step = v.qtyStep > 0 ? v.qtyStep : 1;
      const maxU = Math.floor(v.stockQty / step) * step;
      const { addItem } = useCartStore.getState();
      addItem({
        productId: product.id,
        productName: product.name,
        variantId: v.id,
        variantName: v.name,
        qty: v.qtyStep,
        unitPrice: v.sellingPrice,
        lineTotal: v.sellingPrice * v.qtyStep,
        maxQty: maxU,
        qtyStep: v.qtyStep,
        unitSize: v.unitSize,
        baseUnit: product.baseUnit,
      });
      addToast(t("sale.addedToCart", { name: product.name, variant: v.name }), "success");
    } else {
      navigate(`${base}/sale/products/${product.id}`);
    }
  }

  const filtered = products.filter((p) => {
    const matchSearch =
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      p.company.toLowerCase().includes(search.toLowerCase());
    if (category === "all") return matchSearch;
    const shelf = shelves.find((c) => c.id === category);
    // A row filed on the shelf matches by id; a row written before shelves existed still matches
    // when its old kind is the one this shelf was seeded from.
    const matchCat =
      p.categoryId === category ||
      (!p.categoryId && !!shelf?.legacyCategory && p.category === shelf.legacyCategory);
    return matchSearch && matchCat;
  });

  const shelfName = (product: (typeof products)[number]) =>
    shelves.find((c) => c.id === product.categoryId)?.name ??
    (CATEGORY_LABEL_KEY[product.category] ? t(CATEGORY_LABEL_KEY[product.category] as any) : product.category);

  const initColor = (name: string) => {
    const colors = ["#3b82f6","#84cc16","#f59e0b","#8b5cf6","#06b6d4","#ec4899"];
    let h = 0;
    for (const c of name) h = (h * 31 + c.charCodeAt(0)) & 0xffff;
    return colors[h % colors.length];
  };

  return (
    <div className="flex flex-col w-full min-h-full" style={{ background: "var(--background)" }}>
      <StatusBar />
      <NavHeader title={t("sale.selectProducts")} />

      {/* Customer strip */}
      {customer && (
        <div className="px-4 py-2.5" style={{ background: "var(--surface-2)", borderBottom: "1px solid var(--divider)" }}>
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
            {t("sale.customer")}: <span className="font-medium" style={{ color: "var(--text-primary)" }}>{customer.name}</span>
          </p>
        </div>
      )}

      {/* Search — full width */}
      <div className="px-4 pt-3 pb-2">
        <SearchBar
          placeholder={t("sale.searchProducts")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {/* Category filters — the shop's own shelves, in their own order */}
      <div className="flex gap-2 px-4 pb-3 overflow-x-auto no-scrollbar">
        <button
          onClick={() => setCategory("all")}
          className="shrink-0 h-8 px-4 rounded-full text-xs font-medium transition-colors"
          style={{
            background: category === "all" ? "var(--brand)" : "var(--surface-2)",
            color: category === "all" ? "#0a0a0a" : "var(--text-secondary)",
          }}
        >
          {t("products.all")}
        </button>
        {shelves.map((shelf) => (
          <button
            key={shelf.id}
            onClick={() => setCategory(shelf.id)}
            className="shrink-0 h-8 px-4 rounded-full text-xs font-medium transition-colors"
            style={{
              background: category === shelf.id ? "var(--brand)" : "var(--surface-2)",
              color: category === shelf.id ? "#0a0a0a" : "var(--text-secondary)",
            }}
          >
            {shelf.name}
          </button>
        ))}
      </div>

      {/* Product list */}
      {!ready ? (
        <SkeletonList rows={5} tile />
      ) : filtered.length === 0 ? (
        search ? (
          // A search that found nothing is not a missing dependency: the products
          // exist, so there is nothing to create and no action belongs here.
          <div className="flex-1 flex flex-col items-center justify-center py-16 gap-2">
            <p className="text-sm" style={{ color: "var(--text-secondary)" }}>
              {t("sale.noProductsMatch")}
            </p>
          </div>
        ) : (
          /* The sale cannot proceed at all here, so this is the one place in the flow
             where creating the missing record IS the screen's main task — the action
             is primary. An employee may not create stock, so they get words instead of
             a link that would 404. */
          <EmptyState
            icon={Package}
            title={missingProduct.title}
            /* With the action the reason is enough. Without it (an employee may not
               create stock) the second sentence has to say who can, or the state is
               honest but useless. */
            subtitle={
              missingProduct.action
                ? missingProduct.why
                : `${missingProduct.why} ${missingProduct.instead}`
            }
            action={
              missingProduct.action
                ? {
                    label: missingProduct.action.label,
                    onClick: () => navigate(missingProduct.action!.to),
                  }
                : undefined
            }
          />
        )
      ) : (
        <ListCard className="mx-4">
          {filtered.map((p) => {
            const catColor = CATEGORY_COLOR[p.category] ?? CATEGORY_COLOR.other;
            return (
              <ListRow
                key={p.id}
                onClick={() => navigate(`${base}/sale/products/${p.id}`)}
                tile={
                  <div
                    className="w-10 h-10 rounded-[var(--radius-tile)] flex items-center justify-center text-sm font-bold shrink-0 overflow-hidden"
                    style={{ background: initColor(p.name) + "22" }}
                  >
                    <Photo
                      src={p.imageUrl}
                      alt={p.name}
                      className="w-full h-full object-cover"
                      fallback={<span style={{ color: initColor(p.name) }}>{p.name.charAt(0)}</span>}
                    />
                  </div>
                }
                trailing={<ChevronRight size={18} style={{ color: "var(--text-secondary)" }} className="shrink-0" />}
              >
                {/* Product info */}
                <div className="min-w-0 flex flex-col gap-1">
                  <p className="text-sm font-bold truncate" style={{ color: "var(--text-primary)" }}>{p.name}</p>
                  <p className="text-xs" style={{ color: "var(--text-secondary)" }}>{p.company}</p>
                  <div className="flex items-center gap-2">
                    <span
                      className="self-start inline-flex items-center px-2 py-0.5 rounded-full text-10 font-bold uppercase max-w-[140px] truncate"
                      style={{ background: catColor.bg, color: catColor.fg }}
                    >
                      {shelfName(p)}
                    </span>
                    <StockBadge status={getStockStatus(p.stockQty, productLowStockThreshold(p.variants))} outline />
                  </div>

                </div>
              </ListRow>
            );
          })}
        </ListCard>
      )}

      {/* Floating Scan button */}
      <div className="fixed start-0 end-0 max-w-[480px] mx-auto pointer-events-none z-40" style={{ bottom: "calc(var(--tabbar-height) + 16px)" }}>
        <div className="flex px-4 justify-end pointer-events-auto">
          <ScanButton onScan={handleBarcodeScan} label={t("scan")} size="lg" />
        </div>
      </div>

    </div>
  );
}
