import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CalendarDays, Download, Plus, ReceiptText, RefreshCw, Share, X } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import RollingNumber from "@/components/ui/RollingNumber";
import NavHeader from "@/components/ui/NavHeader";
import SearchBar from "@/components/ui/SearchBar";
import Sheet from "@/components/ui/Sheet";
import RecordCashForm from "@/components/payments/RecordCashForm";
import SectionActionsSheet, {
  SectionActionsButton,
  type SectionAction,
} from "@/components/ui/SectionActionsSheet";
import { displayDate } from "@/components/ui/DateField";
import BalanceDateSheet, { type BalancePeriod } from "@/components/ui/BalanceDateSheet";
import { Skeleton, SkeletonList } from "@/components/ui/Skeleton";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { useUIStore } from "@/stores/uiStore";
import { useAuthStore } from "@/stores/authStore";
import { useSalesStore } from "@/stores/salesStore";
import { useShopStore } from "@/stores/shopStore";
import { loadPaymentLedger, type LedgerPayment } from "@/lib/paymentLedger";
import { formatCurrency } from "@/lib/formatters";
import { pkDateFromISO, pkToday } from "@/lib/pkDate";
import { downloadCsv } from "@/lib/csv";
import { exportText } from "@/lib/exportData";
import { supabase } from "@/lib/supabase";

/**
 * Daily cash — one day at the till.
 *
 * WHAT THE OWNER ASKED FOR (2026-11-29): two figures, one calendar, one action, and the day's
 * counted tills underneath them. The page used to carry a month picker, a saved-count card, a
 * paid figure, three direction filters and the whole cash movement ledger; that is four answers
 * to one question, and the calendar appeared twice.
 *
 * THE SHAPE, TOP TO BOTTOM:
 *   1. Expected cash and received — the cash the day should hold, and what came in at the counter.
 *   2. The search field, then the date pill — the same control the customers' payments screen
 *      uses: the active range, and a cross that clears a narrower one.
 *   3. "Record cash", the one write on this screen.
 *   4. The counts saved inside the chosen range, newest first, each showing its own date. Each
 *      row opens its detail screen, where edit and delete live.
 *
 * ONE DATE RANGE, ALL TIME BY DEFAULT (owner, 2026-11-30). The screen opens on every count the
 * shop has saved, newest first, because the question "what have I counted" is asked far more often
 * than "what did I count on one particular day". The calendar sheet offers All dates, Today, This
 * week, This month, This year and a custom range — the same sheet every balance screen uses — and
 * the figures and the rows below describe exactly the range it holds, so a headline can never
 * describe different days from the records under it. A chosen range shows as a chip that removes
 * itself with its cross.
 *
 * The overflow menu holds share, export, refresh, and the same calendar so the range is reachable
 * from there too.
 */

interface CashRecordRow {
  id: string;
  date: string;
  counted: number;
  expected: number;
  variance: number;
}

export default function CashPositionPage() {
  const t = useT();
  const base = useShellBase();
  const navigate = useNavigate();
  const { addToast } = useUIStore();
  const role = useAuthStore((s) => s.user?.membershipRole);
  const isOwner = role === "owner";
  const activeShopId = useShopStore((s) => s.activeShopId);

  const sales = useSalesStore((s) => s.sales);
  const salesReady = useSalesStore((s) => s.ready);
  const loadSales = useSalesStore((s) => s.load);

  const [entries, setEntries] = useState<LedgerPayment[] | null>(null);
  const [ledgerFailed, setLedgerFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [search, setSearch] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [period, setPeriod] = useState<BalancePeriod>("all");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [counting, setCounting] = useState(false);

  const today = pkToday();
  const [records, setRecords] = useState<CashRecordRow[] | null>(null);

  /* The days the screen is showing. All time is every saved count, up to today. */
  const rangeFrom =
    period === "custom"
      ? customFrom || today
      : period === "today"
        ? today
        : period === "week"
          ? (() => {
              const d = new Date(`${today}T00:00:00Z`);
              d.setUTCDate(d.getUTCDate() - 6);
              return d.toISOString().slice(0, 10);
            })()
          : period === "month"
            ? `${today.slice(0, 7)}-01`
            : period === "year"
              ? `${today.slice(0, 4)}-01-01`
              : "0000-01-01";
  const rangeTo = period === "custom" ? customTo || today : today;
  /** The same lower bound as a real Postgres date — year 0000 is not a date the database accepts. */
  const rangeFromDb = period === "all" ? "1900-01-01" : rangeFrom;

  const periodLabel =
    period === "all"
      ? t("period.allDates")
      : period === "today"
        ? t("period.today")
        : period === "week"
          ? t("period.week")
          : period === "month"
            ? t("period.month")
            : period === "year"
              ? t("period.year")
              : `${customFrom.slice(5)} – ${customTo.slice(5)}`;

  /* The day a count would be saved for: the end of the visible range. */
  const recordDate = rangeTo;

  useEffect(() => {
    if (!salesReady) void loadSales();
  }, [salesReady, loadSales]);

  useEffect(() => {
    let live = true;
    setLedgerFailed(false);
    loadPaymentLedger()
      .then((ledger) => {
        if (live) setEntries(ledger.entries);
      })
      .catch(() => {
        if (live) setLedgerFailed(true);
      });
    return () => {
      live = false;
    };
  }, [reloadKey]);

  // The counts saved inside the visible range. A missing list is "nothing counted", never zero.
  useEffect(() => {
    let live = true;
    if (!activeShopId) {
      setRecords([]);
      return;
    }
    setRecords(null);
    void supabase
      .from("cash_reconciliations")
      .select("id, reconciliation_date, counted_cash, expected_cash, variance")
      .eq("shop_id", activeShopId)
      .gte("reconciliation_date", rangeFromDb)
      .lte("reconciliation_date", rangeTo)
      .order("created_at", { ascending: false })
      .then(({ data, error }) => {
        if (!live) return;
        if (error) {
          setRecords([]);
          return;
        }
        setRecords(
          ((data as { id: string; reconciliation_date: string; counted_cash: number; expected_cash: number; variance: number }[] | null) ?? []).map(
            (row) => ({
              id: row.id,
              date: row.reconciliation_date,
              counted: Number(row.counted_cash),
              expected: Number(row.expected_cash),
              variance: Number(row.variance),
            }),
          ),
        );
      });
    return () => {
      live = false;
    };
  }, [activeShopId, rangeFromDb, rangeTo, reloadKey]);

  const inRange = (iso: string) => {
    const day = pkDateFromISO(iso);
    return day >= rangeFrom && day <= rangeTo;
  };

  const cashSales = useMemo(
    () =>
      sales
        .filter(
          (sale) => !sale.isVoided && sale.paymentMethod === "cash" && inRange(sale.createdAt),
        )
        .reduce(
          (sum, sale) =>
            sum + (sale.paymentType === "full" ? sale.totalAmount : Math.max(0, sale.amountPaid)),
          0,
        ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sales, rangeFrom, rangeTo],
  );

  const flows = useMemo(
    () =>
      (entries ?? [])
        .filter((entry) => entry.method === "cash" && inRange(entry.createdAt))
        .reduce(
          (totals, entry) => {
            if (entry.direction === "in") totals.received += Math.max(0, entry.amount);
            else totals.paid += Math.max(0, entry.amount);
            return totals;
          },
          { received: 0, paid: 0 },
        ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entries, rangeFrom, rangeTo],
  );

  const expected = cashSales + flows.received - flows.paid;
  const ready = salesReady && entries !== null;

  /* What counting the till on `recordDate` should expect — one day, not the whole range. */
  const recordDay = useMemo(() => {
    const daySales = sales
      .filter(
        (sale) =>
          !sale.isVoided &&
          sale.paymentMethod === "cash" &&
          pkDateFromISO(sale.createdAt) === recordDate,
      )
      .reduce(
        (sum, sale) =>
          sum + (sale.paymentType === "full" ? sale.totalAmount : Math.max(0, sale.amountPaid)),
        0,
      );
    const dayFlows = (entries ?? [])
      .filter((entry) => entry.method === "cash" && pkDateFromISO(entry.createdAt) === recordDate)
      .reduce(
        (totals, entry) => {
          if (entry.direction === "in") totals.received += Math.max(0, entry.amount);
          else totals.paid += Math.max(0, entry.amount);
          return totals;
        },
        { received: 0, paid: 0 },
      );
    return daySales + dayFlows.received - dayFlows.paid;
  }, [sales, entries, recordDate]);
  const recordExisting = useMemo(
    () => records?.find((record) => record.date === recordDate)?.counted ?? null,
    [records, recordDate],
  );

  const visibleRecords = useMemo(() => {
    const term = search.trim().toLowerCase();
    const rows = records ?? [];
    if (!term) return rows;
    return rows.filter((record) =>
      [displayDate(record.date), String(record.counted), formatCurrency(record.counted)]
        .join(" ")
        .toLowerCase()
        .includes(term),
    );
  }, [records, search]);

  const refresh = useCallback(() => {
    setReloadKey((value) => value + 1);
    if (!salesReady) void loadSales();
  }, [salesReady, loadSales]);

  // Counting the till opens over this screen (owner, 2026-11-29), on the day the calendar above
  // holds, so the sheet can never count a day other than the one listed behind it.
  function openCount() {
    setCounting(true);
  }

  function exportRows() {
    if (!visibleRecords.length) {
      addToast(t("cashPosition.exportEmpty"), "info");
      return;
    }
    const header = [t("finance.ledger.date"), t("cashPosition.detailCounted")];
    const body = visibleRecords.map((record) => [displayDate(record.date), record.counted]);
    downloadCsv(`daily-cash_${rangeFrom}_${rangeTo}.csv`, [header, ...body]);
    addToast(t("cashPosition.exported"), "success");
  }

  async function shareSummary() {
    const text = t("cashPosition.shareText", {
      month: periodLabel,
      cash: ready ? formatCurrency(expected) : "—",
      received: entries ? formatCurrency(flows.received) : "—",
      paid: entries ? formatCurrency(flows.paid) : "—",
    });
    // The app's one share path: the platform's own sheet (Android app or phone browser), and the
    // clipboard where no sheet exists. This screen used to hand-roll the same three branches.
    try {
      await exportText(text, t("cashPosition.title"));
      addToast(t("cashPosition.shared"), "success");
    } catch {
      addToast(t("cashPosition.shareFailed"), "error");
    }
  }

  const actions: SectionAction[] = [
    {
      id: "dates",
      icon: CalendarDays,
      title: t("cashPosition.choosePeriod"),
      onClick: () => setCalendarOpen(true),
    },
    { id: "share", icon: Share, title: t("cashPosition.share"), onClick: shareSummary },
    { id: "export", icon: Download, title: t("cashPosition.download"), onClick: exportRows },
    { id: "refresh", icon: RefreshCw, title: t("cashPosition.refresh"), onClick: refresh },
  ];

  return (
    <div
      className="flex flex-col w-full min-h-full"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid="cash-position-page"
    >
      <StatusBar />
      <NavHeader
        title={t("cashPosition.title")}
        backTo={`${base}/settings/hub/finance`}
        historyBack
        right={
          <SectionActionsButton
            onClick={() => setMenuOpen(true)}
            label={t("cashPosition.menu")}
            testId="cash-position-menu"
          />
        }
      />

      {/* ── The two figures ─────────────────────────────────────────────────────
          Expected cash and what came in in cash. Nothing else: the count lives in the rows
          below, and a paid figure belongs to the supplier book, not to the till. */}
      <div className="px-4 pt-2">
        <div
          className="rounded-[var(--radius-card)] p-4"
          style={{ background: "var(--tone-card)" }}
          data-testid="cash-position-summary"
        >
          <div className="grid grid-cols-2 gap-3">
            <div className="min-w-0">
              <p className="text-10" style={{ color: "var(--text-secondary)" }}>
                {t("cashPosition.expected")}
              </p>
              {ready ? (
                <p
                  className="text-22 font-bold tabular-nums break-words"
                  style={{ color: "var(--brand-dark)" }}
                  data-testid="cash-position-expected"
                >
                  <RollingNumber text={formatCurrency(expected)} />
                </p>
              ) : (
                <Skeleton w="120px" h="26px" />
              )}
            </div>

            <div className="min-w-0">
              <p className="text-10" style={{ color: "var(--text-secondary)" }}>
                {t("cashPosition.received")}
              </p>
              <p
                className="text-22 font-bold tabular-nums break-words"
                style={{ color: flows.received > 0 ? "var(--success)" : "var(--text-primary)" }}
                data-testid="cash-position-received"
              >
                <RollingNumber text={entries ? formatCurrency(flows.received) : "—"} />
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* ── Search, and the one calendar ────────────────────────────────────────
          The date is an icon of its own beside the field, so the screen has one calendar and the
          rows and the figures above always describe the day it holds. */}
      <div className="px-4 pt-4">
        <SearchBar
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onClear={() => setSearch("")}
          placeholder={t("cashPosition.search")}
        />
      </div>

      {/* The same window control the customers' payments screen uses: one pill with the calendar
          and the active range, on its own row. A narrower range adds a cross to clear it. */}
      <div className="flex items-center gap-2 px-4 pt-3">
        <div className="flex items-center h-8 rounded-full" style={{ background: "var(--tone-sunken)" }}>
          <button
            type="button"
            onClick={() => setCalendarOpen(true)}
            aria-haspopup="dialog"
            aria-label={t("period.sheetTitle")}
            data-testid="cash-position-period"
            className={`flex items-center gap-1.5 h-8 ps-3 text-11 font-semibold active:opacity-60 ${period === "all" ? "pe-3" : "pe-2"}`}
            style={{ color: "var(--text-secondary)" }}
          >
            <CalendarDays size={13} />
            {periodLabel}
          </button>
          {period !== "all" && (
            <button
              type="button"
              onClick={() => {
                setPeriod("all");
                setCustomFrom("");
                setCustomTo("");
              }}
              aria-label={`${t("common.remove")} ${periodLabel}`}
              data-testid="cash-position-filter-clear"
              className="flex items-center justify-center size-8 rounded-full active:opacity-60"
              style={{ color: "var(--text-secondary)" }}
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      {isOwner && (
        <div className="px-4 pt-3">
          <button
            type="button"
            onClick={openCount}
            disabled={!ready}
            data-testid="cash-position-add"
            className="w-full h-12 rounded-[var(--radius-tile)] flex items-center justify-center gap-2 text-14 font-bold active:opacity-70 disabled:opacity-40"
            style={{ background: "var(--dark-plate)", color: "var(--brand)" }}
          >
            <Plus size={16} />
            {t("cashPosition.record")}
          </button>
        </div>
      )}

      {/* ── The day's counted tills ──────────────────────────────────────────────
          One heading for the day, then its counts. Each row opens its detail screen. */}
      <div className="px-4 pt-5 pb-8">
        <p
          className="text-10 font-semibold uppercase tracking-wide pb-2"
          style={{ color: "var(--text-tertiary)" }}
          data-testid="cash-position-day"
        >
          {periodLabel}
        </p>

        {records === null ? (
          <SkeletonList rows={2} tile />
        ) : visibleRecords.length === 0 ? (
          <p className="text-12 pt-3" style={{ color: "var(--text-secondary)" }} data-testid="cash-position-empty">
            {t("cashPosition.empty")}
          </p>
        ) : (
          <div className="flex flex-col gap-2" data-testid="cash-position-records">
            {visibleRecords.map((record) => (
              <button
                key={record.id}
                type="button"
                onClick={() => navigate(`${base}/payments/daily-cash/records/${record.id}`)}
                data-testid={`cash-position-record-${record.id}`}
                className="w-full rounded-[var(--radius-card)] p-3 flex items-center gap-3 text-start active:opacity-70"
                style={{ background: "var(--tone-card)" }}
              >
                <span
                  className="size-8 rounded-full flex items-center justify-center shrink-0"
                  style={{ background: "var(--tone-sunken)", color: "var(--text-secondary)" }}
                >
                  <ReceiptText size={14} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-12 font-bold truncate">
                    {displayDate(record.date)}
                  </span>
                  <span className="block text-10 mt-0.5 truncate" style={{ color: "var(--text-secondary)" }}>
                    {t("cashPosition.detailCounted")}: {formatCurrency(record.counted)}
                  </span>
                </span>
                <span
                  className="text-11 font-bold tabular-nums shrink-0"
                  style={{ color: record.variance === 0 ? "var(--success)" : "var(--error)" }}
                >
                  {record.variance > 0 ? "+" : record.variance < 0 ? "−" : ""}
                  {formatCurrency(Math.abs(record.variance))}
                </span>
              </button>
            ))}
          </div>
        )}

        {ledgerFailed && (
          <p className="text-10 pt-3" style={{ color: "var(--text-tertiary)" }}>
            {t("cashPosition.loadFailed")}
          </p>
        )}
      </div>

      <Sheet
        open={counting}
        title={t("cashPosition.recordTitle")}
        onClose={() => setCounting(false)}
      >
        <RecordCashForm
          date={recordDate}
          expected={recordDay}
          ready={ready}
          existing={recordExisting}
          onSaved={() => {
            setCounting(false);
            setReloadKey((value) => value + 1);
          }}
        />
      </Sheet>

      <BalanceDateSheet
        open={calendarOpen}
        onClose={() => setCalendarOpen(false)}
        title={t("period.sheetTitle")}
        value={period}
        from={customFrom}
        to={customTo}
        max={today}
        onChange={(key, from, to) => {
          setPeriod(key);
          setCustomFrom(from);
          setCustomTo(to);
        }}
        testIdPrefix="cash-position-period"
      />

      <SectionActionsSheet
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        title={t("cashPosition.title")}
        groups={[
          {
            id: "data",
            title: t("sheetActions.groupData"),
            actions: actions
              .filter((action) => action.id !== "refresh")
              .map((action) => ({
                ...action,
                onClick: () => {
                  setMenuOpen(false);
                  action.onClick();
                },
              })),
          },
          {
            id: "other",
            title: t("sheetActions.groupOther"),
            actions: actions
              .filter((action) => action.id === "refresh")
              .map((action) => ({
                ...action,
                onClick: () => {
                  setMenuOpen(false);
                  action.onClick();
                },
              })),
          },
        ]}
      />
    </div>
  );
}
