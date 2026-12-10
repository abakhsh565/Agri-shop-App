import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronRight, PackagePlus, RefreshCw, Search } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useProductsStore } from "@/stores/productsStore";
import { inventoryCounts, stockItems, type StockItem } from "@/lib/inventoryView";

/** The pack states `lib/inventoryView` reports, named here so this screen can hold them. */
type StockStatus = StockItem["status"];
import { WebButton, WebEmpty, WebPage, WebPill, WebStat, WebTable } from "@/web/ui";

type ShelfFilter = "all" | "low" | "out";

/**
 * Stock, as a web screen.
 *
 * One line per product, with the packs behind it counted the way the shelf counts them. The
 * status is not a second rule: every pack's own state comes from `lib/inventoryView`, which is
 * the same function the phone's alerts and section counts use, and a product wears the worst
 * state among its packs. Opening a product lands on the shared product screen.
 */
export default function WebStockScreen() {
  const t = useT();
  const navigate = useNavigate();

  const products = useProductsStore((s) => s.products);
  const ready = useProductsStore((s) => s.ready);
  const load = useProductsStore((s) => s.load);

  const [filter, setFilter] = useState<ShelfFilter>("all");
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!ready) void load();
  }, [ready, load]);

  const counts = useMemo(() => inventoryCounts(products), [products]);

  const rows = useMemo(() => {
    const term = query.trim().toLowerCase();
    const byProduct = new Map<string, { packs: number; qty: number; worst: StockStatus | null }>();
    for (const item of stockItems(products)) {
      const entry = byProduct.get(item.productId) ?? { packs: 0, qty: 0, worst: null };
      entry.packs += 1;
      entry.qty += item.qty;
      const rank: Record<StockStatus, number> = { out_of_stock: 0, low_stock: 1, in_stock: 2 };
      if (!entry.worst || rank[item.status] < rank[entry.worst]) entry.worst = item.status;
      byProduct.set(item.productId, entry);
    }

    return products
      .filter((product) => {
        if (term && !product.name.toLowerCase().includes(term)) return false;
        const entry = byProduct.get(product.id);
        const worst = entry?.worst ?? (product.stockQty <= 0 ? "out_of_stock" : "in_stock");
        if (filter === "low" && worst !== "low_stock") return false;
        if (filter === "out" && worst !== "out_of_stock") return false;
        return true;
      })
      .map((product) => ({
        product,
        entry: byProduct.get(product.id) ?? {
          packs: product.variants?.length ?? 0,
          qty: product.stockQty,
          worst: (product.stockQty <= 0 ? "out_of_stock" : "in_stock") as StockStatus,
        },
      }))
      .sort((a, b) => {
        const rank: Record<StockStatus, number> = { out_of_stock: 0, low_stock: 1, in_stock: 2 };
        return (
          rank[a.entry.worst ?? "in_stock"] - rank[b.entry.worst ?? "in_stock"] ||
          a.product.name.localeCompare(b.product.name)
        );
      });
  }, [products, filter, query]);

  const filters: { key: ShelfFilter; label: string }[] = [
    { key: "all", label: t("workspace.web.all") },
    { key: "low", label: t("workspace.item.lowStock") },
    { key: "out", label: t("workspace.web.outOfStock") },
  ];

  const statusPill = (status: StockStatus | null) => {
    if (status === "out_of_stock") return <WebPill tone="error">{t("workspace.web.outOfStock")}</WebPill>;
    if (status === "low_stock") return <WebPill tone="warning">{t("workspace.item.lowStock")}</WebPill>;
    return <WebPill tone="brand">{t("workspace.web.inStock")}</WebPill>;
  };

  return (
    <WebPage
      title={t("workspace.item.products")}
      subtitle={t("workspace.web.stockSubtitle", { count: String(rows.length) })}
      actions={
        <>
          <WebButton onClick={() => navigate("/admin/inventory/stockvalues")}>
            <RefreshCw size={14} />
            {t("workspace.item.movements")}
          </WebButton>
          <WebButton tone="brand" onClick={() => navigate("/admin/inventory/new")}>
            <PackagePlus size={15} />
            {t("workspace.quick.addProduct")}
          </WebButton>
        </>
      }
    >
      <div className="grid grid-cols-4 gap-3">
        <WebStat label={t("workspace.item.products")} value={String(counts.products)} />
        <WebStat label={t("workspace.web.packs")} value={String(counts.packs)} />
        <WebStat
          label={t("workspace.item.lowStock")}
          value={String(counts.low)}
          onClick={() => navigate("/admin/alerts/inventory")}
        />
        <WebStat
          label={t("workspace.web.outOfStock")}
          value={String(counts.out)}
          onClick={() => navigate("/admin/alerts/inventory")}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {filters.map((option) => (
          <button
            key={option.key}
            type="button"
            onClick={() => setFilter(option.key)}
            aria-pressed={filter === option.key}
            className={`h-9 shrink-0 rounded-full px-4 text-12 font-semibold transition-colors ${
              filter === option.key
                ? "bg-foreground text-background"
                : "bg-muted text-muted-foreground hover:text-foreground"
            }`}
          >
            {option.label}
          </button>
        ))}
        <label className="relative ms-auto w-72">
          <Search
            size={14}
            className="pointer-events-none absolute inset-y-0 start-3 my-auto text-muted-foreground"
          />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("workspace.web.searchProducts")}
            aria-label={t("workspace.web.searchProducts")}
            className="h-9 w-full rounded-lg border border-border bg-card ps-9 pe-3 text-12 outline-none focus:border-[var(--brand)]"
          />
        </label>
      </div>

      <WebTable
        head={[
          t("workspace.web.product"),
          t("workspace.web.category"),
          t("workspace.web.packs"),
          t("workspace.web.onHand"),
          t("workspace.web.status"),
          "",
        ]}
      >
        {rows.length === 0 && (
          <tr>
            <td colSpan={6}>
              <WebEmpty>{t("workspace.web.empty")}</WebEmpty>
            </td>
          </tr>
        )}
        {rows.slice(0, 200).map(({ product, entry }) => (
          <tr key={product.id} className="border-b border-border last:border-b-0 hover:bg-muted">
            <td className="px-4 py-2.5">
              <button
                type="button"
                onClick={() => navigate(`/admin/products/${product.id}`)}
                className="text-start text-12 font-semibold"
              >
                {product.name}
              </button>
              <span className="block text-10 text-muted-foreground">{product.company}</span>
            </td>
            <td className="px-4 py-2.5 text-12 text-muted-foreground">{product.category}</td>
            <td className="px-4 py-2.5 text-12 tabular-nums">{entry.packs}</td>
            <td className="px-4 py-2.5 text-12 font-semibold tabular-nums">
              {entry.qty} <span className="text-11 font-normal text-muted-foreground">{product.baseUnit}</span>
            </td>
            <td className="px-4 py-2.5">{statusPill(entry.worst)}</td>
            <td className="px-4 py-2.5 text-end">
              <button
                type="button"
                onClick={() => navigate(`/admin/products/${product.id}`)}
                aria-label={t("workspace.web.view")}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <ChevronRight size={16} />
              </button>
            </td>
          </tr>
        ))}
      </WebTable>
    </WebPage>
  );
}
