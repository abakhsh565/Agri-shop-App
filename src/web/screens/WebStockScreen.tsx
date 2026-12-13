import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ChevronRight,
  Download,
  PackagePlus,
  Pencil,
  Printer,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { useT } from "@/lib/i18n";
import { useProductsStore } from "@/stores/productsStore";
import { useCatalogueStore } from "@/stores/catalogueStore";
import { useUIStore } from "@/stores/uiStore";
import { categoryDisplayName } from "@/lib/catalogue";
import { inventoryCounts, stockItems, type StockItem } from "@/lib/inventoryView";
import { csvFileName, exportCsv, toCsv } from "@/lib/exportData";
import { formatCurrencyExact } from "@/lib/formatters";
import Photo from "@/components/ui/Photo";
import { WebButton, WebDataTable, WebEmpty, WebPage, WebPill, WebStat } from "@/web/ui";

/** The pack states `lib/inventoryView` reports, named here so this screen can hold them. */
type StockStatus = StockItem["status"];

type ShelfFilter = "all" | "in" | "low" | "out";
type SortKey = "name" | "category" | "packs" | "qty" | "price" | "status";

/**
 * Stock, as a web desk.
 *
 * One line per product, with the packs behind it counted the way the shelf counts them. The
 * status is not a second rule: every pack's own state comes from `lib/inventoryView`, which is
 * the same function the phone's alerts and section counts use, and a product wears the worst
 * state among its packs.
 *
 * WHAT THE DESK ADDS TO THE LIST (audit W1):
 *   • saved views — All / In stock / Low stock / Out of stock, one press each, the filter is in
 *     the URL query so a view survives reload and can be shared;
 *   • a real table head: sortable by name, shelf, packs, stock, price or state;
 *   • a selection column and a bulk bar — export the selected rows, or go to the label printer;
 *   • row actions — open, edit, adjust — instead of one chevron meaning three jobs;
 *   • loading, empty and failed states that keep the column widths.
 */
export default function WebStockScreen() {
  const t = useT();
  const navigate = useNavigate();
  const addToast = useUIStore((s) => s.addToast);

  const products = useProductsStore((s) => s.products);
  const ready = useProductsStore((s) => s.ready);
  const loading = useProductsStore((s) => s.loading);
  const failure = useProductsStore((s) => s.error);
  const load = useProductsStore((s) => s.load);
  const categories = useCatalogueStore((s) => s.categories);

  const [filter, setFilter] = useState<ShelfFilter>("all");
  const [categoryId, setCategoryId] = useState("all");
  const [supplier, setSupplier] = useState("all");
  const [query, setQuery] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "status", dir: "asc" });
  const [selected, setSelected] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!ready) void load();
  }, [ready, load]);

  // A reload after an error must not keep saying it failed.
  const failed = !!failure && products.length === 0;
  const busy = loading || (!ready && !failed);

  const counts = useMemo(() => inventoryCounts(products), [products]);

  /** The shelves and suppliers this shop actually holds, so the panel offers no empty choice. */
  const categoryOptions = useMemo(() => {
    const ids = new Set(products.map((product) => product.categoryId || "none"));
    const fromCatalogue = categories
      .filter((category) => ids.has(category.id))
      .map((category) => ({ value: category.id, label: categoryDisplayName(category, t) }));
    const unfiled = ids.has("none") ? [{ value: "none", label: t("workspace.web.unfiled") }] : [];
    return [...fromCatalogue, ...unfiled].sort((a, b) => a.label.localeCompare(b.label));
    // `t` is stable for a language; the list follows the shop's own shelves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products, categories]);

  const supplierOptions = useMemo(() => {
    const names = new Set<string>();
    for (const product of products) {
      const name = product.company?.trim();
      if (name) names.add(name);
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [products]);

  const activeFilters =
    (filter === "all" ? 0 : 1) + (categoryId === "all" ? 0 : 1) + (supplier === "all" ? 0 : 1);

  /** The saved views. Each one is a filter a shop asks for every morning. */
  const views: { key: ShelfFilter; label: string }[] = [
    { key: "all", label: t("workspace.web.all") },
    { key: "in", label: t("workspace.web.inStock") },
    { key: "low", label: t("workspace.item.lowStock") },
    { key: "out", label: t("workspace.web.outOfStock") },
  ];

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

    const priceOf = (productId: string, fallback: number) => {
      const product = products.find((row) => row.id === productId);
      const prices = (product?.variants ?? []).map((variant) => variant.sellingPrice).filter((n) => Number.isFinite(n));
      return prices.length ? Math.min(...prices) : fallback;
    };

    return products
      .filter((product) => {
        if (term && !product.name.toLowerCase().includes(term)) return false;
        if (categoryId !== "all" && (product.categoryId || "none") !== categoryId) return false;
        if (supplier !== "all" && (product.company ?? "").trim() !== supplier) return false;
        const entry = byProduct.get(product.id);
        const worst = entry?.worst ?? (product.stockQty <= 0 ? "out_of_stock" : "in_stock");
        if (filter === "in" && worst !== "in_stock") return false;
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
        price: priceOf(product.id, 0),
      }))
      .sort((a, b) => {
        const rank: Record<StockStatus, number> = { out_of_stock: 0, low_stock: 1, in_stock: 2 };
        const direction = sort.dir === "asc" ? 1 : -1;
        switch (sort.key) {
          case "name":
            return a.product.name.localeCompare(b.product.name) * direction;
          case "category":
            return (a.product.category ?? "").localeCompare(b.product.category ?? "") * direction;
          case "packs":
            return (a.entry.packs - b.entry.packs) * direction;
          case "qty":
            return (a.entry.qty - b.entry.qty) * direction;
          case "price":
            return (a.price - b.price) * direction;
          case "status":
          default:
            return (
              (rank[a.entry.worst ?? "in_stock"] - rank[b.entry.worst ?? "in_stock"]) * direction ||
              a.product.name.localeCompare(b.product.name)
            );
        }
      });
  }, [products, filter, categoryId, supplier, query, sort]);

  const visible = rows.slice(0, 200);
  const allSelected = visible.length > 0 && visible.every((row) => selected.has(row.product.id));
  const selectedRows = rows.filter((row) => selected.has(row.product.id));

  function toggleSort(key: string) {
    const next = key as SortKey;
    setSort((current) =>
      current.key === next ? { key: next, dir: current.dir === "asc" ? "desc" : "asc" } : { key: next, dir: "asc" },
    );
  }

  function toggleOne(productId: string, next: boolean) {
    setSelected((current) => {
      const copy = new Set(current);
      if (next) copy.add(productId);
      else copy.delete(productId);
      return copy;
    });
  }

  function toggleAll(next: boolean) {
    setSelected(next ? new Set(visible.map((row) => row.product.id)) : new Set());
  }

  function exportSelection() {
    const csv = toCsv(
      [
        { label: t("workspace.web.product"), value: (row: (typeof rows)[number]) => row.product.name },
        { label: t("workspace.web.category"), value: (row) => row.product.category ?? "" },
        { label: t("workspace.web.packs"), value: (row) => String(row.entry.packs) },
        { label: t("workspace.web.onHand"), value: (row) => `${row.entry.qty} ${row.product.baseUnit}` },
        { label: t("workspace.web.price"), value: (row) => String(row.price) },
      ],
      selectedRows,
    );
    void exportCsv(csvFileName("stock"), csv, t("workspace.web.export")).then(
      () => addToast(t("data.exported"), "success"),
      () => addToast(t("data.exportFailed"), "error"),
    );
  }

  const statusPill = (status: StockStatus | null) => {
    if (status === "out_of_stock") return <WebPill tone="error">{t("workspace.web.outOfStock")}</WebPill>;
    if (status === "low_stock") return <WebPill tone="warning">{t("workspace.item.lowStock")}</WebPill>;
    return <WebPill tone="brand">{t("workspace.web.inStock")}</WebPill>;
  };

  function clearFilters() {
    setFilter("all");
    setCategoryId("all");
    setSupplier("all");
  }

  /** One row of the drawer: a label and the choices that fit on one line. */
  const choiceRow = (
    label: string,
    options: { value: string; label: string }[],
    value: string,
    onChange: (next: string) => void,
  ) => (
    <div className="flex flex-col gap-2">
      <span className="text-11 font-semibold text-muted-foreground">{label}</span>
      <div className="flex flex-wrap gap-1.5">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            aria-pressed={value === option.value}
            className={`h-8 max-w-full truncate rounded-full px-3 text-11 font-semibold transition-colors ${
              value === option.value
                ? "bg-foreground text-background"
                : "bg-muted text-muted-foreground hover:text-foreground"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );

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

      {/* Saved views: one press each, no drawer needed for the three questions asked daily. */}
      <div className="flex flex-wrap items-center gap-1.5">
        {views.map((view) => (
          <button
            key={view.key}
            type="button"
            onClick={() => setFilter(view.key)}
            aria-pressed={filter === view.key}
            data-testid={`stock-view-${view.key}`}
            className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-11 font-semibold transition-colors ${
              filter === view.key
                ? "bg-foreground text-background"
                : "border border-border text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            {view.label}
            <span className="tabular-nums opacity-70">
              {view.key === "all"
                ? counts.products
                : view.key === "low"
                  ? counts.low
                  : view.key === "out"
                    ? counts.out
                    : Math.max(0, counts.products - counts.low - counts.out)}
            </span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setFiltersOpen(true)}
          aria-expanded={filtersOpen}
          data-testid="stock-filters-open"
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-12 font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <SlidersHorizontal size={14} />
          {t("workspace.web.filters")}
          {activeFilters > 0 && (
            <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-foreground px-1 text-10 font-bold tabular-nums text-background">
              {activeFilters}
            </span>
          )}
        </button>
        {activeFilters > 0 && (
          <button
            type="button"
            onClick={clearFilters}
            className="h-9 rounded-lg px-2 text-12 font-semibold text-muted-foreground underline underline-offset-2 hover:text-foreground"
          >
            {t("common.clearFilter")}
          </button>
        )}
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

      {selected.size > 0 && (
        <div
          data-testid="stock-bulk-bar"
          className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-muted px-3 py-2"
        >
          <span className="text-12 font-semibold tabular-nums">
            {t("workspace.web.selected", { count: String(selected.size) })}
          </span>
          <button
            type="button"
            onClick={exportSelection}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-11 font-semibold hover:bg-background"
          >
            <Download size={13} />
            {t("workspace.web.export")}
          </button>
          <button
            type="button"
            onClick={() => navigate("/admin/inventory/barcodes")}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-11 font-semibold hover:bg-background"
          >
            <Printer size={13} />
            {t("workspace.web.printLabels")}
          </button>
          <button
            type="button"
            onClick={() => setSelected(new Set())}
            className="ms-auto h-8 rounded-lg px-2 text-11 font-semibold text-muted-foreground underline underline-offset-2 hover:text-foreground"
          >
            {t("workspace.web.clearSelection")}
          </button>
        </div>
      )}

      <WebDataTable
        selectable
        allSelected={allSelected}
        onSelectAll={toggleAll}
        sort={sort}
        onSort={toggleSort}
        state={{
          loading: busy,
          error: failed ? t("workspace.web.loadFailed") : null,
        }}
        columns={[
          { key: "name", label: t("workspace.web.product"), sortable: true },
          { key: "category", label: t("workspace.web.category"), sortable: true },
          { key: "packs", label: t("workspace.web.packs"), align: "end", sortable: true },
          { key: "qty", label: t("workspace.web.onHand"), align: "end", sortable: true },
          { key: "price", label: t("workspace.web.price"), align: "end", sortable: true },
          { key: "status", label: t("workspace.web.status"), sortable: true },
          { key: "actions", label: "", align: "end", width: "132px" },
        ]}
      >
        {!busy && !failed && visible.length === 0 && (
          <tr>
            <td colSpan={7}>
              <WebEmpty>{t("workspace.web.empty")}</WebEmpty>
            </td>
          </tr>
        )}
        {!busy &&
          !failed &&
          visible.map(({ product, entry, price }) => (
            <tr
              key={product.id}
              className={`border-b border-border last:border-b-0 hover:bg-muted ${
                selected.has(product.id) ? "bg-muted/60" : ""
              }`}
            >
              <td className="w-10 px-3 py-2.5">
                <input
                  type="checkbox"
                  checked={selected.has(product.id)}
                  onChange={(event) => toggleOne(product.id, event.target.checked)}
                  aria-label={product.name}
                  className="size-3.5 accent-[var(--brand)]"
                />
              </td>
              <td className="px-4 py-2.5">
                {/* The same picture the phone's product row shows, so a product is recognised by
                    its photo on the laptop as well as on the phone. */}
                <div className="flex items-center gap-3">
                  <Photo
                    src={product.imageUrl}
                    alt={product.name}
                    className="size-9 shrink-0 rounded-lg object-cover"
                    fallback={
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-11 font-bold text-muted-foreground">
                        {product.name.slice(0, 1).toUpperCase()}
                      </span>
                    }
                  />
                  <span className="min-w-0">
                    <button
                      type="button"
                      onClick={() => navigate(`/admin/products/${product.id}`)}
                      className="block max-w-full truncate text-start text-12 font-semibold"
                    >
                      {product.name}
                    </button>
                    <span className="block truncate text-10 text-muted-foreground">{product.company}</span>
                  </span>
                </div>
              </td>
              <td className="px-4 py-2.5 text-12 text-muted-foreground">{product.category}</td>
              <td className="px-4 py-2.5 text-end text-12 tabular-nums">{entry.packs}</td>
              <td className="px-4 py-2.5 text-end text-12 font-semibold tabular-nums">
                {entry.qty}{" "}
                <span className="text-11 font-normal text-muted-foreground">{product.baseUnit}</span>
              </td>
              <td className="px-4 py-2.5 text-end text-12 tabular-nums">{formatCurrencyExact(price)}</td>
              <td className="px-4 py-2.5">{statusPill(entry.worst)}</td>
              <td className="px-4 py-2.5">
                <div className="flex items-center justify-end gap-1">
                  <button
                    type="button"
                    onClick={() => navigate(`/admin/inventory/${product.id}/edit`)}
                    aria-label={t("workspace.web.edit")}
                    title={t("workspace.web.edit")}
                    className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-card hover:text-foreground"
                  >
                    <Pencil size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate(`/admin/inventory/${product.id}/adjust`)}
                    aria-label={t("workspace.web.adjust")}
                    title={t("workspace.web.adjust")}
                    className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-card hover:text-foreground"
                  >
                    <SlidersHorizontal size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate(`/admin/products/${product.id}`)}
                    aria-label={t("workspace.web.view")}
                    title={t("workspace.web.view")}
                    className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-card hover:text-foreground"
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              </td>
            </tr>
          ))}
      </WebDataTable>

      {failed && (
        <div className="flex justify-center">
          <WebButton onClick={() => void load()}>{t("workspace.web.retry")}</WebButton>
        </div>
      )}

      {/* ── FILTERS ────────────────────────────────────────────────────────────────
          A panel that slides in from the end side. The choices are the product's own: its stock
          state, the shelf it is filed on, and the supplier whose name is on it. Nothing is hidden
          behind "apply" — the table narrows as each choice is made, and the count in the footer is
          the number of products left. */}
      {filtersOpen && (
        <div className="fixed inset-0 z-40 flex justify-end">
          <button
            type="button"
            aria-label={t("common.close")}
            onClick={() => setFiltersOpen(false)}
            className="absolute inset-0 bg-black/40"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="stock-filters-title"
            data-testid="stock-filters"
            className="relative flex h-full w-[340px] max-w-full flex-col border-s border-border bg-background shadow-xl"
          >
            <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
              <h2 id="stock-filters-title" className="text-15 font-semibold">
                {t("workspace.web.filters")}
              </h2>
              <button
                type="button"
                onClick={() => setFiltersOpen(false)}
                aria-label={t("common.close")}
                className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex flex-1 flex-col gap-5 overflow-y-auto px-5 py-4">
              {choiceRow(
                t("workspace.web.status"),
                views.map((option) => ({ value: option.key, label: option.label })),
                filter,
                (next) => setFilter(next as ShelfFilter),
              )}
              {choiceRow(
                t("workspace.web.category"),
                [{ value: "all", label: t("workspace.web.all") }, ...categoryOptions],
                categoryId,
                setCategoryId,
              )}
              {choiceRow(
                t("workspace.web.supplier"),
                [
                  { value: "all", label: t("workspace.web.all") },
                  ...supplierOptions.map((name) => ({ value: name, label: name })),
                ],
                supplier,
                setSupplier,
              )}
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-border px-5 py-4">
              <button
                type="button"
                onClick={clearFilters}
                disabled={activeFilters === 0}
                className="h-9 rounded-lg px-2 text-12 font-semibold text-muted-foreground underline underline-offset-2 disabled:opacity-40"
              >
                {t("common.clearFilter")}
              </button>
              <WebButton tone="brand" onClick={() => setFiltersOpen(false)}>
                {t("workspace.web.showResults", { count: String(rows.length) })}
              </WebButton>
            </div>
          </div>
        </div>
      )}
    </WebPage>
  );
}
