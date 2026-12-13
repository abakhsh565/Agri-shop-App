import { useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useT } from "@/lib/i18n";
import { formatCurrency } from "@/lib/formatters";
import { useBusinessRankings, useTransactions } from "@/lib/branchReports";
import DateRangeSheet from "@/components/ui/DateRangeSheet";
import { displayDate } from "@/components/ui/DateField";
import { pkToday } from "@/lib/pkDate";
import { WebButton, WebEmpty, WebPage, WebStat, WebTable } from "@/web/ui";

type Period = "today" | "week" | "month" | "all";

function isoDay(offsetDays = 0): string {
  const day = new Date();
  day.setDate(day.getDate() - offsetDays);
  const month = String(day.getMonth() + 1).padStart(2, "0");
  const date = String(day.getDate()).padStart(2, "0");
  return `${day.getFullYear()}-${month}-${date}`;
}

function startOf(period: Period): string {
  if (period === "today") return isoDay();
  if (period === "week") return isoDay(6);
  if (period === "month") return isoDay(29);
  // The first period with no start: the read still needs one, and no bill predates it.
  return "2000-01-01";
}

/**
 * The sales report: four figures and the two rankings that explain them.
 *
 * ONE SOURCE FOR THE WHOLE SCREEN. Both halves are database reads over every branch the account
 * may see (`get_transactions` and `get_business_rankings`, the same branch rule as the dashboard).
 * The screen used to sum the session's own branch feed, so a session standing in an empty branch
 * read Rs. 0 under a dashboard that read the business, and its "top products" explained a smaller
 * business than the totals above them. A store is not used here at all: a report that reads one
 * branch must not look like a report of the shop.
 *
 * A failed read is said out loud. `null` means "still reading", so an empty table under a failure
 * cannot be mistaken for a quiet month.
 */
export default function WebReportsScreen() {
  const t = useT();
  const navigate = useNavigate();
  const location = useLocation();

  const [period, setPeriod] = useState<Period>("month");
  /*
   * A dashboard tile arrives with its own window (`?from=&to=`), so the report opens on the
   * period the figure describes. A preset button clears it: the reader is then choosing a
   * period, not inheriting one silently.
   */
  const initialRange = (() => {
    const params = new URLSearchParams(location.search);
    const from = params.get("from") ?? "";
    const to = params.get("to") ?? "";
    const valid = /^\d{4}-\d{2}-\d{2}$/;
    return valid.test(from) && valid.test(to) && to >= from ? { from, to } : null;
  })();
  const [customRange, setCustomRange] = useState(initialRange);
  /** The one calendar every web date filter opens. */
  const [rangeOpen, setRangeOpen] = useState(false);
  const today = pkToday();
  const from = customRange?.from ?? startOf(period);
  const to = customRange?.to ?? isoDay();

  const { rows, failed } = useTransactions(from, to);
  const rankings = useBusinessRankings(from, to);

  const totals = useMemo(() => {
    let taken = 0;
    let collected = 0;
    let credit = 0;
    let count = 0;
    for (const sale of rows ?? []) {
      if (sale.isVoided) continue;
      taken += sale.total;
      collected += sale.paid;
      credit += Math.max(sale.due, 0);
      count += 1;
    }
    return { taken, collected, credit, count };
  }, [rows]);

  const periods: { key: Period; label: string }[] = [
    { key: "today", label: t("workspace.money.today") },
    { key: "week", label: t("workspace.money.week") },
    { key: "month", label: t("workspace.money.month") },
    { key: "all", label: t("workspace.reports.allTime") },
  ];

  const loading = rows === null;
  const readFailed = failed || rankings.failed;

  return (
    <WebPage
      title={t("workspace.reports.title")}
      subtitle={`${t("workspace.reports.subtitle")} · ${t("workspace.web.scopeAllBranches")}`}
      actions={
        <WebButton onClick={() => navigate("/admin/reports/profit")}>
          {t("workspace.reports.profit")}
        </WebButton>
      }
    >
      <div className="flex flex-wrap gap-2">
        {periods.map((option) => (
          <button
            key={option.key}
            type="button"
            onClick={() => {
              setCustomRange(null);
              setPeriod(option.key);
            }}
            aria-pressed={period === option.key}
            className={`h-9 rounded-full px-4 text-12 font-semibold transition-colors ${
              period === option.key
                ? "bg-foreground text-background"
                : "bg-muted text-muted-foreground hover:text-foreground"
            }`}
          >
            {option.label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setRangeOpen(true)}
          aria-pressed={customRange !== null}
          data-testid="reports-date-range"
          className={`h-9 rounded-full px-4 text-12 font-semibold transition-colors ${
            customRange !== null
              ? "bg-foreground text-background"
              : "bg-muted text-muted-foreground hover:text-foreground"
          }`}
        >
          {customRange
            ? `${displayDate(customRange.from)} – ${displayDate(customRange.to)}`
            : t("dateRange.custom")}
        </button>
      </div>

      {readFailed && (
        <p className="rounded-xl border border-border px-4 py-3 text-12 text-muted-foreground">
          {t("workspace.web.readFailed")}
        </p>
      )}

      <div className="grid grid-cols-4 gap-4">
        <WebStat
          label={t("workspace.reports.taken")}
          value={loading ? "—" : formatCurrency(totals.taken)}
        />
        <WebStat
          label={t("workspace.reports.collected")}
          value={loading ? "—" : formatCurrency(totals.collected)}
        />
        <WebStat
          label={t("workspace.reports.credit")}
          value={loading ? "—" : formatCurrency(totals.credit)}
        />
        <WebStat label={t("workspace.reports.bills")} value={loading ? "—" : String(totals.count)} />
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="rounded-2xl border border-border bg-card">
          <p className="border-b border-border px-4 py-2 text-10 font-semibold uppercase tracking-wide text-muted-foreground">
            {t("workspace.reports.topProducts")}
          </p>
          <WebTable head={[t("products.title"), t("workspace.reports.qty"), t("workspace.web.total")]}>
            {(rankings.products?.length ?? 0) === 0 && (
              <tr>
                <td colSpan={3}>
                  <WebEmpty>
                    {rankings.products === null
                      ? t("workspace.web.loading")
                      : t("workspace.reports.noSales")}
                  </WebEmpty>
                </td>
              </tr>
            )}
            {(rankings.products ?? []).map((product) => (
              <tr key={product.name} className="border-b border-border last:border-b-0">
                <td className="px-4 py-2 text-12">
                  <span className="block max-w-[16rem] truncate">{product.name}</span>
                </td>
                <td className="px-4 py-2 text-11 tabular-nums text-muted-foreground">{product.qty}</td>
                <td className="px-4 py-2 text-end text-12 tabular-nums">
                  {formatCurrency(product.value)}
                </td>
              </tr>
            ))}
          </WebTable>
        </section>

        <section className="rounded-2xl border border-border bg-card">
          <p className="border-b border-border px-4 py-2 text-10 font-semibold uppercase tracking-wide text-muted-foreground">
            {t("workspace.reports.topCustomers")}
          </p>
          <WebTable head={[t("search.customers"), t("workspace.reports.bills"), t("workspace.web.total")]}>
            {(rankings.customers?.length ?? 0) === 0 && (
              <tr>
                <td colSpan={3}>
                  <WebEmpty>
                    {rankings.customers === null
                      ? t("workspace.web.loading")
                      : t("workspace.reports.noSales")}
                  </WebEmpty>
                </td>
              </tr>
            )}
            {(rankings.customers ?? []).map((customer) => (
              <tr key={customer.name} className="border-b border-border last:border-b-0">
                <td className="px-4 py-2 text-12">
                  <span className="block max-w-[16rem] truncate">{customer.name}</span>
                </td>
                <td className="px-4 py-2 text-11 tabular-nums text-muted-foreground">
                  {customer.bills}
                </td>
                <td className="px-4 py-2 text-end text-12 tabular-nums">
                  {formatCurrency(customer.value)}
                </td>
              </tr>
            ))}
          </WebTable>
        </section>
      </div>

      <DateRangeSheet
        open={rangeOpen}
        from={customRange?.from ?? startOf(period)}
        to={customRange?.to ?? today}
        max={today}
        onClose={() => setRangeOpen(false)}
        onApply={(from, to) => {
          setCustomRange({ from, to });
          setRangeOpen(false);
        }}
        onClear={() => {
          setCustomRange(null);
          setPeriod("month");
          setRangeOpen(false);
        }}
      />
    </WebPage>
  );
}
