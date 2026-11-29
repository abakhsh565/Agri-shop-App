import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowDownLeft, ArrowUpRight, Building2, CalendarDays, ChevronRight, UserRound, Users, Wallet } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import SegmentedTabs from "@/components/ui/SegmentedTabs";
import BalanceDateSheet, { type BalancePeriod } from "@/components/ui/BalanceDateSheet";
import { SkeletonList } from "@/components/ui/Skeleton";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { useReturnTo } from "@/lib/useReturnTo";
import { useCustomersStore } from "@/stores/customersStore";
import { useCompaniesStore } from "@/stores/companiesStore";
import { loadPaymentLedger, type LedgerPayment } from "@/lib/paymentLedger";
import { formatCurrency, formatSmartDateTime } from "@/lib/formatters";
import { pkToday } from "@/lib/pkDate";
import { useCurrentTime } from "@/lib/useCurrentTime";

type View = "receive" | "pay" | "recent";

/**
 * Payment reminders — the money question in one screen.
 *
 * Two figures sit at the top, because they are the two halves of the same question:
 *   Money to receive  Σ customers.outstanding_balance   (what the shop is owed)
 *   Money to pay      Σ companies.outstanding_payable   (what the shop owes)
 *
 * Under them, three views of the same book:
 *   To receive  every customer still carrying a balance, largest first.
 *   To pay      every supplier still carrying a payable, largest first.
 *   Recent      the payments ledger (customer receipts and supplier payments) for the chosen
 *               period, with a calendar that changes the window.
 *
 * Nothing here recomputes a balance from sales: the two totals are the same fields the Payments
 * screen and the credit engine read, so this screen cannot disagree with them.
 */
export default function ReminderPaymentPage() {
  const t = useT();
  const base = useShellBase();
  const navigate = useNavigate();
  const returnTo = useReturnTo(`${base}/reminders`);
  const now = useCurrentTime();

  const customers = useCustomersStore((s) => s.customers);
  const customersReady = useCustomersStore((s) => s.ready);
  const loadCustomers = useCustomersStore((s) => s.load);
  const companies = useCompaniesStore((s) => s.companies);
  const companiesReady = useCompaniesStore((s) => s.ready);
  const loadCompanies = useCompaniesStore((s) => s.load);

  const [view, setView] = useState<View>("receive");
  const [entries, setEntries] = useState<LedgerPayment[] | null>(null);
  const [period, setPeriod] = useState<BalancePeriod>("month");
  const [periodOpen, setPeriodOpen] = useState(false);
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const today = pkToday();

  useEffect(() => {
    if (!customersReady) void loadCustomers();
    if (!companiesReady) void loadCompanies();
  }, [customersReady, loadCustomers, companiesReady, loadCompanies]);

  useEffect(() => {
    let live = true;
    loadPaymentLedger()
      .then((ledger) => {
        if (live) setEntries(ledger.entries);
      })
      .catch(() => {
        if (live) setEntries([]);
      });
    return () => {
      live = false;
    };
  }, []);

  const receivable = customers.reduce((sum, c) => sum + Math.max(0, c.outstandingBalance), 0);
  const payable = companies.reduce((sum, c) => sum + Math.max(0, c.outstandingPayable), 0);

  const debtors = useMemo(
    () =>
      customers
        .filter((c) => c.outstandingBalance > 0)
        .sort((a, b) => b.outstandingBalance - a.outstandingBalance),
    [customers],
  );
  const creditors = useMemo(
    () =>
      companies
        .filter((c) => c.outstandingPayable > 0)
        .sort((a, b) => b.outstandingPayable - a.outstandingPayable),
    [companies],
  );

  const windowFrom =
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
  const windowTo = period === "custom" ? customTo || today : today;

  const recent = useMemo(() => {
    if (!entries) return null;
    if (period === "all") return entries;
    return entries.filter((entry) => {
      const day = entry.createdAt.slice(0, 10);
      return day >= windowFrom && day <= windowTo;
    });
  }, [entries, period, windowFrom, windowTo]);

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

  return (
    <div
      className="flex flex-col w-full min-h-full"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid="reminder-payment-page"
    >
      <StatusBar />
      <NavHeader title={t("remindersHub.paymentReminder")} backTo={returnTo} />

      {/* The two halves of the same question. */}
      <div className="px-4 pt-2 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => setView("receive")}
          data-testid="reminder-payment-receivable"
          className="rounded-[var(--radius-card)] p-3.5 text-start active:opacity-70"
          style={{ background: "var(--tone-card)" }}
        >
          <span className="flex items-center gap-1.5 text-11" style={{ color: "var(--text-secondary)" }}>
            <ArrowDownLeft size={13} style={{ color: "var(--success)" }} />
            {t("remindersPage.receivable")}
          </span>
          <span className="block text-18 font-bold tabular-nums mt-1 break-words" style={{ color: "var(--success)" }}>
            {customersReady ? formatCurrency(receivable) : "—"}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setView("pay")}
          data-testid="reminder-payment-payable"
          className="rounded-[var(--radius-card)] p-3.5 text-start active:opacity-70"
          style={{ background: "var(--tone-card)" }}
        >
          <span className="flex items-center gap-1.5 text-11" style={{ color: "var(--text-secondary)" }}>
            <ArrowUpRight size={13} style={{ color: "var(--error)" }} />
            {t("remindersPage.payable")}
          </span>
          <span className="block text-18 font-bold tabular-nums mt-1 break-words" style={{ color: "var(--error)" }}>
            {companiesReady ? formatCurrency(payable) : "—"}
          </span>
        </button>
      </div>

      <div className="px-4 pt-3">
        <SegmentedTabs
          value={view}
          items={[
            { key: "receive", label: t("remindersPage.receivable") },
            { key: "pay", label: t("remindersPage.payable") },
            { key: "recent", label: t("remindersPage.pendingPayments") },
          ]}
          onChange={(key) => setView(key as View)}
          testId="reminder-payment-tabs"
        />
      </div>

      {view !== "recent" && (
        <div className="px-4 pt-2">
          {/* One full selection screen, because picking several people inside the reminder sheet
              is a list the keyboard covers. */}
          <button
            type="button"
            onClick={() => navigate(`${base}/reminders/payment/bulk`)}
            data-testid="reminder-payment-bulk"
            className="w-full h-11 rounded-full flex items-center justify-center gap-2 text-12 font-semibold active:opacity-70"
            style={{ background: "var(--tone-sunken)", color: "var(--text-primary)" }}
          >
            <Users size={15} />
            {t("paymentReminder.bulkButton")}
          </button>
        </div>
      )}

      {view === "recent" && (
        <div className="px-4 pt-2 flex justify-end">
          <button
            type="button"
            onClick={() => setPeriodOpen(true)}
            aria-label={t("period.sheetTitle")}
            data-testid="reminder-payment-period"
            className="flex items-center gap-1.5 h-8 px-3 rounded-full text-11 active:opacity-60"
            style={{ background: "var(--tone-sunken)", color: "var(--text-secondary)" }}
          >
            <CalendarDays size={13} />
            {periodLabel}
          </button>
        </div>
      )}

      <div className="flex flex-col gap-2 px-4 pt-3 pb-10">
        {view === "receive" &&
          (!customersReady ? (
            <SkeletonList rows={4} tile />
          ) : debtors.length === 0 ? (
            <Empty title={t("remindersPage.noPending")} hint={t("remindersPage.noPendingHint")} />
          ) : (
            debtors.map((customer) => (
              <Row
                key={customer.id}
                icon={<UserRound size={16} />}
                title={customer.name}
                meta={customer.phone || undefined}
                amount={customer.outstandingBalance}
                tone="var(--success)"
                testId={`reminder-payment-customer-${customer.id}`}
                onClick={() => navigate(`${base}/customers/${customer.id}`)}
              />
            ))
          ))}

        {view === "pay" &&
          (!companiesReady ? (
            <SkeletonList rows={4} tile />
          ) : creditors.length === 0 ? (
            <Empty title={t("remindersPage.noPending")} hint={t("remindersPage.noPendingHint")} />
          ) : (
            creditors.map((company) => (
              <Row
                key={company.id}
                icon={<Building2 size={16} />}
                title={company.name}
                meta={company.phone || undefined}
                amount={company.outstandingPayable}
                tone="var(--error)"
                testId={`reminder-payment-supplier-${company.id}`}
                onClick={() => navigate(`${base}/companies/${company.id}`)}
              />
            ))
          ))}

        {view === "recent" &&
          (!recent ? (
            <SkeletonList rows={4} tile />
          ) : recent.length === 0 ? (
            <Empty title={t("remindersPage.noPending")} hint={t("remindersPage.noPendingHint")} />
          ) : (
            recent.map((entry) => {
              const incoming = entry.direction === "in";
              const target = incoming
                ? entry.customerId
                  ? `${base}/customers/${entry.customerId}`
                  : null
                : entry.companyId
                  ? `${base}/companies/${entry.companyId}`
                  : null;
              return (
                <Row
                  key={entry.id}
                  icon={incoming ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />}
                  title={entry.counterparty || "—"}
                  meta={formatSmartDateTime(entry.createdAt, now, t)}
                  amount={entry.amount}
                  tone={incoming ? "var(--success)" : "var(--error)"}
                  testId={`reminder-payment-entry-${entry.id}`}
                  onClick={target ? () => navigate(target) : undefined}
                />
              );
            })
          ))}
      </div>

      <BalanceDateSheet
        open={periodOpen}
        onClose={() => setPeriodOpen(false)}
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
        testIdPrefix="reminder-payment-period"
      />
    </div>
  );
}

function Row({
  icon,
  title,
  meta,
  amount,
  tone,
  testId,
  onClick,
}: {
  icon: ReactNode;
  title: string;
  meta?: string;
  amount: number;
  tone: string;
  testId: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      data-testid={testId}
      className="w-full rounded-[var(--radius-card)] p-3.5 flex items-center gap-3 text-start active:opacity-70 disabled:opacity-100"
      style={{ background: "var(--tone-card)" }}
    >
      <span
        className="size-9 rounded-full flex items-center justify-center shrink-0"
        style={{ background: "var(--tone-sunken)", color: "var(--text-secondary)" }}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-14 font-bold truncate">{title}</span>
        {meta && (
          <span className="block text-11 mt-0.5 truncate" style={{ color: "var(--text-secondary)" }}>
            {meta}
          </span>
        )}
      </span>
      <span className="text-13 font-bold tabular-nums shrink-0" style={{ color: tone }}>
        {formatCurrency(amount)}
      </span>
      {onClick && <ChevronRight size={15} className="shrink-0" style={{ color: "var(--text-tertiary)" }} />}
    </button>
  );
}

function Empty({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="pt-12 flex flex-col items-center gap-2 text-center">
      <Wallet size={26} style={{ color: "var(--text-tertiary)" }} />
      <p className="text-14 font-semibold">{title}</p>
      <p className="text-12" style={{ color: "var(--text-secondary)" }}>
        {hint}
      </p>
    </div>
  );
}
