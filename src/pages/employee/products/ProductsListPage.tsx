import { useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import Photo from "@/components/ui/Photo";
import PullToRefresh from "@/components/ui/PullToRefresh";
import { useProductsStore } from "@/stores/productsStore";
import {
  formatSmartDateTime,
  getStockStatus,
  getStockStatusLabel,
  getStockStatusColor,
} from "@/lib/formatters";
import type { Product } from "@/types";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { hasPermission } from "@/lib/tenantContext";
import { ChevronRight, Layers, Plus, Package, Pencil, Sprout } from "lucide-react";
import { CategoryChip } from "@/components/ui/Badge";
import SearchBar from "@/components/ui/SearchBar";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import { SkeletonList } from "@/components/ui/Skeleton";
import type { ProductCategory } from "@/types";
import { useShopStore } from "@/stores/shopStore";
import { useCatalogueStore } from "@/stores/catalogueStore";
import { categoryDisplayName, orderedCategories } from "@/lib/catalogue";
import { draftMissingFields, loadProductDrafts, type DraftMissingField } from "@/lib/productDraft";
import { type I18nKey } from "@/lib/i18n";

// One row per category a product can actually be filed under. "Spray" is kept as an alias of
// pesticide so a row stored under the old name still labels and filters correctly (0162).
const CATEGORY_KEYS: Record<string, I18nKey> = {
  all: "products.all",
  pesticide: "category.pesticide",
  spray: "category.pesticide",
  seed: "category.seed",
  fertilizer: "category.fertilizer",
};

const CATEGORY_DOT: Record<string, string> = {
  pesticide: "#3b82f6", spray: "#3b82f6", seed: "#84cc16", fertilizer: "#f59e0b", other: "#8b5cf6",
};

/** The four things a draft can be waiting on, said in the shop's own words. */
const DRAFT_FIELD_KEYS: Record<DraftMissingField, I18nKey> = {
  name: "draft.field.name",
  supplier: "draft.field.supplier",
  size: "draft.field.size",
  price: "draft.field.price",
};

/**
 * Products, as the reference draws it: search, the category chips, then one row per product —
 * its tile, its name, what kind of thing it is, how many packs it comes in, and whether it can
 * be sold. The floating Add product button is the one action, shown only to an account the
 * owner has granted `products.create`.
 *
 * DRAFTS ARE A CHIP, NOT A SECOND LIST. They still sit above the shelf when "All" is picked,
 * because unfinished work is the thing that gets forgotten and finished stock is not; the
 * "Draft" chip opens them on their own when the job is to finish one. A draft is not a product,
 * so it never appears in a category filter.
 *
 * A SEARCH STARTED ON PRODUCTS & INVENTORY lands here as `?q=`, where searching the shelf
 * actually happens — one search field, one implementation.
 */
/**
 * `all`, one of the shop's own shelves, or the drafts. It used to be the three kinds the app shipped
 * with (pesticide / seed / fertilizer), which a shop that renamed or added its own shelves never
 * matched: the chip row was the product's hardcoded model arguing with the catalogue the owner
 * had actually built.
 */
type Filter = string;

export default function ProductsListPage() {
  const navigate = useNavigate();
  const base = useShellBase();
  const t = useT();

  const products = useProductsStore((s) => s.products);
  const ready = useProductsStore((s) => s.ready);
  // The shop's own shelves (0259): a product filed on "Insect powder" says so on the shelf
  // list, not only on its own page.
  const categories = useCatalogueStore((s) => s.categories);
  // Half-finished products, read from this device and only for the branch being looked at —
  // a draft is not a product, so it cannot arrive from the products store with the rest.
  const activeShopId = useShopStore((s) => s.activeShopId);
  const drafts = loadProductDrafts(activeShopId);
  const { search: addressQuery } = useLocation();
  const [search, setSearch] = useState(() => new URLSearchParams(addressQuery).get("q") ?? "");
  const [filter, setFilter] = useState<Filter>("all");

  /**
   * The chips are the shelves this shop has, in the shop's own order.
   *
   * A product filed under a sub-shelf belongs to its root's chip, so a shop that files "Insect
   * powder" under "Pesticide" sees every pesticide on one chip instead of a chip per child. A
   * product filed before shelves existed still carries the old kind, and finds the chip whose
   * root declares it — so no row is unreachable by any chip. Drafts are offered only when there
   * is unfinished work, because an empty chip is a control that can do nothing.
   */
  const shelfChips = useMemo(() => {
    const chips: { key: Filter; label: string }[] = [{ key: "all", label: t("products.all") }];
    for (const { category: root } of orderedCategories(categories)) {
      if (root.parentId) continue;
      chips.push({ key: root.id, label: categoryDisplayName(root, t) });
    }
    if (drafts.length > 0) chips.push({ key: "draft", label: t("draft.chip") });
    return chips;
  }, [categories, drafts.length, t]);

  const term = search.trim().toLowerCase();
  /** The row prints the shelf's name, so searching it has to find the row (0259). */
  const shelfName = (categoryId?: string) => {
    const shelf = categoryId ? categories.find((c) => c.id === categoryId) : undefined;
    return shelf ? categoryDisplayName(shelf, t) : "";
  };
  const matchesSearch = (name: string, company: string, categoryId?: string) =>
    !term ||
    name.toLowerCase().includes(term) ||
    company.toLowerCase().includes(term) ||
    shelfName(categoryId).toLowerCase().includes(term);

  const filtered = products.filter((p) => {
    // The Draft chip is not a shelf: it hides the shelf and shows the local drafts below.
    if (filter === "draft") return false;
    if (!matchesSearch(p.name, p.company, p.categoryId)) return false;
    if (filter === "all") return true;
    const shelf = p.categoryId ? categories.find((c) => c.id === p.categoryId) : undefined;
    const rootId = shelf ? shelf.parentId ?? shelf.id : null;
    if (rootId === filter) return true;
    // Filed before shelves existed: the row still carries the old kind, and the chip's root names it.
    const chipRoot = categories.find((c) => c.id === filter);
    return !shelf && chipRoot?.legacyCategory === p.category;
  });

  const visibleDrafts = drafts.filter((d) => matchesSearch(d.name, ""));

  function productStatus(p: Product) {
    const statuses = p.variants.map((v) => getStockStatus(v.stockQty, v.lowStockThreshold));
    if (statuses.every((s) => s === "out_of_stock")) return "out_of_stock" as const;
    if (statuses.some((s) => s === "low_stock"))     return "low_stock" as const;
    return "in_stock" as const;
  }

  async function handleRefresh() {
    await useProductsStore.getState().load();
  }

  const draftCard = visibleDrafts.length > 0 && (
    <ListCard>
      {visibleDrafts.map((d) => {
        const missing = draftMissingFields(d);
        return (
          <ListRow
            key={d.id}
            testId={`draft-row-${d.id}`}
            onClick={() => navigate(`${base}/inventory/new?draft=${d.id}`)}
            tile={
              <div
                className="size-10 rounded-[var(--radius-tile)] shrink-0 flex items-center justify-center"
                style={{ background: "var(--surface-2)" }}
              >
                <Pencil size={16} style={{ color: "var(--text-secondary)" }} />
              </div>
            }
            title={d.name.trim() || t("draft.untitled")}
            meta={formatSmartDateTime(d.updatedAt, undefined, t)}
            /* What is still missing gets its own line rather than riding along after the
               time: on one line it was ellipsized to "Still missing: sup…", which is
               exactly the part that tells the owner where to pick up. This line wraps. */
            description={
              missing.length > 0
                ? t("draft.missing", {
                    fields: missing.map((f) => t(DRAFT_FIELD_KEYS[f])).join(", "),
                  })
                : t("draft.ready")
            }
            trailing={
              <div className="flex items-center gap-2 shrink-0">
                <span
                  className="text-10 font-bold px-2 py-0.5 rounded-full whitespace-nowrap"
                  style={{ background: "var(--warning-bg)", color: "var(--warning)" }}
                >
                  {t("draft.chip")}
                </span>
                <ChevronRight size={18} style={{ color: "var(--text-secondary)" }} />
              </div>
            }
          />
        );
      })}
    </ListCard>
  );

  return (
    <PullToRefresh onRefresh={handleRefresh}>
      <div
        className="flex flex-col w-full min-h-full"
        style={{ background: "var(--background)" }}
      >
        <StatusBar />
        {/* Products & Inventory is this screen's parent on the owner's side; an employee's own
            dashboard is theirs, because the section hub belongs to the admin shell. */}
        <NavHeader
          title={t("products.title")}
          backTo={base === "/admin" ? `${base}/settings/hub/inventory` : `${base}/dashboard`}
          right={
            // A labelled action, not a bare glyph: an icon-only Layers button read as another
            // filter. "Categories" says exactly where it goes (owner, 2026-12-06).
            <button
              type="button"
              onClick={() => navigate(`${base}/inventory/catalogue`)}
              aria-label={t("catalogue.manage")}
              data-testid="products-manage-catalogue"
              className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-12 font-semibold active:opacity-70"
              style={{ background: "var(--surface-2)", color: "var(--text-primary)" }}
            >
              <Layers size={15} />
              {t("catalogue.categories")}
            </button>
          }
        />
        <div className="px-4 pb-3">
          <SearchBar
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onClear={() => setSearch("")}
            placeholder={t("products.search")}
          />
        </div>

        {/* Adding sits directly under the search, where the reader is already looking, instead of
            floating over the list where it covered the last rows and moved with the scroll. Two
            labelled controls, not one labelled and one glyph: a bare icon for creating a shelf
            read as "filters". */}
        {/* One action on this screen: adding a product. Creating a shelf belongs to the catalogue,
            which the header button opens — two equally weighted buttons here made "add a shelf"
            look like the same kind of everyday job as "add a product", and it is not. */}
        {hasPermission("products.create") && (
          <div className="px-4 pb-3">
            <button
              onClick={() => navigate(`${base}/inventory/new`)}
              data-testid="products-add-button"
              className="w-full h-11 rounded-full flex items-center justify-center gap-2 text-13 font-bold active:scale-[0.98] transition-transform"
              style={{ background: "var(--cta)", color: "var(--cta-fg)" }}
            >
              <Plus size={17} strokeWidth={2.5} /> {t("products.addButton")}
            </button>
          </div>
        )}

        {/* One chip per way of looking at the shelf: the three categories it files products
            under, plus the unfinished work that is not on it yet. */}
        <div className="flex gap-2 px-4 pb-3 overflow-x-auto">
          {shelfChips.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              aria-pressed={filter === key}
              className="shrink-0 h-9 px-4 rounded-full text-12 font-semibold transition-colors active:opacity-70"
              style={{
                background: filter === key ? "var(--brand)" : "var(--surface-2)",
                color: filter === key ? "#0a0a0a" : "var(--text-secondary)",
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {/* On "All", drafts sit above the shelf: unfinished work is what gets forgotten. */}
        {filter === "all" && visibleDrafts.length > 0 && (
          <div className="px-4 pb-3">
            <p className="ds-section-label mb-2 px-1">{t("draft.section")}</p>
            {draftCard}
          </div>
        )}

        {filter === "draft" ? (
          visibleDrafts.length > 0 ? (
            <div className="px-4 pb-8">{draftCard}</div>
          ) : (
            <div className="flex flex-col items-center px-6 py-16 gap-2">
              <Pencil size={26} style={{ color: "var(--text-tertiary)" }} />
              <p className="text-13 text-center" style={{ color: "var(--text-secondary)" }}>
                {t("draft.none")}
              </p>
            </div>
          )
        ) : !ready ? (
          <SkeletonList rows={5} tile />
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center px-6 py-16 gap-2">
            <Package size={28} style={{ color: "var(--text-tertiary)" }} />
            <p className="text-13 text-center" style={{ color: "var(--text-secondary)" }}>
              {term ? t("products.noResults") : t("admin.noProducts")}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-2.5 px-4 pb-8">
            {filtered.map((p) => {
              const status = productStatus(p);
              const totalVariants = p.variants.length;
              const dotColor = CATEGORY_DOT[p.category] ?? "#888";
              const shelf = p.categoryId ? categories.find((c) => c.id === p.categoryId) : undefined;
              const isSeed = p.category === "seed" || shelf?.legacyCategory === "seed";
              const categoryLabel = shelf
                ? categoryDisplayName(shelf, t)
                : t(CATEGORY_KEYS[p.category] ?? "products.all");
              // The shelf chip may already say "Seeds". A second identical word is noise, so
              // the Sprout chip only appears when it adds a fact the category chip did not.
              const normalizedLabel = categoryLabel.toLowerCase();
              const seedWord = t("category.seed").toLowerCase();
              const seedNamedByCategory =
                normalizedLabel.includes(seedWord) || seedWord.includes(normalizedLabel);
              return (
                <ListCard key={p.id}>
                  <ListRow
                    testId={`product-row-${p.id}`}
                    onClick={() => navigate(`${base}/products/${p.id}`)}
                    tile={
                      <Photo
                        src={p.imageUrl}
                        alt={p.name}
                        className="size-16 rounded-[var(--radius-tile)] object-cover shrink-0"
                        fallback={
                          <div
                            className="size-16 rounded-[var(--radius-tile)] shrink-0 flex items-center justify-center text-15 font-bold"
                            style={{ background: "var(--surface-2)", color: dotColor }}
                          >
                            {p.name.charAt(0)}
                          </div>
                        }
                      />
                    }
                    trailing={<ChevronRight size={18} style={{ color: "var(--text-secondary)" }} className="shrink-0" />}
                  >
                    {/* The card leads with what the pack is, then the supplier a shopkeeper
                        recognises it by. The running facts sit together on the last line,
                        with stock at the end where the eye lands after the name. */}
                    <div className="flex flex-col gap-0.5">
                      <p className="text-15 font-bold leading-snug" style={{ color: "var(--text-primary)" }}>
                        {p.name}
                      </p>
                      <p className="truncate text-12" style={{ color: "var(--text-secondary)" }}>
                        {p.company}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <CategoryChip label={categoryLabel} />
                        {/* The same `marketplaceListed` switch the edit form owns: plain green
                            text, not a chip, so it reads as a state rather than another category. */}
                        {p.marketplaceListed && (
                          <span
                            className="text-10 font-semibold whitespace-nowrap"
                            style={{ color: "var(--brand-dark)" }}
                            data-testid={`product-live-${p.id}`}
                          >
                            {t("products.live")}
                          </span>
                        )}
                        {isSeed && !seedNamedByCategory && (
                          <span
                            className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-10 font-semibold"
                            style={{ background: "var(--surface-2)", color: "var(--text-secondary)" }}
                          >
                            <Sprout size={9} />
                            {t("category.seed")}
                          </span>
                        )}
                        <span className="text-10" style={{ color: "var(--text-secondary)" }}>
                          {totalVariants} {totalVariants > 1 ? t("products.variants") : t("products.variant")}
                        </span>
                        <span
                          className="ms-auto text-10 font-semibold"
                          style={{ color: getStockStatusColor(status) }}
                        >
                          {getStockStatusLabel(status, t)}
                        </span>
                      </div>
                    </div>
                  </ListRow>
                </ListCard>
              );
            })}
          </div>
        )}
      </div>

    </PullToRefresh>
  );
}
