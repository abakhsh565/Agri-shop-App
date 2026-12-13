import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronRight, Plus, Search } from "lucide-react";
import { useT } from "@/lib/i18n";
import { formatCurrency, formatDate } from "@/lib/formatters";
import { listInvoices, type Invoice } from "@/lib/invoices";
import { WebButton, WebEmpty, WebPage, WebPill, WebStat, WebTable } from "@/web/ui";

type Filter = "all" | "unpaid" | "paid";

/**
 * The invoice book, as a web table.
 *
 * The phone draws these as cards because a card is all a thumb-wide screen can carry; a laptop
 * reads a bill book as columns — number, party, issued, due, total, balance, state — so that is
 * what this is. The rows come from the same `listInvoices` read the phone list uses, and every
 * row opens the one invoice screen both shells share.
 */
export default function WebInvoicesScreen() {
  const t = useT();
  const navigate = useNavigate();

  const [invoices, setInvoices] = useState<Invoice[] | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");

  useEffect(() => {
    let live = true;
    listInvoices()
      .then((rows) => {
        if (live) setInvoices(rows);
      })
      .catch(() => {
        if (live) setInvoices([]);
      });
    return () => {
      live = false;
    };
  }, []);

  const rows = useMemo(() => {
    const term = query.trim().toLowerCase();
    return [...(invoices ?? [])]
      .filter((invoice) => {
        const due = Math.max(invoice.total - invoice.amount_paid, 0);
        if (filter === "unpaid" && due <= 0) return false;
        if (filter === "paid" && due > 0) return false;
        if (!term) return true;
        return (
          invoice.invoice_number.toLowerCase().includes(term) ||
          invoice.customer_name.toLowerCase().includes(term) ||
          (invoice.customer_phone ?? "").toLowerCase().includes(term)
        );
      })
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  }, [invoices, filter, query]);

  const totals = useMemo(() => {
    let billed = 0;
    let collected = 0;
    let due = 0;
    for (const invoice of invoices ?? []) {
      billed += invoice.total;
      collected += invoice.amount_paid;
      due += Math.max(invoice.total - invoice.amount_paid, 0);
    }
    return { billed, collected, due };
  }, [invoices]);

  const filters: { key: Filter; label: string }[] = [
    { key: "all", label: t("workspace.web.all") },
    { key: "unpaid", label: t("workspace.invoices.unpaid") },
    { key: "paid", label: t("workspace.web.paidFull") },
  ];

  return (
    <WebPage
      title={t("workspace.item.invoices")}
      subtitle={t("workspace.invoices.subtitle", { count: String(rows.length) })}
      actions={
        <WebButton tone="brand" onClick={() => navigate("/admin/invoices/new")}>
          <Plus size={15} />
          {t("workspace.invoices.new")}
        </WebButton>
      }
    >
      <div className="grid grid-cols-3 gap-4">
        <WebStat label={t("workspace.web.billed")} value={formatCurrency(totals.billed)} />
        <WebStat label={t("workspace.web.collected")} value={formatCurrency(totals.collected)} />
        <WebStat label={t("workspace.web.balance")} value={formatCurrency(totals.due)} />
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
            placeholder={t("workspace.invoices.search")}
            aria-label={t("workspace.invoices.search")}
            className="h-9 w-full rounded-lg border border-border bg-card ps-9 pe-3 text-12 outline-none focus:border-[var(--brand)]"
          />
        </label>
      </div>

      <WebTable
        head={[
          t("workspace.web.bill"),
          t("workspace.web.customer"),
          t("workspace.invoices.issued"),
          t("workspace.invoices.due"),
          t("workspace.web.total"),
          t("workspace.web.balance"),
          t("workspace.web.status"),
          "",
        ]}
      >
        {rows.length === 0 && (
          <tr>
            <td colSpan={8}>
              <WebEmpty>
                {invoices === null ? t("common.loading") : t("workspace.web.empty")}
              </WebEmpty>
            </td>
          </tr>
        )}
        {rows.slice(0, 200).map((invoice) => {
          const due = Math.max(invoice.total - invoice.amount_paid, 0);
          return (
            <tr key={invoice.id} className="border-b border-border last:border-b-0 hover:bg-muted">
              <td className="px-4 py-2.5 text-12 font-semibold tabular-nums">
                {invoice.invoice_number}
              </td>
              <td className="px-4 py-2.5 text-12">
                <span className="block truncate">{invoice.customer_name}</span>
                <span className="block truncate text-10 text-muted-foreground">
                  {invoice.customer_phone ?? ""}
                </span>
              </td>
              <td className="px-4 py-2.5 text-11 text-muted-foreground">
                {invoice.issued_on ? formatDate(invoice.issued_on) : "—"}
              </td>
              <td className="px-4 py-2.5 text-11 text-muted-foreground">
                {invoice.due_date ? formatDate(invoice.due_date) : "—"}
              </td>
              <td className="px-4 py-2.5 text-12 tabular-nums">{formatCurrency(invoice.total)}</td>
              <td className="px-4 py-2.5 text-12 font-semibold tabular-nums">
                {formatCurrency(due)}
              </td>
              <td className="px-4 py-2.5">
                {due > 0 ? (
                  <WebPill tone="warning">{t("workspace.invoices.unpaid")}</WebPill>
                ) : (
                  <WebPill tone="brand">{t("workspace.web.paidFull")}</WebPill>
                )}
              </td>
              <td className="px-4 py-2.5 text-end">
                <button
                  type="button"
                  onClick={() => navigate(`/admin/invoices/${invoice.id}`)}
                  aria-label={t("workspace.web.view")}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <ChevronRight size={16} />
                </button>
              </td>
            </tr>
          );
        })}
      </WebTable>
    </WebPage>
  );
}
