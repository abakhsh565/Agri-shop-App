import { useEffect, useMemo, useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import {
  BellRing,
  ChevronRight,
  CircleDollarSign,
  MessageCircle,
  Plus,
  Truck,
  UserRound,
  Wallet,
} from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import SegmentedTabs from "@/components/ui/SegmentedTabs";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import PaymentReminderCard from "@/components/ui/PaymentReminderCard";
import PaymentReminderSheet from "@/components/ui/PaymentReminderSheet";
import { SkeletonList } from "@/components/ui/Skeleton";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { useReturnTo } from "@/lib/useReturnTo";
import { useUIStore } from "@/stores/uiStore";
import { useAuthStore } from "@/stores/authStore";
import { useCustomersStore } from "@/stores/customersStore";
import { useSalesStore } from "@/stores/salesStore";
import { hasPermission } from "@/lib/tenantContext";
import { pkToday } from "@/lib/pkDate";
import { formatCurrency } from "@/lib/formatters";
import {
  deletePaymentReminder,
  setPaymentReminderStatus,
  sortReminders,
  usePaymentReminderBook,
  type PaymentReminder,
  type PaymentReminderKind,
  type PaymentReminderStatus,
} from "@/lib/paymentReminders";
import { useCompletePaymentReminder } from "@/hooks/useCompletePaymentReminder";
import {
  categorizeReminders,
  generateReminders,
  loadReminderLogs,
} from "@/lib/reminderEngine";
import type { GeneratedReminder } from "@/types";

/**
 * One reminder book, four subjects — and one screen that answers the question each subject asks.
 *
 *   credit      "Who owes me, how late, and what have I already sent?"
 *               The rows are the engine's own occurrences (the same ones the Action Center acts
 *               on) plus the `reminder_logs` it has written. It is NOT a diary: there is nothing
 *               for the owner to type here, because a credit reminder is derived from a sale and
 *               its schedule. The action lives in the Action Center, and the link below goes there.
 *
 *   customer    "What did I promise myself to chase about this customer?"
 *   supplier    "What do I owe this supplier, and when do I pay it?"
 *   general     "What did I note down that is not one person's?"
 *               These three are the owner's own diary (`payment_reminders`), split by subject so
 *               the supplier book never shows a customer's private note. History is the closed
 *               rows, kept as the record of what was decided.
 *
 * WHY THIS REPLACED THE ONE FINANCE BOOK. Every category had its own screen before, and then one
 * big book repeated all of them under Finance; the hub linked two categories to the same list.
 * A category is now a page: its purpose, its open work, its history, and the one or two screens
 * that already do the deeper job. `all` keeps the old address working as the complete diary.
 */
const KINDS = ["credit", "customer", "supplier", "general", "all"] as const;
type Category = (typeof KINDS)[number];

function isCategory(value: string | undefined): value is Category {
  return !!value && (KINDS as readonly string[]).includes(value);
}

const KIND_ICON = {
  credit: Wallet,
  customer: UserRound,
  supplier: Truck,
  general: BellRing,
  all: BellRing,
} as const;

const PURPOSE_KEY = {
  credit: "remindersPage.creditPurpose",
  customer: "remindersPage.bookPurpose",
  supplier: "remindersPage.bookPurpose",
  general: "remindersPage.bookPurpose",
  all: "remindersPage.allPurpose",
} as const;

const TITLE_KEY = {
  credit: "remindersHub.credit",
  customer: "remindersHub.customer",
  supplier: "remindersHub.supplier",
  general: "remindersHub.general",
  all: "remindersPage.allTitle",
} as const;

type Tab = { key: string; label: string; count: number };

export default function ReminderCategoryPage() {
  const t = useT();
  const base = useShellBase();
  const navigate = useNavigate();
  const { kind: rawKind } = useParams<{ kind?: string }>();
  const kind: Category = isCategory(rawKind) ? rawKind : "all";
  const returnTo = useReturnTo(`${base}/reminders`);

  const isCredit = kind === "credit";
  const book = usePaymentReminderBook();
  const completeReminder = useCompletePaymentReminder();
  const isOwner = useAuthStore((s) => s.user?.membershipRole === "owner");
  const { addToast } = useUIStore();
  const customers = useCustomersStore((s) => s.customers);
  const sales = useSalesStore((s) => s.sales);
  const today = pkToday();

  const [view, setView] = useState<"open" | "history" | "sent" | "all">("open");
  const [sheet, setSheet] = useState<{ open: boolean; reminder: PaymentReminder | null }>({
    open: false,
    reminder: null,
  });
  const [removing, setRemoving] = useState<PaymentReminder | null>(null);
  const [working, setWorking] = useState(false);

  /* ── Credit: the engine's occurrences and what was sent ── */
  const [occurrences, setOccurrences] = useState<GeneratedReminder[] | null>(null);
  const [logs, setLogs] = useState<
    { id: string; customerId: string; customerName?: string; channel: string; sentAt: string }[]
  >([]);

  useEffect(() => {
    if (!isCredit) return;
    let live = true;
    generateReminders({ customers, sales, t }).then((next) => {
      if (live) setOccurrences(next);
    });
    return () => {
      live = false;
    };
    // `t` is only used for the labels the engine carries; re-running on identity change would
    // re-materialise occurrences on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCredit, customers, sales]);

  useEffect(() => {
    if (!isCredit) return;
    let live = true;
    loadReminderLogs().then((next) => {
      if (live) setLogs(next as typeof logs);
    });
    return () => {
      live = false;
    };
  }, [isCredit]);

  const credit = useMemo(
    () => categorizeReminders(occurrences ?? [], new Set(), new Date()),
    [occurrences],
  );

  /* ── Book: one diary, split by the subject this page owns ── */
  const bookRows = useMemo(() => {
    const rows = book.rows ?? [];
    return kind === "all" ? rows : rows.filter((row) => row.kind === (kind as PaymentReminderKind));
  }, [book.rows, kind]);

  const bookCounts = useMemo(
    () => ({
      open: bookRows.filter((r) => r.status === "upcoming").length,
      history: bookRows.filter((r) => r.status !== "upcoming").length,
      all: bookRows.length,
    }),
    [bookRows],
  );

  const visibleBook = useMemo(() => {
    if (view === "sent") return [];
    const filtered = view === "all" ? bookRows : bookRows.filter((r) =>
      view === "open" ? r.status === "upcoming" : r.status !== "upcoming",
    );
    if (view === "open") return sortReminders(filtered, today);
    // Closed rows read as a history: the day it was about, newest first.
    return [...filtered].sort((a, b) => (a.dueOn < b.dueOn ? 1 : a.dueOn > b.dueOn ? -1 : 0));
  }, [bookRows, view, today]);

  const nameById = useMemo(
    () => new Map(customers.map((customer) => [customer.id, customer.name])),
    [customers],
  );

  // A credit reminder is derived from sales; a diary entry is the owner's note. The grant each
  // page asks for is the grant the screen behind it already asks for, so a deep link lands where
  // the row would have been hidden rather than on data the role may not read.
  if (isCredit ? !hasPermission("alerts.view") : !hasPermission("payments.view")) {
    return <Navigate to={`${base}/reminders`} replace />;
  }

  async function markStatus(reminder: PaymentReminder, status: PaymentReminderStatus) {
    if (status === "completed") {
      await completeReminder(reminder, book.retry);
      return;
    }
    try {
      await setPaymentReminderStatus(reminder.id, status);
      addToast(t("paymentBook.reopened"), "success");
      book.retry();
    } catch {
      addToast(t("paymentBook.statusFailed"), "error");
    }
  }

  async function remove() {
    if (!removing) return;
    setWorking(true);
    try {
      await deletePaymentReminder(removing.id);
      addToast(t("cashPosition.reminderDeleted"), "success");
      setRemoving(null);
      book.retry();
    } catch {
      addToast(t("paymentBook.deleteFailed"), "error");
    } finally {
      setWorking(false);
    }
  }

  const bookTabs: Tab[] = [
    { key: "open", label: t("paymentBook.upcoming"), count: bookCounts.open },
    { key: "history", label: t("remindersPage.history"), count: bookCounts.history },
    { key: "all", label: t("paymentBook.all"), count: bookCounts.all },
  ];
  const creditTabs: Tab[] = [
    { key: "open", label: t("paymentBook.upcoming"), count: credit.ready.length + credit.future.length },
    { key: "sent", label: t("remindersPage.sent"), count: logs.length },
  ];
  const tabs: Tab[] = isCredit ? creditTabs : bookTabs;
  const activeView = isCredit ? (view === "sent" ? "sent" : "open") : view;
  const Icon = KIND_ICON[kind];

  /* ── Where the deeper work already lives ──
   * These rows are the reason the category page is not a second copy: each one opens a screen
   * that existed before this one did and still owns the job.
   */
  const links: { id: string; label: string; hint: string; to: string }[] =
    kind === "credit"
      ? [
          {
            id: "action-center",
            label: t("remindersPage.actionCenter"),
            hint: t("remindersPage.actionCenterHint"),
            to: `${base}/alerts/reminders`,
          },
          {
            id: "customer-book",
            label: t("remindersPage.customerBook"),
            hint: t("remindersPage.customerBookHint"),
            to: `${base}/customers/reminders`,
          },
          {
            id: "credit-requests",
            label: t("remindersPage.creditRequests"),
            hint: t("remindersPage.creditRequestsHint"),
            to: `${base}/customers/credit-requests`,
          },
        ]
      : kind === "customer"
        ? [
            {
              id: "customers",
              label: t("remindersPage.customers"),
              hint: t("remindersPage.customersHint"),
              to: `${base}/customers`,
            },
            {
              id: "customer-payments",
              label: t("remindersPage.customerPayments"),
              hint: t("remindersPage.customerPaymentsHint"),
              to: `${base}/customers/payments`,
            },
          ]
        : kind === "supplier"
          ? [
              {
                id: "companies",
                label: t("remindersPage.companies"),
                hint: t("remindersPage.companiesHint"),
                to: `${base}/companies`,
              },
              {
                id: "money",
                label: t("remindersPage.money"),
                hint: t("remindersPage.moneyHint"),
                to: `${base}/settings/hub/finance/money`,
              },
            ]
          : [
              {
                id: "finance",
                label: t("remindersPage.money"),
                hint: t("remindersPage.moneyHint"),
                to: `${base}/settings/hub/finance`,
              },
              kind === "all"
                ? {
                    id: "hub",
                    label: t("remindersHub.title"),
                    hint: t("remindersHub.subtitle"),
                    to: `${base}/reminders`,
                  }
                : {
                    id: "all-reminders",
                    label: t("remindersPage.allTitle"),
                    hint: t("remindersPage.allPurpose"),
                    to: `${base}/reminders/all`,
                  },
            ];

  const openReview = (customerId: string) => navigate(`${base}/customers/${customerId}`);

  return (
    <div
      className="flex flex-col w-full min-h-full"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid={`reminder-category-${kind}`}
    >
      <StatusBar />
      <NavHeader title={t(TITLE_KEY[kind])} backTo={returnTo} />

      <div className="px-4 pt-1 pb-3 flex items-start gap-2.5">
        <span
          className="size-8 rounded-full flex items-center justify-center shrink-0"
          style={{ background: "var(--tone-sunken)", color: "var(--brand-dark)" }}
        >
          <Icon size={16} />
        </span>
        <p className="text-13 pt-1" style={{ color: "var(--text-secondary)" }}>
          {t(PURPOSE_KEY[kind])}
        </p>
      </div>

      {!isCredit && isOwner && (
        <div className="px-4 pb-2">
          <button
            type="button"
            onClick={() => setSheet({ open: true, reminder: null })}
            data-testid="reminder-category-add"
            className="w-full flex items-center gap-3 rounded-[var(--radius-card)] p-3 text-start active:opacity-70"
            style={{ background: "var(--tone-card)" }}
          >
            <span
              className="size-9 rounded-full flex items-center justify-center shrink-0"
              style={{ background: "var(--tone-sunken)", color: "var(--brand-dark)" }}
            >
              <Plus size={18} strokeWidth={2.5} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-13 font-bold">{t("paymentBook.add")}</span>
              <span className="block text-11 mt-0.5" style={{ color: "var(--text-secondary)" }}>
                {t("paymentBook.addHint")}
              </span>
            </span>
            <ChevronRight size={14} className="shrink-0" style={{ color: "var(--text-secondary)" }} />
          </button>
        </div>
      )}

      <div className="px-4 pb-2">
        <SegmentedTabs
          value={activeView}
          items={tabs.map((tab) => ({ key: tab.key, label: `${tab.label} · ${tab.count}` }))}
          onChange={(key) => setView(key as typeof view)}
          testId="reminder-category-tabs"
        />
      </div>

      <div className="flex flex-col gap-3 px-4 pb-10">
        {isCredit ? (
          occurrences === null ? (
            <SkeletonList rows={4} tile />
          ) : activeView === "sent" ? (
            logs.length === 0 ? (
              <EmptyState
                title={t("remindersPage.emptySent")}
                hint={t("remindersPage.emptySentHint")}
              />
            ) : (
              <ListCard>
                {logs.map((log) => (
                  <ListRow
                    key={log.id}
                    testId={`reminder-category-sent-${log.id}`}
                    onClick={() => openReview(log.customerId)}
                    tile={<MessageCircle size={16} />}
                    trailing={
                      <span className="text-11 font-bold shrink-0" style={{ color: "var(--text-secondary)" }}>
                        {(log.channel || "").toUpperCase()}
                      </span>
                    }
                    title={log.customerName || nameById.get(log.customerId) || t("common.customer")}
                    meta={new Date(log.sentAt).toLocaleDateString()}
                  />
                ))}
              </ListCard>
            )
          ) : credit.ready.length + credit.future.length === 0 ? (
            <EmptyState title={t("remindersPage.emptyOpenCredit")} hint={t("remindersPage.emptyOpenCreditHint")} />
          ) : (
            <div className="flex flex-col gap-2">
              {[...credit.ready, ...credit.future].map((reminder) => (
                <ListRow
                  key={reminder._occurrenceKey ?? `${reminder.customerId}-${reminder.triggerDate}`}
                  testId={`reminder-category-credit-${reminder._occurrenceKey ?? reminder.customerId}`}
                  onClick={() => openReview(reminder.customerId)}
                  tile={<CircleDollarSign size={16} />}
                  trailing={<ChevronRight size={14} style={{ color: "var(--text-secondary)" }} />}
                  title={reminder.customerName}
                  meta={`${formatCurrency(reminder.outstanding)} · ${reminder.triggerDetail}`}
                />
              ))}
            </div>
          )
        ) : book.rows === null && !book.failed ? (
          <SkeletonList rows={4} tile />
        ) : book.failed ? (
          <div className="pt-8 flex flex-col items-center gap-2 text-center">
            <BellRing size={26} style={{ color: "var(--text-tertiary)" }} />
            <p className="text-13" style={{ color: "var(--text-secondary)" }}>
              {t("cashPosition.remindersFailed")}
            </p>
            <button
              type="button"
              onClick={book.retry}
              className="text-12 font-bold underline underline-offset-2"
              style={{ color: "var(--brand-dark)" }}
            >
              {t("paymentBook.tryAgain")}
            </button>
          </div>
        ) : visibleBook.length === 0 ? (
          <EmptyState
            title={activeView === "open" ? t("paymentBook.empty") : t("remindersPage.emptyHistory")}
            hint={activeView === "open" ? t("paymentBook.emptyHint") : t("remindersPage.emptyHistoryHint")}
          />
        ) : (
          <div className="flex flex-col gap-2">
            {visibleBook.map((reminder) => (
              <PaymentReminderCard
                key={reminder.id}
                reminder={reminder}
                today={today}
                testId={`reminder-category-${reminder.id}`}
                onOpenParty={
                  reminder.kind === "customer" && reminder.customerId
                    ? () => navigate(`${base}/customers/${reminder.customerId}`)
                    : reminder.kind === "supplier" && reminder.companyId
                      ? () => navigate(`${base}/companies/${reminder.companyId}`)
                      : undefined
                }
                onStatus={isOwner ? (status) => { void markStatus(reminder, status); } : undefined}
                onEdit={isOwner ? () => setSheet({ open: true, reminder }) : undefined}
                onDelete={isOwner ? () => setRemoving(reminder) : undefined}
              />
            ))}
          </div>
        )}

        <div className="pt-2">
          <p className="ds-section-label px-1 pb-2" style={{ color: "var(--text-secondary)" }}>
            {t("remindersPage.goDeeper")}
          </p>
          <ListCard>
            {links.map((link) => (
              <ListRow
                key={link.id}
                testId={`reminder-category-link-${link.id}`}
                onClick={() => navigate(link.to)}
                title={link.label}
                meta={link.hint}
                trailing={<ChevronRight size={14} style={{ color: "var(--text-secondary)" }} />}
              />
            ))}
          </ListCard>
        </div>
      </div>

      <PaymentReminderSheet
        open={sheet.open}
        reminder={sheet.reminder}
        defaults={
          sheet.reminder || kind === "all"
            ? undefined
            : { kind: kind as PaymentReminderKind }
        }
        onClose={() => setSheet({ open: false, reminder: null })}
        onSaved={book.retry}
      />

      <ConfirmDialog
        open={removing !== null}
        title={t("cashPosition.deleteReminderTitle")}
        message={t("cashPosition.deleteReminderMessage", { title: removing?.title ?? "" })}
        confirmLabel={working ? t("common.saving") : t("common.delete")}
        onConfirm={() => { void remove(); }}
        onCancel={() => setRemoving(null)}
        destructive
        loading={working}
      />
    </div>
  );
}

function EmptyState({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="pt-10 flex flex-col items-center gap-2 text-center">
      <BellRing size={26} style={{ color: "var(--text-tertiary)" }} />
      <p className="text-14 font-semibold">{title}</p>
      <p className="text-12" style={{ color: "var(--text-secondary)" }}>
        {hint}
      </p>
    </div>
  );
}
