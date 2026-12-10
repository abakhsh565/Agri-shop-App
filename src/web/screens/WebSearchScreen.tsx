import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ChevronRight, Search } from "lucide-react";
import { useT, type I18nKey } from "@/lib/i18n";
import { hasPermission } from "@/lib/tenantContext";
import { APP_DESTINATIONS, destinationKeywords } from "@/lib/appSearchIndex";
import { matchesSearch } from "@/lib/searchText";
import { searchDocuments, type GlobalHit } from "@/lib/globalSearch";
import { useProductsStore } from "@/stores/productsStore";
import { useCustomersStore } from "@/stores/customersStore";
import { useSalesStore } from "@/stores/salesStore";
import { formatCurrency } from "@/lib/formatters";
import { WebEmpty, WebPage } from "@/web/ui";

type Kind = "all" | "product" | "customer" | "sale" | "screen" | "document";

interface Row {
  key: string;
  title: string;
  subtitle: string;
  badge?: string;
  to: string;
  kind: Exclude<Kind, "all">;
}

/**
 * The full search page.
 *
 * The header's field answers the first few matches while typing; this page is the one that
 * answers everything, grouped by what the matches are, so a word can be looked at as products,
 * people, sales, screens or bills instead of one undifferentiated list.
 */
export default function WebSearchScreen() {
  const t = useT();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const initial = params.get("q") ?? "";

  const [query, setQuery] = useState(initial);
  const [kind, setKind] = useState<Kind>("all");
  const [docs, setDocs] = useState<GlobalHit[]>([]);

  const products = useProductsStore((s) => s.products);
  const customers = useCustomersStore((s) => s.customers);
  const sales = useSalesStore((s) => s.sales);

  useEffect(() => {
    setQuery(initial);
  }, [initial]);

  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) {
      setDocs((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      void searchDocuments(term, { base: "/admin", isAdmin: true, t })
        .then((hits) => {
          if (live) setDocs(hits);
        })
        .catch(() => {
          if (live) setDocs([]);
        });
    }, 220);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, t]);

  const rows = useMemo<Row[]>(() => {
    const term = query.trim();
    if (term.length < 2) return [];

    const screens: Row[] = APP_DESTINATIONS.filter((entry) => {
      if (entry.employeeOnly) return false;
      if (entry.permission && !hasPermission(entry.permission)) return false;
      return matchesSearch(term, destinationKeywords(entry));
    }).map((entry) => ({
      key: `screen:${entry.id}`,
      title: entry.en,
      subtitle: entry.path,
      to: `/admin${entry.path}`,
      kind: "screen",
    }));

    const productRows: Row[] = products
      .filter((product) => matchesSearch(term, [product.name, product.company]))
      .slice(0, 12)
      .map((product) => ({
        key: `product:${product.id}`,
        title: product.name,
        subtitle: `${product.company || "—"} · ${product.variants.length} ${t("products.variants")}`,
        badge: `${product.stockQty} ${t("common.units")}`,
        to: `/admin/products/${product.id}`,
        kind: "product",
      }));

    const customerRows: Row[] = customers
      .filter((customer) => matchesSearch(term, [customer.name, customer.phone]))
      .slice(0, 12)
      .map((customer) => ({
        key: `customer:${customer.id}`,
        title: customer.name,
        subtitle: customer.phone,
        badge:
          customer.outstandingBalance > 0 ? formatCurrency(customer.outstandingBalance) : undefined,
        to: `/admin/customers/${customer.id}`,
        kind: "customer",
      }));

    const saleRows: Row[] = sales
      .filter((sale) => matchesSearch(term, [sale.customerName, sale.saleNumber, sale.employeeName]))
      .slice(0, 12)
      .map((sale) => ({
        key: `sale:${sale.id}`,
        title: `${sale.customerName} · ${sale.saleNumber}`,
        subtitle: sale.employeeName,
        badge: formatCurrency(sale.totalAmount),
        to: `/admin/sales/${sale.id}`,
        kind: "sale",
      }));

    const docRows: Row[] = docs.map((hit) => ({
      key: `doc:${hit.id}`,
      title: hit.title,
      subtitle: hit.subtitle,
      badge: hit.badge,
      to: hit.path,
      kind: "document",
    }));

    return [...screens, ...productRows, ...customerRows, ...saleRows, ...docRows];
  }, [query, products, customers, sales, docs, t]);

  const visible = kind === "all" ? rows : rows.filter((row) => row.kind === kind);

  const filters: { key: Kind; label: I18nKey }[] = [
    { key: "all", label: "workspace.web.all" },
    { key: "product", label: "search.products" },
    { key: "customer", label: "search.customers" },
    { key: "sale", label: "search.sales" },
    { key: "screen", label: "search.modules" },
    { key: "document", label: "workspace.search.documents" },
  ];

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setParams(query.trim() ? { q: query.trim() } : {});
  }

  return (
    <WebPage title={t("workspace.search.title")} subtitle={t("workspace.search.results", { count: String(visible.length) })}>
      <form onSubmit={submit} className="relative w-full max-w-2xl">
        <Search size={15} className="pointer-events-none absolute inset-y-0 start-3 my-auto text-muted-foreground" />
        <input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("workspace.search.placeholder")}
          aria-label={t("workspace.search.placeholder")}
          className="h-11 w-full rounded-2xl border border-border bg-card ps-9 pe-3 text-13 outline-none focus:border-[var(--brand)]"
        />
      </form>

      <div className="flex flex-wrap gap-2">
        {filters.map((filter) => (
          <button
            key={filter.key}
            type="button"
            onClick={() => setKind(filter.key)}
            aria-pressed={kind === filter.key}
            className={`h-8 rounded-full px-3 text-11 font-semibold transition-colors ${
              kind === filter.key
                ? "bg-foreground text-background"
                : "bg-muted text-muted-foreground hover:text-foreground"
            }`}
          >
            {t(filter.label)}
          </button>
        ))}
      </div>

      <div className="divide-y divide-border rounded-2xl border border-border bg-card">
        {visible.length === 0 && (
          <WebEmpty>
            {query.trim().length < 2
              ? t("workspace.search.typeMore")
              : t("workspace.searchNoResults", { query: query.trim() })}
          </WebEmpty>
        )}
        {visible.map((row) => (
          <button
            key={row.key}
            type="button"
            onClick={() => navigate(row.to)}
            className="flex w-full items-center gap-3 px-4 py-2.5 text-start hover:bg-muted"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-13 font-medium">{row.title}</span>
              <span className="block truncate text-10 text-muted-foreground">{row.subtitle}</span>
            </span>
            {row.badge && (
              <span className="shrink-0 text-11 font-semibold tabular-nums text-muted-foreground">
                {row.badge}
              </span>
            )}
            <ChevronRight size={15} className="shrink-0 text-muted-foreground" />
          </button>
        ))}
      </div>
    </WebPage>
  );
}
