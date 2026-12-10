import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronRight, Plus, Search } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useSalesStore } from "@/stores/salesStore";
import { useCustomersStore } from "@/stores/customersStore";
import { customerNamesById, saleCustomerName } from "@/lib/saleCustomerName";
import { formatCurrency, formatSmartDateTime } from "@/lib/formatters";
import { WebButton, WebEmpty, WebPage, WebPill, WebStat, WebTable } from "@/web/ui";

type Range = "all" | "today" | "week" | "month";

const RANGE_DAYS: Record<Exclude<Range, "all">, number> = {
  today: 1,
  week: 7,
  month: 30,
};

/**
 * Sales, as a web screen.
 *
 * The same sales the phone list reads — same store, same customer-name resolution, same money
 * formatters — laid out as the bill book an owner reads on a laptop: filters and a search across
 * the top, three figures for the period, then one line per bill. Opening a bill lands on the
 * one sale record both shells share, so the web never has a second, thinner copy of it.
 */
export default function WebSalesScreen() {
  const t = useT();
  const navigate = useNavigate();

  const sales = useSalesStore((s) => s.sales);
  const ready = useSalesStore((s) => s.ready);
  const load = useSalesStore((s) => s.load);
  const customers = useCustomersStore((s) => s.customers);

  const [range, setRange] = useState<Range>("all");
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!ready) void load();
  }, [ready, load]);

  const namesById = useMemo(() => customerNamesById(customers), [customers]);

  const rows = useMemo(() => {
    const term = query.trim().toLowerCase();
    const cutoff =
      range === "all" ? 0 : Date.now() - RANGE_DAYS[range] * 86_400_000;
    return sales
      .filter((sale) => {
        if (cutoff && Date.parse(sale.createdAt) < cutoff) return false;
        if (!term) return true;
        const name = saleCustomerName(sale, namesById);
        return (
          name.toLowerCase().includes(term) ||
          sale.saleNumber.toLowerCase().includes(term) ||
          sale.customerPhone?.toLowerCase().includes(term) === true
        );
      })
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }, [sales, namesById, query, range]);

  const totals = useMemo(() => {
    let billed = 0;
    let collected = 0;
    let open = 0;
    for (const sale of rows) {
      if (sale.isVoided) continue;
      billed += sale.totalAmount;
      collected += sale.amountPaid;
      open += Math.max(0, sale.outstandingBalance);
    }
    return { billed, collected, open };
  }, [rows]);

  const ranges: { key: Range; label: string }[] = [
    { key: "all", label: t("workspace.web.all") },
    { key: "today", label: t("workspace.kpi.today") },
    { key: "week", label: t("workspace.kpi.week") },
    { key: "month", label: t("workspace.web.month") },
  ];

  return (
    <WebPage
      title={t("workspace.item.allSales")}
      subtitle={t("workspace.web.salesSubtitle", { count: String(rows.length) })}
      actions={
        <WebButton tone="brand" onClick={() => navigate("/admin/sale")}>
          <Plus size={15} />
          {t("workspace.item.newSale")}
        </WebButton>
      }
    >
      <div className="grid grid-cols-3 gap-3">
        <WebStat label={t("workspace.web.billed")} value={formatCurrency(totals.billed)} />
        <WebStat label={t("workspace.web.collected")} value={formatCurrency(totals.collected)} />
        <WebStat
          label={t("workspace.web.onCredit")}
          value={formatCurrency(totals.open)}
          onClick={() => navigate("/admin/customers/outstanding")}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {ranges.map((option) => (
          <button
            key={option.key}
            type="button"
            onClick={() => setRange(option.key)}
            aria-pressed={range === option.key}
            className={`h-9 shrink-0 rounded-full px-4 text-12 font-semibold transition-colors ${
              range === option.key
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
            placeholder={t("workspace.web.searchSales")}
            aria-label={t("workspace.web.searchSales")}
            className="h-9 w-full rounded-lg border border-border bg-card ps-9 pe-3 text-12 outline-none focus:border-[var(--brand)]"
          />
        </label>
      </div>

      <WebTable
        head={[
          t("workspace.web.bill"),
          t("workspace.web.customer"),
          t("workspace.web.when"),
          t("workspace.web.total"),
          t("workspace.web.paid"),
          t("workspace.web.balance"),
          t("workspace.web.status"),
          "",
        ]}
      >
        {rows.length === 0 && (
          <tr>
            <td colSpan={8}>
              <WebEmpty>{t("workspace.web.empty")}</WebEmpty>
            </td>
          </tr>
        )}
        {rows.slice(0, 200).map((sale) => {
          const name = saleCustomerName(sale, namesById);
          return (
            <tr
              key={sale.id}
              className="border-b border-border last:border-b-0 hover:bg-muted"
            >
              <td className="px-4 py-2.5 text-12 font-semibold tabular-nums">
                {sale.saleNumber}
              </td>
              <td className="px-4 py-2.5 text-12">
                <span className="block truncate">{name}</span>
                <span className="block truncate text-10 text-muted-foreground">
                  {sale.employeeName}
                </span>
              </td>
              <td className="px-4 py-2.5 text-11 text-muted-foreground">
                {formatSmartDateTime(sale.createdAt, new Date(), t)}
              </td>
              <td className="px-4 py-2.5 text-12 tabular-nums">
                {formatCurrency(sale.totalAmount)}
              </td>
              <td className="px-4 py-2.5 text-12 tabular-nums text-muted-foreground">
                {formatCurrency(sale.amountPaid)}
              </td>
              <td className="px-4 py-2.5 text-12 font-semibold tabular-nums">
                {formatCurrency(sale.outstandingBalance)}
              </td>
              <td className="px-4 py-2.5">
                {sale.isVoided ? (
                  <WebPill tone="error">{t("workspace.web.voided")}</WebPill>
                ) : sale.outstandingBalance > 0 ? (
                  <WebPill tone="warning">{t("workspace.web.onCredit")}</WebPill>
                ) : (
                  <WebPill tone="brand">{t("workspace.web.paidFull")}</WebPill>
                )}
              </td>
              <td className="px-4 py-2.5 text-end">
                <button
                  type="button"
                  onClick={() => navigate(`/admin/sales/${sale.id}`)}
                  aria-label={t("workspace.web.view")}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <ChevronRight size={16} className="rtl:rotate-180" />
                </button>
              </td>
            </tr>
          );
        })}
      </WebTable>
    </WebPage>
  );
}
