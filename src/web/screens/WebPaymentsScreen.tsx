import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Plus, Search } from "lucide-react";
import { useT } from "@/lib/i18n";
import { formatCurrency } from "@/lib/formatters";
import { pkToday } from "@/lib/pkDate";
import { MONEY_SOURCE_KEY, useMoneyStatement, type MoneyMovement } from "@/lib/financeMoney";
import DateRangeSheet from "@/components/ui/DateRangeSheet";
import { displayDate } from "@/components/ui/DateField";
import { WebButton, WebEmpty, WebPage, WebPill, WebStat, WebTable } from "@/web/ui";

type Period = "today" | "week" | "month";
type Filter = "all" | "in" | "out";

function isoDay(offsetDays = 0): string {
  const day = new Date();
  day.setDate(day.getDate() - offsetDays);
  return day.toISOString().slice(0, 10);
}

/**
 * Money, as a web ledger.
 *
 * Every movement in the branch in one table, with the period and the direction as controls
 * across the top instead of a bottom sheet: a desktop statement is read by scanning columns and
 * narrowing with filters, which is exactly what a table and a toolbar are for.
 *
 * The rows, the direction and the money are the database's own union (`get_money_statement`),
 * the same read the phone's statement uses. Totals are summed from those rows, so the figures
 * above the table cannot describe a different set of movements from the rows below.
 */
export default function WebPaymentsScreen() {
  const t = useT();
  const navigate = useNavigate();

  const [period, setPeriod] = useState<Period>("month");
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  /** A window the reader chose in the shared calendar; it overrides the preset. */
  const [customRange, setCustomRange] = useState<{ from: string; to: string } | null>(null);
  const [rangeOpen, setRangeOpen] = useState(false);

  const today = pkToday();
  const presetFrom = period === "today" ? today : period === "week" ? isoDay(6) : isoDay(29);
  const from = customRange?.from ?? presetFrom;
  const to = customRange?.to ?? today;

  const { rows, failed } = useMoneyStatement(from, to);

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    return (rows ?? []).filter((row) => {
      if (filter === "in" && row.direction !== "in") return false;
      if (filter === "out" && row.direction !== "out") return false;
      if (!term) return true;
      return (
        (row.party ?? "").toLowerCase().includes(term) ||
        (row.reference ?? "").toLowerCase().includes(term) ||
        (row.note ?? "").toLowerCase().includes(term)
      );
    });
  }, [rows, filter, query]);

  const totals = useMemo(() => {
    let moneyIn = 0;
    let moneyOut = 0;
    for (const row of visible) {
      if (row.direction === "in") moneyIn += row.amount;
      else moneyOut += row.amount;
    }
    return { moneyIn, moneyOut, net: moneyIn - moneyOut };
  }, [visible]);

  const periods: { key: Period; label: string }[] = [
    { key: "today", label: t("workspace.money.today") },
    { key: "week", label: t("workspace.money.week") },
    { key: "month", label: t("workspace.money.month") },
  ];
  const directions: { key: Filter; label: string }[] = [
    { key: "all", label: t("workspace.web.all") },
    { key: "in", label: t("workspace.money.in") },
    { key: "out", label: t("workspace.money.out") },
  ];

  return (
    <WebPage
      title={t("workspace.item.moneyStatement")}
      subtitle={t("workspace.money.subtitle", { count: String(visible.length) })}
      actions={
        <WebButton tone="brand" onClick={() => navigate("/admin/settings/hub/finance/record")}>
          <Plus size={15} />
          {t("workspace.item.recordMoney")}
        </WebButton>
      }
    >
      <div className="grid grid-cols-3 gap-4">
        <WebStat label={t("workspace.money.in")} value={formatCurrency(totals.moneyIn)} />
        <WebStat label={t("workspace.money.out")} value={formatCurrency(totals.moneyOut)} />
        <WebStat label={t("workspace.money.net")} value={formatCurrency(totals.net)} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {periods.map((option) => (
          <button
            key={option.key}
            type="button"
            onClick={() => {
              setCustomRange(null);
              setPeriod(option.key);
            }}
            aria-pressed={period === option.key && customRange === null}
            className={`h-9 shrink-0 rounded-full px-4 text-12 font-semibold transition-colors ${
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
          data-testid="money-date-range"
          className={`h-9 shrink-0 rounded-full px-4 text-12 font-semibold transition-colors ${
            customRange !== null
              ? "bg-foreground text-background"
              : "bg-muted text-muted-foreground hover:text-foreground"
          }`}
        >
          {customRange
            ? `${displayDate(customRange.from)} – ${displayDate(customRange.to)}`
            : t("dateRange.custom")}
        </button>
        <span className="mx-1 h-6 w-px bg-border" />
        {directions.map((option) => (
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
            placeholder={t("workspace.money.search")}
            aria-label={t("workspace.money.search")}
            className="h-9 w-full rounded-lg border border-border bg-card ps-9 pe-3 text-12 outline-none focus:border-[var(--brand)]"
          />
        </label>
      </div>

      {failed && (
        <p className="rounded-2xl bg-[var(--error-soft)] px-3 py-2 text-12 text-[var(--error)]">
          {t("workspace.money.failed")}
        </p>
      )}

      <WebTable
        head={[
          t("workspace.web.when"),
          t("workspace.money.source"),
          t("workspace.money.party"),
          t("workspace.money.reference"),
          t("workspace.money.method"),
          t("workspace.web.total"),
        ]}
      >
        {visible.length === 0 && (
          <tr>
            <td colSpan={6}>
              <WebEmpty>
                {rows === null ? t("common.loading") : t("workspace.money.empty")}
              </WebEmpty>
            </td>
          </tr>
        )}
        {visible.map((row: MoneyMovement) => (
          <tr key={row.id} className="border-b border-border last:border-b-0 hover:bg-muted">
            <td className="px-4 py-2.5 text-11 tabular-nums text-muted-foreground">
              {row.occurredOn}
            </td>
            <td className="px-4 py-2.5 text-12">{t(MONEY_SOURCE_KEY[row.source])}</td>
            <td className="px-4 py-2.5 text-12">
              <span className="block max-w-[18rem] truncate">{row.party ?? "—"}</span>
              {row.note && (
                <span className="block max-w-[18rem] truncate text-10 text-muted-foreground">
                  {row.note}
                </span>
              )}
            </td>
            <td className="px-4 py-2.5 text-11 text-muted-foreground">{row.reference ?? "—"}</td>
            <td className="px-4 py-2.5 text-11 text-muted-foreground">{row.method ?? "—"}</td>
            <td className="px-4 py-2.5 text-end">
              <span className="flex items-center justify-end gap-2">
                <WebPill tone={row.direction === "in" ? "brand" : "muted"}>
                  {row.direction === "in" ? t("workspace.money.in") : t("workspace.money.out")}
                </WebPill>
                <span className="min-w-[6.5rem] text-12 font-semibold tabular-nums">
                  {formatCurrency(row.amount)}
                </span>
              </span>
            </td>
          </tr>
        ))}
      </WebTable>

      <DateRangeSheet
        open={rangeOpen}
        from={from}
        to={to}
        max={today}
        onClose={() => setRangeOpen(false)}
        onApply={(nextFrom, nextTo) => {
          setCustomRange({ from: nextFrom, to: nextTo });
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
