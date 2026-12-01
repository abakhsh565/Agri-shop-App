import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowDownLeft, ArrowUpRight, BellRing, Building2, CalendarDays, ChevronRight, UserRound, Wallet } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import SectionActionsSheet, { SectionActionsButton } from "@/components/ui/SectionActionsSheet";
import SegmentedTabs from "@/components/ui/SegmentedTabs";
import BalanceDateSheet, { type BalancePeriod } from "@/components/ui/BalanceDateSheet";
import { SkeletonList } from "@/components/ui/Skeleton";
import Photo from "@/components/ui/Photo";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { useReturnTo } from "@/lib/useReturnTo";
import { useCustomersStore } from "@/stores/customersStore";
import { useCompaniesStore } from "@/stores/companiesStore";
import { loadPaymentLedger, type LedgerPayment } from "@/lib/paymentLedger";
import PaymentReminderCard from "@/components/ui/PaymentReminderCard";
import { sortReminders, usePaymentReminderBook } from "@/lib/paymentReminders";
import { formatCurrency, formatSmartDateTime } from "@/lib/formatters";
import { pkToday } from "@/lib/pkDate";
import { useCurrentTime } from "@/lib/useCurrentTime";

type View = "receive" | "pay" | "recent";

/** The same avatar colours the customer and supplier lists use, so a person looks the same here. */
const AVATAR_COLORS = ["#4d7c0f", "#2563eb", "#7c3aed", "#db2777", "#ea580c", "#0891b2", "#4f46e5", "#16a34a", "#9333ea", "#dc2626"];

function avatarColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

function initials(name: string): string {
  return name.split(" ").map((part) => part[0]).join("").toUpperCase().slice(0, 2);
}

/**
 * Payment reminders — the money question in one screen.
 *
 * Two figures sit at the top, because they are the two halves of the same question:
 *   Money to receive  Σ customers.outstanding_balance   (what the shop is owed)
 *   Money to pay      Σ companies.outstanding_payable   (what the shop owes)
 *
 * Under them, three views of the same book:
 *   To receive  the reminders already set on a customer's detail screen, then every customer
 *               still carrying a balance, largest first.
 *   To pay      the reminders set on a supplier's page, then every supplier still carrying a
 *               payable, largest first.
 *   Recent      the payments ledger (customer receipts and supplier payments) for the chosen
 *               period, with a calendar that changes the window.
 *
 * A reminder is created where the party lives — the bell on the customer or supplier screen —
 * so this screen only reads the rows it finds. There is no "remind several" action here: the
 * owner asked for one reminder at a time, saved against the record it is about.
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

  const book = usePaymentReminderBook();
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
  const [actionsOpen, setActionsOpen] = useState(false);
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

  /* The reminders the owner saved on a customer or supplier page, in the tab that owns them.
     Only open rows: a finished reminder is the party's history, not today's work. */
  const savedReminders = useMemo(
    () =>
      sortReminders(
        (book.rows ?? []).filter(
          (row) => row.kind === (view === "pay" ? "supplier" : "customer") && row.status === "upcoming",
        ),
        today,
      ),
    [book.rows, view, today],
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
      <NavHeader
        title={t("remindersHub.paymentReminder")}
        backTo={returnTo}
        right={
          <SectionActionsButton
            onClick={() => setActionsOpen(true)}
            label={t("common.more")}
            testId="reminder-payment-actions"
          />
        }
      />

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

      {view === "recent" && (
        <p className="px-4 pt-3 text-11" style={{ color: "var(--text-tertiary)" }} data-testid="reminder-payment-period-label">
          {periodLabel}
        </p>
      )}

      <div className="flex flex-col gap-2 px-4 pt-4 pb-10">
        {view !== "recent" && (
          <>
            <p className="ds-section-label" style={{ color: "var(--text-secondary)" }}>
              {t("remindersPage.createdReminders")}
            </p>
            {book.rows === null && !book.failed ? (
              <SkeletonList rows={2} tile />
            ) : savedReminders.length === 0 ? (
              <p
                className="text-12 pb-2 leading-relaxed"
                style={{ color: "var(--text-tertiary)" }}
                data-testid="reminder-payment-no-created"
              >
                {view === "receive"
                  ? t("remindersPage.noCustomerRemindersCreated")
                  : t("remindersPage.noSupplierRemindersCreated")}
              </p>
            ) : (
              savedReminders.map((reminder) => {
                const partyTarget =
                  reminder.kind === "customer" && reminder.customerId
                    ? `${base}/customers/${reminder.customerId}`
                    : reminder.companyId
                      ? `${base}/companies/${reminder.companyId}`
                      : null;
                return (
                  <PaymentReminderCard
                    key={reminder.id}
                    reminder={reminder}
                    today={today}
                    testId={`reminder-payment-saved-${reminder.id}`}
                    onOpenParty={partyTarget ? () => navigate(partyTarget) : undefined}
                  />
                );
              })
            )}

            <p className="ds-section-label pt-3" style={{ color: "var(--text-secondary)" }}>
              {view === "receive"
                ? t("remindersPage.customerBalances")
                : t("remindersPage.supplierBalances")}
            </p>
          </>
        )}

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
                avatarUrl={customer.imageUrl}
                person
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
                avatarUrl={company.logoUrl}
                person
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

      <SectionActionsSheet
        open={actionsOpen}
        onClose={() => setActionsOpen(false)}
        title={t("remindersHub.paymentReminder")}
        actions={[
          {
            id: "dates",
            icon: CalendarDays,
            title: t("remindersPage.changeDates"),
            description: periodLabel,
            onClick: () => {
              setActionsOpen(false);
              setPeriodOpen(true);
            },
          },
          {
            id: "customer-reminders",
            icon: UserRound,
            title: t("remindersHub.customerReminder"),
            description: t("remindersHub.customerReminderHint"),
            onClick: () => {
              setActionsOpen(false);
              navigate(`${base}/reminders/customer`);
            },
          },
          {
            id: "smart-reminders",
            icon: BellRing,
            title: t("remindersHub.smartReminder"),
            description: t("remindersHub.smartReminderHint"),
            onClick: () => {
              setActionsOpen(false);
              navigate(`${base}/reminders/recurring`);
            },
          },
        ]}
      />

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
  avatarUrl,
  person,
  title,
  meta,
  amount,
  tone,
  testId,
  onClick,
}: {
  icon: ReactNode;
  /** The uploaded photo or logo; when there is none the row draws the party's initials. */
  avatarUrl?: string;
  /** A person or a supplier row, rather than a ledger movement with no party to picture. */
  person?: boolean;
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
      {/* The party's own picture, as on every other list: the uploaded photo where there is one,
          their initials on a colour where there is not, and the kind's glyph only for a ledger row
          that has no party to show. */}
      {person ? (
        <Photo
          src={avatarUrl}
          className="size-9 rounded-full object-cover shrink-0"
          fallback={
            <span
              className="size-9 rounded-full flex items-center justify-center text-11 font-bold shrink-0"
              style={{ background: avatarUrl ? "var(--tone-sunken)" : avatarColor(title), color: avatarUrl ? "var(--text-secondary)" : "#fff" }}
            >
              {avatarUrl ? icon : initials(title)}
            </span>
          }
        />
      ) : (
        <span
          className="size-9 rounded-full flex items-center justify-center shrink-0"
          style={{ background: "var(--tone-sunken)", color: "var(--text-secondary)" }}
        >
          {icon}
        </span>
      )}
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
