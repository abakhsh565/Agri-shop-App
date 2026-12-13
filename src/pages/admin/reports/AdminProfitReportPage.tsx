import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { BarChart3, CalendarRange, ChevronRight, Printer, ReceiptText, Share } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import RollingNumber from "@/components/ui/RollingNumber";
import NavHeader from "@/components/ui/NavHeader";
import PeriodTabs from "@/components/ui/PeriodTabs";
import BranchSwitchChip from "@/components/shop/BranchSwitchChip";
import DateRangeSheet from "@/components/ui/DateRangeSheet";
import Button from "@/components/ui/Button";
import Sheet from "@/components/ui/Sheet";
import ListRow from "@/components/ui/ListRow";
import ListCard from "@/components/ui/ListCard";
import OverflowMenu from "@/components/ui/OverflowMenu";
import { exportText } from "@/lib/exportData";
import { printCurrentPage } from "@/lib/printing";
import { useUIStore } from "@/stores/uiStore";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { useReturnTo } from "@/lib/useReturnTo";
import { formatCurrency } from "@/lib/formatters";
import { pkDateFromISO, pkMonthStart, pkMonthStartOf, pkToday } from "@/lib/pkDate";
import { lineCogs, profitDisplay, summariseSales, type LiveCostLookup } from "@/lib/profit";
import { grossProfitOf, netProfitOf, useFinanceTotals } from "@/lib/financeEntries";
import { useSalesStore } from "@/stores/salesStore";
import { useProductsStore } from "@/stores/productsStore";
import { useBranchPeriodReport } from "@/lib/branchReports";
import { useShopStore } from "@/stores/shopStore";

/**
 * What the period kept, after the goods it sold are paid for.
 *
 * WHY THIS SCREEN EXISTS. The Reports hub names Profit as one of the six questions a shop asks.
 * Before this screen that tile could only open the general Reports page, which is about sales
 * and money in and answers profit in one row among six; the owner's board gives the question its
 * own screen, so it gets one — with the same period strip and the same arithmetic as Sales.
 *
 * THE FIGURES ARE THE APP'S OWN. Revenue and cost come from `@/lib/profit`, the single
 * implementation Home, Sales, the sale record and Reports already call, so this screen cannot
 * disagree with any of them. An unknown cost is still never a zero cost: the headline becomes a
 * floor (≥) or the reason it cannot be shown, and the count of lines with no cost is stated
 * under it rather than quietly folded in.
 *
 * TWO BREAKDOWNS, BOTH REAL. By product, from the period's own sale lines (the screen's working
 * branch); and by branch, from `get_branch_period_report` (0253), which resolves the same window
 * for every branch this account may read at the database. The branch split cannot be inferred on
 * the client: the session's sales feed is scoped to the branch it is working in, so a client-side
 * grouping would draw one branch and call it the business. A branch's profit is shown as a floor
 * (≥) while any line in that branch carries no recorded cost.
 *
 * RETURNS ARE NOT IN THIS NUMBER, and the label says "Recorded sales" rather than "Net sales"
 * for that reason: profit is measured on the sales as recorded, exactly as the other screens
 * measure it, and the returns analysis lives on the Sales report where refunds are attributed.
 */
type Preset = "month" | "sixMonths" | "year";
type Period = Preset | "custom";

/** One product's contribution to the period, with unknown costs kept apart from known ones. */
interface ProductProfit {
  name: string;
  qty: number;
  revenue: number;
  /** Sum of the line costs that are actually known. */
  cost: number;
  /** Lines of this product with no usable cost — its profit is a floor while this is above zero. */
  unknownLines: number;
  /** revenue − known cost. Never treat this as exact while `unknownLines` is above zero. */
  profit: number;
  margin: number;
}

export default function AdminProfitReportPage() {
  const t = useT();
  const addToast = useUIStore((state) => state.addToast);
  const base = useShellBase();
  const navigate = useNavigate();
  const location = useLocation();
  // The Reports hub is this screen's parent, and the hub passes itself when it opens the tile.
  const returnTo = useReturnTo(base === "/admin" ? `${base}/reports/directory` : `${base}/reports`);

  // The branch this screen is measured in: chosen with the same switcher Finance uses, so the
  // answer on the page and the branch in the header can never be two different places.
  const activeBranchId = useShopStore((s) => s.activeBranchId);
  const activeBranchName = useShopStore((s) => s.activeBranchName);
  const openSwitcher = useShopStore((s) => s.openSwitcher);

  const sales = useSalesStore((s) => s.sales);
  const salesReady = useSalesStore((s) => s.ready);
  const loadSales = useSalesStore((s) => s.load);
  const products = useProductsStore((s) => s.products);
  const productsReady = useProductsStore((s) => s.ready);
  const loadProducts = useProductsStore((s) => s.load);

  /*
   * A dashboard tile carries the window its figure was measured in (`?from=&to=`). Without it the
   * Net sales tile said one number and this screen showed a different month, so the reader was
   * told the app disagreed with itself. A plain YYYY-MM-DD pair is the only thing accepted; a
   * preset button replaces it, because a chosen period is a choice, not an inherited one.
   */
  const initialRange = (() => {
    const params = new URLSearchParams(location.search);
    const from = params.get("from") ?? "";
    const to = params.get("to") ?? "";
    const valid = /^\d{4}-\d{2}-\d{2}$/;
    return valid.test(from) && valid.test(to) && to >= from ? { from, to } : null;
  })();
  const [period, setPeriod] = useState<Period>(initialRange ? "custom" : "month");
  const [customFrom, setCustomFrom] = useState(initialRange?.from ?? "");
  const [customTo, setCustomTo] = useState(initialRange?.to ?? "");
  const [rangeOpen, setRangeOpen] = useState(false);
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  /** The figure whose own screen is open — a tile is a door, not only a number. */
  const [figure, setFigure] = useState<{ label: string; value: string } | null>(null);

  useEffect(() => {
    if (!salesReady) void loadSales();
  }, [salesReady, loadSales]);
  useEffect(() => {
    if (!productsReady) void loadProducts();
  }, [productsReady, loadProducts]);

  const todayISO = pkToday();
  const rangeFrom =
    period === "custom"
      ? customFrom || pkMonthStart()
      : period === "sixMonths"
        ? pkMonthStartOf(todayISO, -5)
        : period === "year"
          ? `${todayISO.slice(0, 4)}-01-01`
          : pkMonthStart();
  const rangeTo = period === "custom" ? customTo || todayISO : todayISO;

  const periodSales = useMemo(
    () =>
      sales.filter((sale) => {
        if (sale.isVoided) return false;
        const day = pkDateFromISO(sale.createdAt);
        return day >= rangeFrom && day <= rangeTo;
      }),
    [sales, rangeFrom, rangeTo],
  );

  // The live variant cost only fills lines written before COGS snapshots existed; it is never
  // used as a zero. The shared reader decides that, not this screen.
  const liveCost: LiveCostLookup = useMemo(() => {
    const byVariant = new Map<string, number>();
    for (const product of products) {
      for (const variant of product.variants ?? []) {
        if (variant.costPrice > 0) byVariant.set(variant.id, variant.costPrice);
      }
    }
    return (variantId) => (variantId ? byVariant.get(variantId) : undefined);
  }, [products]);

  const summary = useMemo(
    () => summariseSales(periodSales, liveCost),
    [periodSales, liveCost],
  );
  const display = profitDisplay(summary);

  // The same window, per branch, resolved at the database. The table below is this answer, not
  // a regrouping of `periodSales` — see the file header.
  const { rows: branchRows, failed: branchFailed } = useBranchPeriodReport(
    rangeFrom,
    rangeTo,
    activeBranchId ?? undefined,
  );
  /*
   * One branch, the one the switcher is standing in. The report used to draw every readable
   * branch as a comparison list under the figures; the branch is now chosen at the top with the
   * same switcher as Finance, and the page shows that branch's numbers rather than asking the
   * reader to find their own row (owner, 2026-11-17).
   */
  const activeRow = branchRows?.find((row) => row.isCurrent) ?? null;
  const listSales = activeRow?.listSales ?? null;
  const discounts = activeRow?.discounts ?? null;
  const charged = activeRow?.grossSales ?? null;
  const netSales = activeRow?.netSales ?? null;
  const returns = activeRow?.returns ?? null;
  const cogs = activeRow?.cogs ?? null;
  /*
   * GROSS AND NET ARE TWO DIFFERENT FIGURES, AND THE SCREEN NOW SAYS WHICH IS WHICH
   * (owner, 2026-11-20).
   *
   * The headline used to print `gross − COGS` under the words "Net profit", while Home and the
   * Finance hub used the same words for the smaller number that also has recorded expenses taken
   * off. One label, two quantities: an owner checking this screen against Finance was told the app
   * disagreed with itself. The headline is now the app's net profit — `netProfitOf`, the one
   * function Home and Finance call (net sales − COGS − expenses) — and gross profit is stated
   * beside the figures it is built from, so the two cannot be mistaken for each other.
   */
  /*
   * Gross profit is measured on NET sales, so the plate adds up: net sales − cost of goods is the
   * gross profit, and gross profit − operating expenses is the net profit in the headline. Reading
   * it off gross sales (what `activeRow.profit` does) left the tiles short by exactly the returns
   * the moment a period carried a refund (owner, 2026-11-20).
   */
  const grossProfitFigure =
    grossProfitOf(netSales, cogs) ??
    activeRow?.profit ??
    (display.kind === "exact" ? display.amount : null);
  const expenseTotals = useFinanceTotals(rangeFrom, rangeTo);
  const expenses = expenseTotals.totals?.expense ?? null;
  const netProfitFigure = netProfitOf(netSales, cogs, expenses);
  // A net margin is measured against net sales — the revenue the expenses were paid out of.
  const marginPct =
    netSales != null && netSales > 0 && netProfitFigure != null
      ? Math.round((netProfitFigure / netSales) * 100)
      : null;
  const saleCount = periodSales.length;
  const averageSale = charged != null && saleCount > 0 ? charged / saleCount : null;

  /*
   * The period's shape, drawn from its own sale rows. The reference puts a bar strip under the
   * headline, so the screen shows how the period was earned, not only its final total. Buckets
   * follow the selected window: days for a week, weeks for a month, months for longer reports.
   */
  const trend = useMemo(() => {
    if (periodSales.length === 0) return [];
    const start = new Date(`${rangeFrom}T00:00:00`);
    const end = new Date(`${rangeTo}T00:00:00`);
    const days = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1);
    const byDay = new Map<string, number>();
    for (const sale of periodSales) {
      const day = pkDateFromISO(sale.createdAt);
      byDay.set(day, (byDay.get(day) ?? 0) + sale.totalAmount);
    }

    if (days <= 7) {
      return Array.from({ length: days }, (_, index) => {
        const day = new Date(start);
        day.setDate(start.getDate() + index);
        const iso = day.toISOString().slice(0, 10);
        return {
          label: day.toLocaleDateString("en-PK", { day: "numeric" }),
          value: byDay.get(iso) ?? 0,
        };
      });
    }

    if (days <= 35) {
      return Array.from({ length: Math.ceil(days / 7) }, (_, index) => {
        let value = 0;
        for (let offset = 0; offset < 7; offset += 1) {
          const day = new Date(start);
          day.setDate(start.getDate() + index * 7 + offset);
          value += byDay.get(day.toISOString().slice(0, 10)) ?? 0;
        }
        return { label: `W${index + 1}`, value };
      });
    }

    const byMonth = new Map<string, number>();
    for (const [day, value] of byDay) {
      const key = day.slice(0, 7);
      byMonth.set(key, (byMonth.get(key) ?? 0) + value);
    }
    return [...byMonth.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([month, value]) => ({
        label: new Date(`${month}-01T00:00:00`).toLocaleDateString("en-PK", { month: "short" }),
        value,
      }));
  }, [periodSales, rangeFrom, rangeTo]);
  const trendMax = Math.max(...trend.map((bar) => bar.value), 1);

  const branchBreakdown = useMemo(
    () =>
      (branchRows ?? [])
        .filter((row) => row.netSales != null || row.profit != null)
        .sort((left, right) => (right.profit ?? 0) - (left.profit ?? 0)),
    [branchRows],
  );

  const productRows = useMemo<ProductProfit[]>(() => {
    const byName = new Map<string, ProductProfit>();
    for (const sale of periodSales) {
      /*
       * A bill-level discount belongs to the sale, not to one line, so it is shared out across the
       * lines in proportion to what each line was worth. Without this the products here added up
       * to the ticketed total while the branch above reported what was charged — two profits for
       * one period, differing by exactly the discount given (owner, 2026-11-17).
       */
      const lineNet = sale.items.reduce((sum, item) => sum + item.lineTotal, 0);
      const billDiscount = sale.discount ?? 0;
      for (const item of sale.items) {
        const name = item.productName || item.variantName;
        if (!name) continue;
        const entry =
          byName.get(name) ??
          { name, qty: 0, revenue: 0, cost: 0, unknownLines: 0, profit: 0, margin: 0 };
        const share = lineNet > 0 && billDiscount > 0 ? (item.lineTotal / lineNet) * billDiscount : 0;
        entry.qty += item.qty;
        entry.revenue += item.lineTotal - share;
        const cost = lineCogs(item, liveCost);
        if (cost == null) entry.unknownLines += 1;
        else entry.cost += cost;
        byName.set(name, entry);
      }
    }
    return [...byName.values()]
      .map((entry) => ({
        ...entry,
        profit: entry.revenue - entry.cost,
        margin:
          entry.unknownLines === 0 && entry.revenue > 0
            ? Math.round(((entry.revenue - entry.cost) / entry.revenue) * 100)
            : 0,
      }))
      .sort((a, b) => b.profit - a.profit);
  }, [periodSales, liveCost]);

  const topProducts = productRows.slice(0, 4);
  const periodLine = `${rangeFrom} – ${rangeTo}`;
  const money = (value: number) => formatCurrency(value);

  const periodOptions: { key: Preset; label: string }[] = [
    { key: "month", label: t("branchPage.thisMonth") },
    { key: "sixMonths", label: t("branchPage.sixMonths") },
    { key: "year", label: t("branchPage.thisYear") },
  ];

  async function shareReport() {
    const lines = [
      `${t("profit.title")} · ${periodLine}`,
      `${t("profit.netProfit")}: ${netProfitFigure != null ? formatCurrency(netProfitFigure) : "—"}`,
      `${t("profit.margin")}: ${marginPct != null ? `${marginPct}%` : "—"}`,
      `${t("sales.netSales")}: ${netSales != null ? formatCurrency(netSales) : "—"}`,
      `${t("profit.breakdownTitle")}: ${saleCount}`,
    ];
    try {
      const outcome = await exportText(lines.join("\n"), t("profit.title"));
      addToast(outcome === "shared" ? t("sales.reportShared") : t("sales.reportCopied"), "success");
    } catch {
      addToast(t("sales.shareFailed"), "error");
    }
  }

  return (
    <div
      className="flex flex-col w-full min-h-full"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid="profit-report-page"
    >
      <StatusBar />
      <NavHeader
        title={t("profit.title")}
        backTo={returnTo}
        right={
          <OverflowMenu
            testId="profit-actions"
            label={t("common.more")}
            title={t("profit.title")}
            groups={[
              {
                id: "report",
                actions: [
                  {
                    icon: CalendarRange,
                    label: t("sales.changeDateRange"),
                    onClick: () => setRangeOpen(true),
                  },
                  {
                    icon: BarChart3,
                    label: t("profit.breakdownTitle"),
                    onClick: () => setBreakdownOpen(true),
                  },
                ],
              },
              {
                id: "share",
                actions: [
                  { icon: Share, label: t("sales.shareReport"), onClick: () => void shareReport() },
                ],
              },
            ]}
          />
        }
      />

      {/* The branch every figure on this page belongs to, chosen here instead of listed below
          (owner, 2026-11-17). It sits under the title, centred, so it reads as the scope of the
          screen rather than as one more control in a row of them. */}
      <div className="flex justify-center px-4 pt-1">
        <BranchSwitchChip
          branchName={activeBranchName ?? t("sales.thisBranch")}
          onClick={() => openSwitcher()}
          testId="profit-branch-switch"
          maxWidth="max-w-full"
        />
      </div>

      <div className="px-4 pt-2">
        <PeriodTabs
          options={periodOptions}
          value={period === "custom" ? null : period}
          onChange={(key) => setPeriod(key)}
          onFilter={() => setRangeOpen(true)}
          filterActive={period === "custom"}
          label={t("overview.periodLabel")}
          filterLabel={t("admin.selectDateRange")}
          testIdPrefix="profit-period"
        />
      </div>

      {/* The headline. One tinted surface, as on Sales: the figure the rest of the screen
          explains is separated by tone, never by a border. */}
      <div className="px-4 pt-3">
        <div
          className="rounded-[var(--radius-card)] p-5"
          style={{ background: "var(--tone-card)", boxShadow: "inset 0 0 0 1px var(--divider)" }}
          data-testid="profit-hero"
        >
          <p className="text-12" style={{ color: "var(--text-secondary)" }}>
            {t("profit.netProfit")}
          </p>
          <p
            className="text-26 font-bold mt-1 tabular-nums break-words"
            data-testid="profit-net"
          >
            {netProfitFigure == null ? (
              "—"
            ) : (
              <RollingNumber
                text={`${(activeRow?.unknownLines ?? 0) > 0 ? "≥ " : ""}${money(netProfitFigure)}`}
                animateOnMount
              />
            )}
          </p>
          {/* Two facts, not two explanations: the margin the figure represents and the size of the
              period it came from. A shop owner reads "19% · 12 sales · avg Rs. 1,646" at a glance;
              the old sentence underneath said what profit was, which the label already said. */}
          <div className="flex items-center gap-2 flex-wrap mt-2">
            {marginPct != null && (
              <span
                className="text-11 font-semibold px-2 py-0.5 rounded-full tabular-nums"
                style={{ background: "var(--tone-sunken)", color: "var(--text-secondary)" }}
                dir="ltr"
              >
                {marginPct}%
              </span>
            )}
            <span className="text-11 tabular-nums" style={{ color: "var(--text-secondary)" }}>
              <RollingNumber
                text={t("profit.salesMeta", {
                  count: String(saleCount),
                  average: averageSale == null ? "—" : money(averageSale),
                })}
              />
            </span>
          </div>
          {(activeRow?.unknownLines ?? 0) > 0 && (
            <p className="text-10 mt-1.5" style={{ color: "var(--text-secondary)" }}>
              {t("profit.costMissingOn", { count: String(activeRow?.unknownLines ?? 0) })}
            </p>
          )}
        </div>

        {/*
         * What the headline was built from, in the order it is built: the goods were ticketed at
         * one figure, some of it was given away, returns came off, and the cost of the goods is
         * known. Four figures, four labels, no explanations — each one is a word a shop owner
         * already uses.
         */}
        {/*
         * Eight figures, and every one of them opens. The owner's report (2026-12-12) was that
         * average bill, discount and returns sat there as numbers with no way to see what made
         * them — a figure a reader cannot question is a figure they stop trusting. Each tile now
         * opens the period it was measured in, with the figure restated over it and one way to the
         * bills themselves.
         */}
        <div className="grid grid-cols-2 gap-3 mt-3">
          <StatTile
            testId="profit-list-sales"
            label={t("profit.listSales")}
            value={listSales == null ? "—" : money(listSales)}
            onOpen={() =>
              setFigure({
                label: t("profit.listSales"),
                value: listSales == null ? "—" : money(listSales),
              })
            }
          />
          <StatTile
            testId="profit-discounts"
            label={t("profit.discountsGiven")}
            value={discounts == null ? "—" : `−${money(discounts)}`}
            tone="warn"
            onOpen={() =>
              setFigure({
                label: t("profit.discountsGiven"),
                value: discounts == null ? "—" : `−${money(discounts)}`,
              })
            }
          />
          <StatTile
            testId="profit-revenue"
            label={t("sales.netSales")}
            value={netSales == null ? "—" : money(netSales)}
            onOpen={() =>
              setFigure({
                label: t("sales.netSales"),
                value: netSales == null ? "—" : money(netSales),
              })
            }
          />
          <StatTile
            testId="profit-cogs"
            label={t("reports.costOfGoods")}
            value={cogs == null ? "—" : money(cogs)}
            onOpen={() =>
              setFigure({
                label: t("reports.costOfGoods"),
                value: cogs == null ? "—" : money(cogs),
              })
            }
          />
          <StatTile
            testId="profit-expenses"
            label={t("finance.operatingExpenses")}
            value={expenses == null ? "—" : `−${money(expenses)}`}
            tone="warn"
            onOpen={() =>
              setFigure({
                label: t("finance.operatingExpenses"),
                value: expenses == null ? "—" : `−${money(expenses)}`,
              })
            }
          />
          <StatTile
            testId="profit-gross-profit"
            label={t("admin.grossProfit")}
            value={
              grossProfitFigure == null
                ? "—"
                : `${(activeRow?.unknownLines ?? 0) > 0 ? "≥ " : ""}${money(grossProfitFigure)}`
            }
            onOpen={() =>
              setFigure({
                label: t("admin.grossProfit"),
                value:
                  grossProfitFigure == null
                    ? "—"
                    : `${(activeRow?.unknownLines ?? 0) > 0 ? "≥ " : ""}${money(grossProfitFigure)}`,
              })
            }
          />
          <StatTile
            testId="profit-average-sale"
            label={t("workspace.web.averageBill")}
            value={averageSale == null ? "—" : money(averageSale)}
            onOpen={() =>
              setFigure({
                label: t("workspace.web.averageBill"),
                value: averageSale == null ? "—" : money(averageSale),
              })
            }
          />
          <StatTile
            testId="profit-returns"
            label={t("hub.sales.returns")}
            value={returns == null ? "—" : `−${money(returns)}`}
            tone={returns != null && returns > 0 ? "warn" : undefined}
            onOpen={() =>
              setFigure({
                label: t("hub.sales.returns"),
                value: returns == null ? "—" : `−${money(returns)}`,
              })
            }
          />
        </div>
        {/* The same sentence the Finance hub prints, because it is the same sum. */}
        <p className="text-11 mt-2" style={{ color: "var(--text-tertiary)" }} data-testid="profit-rule">
          {t("finance.netProfitRule")}
        </p>
        {branchFailed && (
          <p className="text-11 mt-2" style={{ color: "var(--text-secondary)" }}>
            {t("profit.branchReadFailed")}
          </p>
        )}
        {returns != null && returns > 0 && (
          <p className="text-11 mt-2" style={{ color: "var(--text-secondary)" }}>
            <RollingNumber text={`${t("hub.sales.returns")} −${money(returns)}`} />
          </p>
        )}
      </div>


      {/* The shape of the period, then every branch that contributed to it. Both read the same
          window as the headline, so a branch row cannot tell a different story. */}
      {trend.length > 0 && (
        <div className="px-4 pt-4">
          <div
            className="rounded-[var(--radius-card)] p-4"
            style={{ background: "var(--tone-card)" }}
            data-testid="profit-trend"
          >
            <p className="text-14 font-bold">{t("profit.trend")}</p>
            <div className="flex items-end gap-1.5 h-24 mt-4">
              {trend.map((bar) => (
                <div key={bar.label} className="flex-1 min-w-0 flex flex-col items-center justify-end h-full gap-1.5">
                  <div
                    className="w-full rounded-t-[4px]"
                    style={{
                      height: `${Math.max(3, Math.round((bar.value / trendMax) * 78))}px`,
                      background: "var(--text-secondary)",
                    }}
                    title={money(bar.value)}
                  />
                  <span className="text-9 truncate w-full text-center" style={{ color: "var(--text-secondary)" }}>
                    {bar.label}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {branchBreakdown.length > 1 && (
        <div className="px-4 pt-4" data-testid="profit-by-branch">
          <p className="ds-section-label mb-2">{t("profit.byBranch")}</p>
          <ListCard>
            {branchBreakdown.map((row) => (
              <ListRow
                key={row.branchId}
                title={row.branchName}
                description={
                  row.netSales == null
                    ? t("profit.branchReadFailed")
                    : `${t("sales.netSales")} ${money(row.netSales)}`
                }
                value={
                  row.profit == null
                    ? "—"
                    : `${row.unknownLines > 0 ? "≥ " : ""}${money(row.profit)}`
                }
                testId={`profit-branch-${row.branchId}`}
              />
            ))}
          </ListCard>
        </div>
      )}

      {/* Which products kept the money, from the sale lines this branch can read. */}
      <div className="px-4 pt-4">
        <div
          className="rounded-[var(--radius-card)] p-4"
          style={{ background: "var(--tone-card)" }}
          data-testid="profit-by-product"
        >
          <p className="text-14 font-bold">{t("profit.byProduct")}</p>

          {!salesReady ? (
            <p className="text-12 mt-3" style={{ color: "var(--text-secondary)" }}>—</p>
          ) : topProducts.length === 0 ? (
            <p className="text-12 mt-3" style={{ color: "var(--text-secondary)" }}>
              {t("profit.noSalesInPeriod")}
            </p>
          ) : (
            <div className="flex flex-col gap-3 mt-3">
              {topProducts.map((product) => (
                <div key={product.name} data-testid={`profit-product-${product.name}`}>
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="text-13 font-semibold truncate min-w-0">{product.name}</p>
                    <p className="text-13 font-bold tabular-nums shrink-0">
                      <RollingNumber
                        text={`${product.unknownLines > 0 ? "≥ " : ""}${money(product.profit)}`}
                      />
                    </p>
                  </div>
                  <div
                    className="flex items-baseline justify-between gap-3 mt-0.5"
                    style={{ color: "var(--text-tertiary)" }}
                  >
                    <p className="text-10 truncate min-w-0">
                      <RollingNumber
                        text={`${t("sales.revenue")} ${money(product.revenue)} · ${
                          product.unknownLines === 0
                            ? `${t("reports.costOfGoods")} ${money(product.cost)}`
                            : t("profit.unknownCostLine")
                        }`}
                      />
                    </p>
                    {product.unknownLines === 0 && (
                      <p className="text-10 tabular-nums shrink-0">{product.margin}%</p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {productRows.length > 0 && (
            <Button
              fullWidth
              variant="outline"
              className="mt-3"
              testId="profit-view-breakdown"
              onClick={() => setBreakdownOpen(true)}
            >
              {t("profit.viewBreakdown")}
            </Button>
          )}

          {display.kind !== "exact" && summary.lines > 0 && (
            <p className="text-10 mt-2" style={{ color: "var(--text-tertiary)" }}>
              {t("profit.costMissingOn", { count: String(summary.unknownLines) })}
            </p>
          )}
        </div>
      </div>

      <div className="px-4 pt-4">
        <Button
          fullWidth
          variant="outline"
          testId="profit-export"
          onClick={() => void printCurrentPage()}
        >
          <span className="inline-flex items-center gap-2">
            <Printer size={15} /> {t("sales.exportPdf")}
          </span>
        </Button>
      </div>

      <div className="pt-3 pb-8">
        <ListRow
          testId="profit-row-all-sales"
          icon={ReceiptText}
          title={t("hub.sales.viewAllSales")}
          trailing={
            <ChevronRight
              size={14}
              style={{ color: "var(--text-secondary)" }}
              className="shrink-0"
            />
          }
          onClick={() => navigate(`${base}/history/sales`)}
        />
      </div>

      <DateRangeSheet
        open={rangeOpen}
        from={customFrom}
        to={customTo}
        max={todayISO}
        onClose={() => setRangeOpen(false)}
        onApply={(from, to) => {
          setCustomFrom(from);
          setCustomTo(to);
          setPeriod("custom");
          setRangeOpen(false);
        }}
        onClear={() => {
          setCustomFrom("");
          setCustomTo("");
          setPeriod("month");
          setRangeOpen(false);
        }}
      />

      {/* One figure, over its own period, with the bills it was counted from one press away. */}
      <Sheet
        open={figure !== null}
        title={figure?.label ?? ""}
        onClose={() => setFigure(null)}
        closeButton={false}
      >
        <div className="px-4 pb-5" data-testid="profit-figure-sheet">
          <p className="text-11" style={{ color: "var(--text-tertiary)" }}>
            {periodLine}
          </p>
          <p className="text-26 font-bold tabular-nums mt-2 break-words">{figure?.value ?? "—"}</p>
          <Button
            fullWidth
            variant="outline"
            className="mt-4"
            testId="profit-figure-open-bills"
            onClick={() => {
              setFigure(null);
              navigate(`${base}/sales?from=${rangeFrom}&to=${rangeTo}`);
            }}
          >
            {t("hub.sales.viewAllSales")}
          </Button>
        </div>
      </Sheet>

      <Sheet
        open={breakdownOpen}
        title={t("profit.breakdownTitle")}
        onClose={() => setBreakdownOpen(false)}
        closeButton={false}
      >
        <div className="px-4 pb-2">
          <p className="text-11" style={{ color: "var(--text-tertiary)" }}>
            {periodLine}
          </p>

          <div className="flex flex-col gap-3 mt-4">
            {productRows.map((product) => (
              <div key={product.name} data-testid={`profit-breakdown-${product.name}`}>
                <div className="flex items-baseline justify-between gap-3">
                  <p className="text-13 font-semibold truncate min-w-0">{product.name}</p>
                  <p className="text-13 font-bold tabular-nums shrink-0">
                    <RollingNumber
                      text={`${product.unknownLines > 0 ? "≥ " : ""}${money(product.profit)}`}
                    />
                  </p>
                </div>
                <div className="flex items-baseline justify-between gap-3 mt-0.5">
                  <p className="text-10 truncate min-w-0" style={{ color: "var(--text-tertiary)" }}>
                    <RollingNumber
                      text={`${t("sales.revenue")} ${money(product.revenue)} · ${
                        product.unknownLines === 0
                          ? `${t("reports.costOfGoods")} ${money(product.cost)}`
                          : t("profit.unknownCostLine")
                      }`}
                    />
                  </p>
                  <p className="text-10 tabular-nums shrink-0" style={{ color: "var(--text-tertiary)" }}>
                    {t("sales.soldQty", { count: product.qty.toLocaleString("en-PK") })}
                  </p>
                </div>
              </div>
            ))}
          </div>

          {productRows.length === 0 && (
            <p className="text-12 mt-4" style={{ color: "var(--text-secondary)" }}>
              {t("profit.noSalesInPeriod")}
            </p>
          )}
        </div>
      </Sheet>
    </div>
  );
}

/**
 * One figure the headline was built from. Label, amount, nothing else: four of these in a 2×2
 * grid replace four tiles that each carried a sentence explaining themselves (owner, 2026-11-17).
 */
function StatTile({
  label,
  value,
  testId,
  tone,
  onOpen,
}: {
  label: string;
  value: string;
  testId: string;
  /** Discounts are money that was not kept, so they read in the warning colour. */
  tone?: "warn";
  /** What the figure is made of, one press away. A tile with no door is a dead end. */
  onOpen?: () => void;
}) {
  const body = (
    <>
      <p className="text-11" style={{ color: "var(--text-secondary)" }}>
        {label}
      </p>
      <p
        className="text-18 font-bold mt-1.5 tabular-nums break-words"
        style={tone === "warn" ? { color: "var(--warning-text, var(--text-primary))" } : undefined}
      >
        <RollingNumber text={value} />
      </p>
    </>
  );
  if (!onOpen) {
    return (
      <div
        className="rounded-[var(--radius-card)] p-4 min-w-0"
        style={{ background: "var(--tone-card)" }}
        data-testid={testId}
      >
        {body}
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={label}
      className="rounded-[var(--radius-card)] p-4 min-w-0 text-start transition-colors ds-pressable hover:bg-[var(--surface-2)]"
      style={{ background: "var(--tone-card)" }}
      data-testid={testId}
    >
      {body}
    </button>
  );
}
