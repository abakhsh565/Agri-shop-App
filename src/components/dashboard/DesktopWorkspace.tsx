import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CalendarClock,
  Check,
  ChevronRight,
  CreditCard,
  FileText,
  MapPin,
  Package,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Store,
  Truck,
  UserRound,
  Users,
  Wallet,
} from "lucide-react";
import { useT } from "@/lib/i18n";
import { useAuthStore } from "@/stores/authStore";
import { useProductsStore } from "@/stores/productsStore";
import { useCustomersStore } from "@/stores/customersStore";
import { useEmployeesStore } from "@/stores/employeesStore";
import { useCartStore } from "@/stores/cartStore";
import { useShopStore } from "@/stores/shopStore";
import { useUIStore } from "@/stores/uiStore";
import { useNotificationStore, type AppNotification } from "@/stores/notificationStore";
import { notificationRoute } from "@/lib/notificationRoute";
import { notificationIcon } from "@/lib/notificationIcon";
import { inventoryCounts } from "@/lib/inventoryView";
import { pkAddDays, pkToday } from "@/lib/pkDate";
import { formatCurrency, formatSmartDateTime, translateNotification } from "@/lib/formatters";
import { getCreditRequestsDB, type LocalCreditRequest } from "@/lib/localGroupRegistry";
import Sheet from "@/components/ui/Sheet";
import RecordPaymentTargetSheet from "@/components/payments/RecordPaymentTargetSheet";
import PerformanceDatePicker, {
  presetRangeFor,
  type DayRange,
  type PresetKey,
} from "@/components/dashboard/PerformanceDatePicker";
import {
  useBranchPeriodReport,
  useSalesSeries,
  useSetupProgress,
} from "@/lib/branchReports";
import WebModules from "@/web/WebModules";

/**
 * The admin home on a laptop.
 *
 * THE SHAPE. The owner asked for the setup-and-performance board a modern point-of-sale shows
 * (screenshots supplied 2026-12-11): a short setup checklist at the top, then one performance
 * card with a date control, a comparison control and a chart, and a quick-actions rail beside it.
 * This screen is that board, drawn with the app's own tokens.
 *
 * WHERE EVERY NUMBER COMES FROM. Nothing here is invented to fill the card:
 *   • gross sales, discounts, returns and net sales come from `get_branch_period_report`;
 *   • the line, the transaction count and the credit given come from `get_sales_series` (0387),
 *     which reads the same window and the same readable branches — one source per fact, so the
 *     chart and the totals above it cannot describe two different businesses;
 *   • the setup steps are ticked by `get_setup_progress` (0387), counts of records that exist.
 * A null figure is drawn as "—", never as zero: "not readable" and "nothing sold" are not the
 * same statement.
 */

type CompareKey = "prior" | "sameWeekday" | "fourWeeks" | "fiftyTwoWeeks" | "priorYear";

const DISMISSED_KEY = "agrishop.dashboard.setupDismissed";

function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000) + 1;
}

function shiftRange(range: DayRange, delta: number): DayRange {
  return { from: pkAddDays(range.from, delta), to: pkAddDays(range.to, delta) };
}

/** A readable day, built from the plain PK day with fixed UTC noon so no offset can move it. */
function shortDay(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

export default function DesktopWorkspace() {
  const t = useT();
  const navigate = useNavigate();

  const user = useAuthStore((s) => s.user);

  const products = useProductsStore((s) => s.products);
  const productsReady = useProductsStore((s) => s.ready);
  const loadProducts = useProductsStore((s) => s.load);
  const customers = useCustomersStore((s) => s.customers);
  const customersReady = useCustomersStore((s) => s.ready);
  const loadCustomers = useCustomersStore((s) => s.load);
  const approveCreditLimitRequest = useCustomersStore((s) => s.approveCreditLimitRequest);
  const employees = useEmployeesStore((s) => s.employees);
  const employeesReady = useEmployeesStore((s) => s.ready);
  const loadEmployees = useEmployeesStore((s) => s.load);
  const drafts = useCartStore((s) => s.drafts);
  const addToast = useUIStore((s) => s.addToast);

  const notifications = useNotificationStore((s) => s.items);
  const markOneRead = useNotificationStore((s) => s.markOneRead);

  const [payOpen, setPayOpen] = useState(false);
  const [requests, setRequests] = useState<LocalCreditRequest[] | null>(null);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [approveFailed, setApproveFailed] = useState(false);

  useEffect(() => {
    if (!productsReady) void loadProducts();
    if (!customersReady) void loadCustomers();
    if (!employeesReady) void loadEmployees();
  }, [
    productsReady,
    loadProducts,
    customersReady,
    loadCustomers,
    employeesReady,
    loadEmployees,
  ]);

  useEffect(() => {
    let live = true;
    getCreditRequestsDB()
      .then((rows) => {
        if (live) setRequests(rows);
      })
      .catch(() => {
        if (live) setRequests([]);
      });
    return () => {
      live = false;
    };
  }, []);

  const stock = useMemo(() => inventoryCounts(products), [products]);

  const pending = useMemo(
    () => (requests ?? []).filter((r) => r.status === "pending"),
    [requests],
  );

  const greetingKey =
    new Date().getHours() < 12
      ? "dashboard.greeting.morning"
      : new Date().getHours() < 17
        ? "dashboard.greeting.afternoon"
        : "dashboard.greeting.evening";
  const firstName = (user?.name ?? "").trim().split(/\s+/)[0] ?? "";

  const today = pkToday();
  // The six counts are the working branch's (0393), so a branch switch re-reads them.
  const activeBranchId = useShopStore((s) => s.activeBranchId);
  const setup = useSetupProgress(`${today}:${activeBranchId ?? ""}`);
  const progress = setup.progress;

  /* ── Setup checklist ─────────────────────────────────────────────────── */

  const [dismissed, setDismissed] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(DISMISSED_KEY);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
    } catch {
      return [];
    }
  });

  function dismissStep(id: string) {
    const next = [...new Set([...dismissed, id])];
    setDismissed(next);
    try {
      localStorage.setItem(DISMISSED_KEY, JSON.stringify(next));
    } catch {
      /* A full or blocked store must not stop the reader from dismissing a card. */
    }
  }

  // The database counts what the business has; the lists are only a first-paint fallback while
  // that count is still on its way.
  // The checklist is ticked by the database's own counts only. A cached list is not the record
  // this widget claims to show: before the count lands, nothing is ticked (rather than ticking a
  // step from whatever one branch happened to hold), and a failed read says so.
  const hasProducts = (progress?.products ?? 0) > 0;
  const hasCustomers = (progress?.customers ?? 0) > 0;
  const hasSale = (progress?.sales ?? 0) > 0;
  const hasTeam = (progress?.team ?? 0) > 0;
  const hasCreditLimit = (progress?.creditLimits ?? 0) > 0;
  const hasBranches = (progress?.branches ?? 0) > 1;

  const setupSteps = [
    {
      key: "product",
      done: hasProducts,
      icon: Package,
      to: "/admin/inventory/new",
      title: t("workspace.setup.product.title"),
      body: t("workspace.setup.product.body"),
      action: t("workspace.setup.product.action"),
    },
    {
      key: "customer",
      done: hasCustomers,
      icon: UserRound,
      to: "/admin/customers/new",
      title: t("workspace.setup.customer.title"),
      body: t("workspace.setup.customer.body"),
      action: t("workspace.setup.customer.action"),
    },
    {
      key: "sale",
      done: hasSale,
      icon: ShoppingBag,
      to: "/admin/sale",
      title: t("workspace.setup.sale.title"),
      body: t("workspace.setup.sale.body"),
      action: t("workspace.setup.sale.action"),
    },
    {
      key: "employee",
      done: hasTeam,
      icon: Users,
      to: "/admin/settings/hub/people/employees",
      title: t("workspace.setup.employee.title"),
      body: t("workspace.setup.employee.body"),
      action: t("workspace.setup.employee.action"),
    },
    {
      key: "credit",
      done: hasCreditLimit,
      icon: CreditCard,
      to: "/admin/customers",
      title: t("workspace.setup.credit.title"),
      body: t("workspace.setup.credit.body"),
      action: t("workspace.setup.credit.action"),
    },
    {
      key: "branch",
      done: hasBranches,
      icon: Store,
      to: "/admin/settings/hub/branches",
      title: t("workspace.setup.branch.title"),
      body: t("workspace.setup.branch.body"),
      action: t("workspace.setup.branch.action"),
    },
  ];

  const doneCount = setupSteps.filter((step) => step.done).length;
  const allDone = doneCount === setupSteps.length;
  const openSteps = setupSteps
    .filter((step) => !step.done && !dismissed.includes(step.key))
    .slice(0, 4);

  const presets: { key: PresetKey; label: string }[] = [
    { key: "today", label: t("workspace.perf.today") },
    { key: "yesterday", label: t("workspace.perf.yesterday") },
    { key: "thisWeek", label: t("workspace.perf.thisWeek") },
    { key: "lastWeek", label: t("workspace.perf.lastWeek") },
    { key: "thisMonth", label: t("workspace.perf.thisMonth") },
    { key: "lastMonth", label: t("workspace.perf.lastMonth") },
    { key: "thisYear", label: t("workspace.perf.thisYear") },
    { key: "lastYear", label: t("workspace.perf.lastYear") },
  ];
  const presetLabel = (key: PresetKey | "custom") =>
    key === "custom"
      ? t("workspace.perf.custom")
      : (presets.find((option) => option.key === key)?.label ?? t("workspace.perf.today"));

  /* ── Performance range and comparison ────────────────────────────────── */

  const [preset, setPreset] = useState<PresetKey | "custom">("today");
  const [range, setRange] = useState<DayRange>({ from: today, to: today });
  const [compare, setCompare] = useState<CompareKey>("prior");
  const [pickOpen, setPickOpen] = useState<"date" | "compare" | null>(null);
  /** The figure whose working is open, by tile key. A figure with no screen still answers. */
  const [figureOpen, setFigureOpen] = useState<string | null>(null);

  const compareRange = useMemo(() => {
    if (compare === "sameWeekday") return shiftRange(range, -7);
    if (compare === "fourWeeks") return shiftRange(range, -28);
    if (compare === "fiftyTwoWeeks") return shiftRange(range, -364);
    if (compare === "priorYear") return shiftRange(range, -365);
    return shiftRange(range, -daysBetween(range.from, range.to));
  }, [compare, range]);

  const singleDay = range.from === range.to;
  const compareOptions: CompareKey[] = [
    "prior",
    "sameWeekday",
    "fourWeeks",
    "fiftyTwoWeeks",
    "priorYear",
  ];

  const compareName = (key: CompareKey) =>
    key === "prior"
      ? singleDay
        ? t("workspace.perf.priorDay")
        : t("workspace.perf.priorPeriod")
      : key === "sameWeekday"
        ? t("workspace.perf.priorWeekday")
        : key === "fourWeeks"
          ? t("workspace.perf.fourWeeks")
          : key === "fiftyTwoWeeks"
            ? t("workspace.perf.fiftyTwoWeeks")
            : t("workspace.perf.priorYear");

  /* ── The reads ───────────────────────────────────────────────────────── */

  const report = useBranchPeriodReport(range.from, range.to, today);
  const compareReport = useBranchPeriodReport(compareRange.from, compareRange.to, today);
  const series = useSalesSeries(range.from, range.to, today);
  const seriesBefore = useSalesSeries(compareRange.from, compareRange.to, today);

  function sumBy(rows: typeof report.rows, key: "grossSales" | "discounts" | "returns" | "netSales") {
    if (!rows) return null;
    let total: number | null = null;
    for (const row of rows) {
      const value = row[key];
      if (value == null) continue;
      total = (total ?? 0) + value;
    }
    return total;
  }

  const gross = sumBy(report.rows, "grossSales");
  const discounts = sumBy(report.rows, "discounts");
  const returns = sumBy(report.rows, "returns");
  const net = sumBy(report.rows, "netSales");

  const grossBefore = sumBy(compareReport.rows, "grossSales");
  const discountsBefore = sumBy(compareReport.rows, "discounts");
  const returnsBefore = sumBy(compareReport.rows, "returns");
  const netBefore = sumBy(compareReport.rows, "netSales");

  const count = series.rows ? series.rows.reduce((sum, row) => sum + row.bills, 0) : null;
  const countBefore = seriesBefore.rows
    ? seriesBefore.rows.reduce((sum, row) => sum + row.bills, 0)
    : null;
  const credit = series.rows ? series.rows.reduce((sum, row) => sum + row.credit, 0) : null;
  const creditBefore = seriesBefore.rows
    ? seriesBefore.rows.reduce((sum, row) => sum + row.credit, 0)
    : null;

  const average = net != null && count ? net / count : null;
  const averageBefore = netBefore != null && countBefore ? netBefore / countBefore : null;

  /* ── The chart ───────────────────────────────────────────────────────── */

  const chart = useMemo(() => {
    const labels: string[] = [];
    const current: number[] = [];
    const previous: number[] = [];

    if (singleDay) {
      for (let hour = 0; hour < 24; hour++) {
        const clock = hour % 12 === 0 ? 12 : hour % 12;
        labels.push(`${clock}${hour < 12 ? "am" : "pm"}`);
        current.push(0);
        previous.push(0);
      }
    } else {
      const length = Math.max(1, daysBetween(range.from, range.to));
      for (let i = 0; i < length; i++) {
        labels.push(pkAddDays(range.from, i).slice(5).replace("-", "/"));
        current.push(0);
        previous.push(0);
      }
    }

    for (const row of series.rows ?? []) {
      const index = singleDay
        ? Number(row.slot.slice(11, 13))
        : daysBetween(range.from, row.slot.slice(0, 10)) - 1;
      if (index >= 0 && index < current.length) current[index] += row.gross;
    }
    for (const row of seriesBefore.rows ?? []) {
      const index = singleDay
        ? Number(row.slot.slice(11, 13))
        : daysBetween(compareRange.from, row.slot.slice(0, 10)) - 1;
      if (index >= 0 && index < previous.length) previous[index] += row.gross;
    }

    const peak = Math.max(...current, ...previous, 0);
    return { labels, current, previous, peak, empty: peak === 0 };
  }, [singleDay, range, compareRange, series.rows, seriesBefore.rows]);

  function linePath(values: number[]): string {
    if (values.length === 0) return "";
    return values
      .map((value, index) => {
        const x = values.length === 1 ? 0 : (index / (values.length - 1)) * 100;
        const y = 100 - (value / chart.peak) * 88 - 6;
        return `${index === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`;
      })
      .join(" ");
  }

  const areaPath = `${linePath(chart.current)} L100,100 L0,100 Z`;

  const chartTicks = useMemo(() => {
    if (singleDay) {
      return [0, 6, 12, 18, 23].map((hour) => chart.labels[hour]).filter(Boolean);
    }
    const countTicks = Math.min(6, chart.labels.length);
    if (countTicks === 0) return [];
    return Array.from({ length: countTicks }, (_, index) => {
      const at = Math.round((index / Math.max(1, countTicks - 1)) * (chart.labels.length - 1));
      return chart.labels[at];
    });
  }, [chart.labels, singleDay]);

  /* ── Metric tiles ────────────────────────────────────────────────────── */

  const money = (value: number | null) => (value == null ? "—" : formatCurrency(value));

  /*
   * EACH TILE OPENS THE RECORD LIST BEHIND ITS OWN NUMBER (owner, 2026-12-11).
   *
   * Every tile used to point at one of two screens, so "Gross sales" and "Transactions" both
   * opened the bill book: two different numbers, one destination. The mapping is now by the
   * question the number answers:
   *   money figures (gross, net, average, discounts) → the sales report for that window;
   *   a count of bills                                → the bills themselves;
   *   credit given                                    → the customers who owe it.
   * The window is carried in the address, so the screen opens on the period the tile describes
   * instead of resetting to today.
   */
  const rangeQuery = `?from=${range.from}&to=${range.to}`;
  type PerfTile = {
    key: string;
    label: string;
    value: string;
    now: number | null;
    before: number | null;
    to: string | null;
    parts?: () => { label: string; value: string }[];
  };
  const tiles: PerfTile[] = [
    {
      key: "gross",
      label: t("workspace.perf.gross"),
      value: money(gross),
      now: gross,
      before: grossBefore,
      to: `/admin/reports${rangeQuery}`,
    },
    {
      key: "count",
      label: t("workspace.web.bills"),
      value: count == null ? "—" : String(count),
      now: count,
      before: countBefore,
      to: `/admin/sales${rangeQuery}`,
    },
    {
      key: "net",
      label: t("workspace.perf.net"),
      value: money(net),
      now: net,
      before: netBefore,
      to: `/admin/reports/profit${rangeQuery}`,
    },
    {
      /*
       * A FIGURE WITHOUT A LIST STILL OPENS ITS OWN WORKING (owner, 2026-12-13).
       *
       * Average sale, discounts and returns used to be plain text: the owner pressed them and
       * nothing happened, so the number dead-ended. A tile that has no list of its own now opens
       * the figures it was counted from, and carries the press on to the bills of that window.
       */
      key: "average",
      label: t("workspace.perf.average"),
      value: money(average),
      now: average,
      before: averageBefore,
      to: null,
      parts: () => [
        { label: t("workspace.perf.net"), value: money(net) },
        { label: t("workspace.web.bills"), value: count == null ? "—" : String(count) },
      ],
    },
    {
      key: "discount",
      label: t("profit.discountsGiven"),
      value: money(discounts),
      now: discounts,
      before: discountsBefore,
      to: null,
      parts: () => [{ label: t("workspace.perf.gross"), value: money(gross) }],
    },
    {
      key: "return",
      label: t("hub.sales.returns"),
      value: money(returns),
      now: returns,
      before: returnsBefore,
      to: null,
      parts: () => [{ label: t("workspace.perf.gross"), value: money(gross) }],
    },
    {
      key: "credit",
      label: t("workspace.perf.credit"),
      value: money(credit),
      now: credit,
      before: creditBefore,
      to: "/admin/customers/outstanding",
    },
  ];

  /* ── Quick actions and the other cards ───────────────────────────────── */

  const quickActions = [
    { key: "sale", label: t("workspace.quick.newSale"), icon: Plus, run: () => navigate("/admin/sale") },
    {
      key: "payment",
      label: t("workspace.quick.recordPayment"),
      icon: CreditCard,
      run: () => setPayOpen(true),
    },
    {
      key: "product",
      label: t("workspace.quick.addProduct"),
      icon: Package,
      run: () => navigate("/admin/inventory/new"),
    },
    {
      key: "purchase",
      label: t("workspace.item.recordPurchase"),
      icon: Truck,
      run: () => navigate("/admin/purchases/new"),
    },
    {
      key: "customer",
      label: t("workspace.item.newCustomer"),
      icon: UserRound,
      run: () => navigate("/admin/customers/new"),
    },
    {
      key: "invoice",
      label: t("workspace.quick.newInvoice"),
      icon: FileText,
      run: () => navigate("/admin/invoices/new"),
    },
    {
      key: "money",
      label: t("workspace.quick.recordMoney"),
      icon: Wallet,
      run: () => navigate("/admin/settings/hub/finance"),
    },
  ];

  const workCards = [
    {
      key: "credit",
      title: t("workspace.work.credit"),
      body: t("workspace.work.creditBody", { count: String(pending.length) }),
      icon: ShieldCheck,
      to: "/admin/customers/credit-requests",
    },
    {
      key: "low",
      title: t("workspace.work.lowStock"),
      body: t("workspace.work.lowStockBody", { count: String(stock.low + stock.out) }),
      icon: AlertTriangle,
      to: "/admin/alerts/inventory",
    },
    {
      key: "expiring",
      title: t("workspace.work.expiring"),
      body: t("workspace.work.expiringBody", { count: String(stock.expiring) }),
      icon: CalendarClock,
      to: "/admin/alerts/expiry",
    },
    {
      key: "drafts",
      title: t("workspace.work.drafts"),
      body: t("workspace.work.draftsBody", { count: String(drafts.length) }),
      icon: ShoppingBag,
      to: "/admin/sale/carts",
    },
  ];

  const latest = notifications.slice(0, 6);

  useEffect(() => {
    if (!pickOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPickOpen(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pickOpen]);

  async function handleApprove(request: LocalCreditRequest) {
    if (!user) return;
    setApproveFailed(false);
    setApprovingId(request.id);
    try {
      // The store's method, not the database function directly: it re-reads the customers after
      // the grant, so the limit this screen shows next is the limit the customer now has.
      await approveCreditLimitRequest(request.id, user.name || user.id);
      setRequests(await getCreditRequestsDB());
      addToast(t("workspace.attention.approved"), "success");
    } catch {
      setApproveFailed(true);
    } finally {
      setApprovingId(null);
    }
  }

  function openNotification(n: AppNotification) {
    if (!n.read) void markOneRead(n.id);
    const to = notificationRoute(n, "/admin");
    if (to) navigate(to);
  }

  // Nothing is drawn until the count has landed: an unread business and an empty one both look
  // like zero, and a checklist that opens on six unticked steps before the read arrives tells a
  // trading shop it has done nothing.
  const showSetup = progress !== null && openSteps.length > 0;
  const performanceFailed =
    report.failed || compareReport.failed || series.failed || seriesBefore.failed;

  return (
    <div className="w-full min-w-0">
      <header className="mb-6">
        <h1 className="text-22 font-semibold leading-tight">
          {showSetup
            ? t("workspace.setup.title")
            : t("workspace.greeting", { greeting: t(greetingKey), name: firstName })}
        </h1>
        <p className="mt-1 text-12 text-muted-foreground">
          {showSetup
            ? t("workspace.setup.count", {
                done: String(doneCount),
                total: String(setupSteps.length),
              })
            : t("workspace.greetingSub")}
        </p>
      </header>

      {setup.failed && progress === null && (
        <div className="mb-6 rounded-2xl border border-border bg-card px-4 py-3 text-12 text-muted-foreground">
          {t("workspace.web.readFailed")}
        </div>
      )}

      {showSetup && (
        <section className="mb-6 grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
          {openSteps.map((step, index) => {
            const Icon = step.icon;
            const upNext = index === 0;
            return (
              <article
                key={step.key}
                className="flex flex-col rounded-2xl border border-border bg-card p-5"
              >
                <div className="flex items-center gap-2">
                  <Icon
                    size={18}
                    className={upNext ? "text-[var(--brand-dark)]" : "text-muted-foreground"}
                  />
                  {upNext && (
                    <span className="text-10 font-semibold uppercase tracking-wide text-[var(--brand-dark)]">
                      {t("workspace.setup.upNext")}
                    </span>
                  )}
                </div>
                <h2 className="mt-3 text-15 font-semibold">{step.title}</h2>
                <p className="mt-1.5 flex-1 text-12 leading-relaxed text-muted-foreground">
                  {step.body}
                </p>
                <div className="mt-4 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => navigate(step.to)}
                    className={`inline-flex h-9 items-center rounded-lg px-3.5 text-12 font-semibold transition-colors ${
                      upNext
                        ? "bg-foreground text-background hover:opacity-90"
                        : "bg-muted text-foreground hover:bg-[var(--tone-sunken)]"
                    }`}
                  >
                    {step.action}
                  </button>
                  <button
                    type="button"
                    onClick={() => dismissStep(step.key)}
                    className="h-9 rounded-lg px-3 text-12 font-medium text-muted-foreground hover:text-foreground"
                  >
                    {t("workspace.setup.dismiss")}
                  </button>
                </div>
              </article>
            );
          })}
        </section>
      )}

      {!showSetup && allDone && (
        <div className="mb-6 flex items-center gap-2.5 rounded-2xl border border-border bg-card px-4 py-3">
          <span className="flex size-6 items-center justify-center rounded-full bg-[var(--brand-tint)] text-[var(--brand-dark)]">
            <Check size={13} />
          </span>
          <p className="text-12 text-muted-foreground">{t("workspace.setup.allDone")}</p>
        </div>
      )}

      <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0">
          {/* Performance */}
          <section className="mb-5 rounded-2xl border border-border bg-card p-5">
            <h2 className="text-17 font-semibold">{t("workspace.perf.title")}</h2>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setPickOpen(pickOpen === "date" ? null : "date")}
                  aria-expanded={pickOpen === "date"}
                  aria-haspopup="dialog"
                  className="flex h-9 items-center gap-2 rounded-lg border border-border px-3 text-12 hover:border-[var(--brand)]"
                >
                  <span className="text-muted-foreground">{t("workspace.perf.date")}</span>
                  <span className="font-semibold">{presetLabel(preset)}</span>
                </button>

                {pickOpen === "date" && (
                  <div
                    role="dialog"
                    aria-label={t("workspace.perf.date")}
                    className="absolute start-0 top-full z-50 mt-2 w-[560px] max-w-[calc(100vw-32px)] rounded-2xl border border-border bg-card p-4 shadow-xl"
                  >
                    <PerformanceDatePicker
                      value={range}
                      preset={preset}
                      onPickPreset={(key) => {
                        setPreset(key);
                        setRange(presetRangeFor(key, today));
                        setPickOpen(null);
                      }}
                      onPickRange={(next) => {
                        setPreset("custom");
                        setRange(next);
                        setPickOpen(null);
                      }}
                    />
                  </div>
                )}
              </div>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setPickOpen(pickOpen === "compare" ? null : "compare")}
                  aria-expanded={pickOpen === "compare"}
                  aria-haspopup="listbox"
                  className="flex h-9 items-center gap-2 rounded-lg border border-border px-3 text-12 hover:border-[var(--brand)]"
                >
                  <span className="text-muted-foreground">{t("workspace.perf.compare")}</span>
                  <span className="font-semibold">{compareName(compare)}</span>
                </button>

                {pickOpen === "compare" && (
                  <div
                    role="listbox"
                    aria-label={t("workspace.perf.compare")}
                    className="absolute start-0 top-full z-50 mt-2 w-[340px] max-w-[calc(100vw-32px)] rounded-2xl border border-border bg-card p-1.5 shadow-xl"
                  >
                    {compareOptions
                      .filter((key) => singleDay || key !== "sameWeekday")
                      .map((key) => {
                        const testRange =
                          key === "sameWeekday"
                            ? shiftRange(range, -7)
                            : key === "fourWeeks"
                              ? shiftRange(range, -28)
                              : key === "fiftyTwoWeeks"
                                ? shiftRange(range, -364)
                                : key === "priorYear"
                                  ? shiftRange(range, -365)
                                  : shiftRange(range, -daysBetween(range.from, range.to));
                        const dateText =
                          testRange.from === testRange.to
                            ? shortDay(testRange.from)
                            : `${shortDay(testRange.from)} – ${shortDay(testRange.to)}`;
                        return (
                          <button
                            key={key}
                            type="button"
                            role="option"
                            aria-selected={compare === key}
                            onClick={() => {
                              setCompare(key);
                              setPickOpen(null);
                            }}
                            className={`flex w-full items-center justify-between gap-4 rounded-lg px-3 py-2 text-start text-12 hover:bg-muted ${
                              compare === key ? "bg-muted font-semibold" : ""
                            }`}
                          >
                            <span>{compareName(key)}</span>
                            <span className="shrink-0 text-muted-foreground">{dateText}</span>
                          </button>
                        );
                      })}
                  </div>
                )}
              </div>

              <span className="flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-12">
                <MapPin size={13} className="text-muted-foreground" />
                <span className="text-muted-foreground">{t("workspace.perf.branch")}</span>
                <span className="font-semibold">{t("workspace.perf.allBranches")}</span>
              </span>
            </div>

            {pickOpen && (
              <button
                type="button"
                aria-label={t("common.close")}
                onClick={() => setPickOpen(null)}
                className="fixed inset-0 z-40 cursor-default bg-transparent"
              />
            )}

            <div className="mt-5 grid gap-6 lg:grid-cols-[200px_minmax(0,1fr)]">
              <div>
                <p className="text-12 text-muted-foreground">{t("workspace.perf.netSales")}</p>
                <p className="mt-1 text-28 font-semibold leading-none tabular-nums">{money(net)}</p>
                <div className="mt-2">
                  <Delta now={net} before={netBefore} label={t("workspace.perf.netSales")} />
                </div>
              </div>

              <div className="relative min-w-0">
                <div className="relative h-[170px] w-full">
                  <svg
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    className="absolute inset-0 h-full w-full"
                    aria-hidden="true"
                  >
                    {[25, 50, 75].map((line) => (
                      <line
                        key={line}
                        x1="0"
                        x2="100"
                        y1={line}
                        y2={line}
                        stroke="var(--border)"
                        strokeWidth="0.4"
                        vectorEffect="non-scaling-stroke"
                      />
                    ))}
                    {!chart.empty && (
                      <>
                        <path d={areaPath} fill="var(--brand)" fillOpacity="0.10" />
                        <path
                          d={linePath(chart.previous)}
                          fill="none"
                          stroke="var(--muted-foreground)"
                          strokeOpacity="0.55"
                          strokeWidth="1.5"
                          strokeDasharray="4 3"
                          vectorEffect="non-scaling-stroke"
                        />
                        <path
                          d={linePath(chart.current)}
                          fill="none"
                          stroke="var(--brand)"
                          strokeWidth="2"
                          vectorEffect="non-scaling-stroke"
                        />
                      </>
                    )}
                  </svg>
                  {chart.empty && (
                    <div className="absolute inset-0 flex items-center justify-center">
                      <span className="rounded-full border border-border bg-card px-3 py-1 text-11 text-muted-foreground shadow-sm">
                        {/* "No data" is a statement about the shop. Say it only when the read
                            answered; a failed read is a different fact and gets its own words. */}
                        {performanceFailed
                          ? t("workspace.web.readFailed")
                          : t("workspace.perf.noData")}
                      </span>
                    </div>
                  )}
                </div>
                <div className="mt-1 flex justify-between text-10 text-muted-foreground">
                  {chartTicks.map((tick, index) => (
                    <span key={`${tick}-${index}`}>{tick}</span>
                  ))}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-4 text-10 text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    <span className="size-2.5 rounded-sm bg-[var(--brand)]" />
                    {presetLabel(preset)}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="size-2.5 rounded-sm bg-muted-foreground/40" />
                    {compareRange.from === compareRange.to
                      ? shortDay(compareRange.from)
                      : shortDay(compareRange.to)}
                  </span>
                </div>
              </div>
            </div>

            <div className="mt-5 grid gap-x-8 gap-y-2 border-t border-border pt-4 md:grid-cols-2">
              {tiles.map((tile, index) => {
                const body = (
                  <>
                    <span className="min-w-0">
                      <span className="block text-12 text-muted-foreground">{tile.label}</span>
                      <span className="mt-0.5 block text-17 font-semibold tabular-nums">
                        {tile.value}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      <Delta now={tile.now} before={tile.before} label={tile.label} />
                      <ChevronRight
                        size={14}
                        className="text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
                      />
                    </span>
                  </>
                );
                /* Every tile is a control: the ones with a list go straight to it, the ones that
                   are a figure open the figures behind them instead of doing nothing. */
                return (
                  <button
                    key={tile.key}
                    type="button"
                    data-testid={`perf-tile-${tile.key}`}
                    onClick={() => (tile.to ? navigate(tile.to) : setFigureOpen(tile.key))}
                    aria-haspopup={tile.to ? undefined : "dialog"}
                    className={`group -mx-2 flex items-center justify-between gap-4 rounded-xl px-2 py-2 text-start transition-colors hover:bg-muted focus-visible:bg-muted ${
                      index === tiles.length - 1 && tiles.length % 2 === 1 ? "md:col-span-2" : ""
                    }`}
                  >
                    {body}
                  </button>
                );
              })}
            </div>

            <p className="mt-4 text-10 text-muted-foreground">{t("workspace.perf.chartSource")}</p>
          </section>

          {/* What to work on */}
          <section className="mb-5">
            <div className="mb-2 flex items-baseline justify-between">
              <h2 className="text-15 font-semibold">{t("workspace.work.title")}</h2>
              <p className="text-11 text-muted-foreground">{t("workspace.work.subtitle")}</p>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {workCards.map((card) => {
                const Icon = card.icon;
                return (
                  <button
                    key={card.key}
                    type="button"
                    onClick={() => navigate(card.to)}
                    className="flex items-start gap-3 rounded-2xl border border-border bg-card p-4 text-start transition-colors hover:border-[var(--brand)]"
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                      <Icon size={15} />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-13 font-semibold">{card.title}</span>
                      <span className="mt-0.5 block text-11 text-muted-foreground">{card.body}</span>
                    </span>
                    <ArrowUpRight size={14} className="ms-auto shrink-0 text-muted-foreground" />
                  </button>
                );
              })}
            </div>
          </section>

          {/* Every module, the way the phone's home shows them. */}
          <WebModules />
        </div>

        {/* Right rail */}
        <aside className="flex min-w-0 flex-col gap-5">
          <section className="rounded-2xl border border-border bg-card p-4">
            <h2 className="mb-2 text-13 font-semibold">{t("workspace.quick.title")}</h2>
            <ul className="flex flex-col">
              {quickActions.map((action) => {
                const Icon = action.icon;
                return (
                  <li key={action.key}>
                    <button
                      type="button"
                      onClick={action.run}
                      className="group flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-start text-12 hover:bg-muted"
                    >
                      <Icon size={14} className="shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">{action.label}</span>
                      <ChevronRight
                        size={14}
                        className="shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="rounded-2xl border border-border bg-card p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-13 font-semibold">{t("workspace.attention.title")}</h2>
              <span className="rounded-full bg-muted px-2 py-0.5 text-10 font-semibold">
                {pending.length}
              </span>
            </div>
            {approveFailed && (
              <p className="mb-2 rounded-lg bg-[var(--error-soft)] px-2 py-1.5 text-11 text-[var(--error)]">
                {t("workspace.attention.failed")}
              </p>
            )}
            {pending.length === 0 ? (
              <p className="py-4 text-center text-12 text-muted-foreground">
                {t("workspace.attention.empty")}
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {pending.slice(0, 4).map((request) => (
                  <li key={request.id} className="rounded-xl bg-muted p-3">
                    <p className="truncate text-12 font-semibold">{request.customerName}</p>
                    <p className="mt-0.5 text-11 text-muted-foreground">
                      {t("workspace.attention.limitNow", {
                        amount: formatCurrency(request.currentLimit),
                      })}{" "}
                      ·{" "}
                      {t("workspace.attention.limitAsked", {
                        amount: formatCurrency(request.requestedLimit),
                      })}
                    </p>
                    <p className="mt-0.5 truncate text-10 text-muted-foreground">
                      {t("workspace.attention.by", { name: request.requestedBy })}
                    </p>
                    <div className="mt-2 flex gap-2">
                      <button
                        type="button"
                        onClick={() => void handleApprove(request)}
                        disabled={approvingId === request.id}
                        className="flex items-center gap-1 rounded-lg bg-[var(--brand)] px-2.5 py-1 text-11 font-semibold text-[var(--brand-fg)] disabled:opacity-60"
                      >
                        <Check size={12} />
                        {t("workspace.attention.approve")}
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate("/admin/customers/credit-requests")}
                        className="rounded-lg border border-border px-2.5 py-1 text-11 font-medium text-muted-foreground"
                      >
                        {t("workspace.attention.review")}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-2xl border border-border bg-card p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-13 font-semibold">{t("workspace.activity.title")}</h2>
              <button
                type="button"
                onClick={() => navigate("/admin/settings/hub/people/activity")}
                className="text-11 font-medium text-[var(--brand-dark)]"
              >
                {t("workspace.activity.viewAll")}
              </button>
            </div>
            {latest.length === 0 ? (
              <p className="py-4 text-center text-12 text-muted-foreground">
                {t("workspace.activity.empty")}
              </p>
            ) : (
              <ul className="flex flex-col gap-3">
                {latest.map((n) => {
                  const words = translateNotification(n.kind, n.title, n.body, t);
                  const Icon = notificationIcon(n.kind);
                  return (
                    <li key={n.id}>
                      <button
                        type="button"
                        onClick={() => openNotification(n)}
                        className="flex w-full items-start gap-2 text-start"
                      >
                        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                          <Icon size={12} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-11 font-medium leading-snug">
                            {words.title}
                          </span>
                          <span className="block text-10 text-muted-foreground">
                            {formatSmartDateTime(n.created_at, new Date(), t)}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </aside>
      </div>

      {/* The working behind a figure that has no list of its own. */}
      <Sheet
        open={figureOpen !== null}
        title={tiles.find((tile) => tile.key === figureOpen)?.label ?? ""}
        onClose={() => setFigureOpen(null)}
        closeButton={false}
      >
        <div className="px-4 pb-5" data-testid="perf-figure-sheet">
          <p className="text-11 text-muted-foreground">{`${range.from} – ${range.to}`}</p>
          <p className="mt-2 text-26 font-bold tabular-nums">
            {tiles.find((tile) => tile.key === figureOpen)?.value ?? "—"}
          </p>
          <dl className="mt-4 divide-y divide-border border-y border-border">
            {(tiles.find((tile) => tile.key === figureOpen)?.parts?.() ?? []).map((part) => (
              <div key={part.label} className="flex items-center justify-between gap-4 py-2.5 text-12">
                <dt className="text-muted-foreground">{part.label}</dt>
                <dd className="font-semibold tabular-nums">{part.value}</dd>
              </div>
            ))}
          </dl>
          <button
            type="button"
            data-testid="perf-figure-open-bills"
            onClick={() => {
              setFigureOpen(null);
              navigate(`/admin/sales${rangeQuery}`);
            }}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-border px-3 py-2.5 text-12 font-semibold transition-colors hover:bg-muted"
          >
            {t("hub.sales.viewAllSales")}
            <ChevronRight size={14} />
          </button>
        </div>
      </Sheet>

      <RecordPaymentTargetSheet
        open={payOpen}
        onClose={() => setPayOpen(false)}
        onCustomers={() => {
          setPayOpen(false);
          navigate("/admin/customers/outstanding");
        }}
        onSuppliers={() => {
          setPayOpen(false);
          navigate("/admin/purchases/payables");
        }}
      />
    </div>
  );
}

/** The change since the comparison period, or a plain "N/A" when there is nothing to divide. */
function Delta({
  now,
  before,
  label,
}: {
  now: number | null;
  before: number | null;
  label: string;
}) {
  const t = useT();
  if (now == null || before == null || before <= 0) {
    return (
      <span
        aria-label={`${label}: ${t("workspace.perf.na")}`}
        className="inline-flex h-6 shrink-0 items-center rounded-full bg-muted px-2 text-10 font-semibold text-muted-foreground"
      >
        {t("workspace.perf.na")}
      </span>
    );
  }
  const change = ((now - before) / before) * 100;
  const up = change >= 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className="inline-flex h-6 shrink-0 items-center gap-0.5 rounded-full bg-muted px-2 text-10 font-semibold tabular-nums text-muted-foreground">
      <Icon size={11} />
      {`${Math.abs(change).toFixed(1)}%`}
    </span>
  );
}
