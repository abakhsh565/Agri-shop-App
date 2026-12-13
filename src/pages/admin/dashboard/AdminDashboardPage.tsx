import { useState, useEffect, useMemo, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useAuthStore } from "@/stores/authStore";
import Photo from "@/components/ui/Photo";
import { useNotificationStore } from "@/stores/notificationStore";
import { notificationRoute } from "@/lib/notificationRoute";
import { useThemeStore } from "@/stores/themeStore";
import { useCurrentTime } from "@/lib/useCurrentTime";
import { useSalesStore } from "@/stores/salesStore";
import { useProductsStore } from "@/stores/productsStore";
import { useCompaniesStore } from "@/stores/companiesStore";
import PullToRefresh from "@/components/ui/PullToRefresh";
import SetupChecklist from "@/components/ui/SetupChecklist";
import RecordPaymentTargetSheet from "@/components/payments/RecordPaymentTargetSheet";
import { useCustomersStore } from "@/stores/customersStore";
import { useShopStore } from "@/stores/shopStore";
import { supabase } from "@/lib/supabase";
import { formatCurrency, formatDate, formatSmartDateTime } from "@/lib/formatters";
import { generateReminders, calculatePaymentStatus, loadBusinessSettings } from "@/lib/reminderEngine";
import { computeOverdueCreditTotal } from "@/lib/signalEngine";
import { netProfitOf, useFinanceTotals } from "@/lib/financeEntries";
import { useBranchPeriodReport } from "@/lib/branchReports";
import { summariseMoneyIn, loadCreditPayments, type CreditPaymentRow } from "@/lib/money";
import { useT } from "@/lib/i18n";
import { branchContextLabel } from "@/lib/branchContext";
import { canSeeDashboard } from "@/lib/tenantContext";
import { branchIdentity } from "@/lib/branchKind";
import { AlertTriangle, CalendarDays, ChevronRight, ChevronDown, PackageX, ShoppingCart, Search, Bell, MessageCircle, Truck, Wallet, CheckCircle2, HandCoins, PackagePlus, Store, Mic, RefreshCw, X } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import RollingNumber from "@/components/ui/RollingNumber";
import { useCartStore } from "@/stores/cartStore";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import QuickAlertsPanel, { type QuickAlertItem } from "@/components/dashboard/QuickAlertsPanel";
import MoreWithHisabPay from "@/components/dashboard/MoreWithHisabPay";
import { getCreditRequestsDB, type LocalCreditRequest } from "@/lib/localGroupRegistry";
import { useFarmerMessagesStore } from "@/stores/farmerMessagesStore";
import { latestRedCreditOverride, nextHarvestWindow, pkDayStartISO } from "@/lib/quickAlerts";
import { forgetSearch, readRecentSearches } from "@/lib/recentSearches";

/*
 * The bell used to carry its own copy of the notification routes, and that copy is where the
 * report came from: `stock_adjust` sent every adjustment to `/admin/products` (the catalogue)
 * while `low_stock` opened the product. Two maps also meant two answers for the same row — the
 * bell and the Notifications screen disagreed about where a tap goes. There is now ONE map
 * (`lib/notificationRoute`), shared by every shell and every surface, so a row opens the record
 * it names wherever it is tapped.
 */

type DateFilter = "all" | "today" | "yesterday" | "this_week" | "this_month";

function formatRs(n: number) {
  return formatCurrency(n);
}



export default function AdminDashboardPage() {
  const { user } = useAuthStore();
  const { language } = useThemeStore();
  const navigate = useNavigate();
  const t = useT();
  const isUrdu = language === "ur";
  const [dateFilter, setDateFilter] = useState<DateFilter>("all");
  // Home's search is a door, so its recent terms sit under it: a term tapped here opens the
  // search screen with that query already answered. Removal is one tap, on the chip itself.
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  useEffect(() => {
    setRecentSearches(readRecentSearches("admin", user?.id ?? "anon"));
  }, [user?.id]);
  // The till's open sales, for the cart icon: one sale opens straight onto it, several open onto
  // the list that says whose they are (owner, 2026-11-17).
  const cartDrafts = useCartStore((s) => s.drafts);
  const switchDraft = useCartStore((s) => s.switchDraft);
  const filledDrafts = cartDrafts.filter((d) => d.items.length > 0);
  const openCart = () => {
    if (filledDrafts.length === 0) navigate("/admin/sale/products");
    else if (filledDrafts.length === 1) {
      switchDraft(filledDrafts[0].id);
      navigate("/admin/sale/cart");
    } else navigate("/admin/sale/carts");
  };
  const [showNotifs, setShowNotifs] = useState(false);
  // Record Payment asks whether the money is going to a customer or a supplier before it
  // opens a screen; both sides are reachable from Home now, not just the customer one.
  const [recordPaymentOpen, setRecordPaymentOpen] = useState(false);
  const { items: allNotifications, load, subscribe, markAllRead, markManyRead, markOneRead, ready: notificationsReady } = useNotificationStore();
  // A farmer writing or asking for credit is a message, not a business event, so it belongs on
  // the message icon's badge. The list is loaded here as well as on Messages so the number on
  // Home is the number the owner would see after tapping it.
  const farmerThreads = useFarmerMessagesStore((s) => s.threads);
  const loadFarmerThreads = useFarmerMessagesStore((s) => s.loadThreads);
  const unreadMessages = farmerThreads.reduce((sum, row) => sum + (row.unread_count ?? 0), 0);
  const mockSales = useSalesStore((s) => s.sales);
  const mockProducts = useProductsStore((s) => s.products);
  const mockCompanies = useCompaniesStore((s) => s.companies);
  const customers = useCustomersStore((s) => s.customers);
  const [allReturns, setAllReturns] = useState<{ amount: number; createdAt: string }[]>([]);
  // The udhaar payments, raw rows, so the date pill can filter them without a second query.
  // Loaded through `@/lib/money` so Reports reads the same table exactly the same way.
  const [creditPayments, setCreditPayments] = useState<CreditPaymentRow[]>([]);

  const workingBranchId = useShopStore((s) => s.activeBranchId);
  const switchingBranch = useShopStore((s) => s.switching);
  // Fetch returns + the payments — store raw rows so we can filter by date range
  useEffect(() => {
    let cancelled = false;
    setAllReturns([]); setCreditPayments([]);
    if (!workingBranchId || switchingBranch) return;
    async function fetchReturns() {
      try {
        const { data } = await supabase.from("returns").select("total_refund, created_at");
        if (data && !cancelled) {
          setAllReturns(data.map((r: any) => ({
            amount: Number(r.total_refund || 0),
            createdAt: r.created_at || "",
          })));
        }
      } catch {}
    }
    fetchReturns();
    loadCreditPayments().then((rows) => { if (!cancelled) setCreditPayments(rows); }).catch(() => {});
    return () => { cancelled = true; };
  }, [workingBranchId, switchingBranch]);

  const now = useCurrentTime();
  const today = now;
  const activeShopName = useShopStore((s) => s.activeShopName);
  const activeShopId = useShopStore((s) => s.activeShopId);
  const openSwitcher = useShopStore((s) => s.openSwitcher);
  const branches = useShopStore((s) => s.branches);
  const branchesLoaded = useShopStore((s) => s.branchesLoaded);
  const loadBranches = useShopStore((s) => s.loadBranches);
  const displayName = user?.name ?? t("common.owner");
  const initials = user?.name?.split(" ").map((n) => n[0]).join("").slice(0, 2).toUpperCase() ?? "OW";
  const todayLabel = today.toLocaleDateString(isUrdu ? "ur-PK" : "en-PK", {
    weekday: "long", day: "numeric", month: "long",
  });

  /**
   * The header is the branch it is describing.
   *
   * The account's OWN branch (the main one it registered with) reads as the person:
   * their name, their photo, and the branch they are in named quietly below. A branch the
   * account ADDED reads as that branch: a branch mark instead of a face, the branch's own
   * name as the loud line, and the fact an owner actually needs about it — how many people
   * work here and how much is on the shelf.
   *
   * Which of the two it is comes from the server (`is_main` on the branch), never from a
   * guess about names. Until the branches have been read the header stays with the person:
   * showing branch chrome and then replacing it would make the screen jump on every open.
   */
  const activeBranchId = useShopStore((s) => s.activeBranchId);
  const activeBranch = branches.find((b) => b.id === activeBranchId) ?? null;
  const inAddedBranch = branchesLoaded && !!activeBranch && !activeBranch.isMain;
  const mainBranch = branches.find((b) => b.isMain) ?? null;
  // Production's branches are named after the business AND its kind ("Kamran Traders - Main"),
  // so the header said "Kamran Traders - Main · Main". `branchIdentity` prints the name once and
  // only adds the kind when the name does not already carry it (owner, 2026-11-20).
  const headerBranch = activeBranch ? branchIdentity(t, activeBranch.name, activeBranch.isMain) : null;
  // The same sentence the Branches screen puts on a row, from the same derivation.
  const branchContext = activeBranch ? branchContextLabel(t, activeBranch) : null;

  // One read for the whole header, once per session, and only when there is more than one
  // branch to be in: with a single branch the answer is already on screen.
  useEffect(() => {
    if (!branchesLoaded) void loadBranches();
  }, [branchesLoaded, loadBranches]);

  // Badge counts, not the inbox itself: the thread list is read once here and re-read by the
  // Messages screen when it opens.
  const activeShopIdForMessages = useShopStore((s) => s.activeShopId);
  useEffect(() => {
    if (!activeShopIdForMessages) return;
    void loadFarmerThreads("").catch(() => undefined);
  }, [activeShopIdForMessages, loadFarmerThreads]);

  /**
   * Home reads ONE branch.
   *
   * The store keeps every branch's events (an owner has to be able to open the
   * Notifications screen and see them all), but this screen is about the branch you are
   * standing in — its sales, its staff, its bell. Mixing two branches into this list is
   * how a figure from Branch A ends up explained by an event from Branch B.
   *
   * `shop_id` is the BUSINESS, not the branch (owner's correction, 2026-10-30): filtering on it
   * alone let the main branch's sales show up in an added branch's bell while this comment
   * claimed otherwise. In an added branch the filter is `branch_id`; on the main branch it stays
   * the business's rows, which is what "the main branch is the business" means here.
   */
  const notifications = useMemo(
    () => (inAddedBranch && activeBranch
      ? allNotifications.filter((n) => n.branch_id === activeBranch.id)
      : allNotifications.filter((n) => !activeShopId || n.shop_id === activeShopId)),
    [allNotifications, activeShopId, inAddedBranch, activeBranch],
  );
  const scopedUnread = notifications.filter((n) => !n.read);
  /** Rows that came from a branch other than the one being read, named so they cannot be misread. */
  const branchNameOf = (n: (typeof notifications)[number]) =>
    inAddedBranch || !n.branch_id || n.branch_id === mainBranch?.id
      ? null
      : branches.find((b) => b.id === n.branch_id)?.name ?? null;

  // Date helpers — use Pakistan local time (Asia/Karachi, UTC+5) for all date comparisons.
  // en-CA locale produces YYYY-MM-DD format.
  const PKT = "Asia/Karachi";
  function pkDate(date: Date): string {
    return date.toLocaleDateString("en-CA", { timeZone: PKT });
  }
  function pkDateFromISO(isoStr: string): string {
    return pkDate(new Date(isoStr));
  }

  const todayStr = pkDate(today);
  const yesterdayDate = new Date(today);
  yesterdayDate.setDate(today.getDate() - 1);
  const yesterdayStr = pkDate(yesterdayDate);

  function inFilter(s: (typeof mockSales)[0]) {
    return dateInRange(s.createdAt);
  }

  // Generic date-range check — extracts Pakistan local date from any ISO string
  function dateInRange(isoStr: string): boolean {
    if (dateFilter === "all") return true;
    const d = pkDateFromISO(isoStr);
    if (dateFilter === "today") return d === todayStr;
    if (dateFilter === "yesterday") return d === yesterdayStr;
    if (dateFilter === "this_week") {
      // Get Sunday of this week in PKT
      const nowPkt = new Date(today.toLocaleString("en-US", { timeZone: PKT }));
      const dayOfWeek = nowPkt.getDay(); // 0=Sun, 1=Mon, ... 6=Sat
      const sunday = new Date(nowPkt);
      sunday.setDate(nowPkt.getDate() - dayOfWeek);
      return d >= pkDate(sunday);
    }
    // This month: first of current month in PKT
    const monthStart = pkDate(new Date(today.getFullYear(), today.getMonth(), 1));
    return d >= monthStart;
  }

  const allActive = mockSales.filter((s) => !s.isVoided);
  const filtered = dateFilter === "all" ? allActive : allActive.filter(inFilter);

  const totalSales = filtered.reduce((s, x) => s + x.totalAmount, 0);
  const txCount = filtered.length;
  // Money in — the same date filter as sales, and the same calculation Reports shows. Home
  // prints the udhaar half (the money coming back against old bills); Reports prints the whole
  // picture, including the cash taken at the counter. Neither screen does its own addition.
  const totalReturns = allReturns
    .filter((r) => dateInRange(r.createdAt))
    .reduce((s, r) => s + r.amount, 0);
  const money = summariseMoneyIn({
    sales: allActive,
    payments: creditPayments,
    inPeriod: dateInRange,
  });
  // Overdue = remaining balance of credit whose due date has already passed.
  // Same authoritative calculation as the S1 overdue-credit signals.
  const overdueAmount = computeOverdueCreditTotal(customers);

  /**
   * Net profit — exactly the figure the Finance screen prints, from exactly the two reads it
   * uses: the branch period report (net sales, cost of goods) and the recorded expenses.
   *
   * The card used to show gross profit here, which ignores every expense the shop has paid
   * out. An owner reading that number as "profit" is being told the shop earned money it
   * did not, so the card now carries the net figure and the same date pill drives it.
   */
  const profitRange = useMemo(() => {
    if (dateFilter === "all") return { from: "2000-01-01", to: todayStr };
    if (dateFilter === "yesterday") return { from: yesterdayStr, to: yesterdayStr };
    if (dateFilter === "this_week") {
      const nowPkt = new Date(today.toLocaleString("en-US", { timeZone: PKT }));
      const sunday = new Date(nowPkt);
      sunday.setDate(nowPkt.getDate() - nowPkt.getDay());
      return { from: pkDate(sunday), to: todayStr };
    }
    if (dateFilter === "this_month") {
      return { from: pkDate(new Date(today.getFullYear(), today.getMonth(), 1)), to: todayStr };
    }
    return { from: todayStr, to: todayStr };
  }, [dateFilter, todayStr, yesterdayStr, today]);
  const profitReport = useBranchPeriodReport(profitRange.from, profitRange.to);
  const financeTotals = useFinanceTotals(profitRange.from, profitRange.to);
  const profitRow = profitReport.rows?.find((row) => row.isCurrent) ?? null;
  const netProfit = netProfitOf(
    profitRow?.netSales ?? null,
    profitRow?.cogs ?? null,
    financeTotals.totals?.expense ?? null,
  );
  /**
   * The card's Total Sales is the report's gross sales when that read has landed, so the two
   * figures on the plate are one subtraction apart instead of one being summed from the 200
   * sales the store keeps in memory. The store's own total stays as the fallback for roles
   * the report refuses.
   */
  const heroTotalSales = profitRow?.grossSales ?? totalSales;
  // The report is scoped by branch on the server, so moving to another branch re-reads it.
  const profitBranch = useRef(workingBranchId);
  useEffect(() => {
    if (profitBranch.current === workingBranchId) return;
    profitBranch.current = workingBranchId;
    profitReport.retry();
    financeTotals.retry();
  }, [workingBranchId, profitReport.retry, financeTotals.retry]);

  // Alerts — stock of record is the variant; p.stockQty is its derived total.
  const outOfStockCount = mockProducts.filter(p => p.stockQty <= 0).length;
  const totalPayable = mockCompanies.reduce((s, c) => s + c.outstandingPayable, 0);
  
  const [creditRequests, setCreditRequests] = useState<LocalCreditRequest[]>([]);
  const [sentToday, setSentToday] = useState(0);
  const [dueReminders, setDueReminders] = useState<any[]>([]);
  const [bizSettings, setBizSettings] = useState<{crops: any[]}>({crops: []});
  const [customerCropsMap, setCustomerCropsMap] = useState<Record<string, string[]>>({});
  useEffect(() => {
    loadBusinessSettings().then(setBizSettings).catch(() => {});
    // Load all customer crops for harvest alert filtering.
    //
    // This used to await one customer at a time — a 200-customer shop made 200 sequential
    // requests before the harvest card could settle. A small pool keeps the same rows and the
    // same per-customer fallback, without opening hundreds of connections at once.
    void import("@/lib/reminderEngine").then(async (m) => {
      const map: Record<string, string[]> = {};
      const ids = customers.map((c) => c.id);
      let next = 0;
      const worker = async () => {
        while (next < ids.length) {
          const id = ids[next++];
          try { map[id] = await m.loadCustomerCrops(id); } catch { map[id] = []; }
        }
      };
      await Promise.all(Array.from({ length: Math.min(6, ids.length) }, worker));
      setCustomerCropsMap(map);
    }).catch(() => {});
  }, [customers.length]);
  // Credit requests are decisions awaiting the owner; reminder logs are proof of work already
  // done. Both live in their own tables and are only read here for the triage card.
  useEffect(() => {
    let alive = true;
    if (!workingBranchId || switchingBranch) return;
    getCreditRequestsDB()
      .then((requests) => { if (alive) setCreditRequests(requests); })
      .catch(() => {});
    supabase
      .from("reminder_logs")
      .select("id", { count: "exact", head: true })
      .gte("sent_at", pkDayStartISO())
      .then(({ count }) => { if (alive) setSentToday(count ?? 0); }, () => {});
    return () => { alive = false; };
  }, [workingBranchId, switchingBranch]);
  useEffect(() => { generateReminders({ customers, sales: mockSales }).then(setDueReminders); }, [customers, mockSales]);
  const dueReminderCount = dueReminders.filter(r => new Date(r.triggerDate) <= new Date()).length;
  const creditLimitReached = customers.filter(c => c.outstandingBalance > 0 && c.creditLimit > 0 && c.outstandingBalance >= c.creditLimit).length;
  const delayedCount = customers.filter(c => c.outstandingBalance > 0 && calculatePaymentStatus(c, new Date()) === "delayed").length;
  const highRiskCount = customers.filter(c => c.outstandingBalance > 0 && calculatePaymentStatus(c, new Date()) === "high_risk").length;

  const followupCount = dueReminderCount + delayedCount;
  const pendingCredit = [...creditRequests]
    .filter((request) => request.status === "pending")
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const creditOverride = latestRedCreditOverride(creditRequests, customers, now);
  const harvestWindow = nextHarvestWindow(
    bizSettings.crops,
    customers,
    customerCropsMap,
    now,
  );
  const quickAlertItems: QuickAlertItem[] = [];

  if (pendingCredit.length === 1) {
    const request = pendingCredit[0];
    quickAlertItems.push({
      id: `credit-request-${request.id}`,
      tone: "critical",
      icon: AlertTriangle,
      title: t("quickAlerts.creditRequestTitle", { customer: request.customerName }),
      body: t("quickAlerts.creditRequestBody", {
        from: formatRs(request.currentLimit),
        to: formatRs(request.requestedLimit),
      }),
      meta: formatSmartDateTime(request.createdAt, now, t),
      action: t("admin.review"),
      priority: 100,
      onPress: () => navigate(`/admin/alerts/credit-requests/${request.id}`),
    });
  } else if (pendingCredit.length > 1) {
    quickAlertItems.push({
      id: "credit-requests",
      tone: "critical",
      icon: AlertTriangle,
      title: t("quickAlerts.creditRequestsTitle", { count: String(pendingCredit.length) }),
      body: t("quickAlerts.creditRequestsBody"),
      meta: t("quickAlerts.awaitingDecision"),
      action: t("admin.review"),
      priority: 100,
      onPress: () => navigate("/admin/alerts/reminders", { state: { tab: "action", subTab: "critical" } }),
    });
  } else if (creditOverride) {
    quickAlertItems.push({
      id: `credit-override-${creditOverride.request.id}`,
      tone: "critical",
      icon: AlertTriangle,
      title: t("quickAlerts.creditOverrideTitle"),
      body: t("quickAlerts.creditOverrideBody", {
        approver: creditOverride.request.reviewedBy || t("common.owner"),
        amount: formatRs(creditOverride.approvedAmount),
        customer: creditOverride.customer.name,
      }),
      meta: formatSmartDateTime(creditOverride.request.reviewedAt ?? creditOverride.request.createdAt, now, t),
      action: t("admin.review"),
      priority: 95,
      onPress: () => navigate(`/admin/alerts/credit-overrides/${creditOverride.customer.id}`),
    });
  } else if (highRiskCount + creditLimitReached > 0) {
    const flagged = highRiskCount + creditLimitReached;
    quickAlertItems.push({
      id: "flagged-credit",
      tone: "critical",
      icon: AlertTriangle,
      title: flagged === 1
        ? t("quickAlerts.creditFlaggedTitleOne")
        : t("quickAlerts.creditFlaggedTitle", { count: String(flagged) }),
      body: t("quickAlerts.creditFlaggedBody"),
      meta: t("quickAlerts.needsReview"),
      action: t("admin.review"),
      priority: 85,
      onPress: () => navigate("/admin/alerts/credit-overrides"),
    });
  }

  if (outOfStockCount > 0) {
    quickAlertItems.push({
      id: "out-of-stock",
      tone: "warning",
      icon: PackageX,
      title: outOfStockCount === 1
        ? t("quickAlerts.outOfStockTitleOne")
        : t("quickAlerts.outOfStockTitle", { count: String(outOfStockCount) }),
      body: t("quickAlerts.outOfStockBody"),
      meta: t("quickAlerts.needsReview"),
      action: t("admin.view"),
      priority: 80,
      onPress: () => navigate("/admin/alerts/inventory"),
    });
  }

  if (totalPayable > 0) {
    quickAlertItems.push({
      id: "supplier-payable",
      tone: "warning",
      icon: Truck,
      title: t("quickAlerts.supplierTitle", { amount: formatRs(totalPayable) }),
      // No body line: "Settle or schedule supplier payments" told the reader what the row already
      // says and what its Review action already does (owner, 2026-11-17).
      meta: t("quickAlerts.needsReview"),
      action: t("admin.review"),
      priority: 75,
      onPress: () => navigate("/admin/purchases/payments"),
    });
  }

  if (followupCount > 0) {
    quickAlertItems.push({
      id: "followups-due",
      tone: "warning",
      icon: Bell,
      title: followupCount === 1
        ? t("quickAlerts.followupsDueTitleOne")
        : t("quickAlerts.followupsDueTitle", { count: String(followupCount) }),
      body: t("quickAlerts.followupsDueBody"),
      meta: t("emp.today"),
      action: t("admin.review"),
      priority: 70,
      onPress: () => navigate("/admin/alerts/reminders", { state: { tab: "followups", subTab: "ready" } }),
    });
  } else if (sentToday > 0) {
    quickAlertItems.push({
      id: "reminders-sent",
      tone: "warning",
      icon: Bell,
      title: sentToday === 1
        ? t("quickAlerts.remindersSentTitleOne")
        : t("quickAlerts.remindersSentTitle", { count: String(sentToday) }),
      body: t("quickAlerts.remindersSentBody"),
      meta: t("emp.today"),
      action: t("admin.view"),
      priority: 60,
      onPress: () => navigate("/admin/alerts/reminders", { state: { tab: "followups", subTab: "recently_sent" } }),
    });
  }

  if (harvestWindow) {
    quickAlertItems.push({
      id: "harvest",
      tone: "neutral",
      icon: CalendarDays,
      title: harvestWindow.days === 1
        ? t("quickAlerts.harvestTitleOne", { crop: harvestWindow.crop.name })
        : t("quickAlerts.harvestTitle", {
          crop: harvestWindow.crop.name,
          count: String(harvestWindow.days),
        }),
      body: harvestWindow.farmers.length === 0
        ? t("quickAlerts.harvestBodyEmpty")
        : harvestWindow.farmers.length === 1
          ? t("quickAlerts.harvestBodyOne")
          : t("quickAlerts.harvestBody", { count: String(harvestWindow.farmers.length) }),
      meta: formatDate(harvestWindow.date),
      action: t("quickAlerts.plan"),
      priority: 50,
      onPress: () => navigate("/admin/alerts/harvest", { state: { crop: harvestWindow.crop.name } }),
    });
  }
  quickAlertItems.sort((a, b) => b.priority - a.priority);

  const DATE_PILLS: { key: DateFilter; label: string }[] = [
    { key: "all",        label: t("sales.all") ?? "All" },
    { key: "today",      label: t("sales.today") },
    { key: "yesterday",  label: t("sales.yesterday") },
    { key: "this_week",  label: t("sales.thisWeek") },
    { key: "this_month", label: t("sales.thisMonth") },
  ];

  async function handleRefresh() {
    await Promise.all([
      useSalesStore.getState().load(),
      useProductsStore.getState().load(),
      useCustomersStore.getState().load(),
      load(),
    ]);
  }

  /**
   * The card's refresh arrow. It is the same read the pull gesture already performs — every book
   * the screen is built from, re-read from the server — plus the two period reports this card
   * prints, which the pull gesture does not retry. One control, the whole screen's data.
   */
  const [refreshing, setRefreshing] = useState(false);
  /** A ref, not the state variable: five fast taps are five events in one task, and `refreshing`
   *  is still false for the second of them — the state only re-renders afterwards. */
  const refreshingRef = useRef(false);
  async function refreshNow() {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    try {
      await handleRefresh();
      profitReport.retry();
      financeTotals.retry();
    } finally {
      refreshingRef.current = false;
      setRefreshing(false);
    }
  }

  return (
    <PullToRefresh onRefresh={handleRefresh}>
    <div
      className="flex flex-col w-full min-h-full relative"
      style={{ background: "var(--background)", direction: isUrdu ? "rtl" : "ltr" }}
    >
      <StatusBar />

      {/* ── Header — who is working, and which branch ── */}
      {/* No greeting: the two facts on it are the branch this screen is describing and the
          person reading it, and a salutation was a third thing competing with both.
          gap-3.5 (14px) at a 40px mark: the name was sitting almost against the avatar. */}
      <div className="flex items-center gap-3.5 px-4 py-3">
        {/* The account's own branch shows the person; an added branch shows a branch mark.
            Only a face is a control (it opens the profile) — a branch mark is context, so
            it is not a button, and nothing taps through to a profile that is not there. */}
        {inAddedBranch ? (
          /* A branch mark, not a face — and still the way into Settings, exactly as the
             photo is on the account's own branch: the one control that opens the settings
             of whatever this header is describing. Leaving it inert meant a branch's
             settings could only be reached by switching to the main branch first. */
          <button
            onClick={() => navigate("/admin/settings")}
            aria-label={t("settings.title")}
            data-testid="dashboard-branch-settings"
            className="size-10 rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-90"
            style={{ background: "var(--tone-sunken)", color: "var(--text-secondary)" }}
          >
            <Store size={19} />
          </button>
        ) : (
          <button
            onClick={() => navigate("/admin/settings")}
            className="size-10 rounded-full flex items-center justify-center font-bold text-14 shrink-0 overflow-hidden transition-transform active:scale-90"
            style={{ background: "var(--brand)", color: "#0a0a0a" }}
          >
            <Photo src={user?.photoUrl} alt={displayName} className="w-full h-full object-cover" fallback={initials} />
          </button>
        )}

        {/* Which branch these figures belong to is also how you move to another one, so the
            whole block opens the branch list: the name is the label AND the control, and the
            chevron beside it is the sign of that — a bare glyph, no button of its own, which
            is how the rest of the app marks a row that leads somewhere. It is still one tap,
            over the name rather than next to it, so nothing about reaching the list changed;
            a plain text block under a chevron is only discoverable BECAUSE the chevron says
            so, which is exactly what it is for. */}
        <button
          type="button"
          onClick={() => openSwitcher()}
          aria-label={t("shop.myShops")}
          data-testid="dashboard-switch-shop"
          className="flex flex-col flex-1 min-w-0 text-start ds-pressable"
        >
          {/* One line, ellipsised. A long name used to wrap this to two lines on a small
              phone and push the whole header taller; `min-w-0` on the parent lets
              `truncate` do its job instead of overflowing. */}
          <span className="flex items-center gap-1 min-w-0 max-w-full">
            <span className="font-bold text-15 leading-tight truncate" style={{ color: "var(--text-primary)" }}>
              {displayName}
            </span>
            <ChevronDown size={15} className="shrink-0" style={{ color: "var(--text-secondary)" }} />
          </span>
          {/* The second line answers the question the first one raises. The person's name
              is the first line on their own branch, so this line names the branch and the
              day. On an added branch the branch is already the first line, so this one
              says what is IN it — the two lines never repeat each other. */}
          <span className="text-12 mt-0.5 truncate" style={{ color: "var(--text-secondary)" }}>
            {/* The kind travels with the name: "Main" and "Sub" are what tell an owner that
                the figures below are the parent shop or a branch added later, and the two
                never share a ledger. */}
            {activeBranch?.name
              ? [headerBranch?.name, headerBranch?.kind, todayLabel].filter(Boolean).join(" · ")
              : todayLabel}
          </span>
        </button>

        {/* Search moved out of this corner (owner, 2026-11-17): a 36px glyph was the smallest
            target on the screen for the thing an owner reaches for most. It is now a full-width
            field above the period pills, and the corner keeps only the bell. */}
        <div className="flex items-center gap-2.5 shrink-0">
          {/* The till's basket, beside the bell: what is on the counter right now is as much a
              thing to check as what happened while you were away. */}
          <button
            onClick={openCart}
            aria-label={t("sale.openSales")}
            data-testid="home-cart"
            className="flex items-center justify-center rounded-full size-9 relative transition-colors active:opacity-60"
            style={{ background: "var(--surface-2)" }}
          >
            <ShoppingCart size={16} style={{ color: "var(--text-primary)" }} />
            {filledDrafts.length > 0 && (
              <span
                className="absolute top-0.5 end-0.5 min-w-[14px] h-[14px] px-[3px] rounded-full flex items-center justify-center text-8 font-bold"
                style={{ background: "var(--brand)", color: "#0a0a0a" }}
              >
                {filledDrafts.length}
              </span>
            )}
          </button>
                    {/* Messages sit beside the bell: the bell is what the app did, the message icon is what
              the people on the other side said. Opened from here instead of through More, because
              an unread message is the one thing an owner should not have to go looking for. */}
          <button
            onClick={() => navigate("/admin/messages")}
            aria-label={t("admin.messages")}
            data-testid="home-messages"
            className="flex items-center justify-center rounded-full size-9 relative transition-colors active:opacity-60"
            style={{ background: "var(--surface-2)" }}
          >
            <MessageCircle size={16} style={{ color: "var(--text-primary)" }} />
            {unreadMessages > 0 && (
              <span
                className="absolute top-1 end-1 bg-[var(--error-solid)] text-white text-8 font-bold rounded-full min-w-[13px] h-[13px] flex items-center justify-center px-[2px]"
                data-testid="home-messages-badge"
              >
                {unreadMessages > 99 ? "99+" : unreadMessages}
              </span>
            )}
          </button>
          <button
            onClick={() => setShowNotifs((v) => !v)}
            aria-label={t("common.notifications")}
            className="flex items-center justify-center rounded-full size-9 relative transition-colors active:opacity-60"
            style={{ background: "var(--surface-2)" }}
          >
            <Bell size={16} style={{ color: "var(--text-primary)" }} />
            {/* This branch's unread only: the account may run several, and a badge that
                counted another branch's events would send the owner looking here for
                something that is not in this list. The Notifications screen is where
                every branch is counted, and it says so with its own tabs. */}
            {scopedUnread.length > 0 && (
              <span className="absolute top-1 end-1 bg-[var(--error-solid)] text-white text-8 font-bold rounded-full min-w-[13px] h-[13px] flex items-center justify-center px-[2px]">
                {scopedUnread.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* ── Notification overlay ── */}
      {showNotifs && (
        <div className="fixed inset-0" style={{ zIndex: 60 }} onClick={() => setShowNotifs(false)}>
          <div
            className="fixed top-[88px] end-4 w-[280px] rounded-[var(--radius-card)] shadow-2xl overflow-hidden animate-scale-in flex flex-col"
            style={{ zIndex: 61, background: "var(--surface)", border: "1px solid var(--divider)", maxHeight: "360px" }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header — clickable → full notifications page */}
            <button
              onClick={() => {
                navigate("/admin/notifications", { state: { from: "/admin/dashboard" } });
                setShowNotifs(false);
              }}
              className="px-4 py-3 flex items-center justify-between shrink-0 w-full active:opacity-70 transition-opacity"
              style={{ borderBottom: "1px solid var(--divider)" }}
            >
              <p className="ds-section-label" style={{ color: "var(--text-primary)" }}>
                {t("dashboard.notifications")}
              </p>
              <div className="flex items-center gap-2">
                {scopedUnread.length > 0 && (
                  <span className="text-10 font-bold px-1.5 py-0.5 rounded-full" style={{ background: "var(--brand)", color: "#0a0a0a" }}>
                    {scopedUnread.length}
                  </span>
                )}
                <span
                  className="text-10 font-semibold"
                  style={{ color: "var(--brand-dark, #65a30d)" }}
                  onClick={(e) => {
                    e.stopPropagation();
                    // Marking read applies to what this bell is counting. In an added branch that
                    // is that branch; on the main branch it is everything, as before.
                    if (inAddedBranch) void markManyRead(scopedUnread.map((n) => n.id));
                    else markAllRead();
                  }}
                >
                  {t("notifications.markAllRead")}
                </span>
              </div>
            </button>

            {/* Scrollable list */}
            <div className="overflow-y-auto flex-1" style={{ maxHeight: "310px" }}>
              {notificationsReady && notifications.length === 0 ? (
                <div className="px-4 py-8 text-center">
                  <p className="text-13" style={{ color: "var(--text-secondary)" }}>{t("dashboard.noNotifications") || "No notifications yet"}</p>
                </div>
              ) : (
                (() => {
                  /* Every recent notification, not only the unread ones. Showing just the unread
                     rows made a notification vanish the moment it was read, so an owner who
                     tapped one and came back found the list shorter instead of the row marked as
                     seen. Read rows stay, dimmed, and the full screen keeps the whole history. */
                  const recentNotifs = notifications.slice(0, 6);
                  if (recentNotifs.length === 0) return null;
                  const now = new Date();
                  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
                  const yesterdayStart = new Date(todayStart); yesterdayStart.setDate(yesterdayStart.getDate() - 1);
                  const weekStart = new Date(todayStart); weekStart.setDate(weekStart.getDate() - 7);

                  const groups: { heading: string; items: typeof notifications }[] = [
                    { heading: t("notifications.groupToday"), items: [] },
                    { heading: t("notifications.groupYesterday"), items: [] },
                    { heading: t("notifications.groupThisWeek"), items: [] },
                    { heading: t("notifications.groupEarlier"), items: [] },
                  ];

                  for (const n of recentNotifs) {
                    const d = new Date(n.created_at);
                    if (d >= todayStart) groups[0].items.push(n);
                    else if (d >= yesterdayStart) groups[1].items.push(n);
                    else if (d >= weekStart) groups[2].items.push(n);
                    else groups[3].items.push(n);
                  }

                  const nonEmpty = groups.filter(g => g.items.length > 0);
                  const limited = nonEmpty;

                  return limited.map((group) => (
                    <div key={group.heading}>
                      <p className="ds-section-label px-4 pt-3 pb-1" style={{ color: "var(--text-secondary)" }}>
                        {group.heading}
                      </p>
                      {group.items.map((n) => {
                        const route = notificationRoute(n, "/admin");
                        return (
                          <button
                            key={n.id}
                            onClick={() => { markOneRead(n.id); if (route) { navigate(route); } setShowNotifs(false); }}
                            className="w-full text-start px-4 py-3 active:bg-black/5 transition-colors"
                            style={{ borderBottom: "1px solid var(--divider)", opacity: n.read ? 0.72 : 1 }}
                          >
                            <div className="flex items-start gap-2">
                              {!n.read && (
                                <div className="w-2 h-2 rounded-full mt-1.5 shrink-0" style={{ background: "var(--brand)" }} />
                              )}
                              <div className="flex-1 min-w-0">
                                <p className="text-13 font-semibold" style={{ color: "var(--text-primary)" }}>{n.title}</p>
                                {n.body && <p className="text-12 mt-0.5" style={{ color: "var(--text-secondary)" }}>{n.body}</p>}
                                {/* On the main branch this list carries other branches' events, so
                                    a row says which branch it came from. */}
                                {branchNameOf(n) && (
                                  <p className="text-10 mt-0.5" style={{ color: "var(--text-tertiary)" }}>
                                    {branchNameOf(n)}
                                  </p>
                                )}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  ));
                })()
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Search — full width, above the period pills ──
          The field is the door to the search screen rather than a keyboard on the home screen:
          a shopkeeper who wants to type is going to type a customer, a bill number or a product,
          and that screen already answers all three with its own filters. */}
      <div className="px-4 pt-5">
        <div
          className="w-full h-11 rounded-full flex items-center px-4"
          style={{ background: "var(--tone-card)", border: "1px solid var(--divider)" }}
        >
          <button
            type="button"
            onClick={() => navigate("/admin/search")}
            aria-label={t("common.search")}
            data-testid="home-search"
            className="flex min-w-0 flex-1 items-center gap-2.5 text-start ds-pressable"
          >
            <Search size={16} className="shrink-0" style={{ color: "var(--text-secondary)" }} />
            <span className="text-13 truncate" style={{ color: "var(--text-secondary)" }}>
              {t("search.homeHint")}
            </span>
          </button>
          {/* The same backgroundless microphone every search field carries, and the only one that
              can open its own screen: it lands on search already listening, so a spoken query is
              one tap from home instead of tapping through and then tapping a second mic. */}
          <button
            type="button"
            onClick={() => navigate("/admin/search?voice=1")}
            aria-label={t("search.voiceSearch")}
            title={t("search.voiceSearch")}
            data-testid="home-search-voice"
            className="-me-1.5 flex size-9 shrink-0 items-center justify-center border-0 bg-transparent ds-pressable"
            style={{ color: "var(--text-secondary)" }}
          >
            <Mic size={17} />
          </button>
        </div>
        {recentSearches.length > 0 && (
          <div
            className="mt-2 flex items-center gap-2 overflow-x-auto no-scrollbar"
            data-testid="home-recent-searches"
          >
            {recentSearches.slice(0, 3).map((term) => (
              <span
                key={term}
                className="inline-flex h-8 shrink-0 items-center rounded-full ps-3 pe-1"
                style={{ background: "var(--surface-2)", border: "1px solid var(--divider)" }}
              >
                <button
                  type="button"
                  onClick={() => navigate(`/admin/search?q=${encodeURIComponent(term)}`)}
                  className="max-w-[150px] truncate text-11 font-medium"
                  style={{ color: "var(--text-primary)" }}
                >
                  {term}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setRecentSearches(forgetSearch("admin", user?.id ?? "anon", term))
                  }
                  aria-label={t("search.removeRecent", { query: term })}
                  className="ms-0.5 flex size-6 shrink-0 items-center justify-center rounded-full"
                  style={{ color: "var(--text-secondary)" }}
                >
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* ── Time-period filter — controls all figures below ── */}
      {/* The pills belong to the search above them, not to the card below (owner, 2026-11-18): the
          gap above is the bigger one so they read as the search's filter row, and the card follows
          them tightly so it reads as what the filter produced. */}
      <div className="flex gap-2 px-4 pt-5 pb-1 overflow-x-auto no-scrollbar" style={{ scrollBehavior: "smooth", WebkitOverflowScrolling: "touch" }}>
        {DATE_PILLS.map(({ key, label }) => (
          <button
            key={key}
            onClick={() => setDateFilter(key)}
            className="h-8 px-4 rounded-full text-xs font-semibold whitespace-nowrap transition-colors shrink-0"
            style={{
              background: dateFilter === key ? "var(--text-primary)" : "var(--surface-2)",
              color: dateFilter === key ? "var(--background)" : "var(--text-secondary)",
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {/* ── Total Sales card (lime hero): Total Sales · Transactions · Gross Profit ──
          Figures first: this is what a trading owner opens the app for. The setup checklist
          follows it on a shop that cannot trade yet, and is absent once the shop is set up. ── */}
      {/* `data-tour` anchors: the guided tour rings these two real blocks. Additive
          attributes only — nothing here looks or behaves differently because of them. */}
      {/* Visibility is a per-role decision (migration 0250), not a side effect of holding
          `sales.view`: a role can be shown the shop's takings without being able to void a
          sale. An owner, and an account whose visibility has not been read yet, see it. */}
      {canSeeDashboard("sales_overview") && (
      <div className="px-4 pt-3 animate-fade-in-up" data-tour="home:kpis">
        {/* A green-TINTED plate, not a green block (owner, 2026-11-16): `--brand-tint` is the
            brand at one step over the page, so the card reads green in both themes while the
            only solid green on the screen is the New Sale button. Its labels take
            `--brand-dark` and its values `--text-primary`, which is what the two ramps are for. */}
        {/* A div rather than a button: the refresh arrow lives inside the card, and a control
            cannot nest inside a button. It keeps the button's behaviour — the whole card still
            opens Finance, with the keyboard too — while giving the arrow a real button of its own. */}
        <div
          role="button"
          tabIndex={0}
          className="w-full cursor-pointer rounded-[var(--radius-card)] p-5 text-start transition-transform hover:opacity-95 active:scale-[0.98]"
          style={{ background: "var(--brand-tint)" }}
          onClick={() => navigate("/admin/settings/hub/finance")}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              navigate("/admin/settings/hub/finance");
            }
          }}
          data-testid="dashboard-overview-card"
        >
          {/* The row follows the language, which is what the owner asked for on 2026-11-20 after
              seeing it in Urdu: the figure starts on the right and the refresh control moves to
              the LEFT in RTL, mirroring the English arrangement instead of being pinned to it.
              Only the row is mirrored. The figure itself stays left-to-right because
              `RollingNumber` isolates its own run (`dir="ltr"` on the number span), so
              "Rs. 159,250" keeps its digits and currency mark in the right order either way. */}
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="ds-section-label mb-1" style={{ color: "var(--brand-dark)" }}>
                {t("admin.totalSales")}
              </p>
              {/* The figures on this card are what All / Today / Yesterday change, so they roll
                  to their new value instead of being repainted — the movement is what ties the
                  pill above to the number beside it. */}
              <p className="text-28 font-semibold leading-none" style={{ color: "var(--text-primary)" }} data-testid="home-total-sales">
                <RollingNumber value={heroTotalSales} format={formatRs} animateOnMount />
              </p>
            </div>
            {/* A 40px target with a 22px mark — the size the owner asked for, and the control
                sits on the figure it re-reads. */}
            <button
              type="button"
              onClick={(event) => { event.stopPropagation(); void refreshNow(); }}
              disabled={refreshing}
              aria-label={t("common.refresh")}
              title={t("common.refresh")}
              data-testid="home-refresh"
              className="flex size-10 shrink-0 items-center justify-center rounded-full ds-pressable disabled:opacity-50"
              style={{ color: "var(--brand-dark)" }}
            >
              <RefreshCw size={22} className={refreshing ? "animate-spin" : undefined} />
            </button>
          </div>

          <div className="flex items-end justify-between mt-4">
            <div>
              <p className="ds-section-label" style={{ color: "var(--brand-dark)" }}>
                {t("dashboard.netProfit")}
              </p>
              <p className="text-14 font-semibold" style={{ color: "var(--text-primary)" }} data-testid="home-net-profit">
                {netProfit == null ? (
                  "—"
                ) : (
                  <RollingNumber
                    value={Math.abs(netProfit)}
                    format={(figure) => (netProfit < 0 ? "−" : "") + formatRs(figure)}
                    animateOnMount
                  />
                )}
              </p>
            </div>
            <div className="w-px self-stretch mx-3" style={{ background: "var(--divider)" }} />
            <div>
              <p className="ds-section-label" style={{ color: "var(--brand-dark)" }}>
                {t("inline.credit_collect")}
              </p>
              <div className="flex items-center gap-2">
                <p className="text-14 font-semibold" style={{ color: "var(--text-primary)" }} data-testid="home-credit-collect">
                  <RollingNumber value={money.udhaar} format={formatRs} animateOnMount />
                </p>
                <p className="text-11 font-semibold" style={{ color: "var(--text-secondary)" }}>
                  {formatRs(overdueAmount)} {t("inline.overdue")}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
      )}

      {/* ── First-run guidance, directly under the sale card.
          On a shop that cannot trade yet this is what to do next, so it follows the figures
          the owner has just looked at instead of leading the screen. One checklist, the same
          component Settings renders, so a new owner sees the identical three steps in both
          places — and it renders nothing once the shop can trade. ── */}
      <SetupChecklist testId="setup-next-step" className="px-4 pt-5 animate-fade-in-up" />

      {/* ── The counter's three jobs ──
          Payment and purchase are the two things a shop owner does between sales, so they sit
          as a pair of grey tiles; New Sale is the work every figure on this screen comes from,
          so it is the one solid-green full-width button — directly above Quick Alerts (owner,
          2026-11-16). ── */}
      <div className="px-4 pt-5" data-tour="home:actions">
        <div className="grid grid-cols-2 gap-3">
          {/* Record Payment asks which side the money is on rather than assuming the customer
              one: what a customer owes and what a supplier is owed are different books. */}
          <button
            type="button"
            onClick={() => setRecordPaymentOpen(true)}
            className="h-[72px] rounded-[var(--radius-tile)] flex flex-col items-center justify-center gap-1.5 ds-pressable"
            style={{ background: "var(--tone-card)", color: "var(--text-primary)" }}
            data-testid="home-action-payment"
          >
            <HandCoins size={20} strokeWidth={1.8} />
            <span className="text-12 font-semibold text-center leading-tight px-1">
              {t("dashboard.recordPayment")}
            </span>
          </button>
          {/* The purchase glyph, not a delivery truck: this button records stock coming in,
              and it is the same mark the Purchases screens and that FAB already use. */}
          <button
            type="button"
            onClick={() => navigate("/admin/purchases/new")}
            className="h-[72px] rounded-[var(--radius-tile)] flex flex-col items-center justify-center gap-1.5 ds-pressable"
            style={{ background: "var(--tone-card)", color: "var(--text-primary)" }}
            data-testid="home-action-purchase"
          >
            <PackagePlus size={20} strokeWidth={1.8} />
            <span className="text-12 font-semibold text-center leading-tight px-1">
              {t("admin.purchases")}
            </span>
          </button>
        </div>
        <button
          type="button"
          onClick={() => navigate("/admin/sale")}
          className="mt-3 w-full h-16 rounded-[var(--radius-tile)] flex items-center justify-between px-4 ds-pressable"
          style={{ background: "var(--brand)", color: "#0a0a0a" }}
          data-testid="home-action-sale"
        >
          <span className="flex items-center gap-2.5">
            <ShoppingCart size={22} strokeWidth={1.9} />
            <span className="text-15 font-bold">{t("dashboard.newSale")}</span>
          </span>
          <ChevronRight size={18} />
        </button>
      </div>

      {/* ── Quick Alerts: ranked triage, three decisions at most ──
          Home is a triage surface. Each row is a real record or count and opens the screen that
          owns it; the complete list remains in the Action Center. ── */}
      {canSeeDashboard("quick_alerts") && (
        <QuickAlertsPanel
          title={t("admin.quickAlerts")}
          items={quickAlertItems.slice(0, 3)}
          viewAllLabel={t("common.viewAll")}
          onViewAll={() => navigate("/admin/alerts/reminders", { state: { tab: "action", subTab: "critical" } })}
        />
      )}

      {/* Discovery: every screen the app has, in the shop's own words. */}
      <MoreWithHisabPay />

      {/* Which side is this payment on? Asked once, here, because the list, the balance, the
          form and the money movement that follow all belong to one side. */}
      <RecordPaymentTargetSheet
        open={recordPaymentOpen}
        onClose={() => setRecordPaymentOpen(false)}
        onCustomers={() => {
          setRecordPaymentOpen(false);
          navigate("/admin/customers/outstanding");
        }}
        onSuppliers={() => {
          setRecordPaymentOpen(false);
          navigate("/admin/purchases/payables");
        }}
      />
    </div>
    </PullToRefresh>
  );
}
