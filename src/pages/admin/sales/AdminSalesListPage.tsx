import { useState, useRef, useEffect, useMemo } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import StatusBar from "@/components/ui/StatusBar";
import Photo from "@/components/ui/Photo";
import { formatCurrency, formatSmartDateTime } from "@/lib/formatters";
import { useT } from "@/lib/i18n";
import { useThemeStore } from "@/stores/themeStore";
import { useSalesStore } from "@/stores/salesStore";
import { useCustomersStore } from "@/stores/customersStore";
import { useEmployeesStore } from "@/stores/employeesStore";
import { useProductsStore } from "@/stores/productsStore";
import { summariseSales, profitDisplay } from "@/lib/profit";
import { customerNamesById, saleCustomerName } from "@/lib/saleCustomerName";
import { useCurrentTime } from "@/lib/useCurrentTime";
import type { Sale } from "@/types";
import {
  ArrowRight,
  BarChart3,
  Calendar,
  CalendarRange,
  Check,
  ChevronDown,
  ClipboardList,
  Download,
  ExternalLink,
  History,
  Plus,
  Share,
  SlidersHorizontal,
  Undo2,
  X,
} from "lucide-react";
import { csvFileName, exportCsv, exportText, toCsv } from "@/lib/exportData";
import { useUIStore } from "@/stores/uiStore";
import NavHeader from "@/components/ui/NavHeader";
import Sheet from "@/components/ui/Sheet";
import DateField from "@/components/ui/DateField";
import SectionActionsSheet, { SectionActionsButton } from "@/components/ui/SectionActionsSheet";
import OverflowMenu from "@/components/ui/OverflowMenu";
import SearchBar from "@/components/ui/SearchBar";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import { SkeletonList } from "@/components/ui/Skeleton";
import RollingNumber from "@/components/ui/RollingNumber";
import { groupSalesByDateSections } from "@/lib/salesGrouping";
import { netSalesOf, refundsBySale, useReturns } from "@/lib/salesActivity";
import { pkDate, pkDateFromISO, pkToday, pkYesterday, pkWeekStart, pkMonthStart } from "@/lib/pkDate";
import { useShellBase } from "@/lib/useShellBase";
import SegmentedTabs from "@/components/ui/SegmentedTabs";

function initBgColor(name: string | null | undefined) {
  const colors = ["#84cc16","#3b82f6","#8b5cf6","#f59e0b","#06b6d4","#ec4899"];
  if (!name) return colors[0];
  let hash = 0;
  for (const c of name) hash = (hash * 31 + c.charCodeAt(0)) & 0xffff;
  return colors[hash % colors.length];
}

function percentOf(part: number, whole: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((part / whole) * 100)));
}

/** The one progress line the three summary states share. */
function SummaryProgress({ label, pct, testId }: { label: string; pct: number; testId: string }) {
  return (
    <div className="mt-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-11 font-medium" style={{ color: "var(--text-secondary)" }}>{label}</p>
        <p className="text-11 font-semibold tabular-nums" data-testid={`${testId}-pct`} style={{ color: "var(--text-primary)" }}>
          {pct}%
        </p>
      </div>
      <div
        className="mt-2 h-1 rounded-full overflow-hidden"
        style={{ background: "var(--tone-sunken)" }}
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        data-testid={testId}
      >
        <div
          className="h-full rounded-full"
          style={{ width: `${pct}%`, background: "var(--brand)", transition: "width var(--dur-3) var(--ease-out)" }}
        />
      </div>
    </div>
  );
}

type Tab = "all" | "credit" | "paid";
type DateFilter = "all" | "today" | "yesterday" | "this_week" | "this_month" | "custom";
type SortKey = "newest" | "oldest" | "highest" | "lowest";

const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  { key: "newest", label: "Newest First" },
  { key: "oldest", label: "Oldest First" },
  { key: "highest", label: "Highest Amount" },
  { key: "lowest", label: "Lowest Amount" },
];

export default function AdminSalesListPage() {
  const navigate = useNavigate();
  const base = useShellBase();
  const { state, search } = useLocation();
  const t = useT();
  const { language } = useThemeStore();
  const { addToast } = useUIStore();
  const isUrdu = language === "ur";
  const [tab, setTab] = useState<Tab>((state?.tab as Tab) ?? "all");
  const [employeeFilter, setEmployeeFilter] = useState<string | null>(state?.employeeId ?? null);
  const [dateFilter, setDateFilter] = useState<DateFilter>(state?.dateFilter ?? "all");
  const [showDateModal, setShowDateModal] = useState(false);
  // The two days are the rest of the "Custom" answer, so they appear only once it is chosen.
  const [customOpen, setCustomOpen] = useState(dateFilter === "custom");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  // A search started on the Sales section's screen arrives as `?q=` and lands here, where the
  // searching actually happens — one search field, one implementation.
  const [query, setQuery] = useState(() => new URLSearchParams(search).get("q") ?? "");
  const [sort, setSort] = useState<SortKey>("newest");
  const [showSortMenu, setShowSortMenu] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const searchWrapRef = useRef<HTMLDivElement>(null);

  // Live sales from Supabase (real-time) — loaded + subscribed globally by the layout.
  const allSales: Sale[] = useSalesStore((s) => s.sales);
  const ready = useSalesStore((s) => s.ready);
  const customers = useCustomersStore((s) => s.customers);
  // A sale keeps the name it was billed with; the screen shows the customer's name today, so a
  // rename shows on every bill of theirs at once instead of only on the customer record.
  const namesById = useMemo(() => customerNamesById(customers), [customers]);
  const nameOf = (sale: Sale) => saleCustomerName(sale, namesById);
  const mockEmployees = useEmployeesStore((s) => s.employees);
  const products = useProductsStore((s) => s.products);
  // Only a fallback for lines whose cost was never snapshotted; the products store holds
  // active products only, so it must never be the primary source.
  const variantCost = new Map<string, number>();
  products.forEach((p) => p.variants.forEach((v) => variantCost.set(v.id, v.costPrice)));
  const liveCost = (id?: string | null) => (id ? variantCost.get(id) : undefined);

  function getCustomerImg(customerId: string) {
    return customers.find((c) => c.id === customerId)?.imageUrl;
  }

  const now = useCurrentTime();
  // Returns, so the list's net figure is sales less the refunds of those same sales. Read once
  // here and spent once; the rule itself lives in `lib/salesActivity`.
  const { returns } = useReturns();
  const today = now;
  const todayStr = pkToday();
  const yesterdayStr = pkYesterday();

  function inDate(sale: Sale) {
    const d = pkDateFromISO(sale.createdAt);
    if (dateFilter === "all")       return true;
    if (dateFilter === "today")     return d === todayStr;
    if (dateFilter === "yesterday") return d === yesterdayStr;
    if (dateFilter === "this_month") return d >= pkMonthStart();
    if (dateFilter === "this_week") return d >= pkWeekStart();
    if (dateFilter === "custom") {
      if (customFrom && customTo) return d >= customFrom && d <= customTo;
      if (customFrom) return d >= customFrom;
      if (customTo) return d <= customTo;
      return true;
    }
    return true;
  }

  function inTab(sale: Sale) {
    if (tab === "credit") return sale.paymentType !== "full";
    if (tab === "paid")   return sale.paymentType === "full";
    return true;
  }

  function inQuery(sale: Sale) {
    if (!query.trim()) return true;
    const q = query.trim().toLowerCase();
    return (
      nameOf(sale).toLowerCase().includes(q) ||
      sale.employeeName.toLowerCase().includes(q) ||
      sale.saleNumber.toLowerCase().includes(q)
    );
  }

  // The period is one scope: date, buyer and search. The three tabs are three readings of it,
  // not three different periods. That is what lets Paid + Outstanding reconcile with Net sales.
  const periodSales = allSales
    .filter((sale) => !sale.isVoided && inDate(sale))
    .filter(inQuery)
    .filter((sale) => !employeeFilter || sale.employeeId === employeeFilter);

  const filtered = periodSales
    .filter(inTab)
    .sort((a, b) => {
      if (sort === "newest") return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      if (sort === "oldest") return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      if (sort === "highest") return b.totalAmount - a.totalAmount;
      return a.totalAmount - b.totalAmount;
    });

  // The screen shows the latest 20 records, not the whole book: a shopkeeper looking for today's
  // last bill should not scroll a year to find it, and the complete ledger already has its own
  // screen at `/history/sales` with date ranges and search (owner, 2026-11-19).
  const PREVIEW_LIMIT = 20;
  const preview = filtered.slice(0, PREVIEW_LIMIT);

  // Sales less their own refunds — the same reading of "net sales" the Sales section shows.
  const refundMap = refundsBySale(returns);
  const netSales = netSalesOf(periodSales, refundMap);
  // What came back on these same sales, stated rather than netted away, so a period with heavy
  // returns is visible instead of only lowering the headline.
  const returnsAmount = periodSales.reduce((sum, sale) => sum + (refundMap.get(sale.id) ?? 0), 0);
  // Real cost of goods, from the same calculation Home, the sale record and Reports use.
  const gross = summariseSales(periodSales, liveCost);
  const profitDisplayState = profitDisplay(gross);

  const creditPeriodSales = periodSales.filter((sale) => sale.paymentType !== "full");
  const fullPeriodSales = periodSales.filter((sale) => sale.paymentType === "full");
  const money = (value: number | undefined) => Math.max(0, Number(value) || 0);
  const totalCollected = periodSales.reduce((sum, sale) => sum + money(sale.amountPaid), 0);
  const paidAtSale = fullPeriodSales.reduce((sum, sale) => sum + money(sale.amountPaid), 0);
  const creditRecovered = creditPeriodSales.reduce((sum, sale) => sum + money(sale.amountPaid), 0);
  const outstandingCredit = periodSales.reduce((sum, sale) => sum + money(sale.outstandingBalance), 0);
  const creditSalesTotal = creditPeriodSales.reduce((sum, sale) => sum + money(sale.totalAmount), 0);
  const cashCollected = periodSales.reduce((sum, sale) => sum + (sale.paymentMethod === "cash" ? money(sale.amountPaid) : 0), 0);
  const onlineCollected = Math.max(0, totalCollected - cashCollected);
  const creditCustomerCount = new Set(creditPeriodSales.map((sale) => sale.customerId || nameOf(sale))).size;
  const collectedPct = percentOf(totalCollected, netSales);
  const creditRecoveredPct = percentOf(creditRecovered, creditSalesTotal);

  const DATE_FILTERS: { key: DateFilter; label: string }[] = [
    { key: "all",         label: t("sales.allTime") },
    { key: "today",       label: t("sales.today") },
    { key: "yesterday",   label: t("sales.yesterday") },
    { key: "this_week",   label: t("sales.thisWeek") },
    { key: "this_month",  label: t("sales.thisMonth") ?? "This Month" },
    { key: "custom",      label: t("sales.customFilter") },
  ];

  const todayISO = pkToday();

  /** The sheet opens on the question the pill is already showing. */
  function openDateSheet() {
    setCustomOpen(dateFilter === "custom");
    setShowDateModal(true);
  }

  const TABS: { key: Tab; label: string }[] = [
    { key: "all",    label: t("sales.all") },
    { key: "credit", label: t("sales.credit") },
    { key: "paid",   label: t("sales.paid") },
  ];

  /**
   * The list as shown, as a spreadsheet: the same rows, the same order, the same figures the
   * reader can check against the screen. Nothing is re-fetched, so an export can never disagree
   * with the card above it.
   */
  async function exportSales() {
    setActionsOpen(false);
    try {
      const csv = toCsv<Sale>(
        [
          { label: t("receipt.date"), value: (s) => formatSmartDateTime(s.createdAt) },
          { label: t("sales.saleNumber"), value: (s) => s.saleNumber },
          { label: t("common.customer"), value: (s) => nameOf(s) },
          { label: t("sales.soldBy"), value: (s) => s.employeeName },
          { label: t("common.total"), value: (s) => s.totalAmount },
          { label: t("common.paid"), value: (s) => s.amountPaid },
          { label: t("common.outstanding"), value: (s) => Math.max(0, s.totalAmount - s.amountPaid) },
        ],
        filtered,
      );
      const outcome = await exportCsv(csvFileName("sales"), csv, t("admin.sales"));
      addToast(outcome === "shared" ? t("data.exportedShared") : t("data.exported"), "success");
    } catch {
      addToast(t("data.exportFailed"), "error");
    }
  }

  /** The same figures as a sentence, for a message to a partner or a supplier. */
  async function shareSummary() {
    setActionsOpen(false);
    const text =
      `${t("admin.sales")} · ${DATE_FILTERS.find((f) => f.key === dateFilter)?.label ?? ""}\n` +
      `${t("sales.netSales")}: ${formatCurrency(netSales)}\n` +
      `${t("inline.credit_sales")}: ${formatCurrency(creditSalesTotal)}\n` +
      `${t("inline.paid_sales")}: ${formatCurrency(paidAtSale)}\n` +
      `${t("hub.sales.salesReturns")}: ${formatCurrency(returnsAmount)}`;
    try {
      const outcome = await exportText(text, t("admin.sales"));
      addToast(outcome === "shared" ? t("sales.reportShared") : t("sales.reportCopied"), "success");
    } catch {
      addToast(t("sales.shareFailed"), "error");
    }
  }

  /** One receipt in the customer's words: the figures the record shows, nothing recomputed. */
  async function shareSale(sale: Sale) {
    const text = [
      `${t("sales.saleNumber")}: ${sale.saleNumber}`,
      `${t("common.customer")}: ${nameOf(sale)}`,
      `${t("receipt.date")}: ${formatSmartDateTime(sale.createdAt, now, t)}`,
      `${t("common.total")}: ${formatCurrency(sale.totalAmount)}`,
      `${t("common.paid")}: ${formatCurrency(sale.amountPaid)}`,
      `${t("common.outstanding")}: ${formatCurrency(Math.max(0, sale.totalAmount - sale.amountPaid))}`,
    ].join("\n");
    try {
      const outcome = await exportText(text, nameOf(sale));
      addToast(outcome === "shared" ? t("sales.reportShared") : t("sales.reportCopied"), "success");
    } catch {
      addToast(t("sales.shareFailed"), "error");
    }
  }

  const summary = tab === "all"
    ? {
        label: t("sales.netSales"),
        amount: netSales,
        amountTestId: "sales-net",
        subline: profitDisplayState.kind === "unknown"
          ? t("profit.addCostToSeeProfit")
          : `${profitDisplayState.kind === "atLeast" ? "≥ " : ""}${formatCurrency(Math.round(gross.profit))} ${t("admin.grossProfit").toLowerCase()}`,
        subTestId: "sales-gross-profit",
        progressLabel: t("sales.collectedSoFar"),
        progressPct: collectedPct,
        leftLabel: t("sales.paidSales"),
        leftValue: paidAtSale,
        leftTestId: "sales-paid",
        rightLabel: t("sales.outstandingCredit"),
        rightValue: outstandingCredit,
        rightTestId: "sales-credit",
      }
    : tab === "credit"
      ? {
          label: t("sales.creditSales"),
          amount: creditSalesTotal,
          amountTestId: "sales-credit-sales",
          subline: creditCustomerCount === 1
            ? t("sales.creditCustomerOne")
            : t("sales.creditCustomers", { count: String(creditCustomerCount) }),
          subTestId: "sales-credit-count",
          progressLabel: t("sales.recovered"),
          progressPct: creditRecoveredPct,
          leftLabel: t("sales.recovered"),
          leftValue: creditRecovered,
          leftTestId: "sales-recovered",
          rightLabel: t("sales.outstandingCredit"),
          rightValue: outstandingCredit,
          rightTestId: "sales-credit",
        }
      : {
          label: t("sales.totalPaid"),
          amount: totalCollected,
          amountTestId: "sales-total-paid",
          subline: t("sales.paidMix", {
            cash: formatCurrency(cashCollected),
            online: formatCurrency(onlineCollected),
          }),
          subTestId: "sales-paid-mix",
          progressLabel: t("sales.ofNetSalesCollected"),
          progressPct: collectedPct,
          leftLabel: t("sales.paidAtSale"),
          leftValue: paidAtSale,
          leftTestId: "sales-paid-at-sale",
          rightLabel: t("sales.creditRecovered"),
          rightValue: creditRecovered,
          rightTestId: "sales-credit-recovered",
        };

  return (
    <div
      className="flex flex-col w-full min-h-full"
      style={{ background: "var(--background)", direction: isUrdu ? "rtl" : "ltr" }}
    >
      <StatusBar />

      {/* Back, the section's name, and the overflow on the title row. No magnifier: the search
          field is always on the screen, so a second door to it only took a slot the actions needed. */}
      <NavHeader
        title={t("admin.sales")}
        backTo={base === "/admin" ? "/admin/settings/hub/sales" : `${base}/dashboard`}
        right={
          <SectionActionsButton
            onClick={() => setActionsOpen(true)}
            label={t("sales.actions")}
            testId="sales-actions"
          />
        }
      />

      {/* The tab row stays below the title: a track with one raised pill, the way the reference
          control reads. The labels keep the same 13px type step. The track is 48px and the pill
          40px, so the pill carries a 4px margin on every side instead of touching the track
          (owner's request, 2026-11-16). The selected pill is the app's black in both themes, as
          the reference shows — not the ink token, which flips to white in the dark theme. */}
      <div className="px-4 pt-2">
        <SegmentedTabs
          items={TABS}
          value={tab}
          onChange={setTab}
          ariaLabel={t("sales.type")}
          itemTestId={(key) => `sales-tab-${key}`}
        />
      </div>

      {/* One flat period card, with the reading chosen above: label, headline, the line that
          qualifies it, one progress line, and the two amounts that make up the headline. */}
      <div className="px-4 pt-3">
        <div
          className="rounded-[var(--radius-card)] p-4"
          style={{ background: "var(--surface)" }}
          data-testid="sales-summary"
        >
          {/* The period is the card's own control, on the line of the figure it changes — one
              tap from the number to the window behind it, and no pill competing with the list. */}
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-12" style={{ color: "var(--text-secondary)" }}>
                {summary.label}
              </p>
              <p
                className="text-28 font-bold mt-1 tabular-nums break-words"
                data-testid={summary.amountTestId}
              >
                {/* Switching All / Credit / Paid or the window changes this figure: it rolls, like
                    the dashboard's hero, so the tab and the number move as one gesture. */}
                <RollingNumber value={summary.amount} format={formatCurrency} animateOnMount />
              </p>
              <p
                className="text-12 font-medium mt-1"
                data-testid={summary.subTestId}
                style={{ color: "var(--text-secondary)" }}
              >
                <RollingNumber text={summary.subline} />
              </p>
            </div>
            <button
              type="button"
              onClick={openDateSheet}
              aria-label={t("sales.dateRange")}
              data-testid="sales-date-pill"
              className="shrink-0 flex items-center gap-1.5 h-9 ps-3 pe-2.5 rounded-full text-12 font-semibold ds-pressable mt-0.5"
              style={{ background: "var(--surface-2)", color: "var(--text-primary)" }}
            >
              <Calendar size={13} className="shrink-0" style={{ color: "var(--text-secondary)" }} />
              <span className="truncate max-w-[110px]">
                {DATE_FILTERS.find((f) => f.key === dateFilter)?.label ?? t("sales.selectedPeriod")}
              </span>
              <ChevronDown size={12} className="shrink-0" style={{ color: "var(--text-secondary)" }} />
            </button>
          </div>
          <SummaryProgress
            label={summary.progressLabel}
            pct={summary.progressPct}
            testId="sales-progress"
          />

          {/* The two amounts that make up the headline. Half the row each, so neither is tucked
              under the other's label; the same pair in every tab state. */}
          <div className="grid grid-cols-2 gap-4 mt-4">
            <div className="min-w-0">
              <p className="text-11" style={{ color: "var(--text-secondary)" }}>
                {summary.leftLabel}
              </p>
              <p className="text-17 font-bold mt-1 tabular-nums break-words" data-testid={summary.leftTestId}>
                <RollingNumber value={summary.leftValue} format={formatCurrency} />
              </p>
            </div>
            <div className="min-w-0 text-end">
              <p className="text-11" style={{ color: "var(--text-secondary)" }}>
                {summary.rightLabel}
              </p>
              <p className="text-17 font-bold mt-1 tabular-nums break-words" data-testid={summary.rightTestId}>
                <RollingNumber value={summary.rightValue} format={formatCurrency} />
              </p>
            </div>
          </div>
          {returnsAmount > 0 && (
            <p className="text-10 mt-2 text-end tabular-nums" data-testid="sales-returns-total" style={{ color: "var(--error)" }}>
              {t("hub.sales.salesReturns")} −{formatCurrency(returnsAmount)}
            </p>
          )}
        </div>
      </div>

      {/* Search and the sort/filter control on one row under the card, then the three types on the
          next row, inline. The field is always present — there is no search mode to enter and no
          magnifier in the app bar opening a second one. */}
      <div ref={searchWrapRef} className="px-4 pt-3 flex gap-2 items-center">
        <SearchBar
          containerClass="flex-1 min-w-0"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onClear={() => setQuery("")}
          placeholder={t("sales.searchPlaceholder")}
        />
        <div className="relative">
          <button
            onClick={() => setShowSortMenu(!showSortMenu)}
            aria-label={t("common.sort")}
            aria-expanded={showSortMenu}
            data-testid="sales-sort"
            className="size-10 rounded-full flex items-center justify-center shrink-0 active:opacity-70"
            style={{ background: "var(--surface-2)", color: "var(--text-primary)" }}
          >
            <SlidersHorizontal size={15} />
          </button>
          {showSortMenu && (
            <div
              ref={(el) => {
                if (el && showSortMenu) {
                  const handler = (e: MouseEvent) => { if (!el.parentElement?.contains(e.target as Node)) setShowSortMenu(false); };
                  setTimeout(() => document.addEventListener("click", handler, { once: true }), 0);
                }
              }}
              className="absolute end-0 top-12 w-52 rounded-[var(--radius-card)] shadow-xl overflow-hidden z-50"
              style={{ background: "var(--tone-card)" }}
            >
              {SORT_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  onClick={() => { setSort(opt.key); setShowSortMenu(false); }}
                  className="flex items-center justify-between w-full px-4 py-3.5 text-start transition-colors active:bg-black/5"
                  style={{ borderBottom: "1px solid var(--divider)" }}
                >
                  <span className="text-13 font-medium" style={{ color: sort === opt.key ? "var(--brand-dark)" : "var(--text-primary)" }}>
                    {opt.label}
                  </span>
                  {sort === opt.key && <Check size={16} style={{ color: "var(--brand)" }} />}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* The one action this screen exists to start, always in the same place under the search:
          a full-width resting-surface button, not a second coloured block competing with the
          figures above it. */}
      <div className="px-4 pt-2 pb-1">
        <button
          type="button"
          onClick={() => navigate(`${base}/sale`)}
          data-testid="sales-new"
          className="w-full h-12 rounded-full flex items-center justify-center gap-2 text-13 font-bold active:opacity-80"
          style={{ background: "var(--surface-2)", color: "var(--text-primary)" }}
        >
          <Plus size={16} />
          {t("saleSuccess.newSale")}
        </button>
      </div>

      {/* The narrowed view, stated once, with the way out of it. The buyer is already named on
          the pill that narrowed it, so only a filter that has no pill of its own is repeated here. */}
      {employeeFilter && (
        <div className="px-4 pb-2 flex flex-wrap items-center gap-2">
          {employeeFilter && (
            <span
              className="text-xs font-semibold ps-3 pe-2 py-1.5 rounded-full flex items-center gap-1.5"
              style={{ background: "var(--surface-2)", color: "var(--text-primary)" }}
            >
              {mockEmployees.find((e) => e.id === employeeFilter)?.name ?? t("common.employee")}
              <button
                type="button"
                onClick={() => setEmployeeFilter(null)}
                aria-label={t("common.clear")}
                className="flex items-center justify-center"
              >
                <X size={12} />
              </button>
            </span>
          )}
        </div>
      )}

      {/* Custom Date Range Modal — now carrying the five presets as well as the two dates, so the
          period pill in the header and the overflow's "Date range" are the only two doors and
          they open the same sheet. */}
      {/* One sheet, two questions (owner's reference, 2026-10-29): which period, or which
          customer. The five presets and the two dates used to be the only thing here, so narrowing
          to one buyer meant scrolling the list. Choosing Customer swaps the From/To fields out —
          they answer a different question and would only be in the way — and shows the accounts
          themselves; choosing a day swaps them back. */}
      {/* The date sheet: one row of windows, and the two days only when "Custom" is the answer.
          Before this, From and To sat under the presets at all times — two fields answering a
          question the reader had not asked — and the last chip said "Customer", which opened a
          different question entirely. */}
      <Sheet
        open={showDateModal}
        title={t("admin.selectDateRange")}
        onClose={() => setShowDateModal(false)}
        closeButton={false}
      >
        <div className="px-4 pb-2">
          {/* Wrapped, not scrolled: five window names fit two lines on a narrow phone, and a
              control the reader has to swipe sideways to discover is a control they will miss. */}
          <div className="flex flex-wrap gap-2 pb-1">
            {DATE_FILTERS.map(({ key, label }) => {
              const chosen = key === "custom" ? customOpen : !customOpen && dateFilter === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    if (key === "custom") {
                      // Stay open: the two days are the rest of this answer.
                      setCustomOpen(true);
                      return;
                    }
                    setCustomOpen(false);
                    setDateFilter(key);
                    setShowDateModal(false);
                  }}
                  aria-pressed={chosen}
                  data-testid={`sales-date-${key}`}
                  className="shrink-0 whitespace-nowrap h-10 px-4 rounded-full text-13 font-semibold transition-colors active:opacity-70"
                  style={
                    chosen
                      ? { background: "var(--brand)", color: "var(--ink-fg)" }
                      : { background: "var(--tone-sunken)", color: "var(--text-secondary)" }
                  }
                >
                  {label}
                </button>
              );
            })}
          </div>

          {customOpen && (
            <div className="mt-3">
              <div className="flex items-end gap-2">
                <div className="flex-1 min-w-0">
                  <span className="ds-section-label block mb-1">{t("admin.from")}</span>
                  <DateField
                    value={customFrom}
                    max={customTo || todayISO}
                    onChange={(next) => {
                      setCustomFrom(next);
                      if (customTo && next > customTo) setCustomTo(next);
                    }}
                    testId="sales-date-from"
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <span className="ds-section-label block mb-1">{t("admin.to")}</span>
                  <DateField
                    value={customTo}
                    min={customFrom || undefined}
                    max={todayISO}
                    onChange={setCustomTo}
                    testId="sales-date-to"
                  />
                </div>
              </div>
              <div className="flex gap-2 mt-3">
                <button
                  type="button"
                  onClick={() => { setCustomFrom(""); setCustomTo(""); }}
                  data-testid="sales-date-clear"
                  className="flex-1 h-12 rounded-full text-13 font-semibold ds-pressable"
                  style={{ background: "var(--surface-2)", color: "var(--text-secondary)" }}
                >
                  {t("reports.clear")}
                </button>
                <button
                  type="button"
                  disabled={!customFrom || !customTo || customFrom > customTo}
                  onClick={() => { setDateFilter("custom"); setShowDateModal(false); }}
                  data-testid="sales-date-apply"
                  className="flex-1 h-12 rounded-full text-13 font-bold ds-pressable disabled:opacity-45"
                  style={{ background: "var(--text-primary)", color: "var(--background)" }}
                >
                  {t("reports.apply")}
                </button>
              </div>
            </div>
          )}
        </div>
      </Sheet>

      {/* The overflow. It never repeats the type filter that is already a visible pill row;
          what is left is what the screen cannot do in a tap. Grouped cards, no heading — the
          app's one action-sheet grammar. */}
      <SectionActionsSheet
        open={actionsOpen}
        onClose={() => setActionsOpen(false)}
        title={t("sales.actions")}
        groups={[
          {
            id: "sell",
            title: "",
            actions: [
              {
                id: "new-sale",
                icon: Plus,
                title: t("hub.sales.new"),
                description: t("hub.sales.newHint"),
                onClick: () => {
                  setActionsOpen(false);
                  navigate(`${base}/sale`);
                },
              },
              {
                id: "new-invoice",
                icon: ClipboardList,
                title: t("invoice.new"),
                onClick: () => {
                  setActionsOpen(false);
                  navigate(`${base}/invoices/new`);
                },
              },
            ],
          },
          {
            id: "window",
            title: "",
            actions: [
              {
                id: "date",
                icon: CalendarRange,
                title: t("sales.dateRange"),
                description: t("sales.dateRangeHint"),
                onClick: () => {
                  setActionsOpen(false);
                  openDateSheet();
                },
              },
              {
                id: "export",
                icon: Download,
                title: t("data.export"),
                description: t("data.exportHint"),
                onClick: () => { void exportSales(); },
              },
              {
                id: "share",
                icon: Share,
                title: t("sales.shareReport"),
                description: t("sales.shareReportHint"),
                onClick: () => { void shareSummary(); },
              },
            ],
          },
          {
            id: "more",
            title: "",
            actions: [
              {
                id: "report",
                icon: BarChart3,
                title: t("hub.sales.reportTitle"),
                onClick: () => {
                  setActionsOpen(false);
                  navigate(`${base}/settings/hub/sales`);
                },
              },
              {
                id: "returns",
                icon: Undo2,
                title: t("hub.sales.returns"),
                onClick: () => {
                  setActionsOpen(false);
                  navigate(`${base}/history/returns`);
                },
              },
              {
                id: "history",
                icon: History,
                title: t("hub.sales.viewAllSales"),
                onClick: () => {
                  setActionsOpen(false);
                  navigate(`${base}/history/sales`);
                },
              },
            ],
          },
        ]}
      />


      {/* Sales list with date sections */}
      {!ready ? (
        <SkeletonList rows={5} tile />
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center py-16 gap-3">
          <ClipboardList size={28} className="mx-auto block" style={{ color: "var(--text-tertiary)" }} />
          <p className="text-sm font-semibold" style={{ color: "var(--text-primary)" }}>{t("sales.noSales")}</p>
        </div>
      ) : (
        <div className="flex flex-col pb-8">
          {groupSalesByDateSections(preview, now).map((section) => (
            <div key={section.label} className="mt-4">
              <div className="px-4 mb-2">
                <p className="ds-section-label" style={{ color: "var(--text-secondary)" }}>
                  {section.label === "Today"
                    ? t("sales.today")
                    : section.label === "Yesterday"
                      ? t("sales.yesterday")
                      : section.label === "This Week"
                        ? t("sales.thisWeek")
                        : section.label === "This Month"
                          ? t("sales.thisMonth")
                          : t("sales.earlier")}
                </p>
              </div>
              <ListCard className="mx-4">
                {section.sales.map((sale) => {
                  const cImg = getCustomerImg(sale.customerId);
                  const cBg = initBgColor(nameOf(sale));
                  return (
                  <div
                    key={sale.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => navigate(`${base}/sales/${sale.id}`)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        navigate(`${base}/sales/${sale.id}`);
                      }
                    }}
                  >
                  <ListRow
                    tile={
                      <Photo
                        src={cImg}
                        alt={nameOf(sale)}
                        className="size-10 rounded-full object-cover shrink-0"
                        fallback={
                          <div className="size-10 rounded-full shrink-0 flex items-center justify-center text-sm font-bold" style={{ background: cBg, color: "#fff" }}>
                            {(nameOf(sale) || '?').charAt(0).toUpperCase()}
                          </div>
                        }
                      />
                    }
                    trailing={
                      <div className="flex items-center gap-1 shrink-0">
                        <div className="flex flex-col items-end gap-1 shrink-0">
                          <span className="text-14 font-bold" style={{ color: "var(--text-primary)" }}>
                            <RollingNumber text={formatCurrency(sale.totalAmount)} />
                          </span>
                          {sale.paymentType !== "full" ? (
                            <span className="text-10 font-semibold px-1.5 py-0.5 rounded-full" style={{ background: "rgba(239,68,68,0.1)", color: "#ef4444" }}>
                              {t("common.creditTag")}
                            </span>
                          ) : (
                            <span className="text-10 font-semibold px-1.5 py-0.5 rounded-full" style={{ background: "rgba(132,204,22,0.15)", color: "var(--brand-dark)" }}>
                              {t("common.paidTag")}
                            </span>
                          )}
                        </div>
                        <div onClick={(event) => event.stopPropagation()}>
                          <OverflowMenu
                            testId={`sale-actions-${sale.id}`}
                            label={t("data.moreActions")}
                            title={nameOf(sale)}
                            actions={[
                              {
                                icon: ExternalLink,
                                label: t("sales.openSale"),
                                onClick: () => navigate(`${base}/sales/${sale.id}`),
                              },
                              {
                                icon: Undo2,
                                label: t("sales.returnItems"),
                                onClick: () => navigate(`${base}/sales/${sale.id}/return`),
                              },
                              ...(sale.paymentType !== "full" && sale.customerId
                                ? [
                                    {
                                      icon: ClipboardList,
                                      label: t("customers.recordPayment"),
                                      onClick: () => navigate(`${base}/customers/${sale.customerId}/record-payment`),
                                    },
                                  ]
                                : []),
                              {
                                icon: Share,
                                label: t("sales.shareReceipt"),
                                onClick: () => void shareSale(sale),
                              },
                            ]}
                          />
                        </div>
                      </div>
                    }
                  >
                    <div className="min-w-0">
                      <p className="text-13 font-bold truncate" style={{ color: "var(--text-primary)" }}>{nameOf(sale)}</p>
                      <p className="text-10 mt-0.5" style={{ color: "var(--text-secondary)" }}>{formatSmartDateTime(sale.createdAt, now, t)}</p>
                      <p className="text-11 font-medium mt-0.5" style={{ color: "var(--text-secondary)" }}>{t("saleDetail.soldBy")}: {sale.employeeName}</p>
                    </div>
                  </ListRow>
                  </div>
                  );
                })}
              </ListCard>
            </div>
          ))}

          {/* The rest of the book, one tap away. A text door rather than a filled block: the
              rows above are the record, and this is only where the record continues. */}
          <button
            type="button"
            onClick={() => navigate(`${base}/history/sales`)}
            data-testid="sales-view-all"
            className="mx-4 mt-5 flex items-center justify-center gap-1.5 text-13 font-semibold ds-pressable"
            style={{ color: "var(--text-primary)" }}
          >
            {t("hub.sales.viewAllSales")}
            <ArrowRight size={14} className="ds-glyph-sm" />
          </button>
        </div>
      )}
    </div>
  );
}
