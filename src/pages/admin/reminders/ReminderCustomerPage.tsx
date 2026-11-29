import { useMemo, useState } from "react";
import { Navigate } from "react-router-dom";
import { BellRing, Plus } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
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
import { hasPermission } from "@/lib/tenantContext";
import { pkToday } from "@/lib/pkDate";
import {
  deletePaymentReminder,
  setPaymentReminderStatus,
  sortReminders,
  usePaymentReminderBook,
  type PaymentReminder,
  type PaymentReminderStatus,
} from "@/lib/paymentReminders";
import { useCompletePaymentReminder } from "@/hooks/useCompletePaymentReminder";

/**
 * Customer reminders — every note saved on a customer, in one day-by-day book.
 *
 * WHAT IT SHOWS. A customer's detail screen can carry more than one reminder, and this page is
 * the place they all come together: filtered to `kind = 'customer'`, newest day first, under a
 * heading for the day the reminder is about (Today, Yesterday, then the written date).
 *
 * WHAT IT DOES NOT DO. It does not invent a customer reminder from a sale — that is the credit
 * book's job. This one lists what an owner actually wrote against a customer, with the same
 * edit, complete, reopen and delete actions the row already had, so the detail screen and this
 * page are two views of one record.
 */
export default function ReminderCustomerPage() {
  const t = useT();
  const base = useShellBase();
  const returnTo = useReturnTo(`${base}/reminders`);
  const book = usePaymentReminderBook();
  const completeReminder = useCompletePaymentReminder();
  const isOwner = useAuthStore((s) => s.user?.membershipRole === "owner");
  const { addToast } = useUIStore();
  const today = pkToday();

  const [view, setView] = useState<"open" | "history">("open");
  const [sheet, setSheet] = useState<{ open: boolean; reminder: PaymentReminder | null }>({
    open: false,
    reminder: null,
  });
  const [removing, setRemoving] = useState<PaymentReminder | null>(null);
  const [working, setWorking] = useState(false);

  const rows = useMemo(
    () => (book.rows ?? []).filter((row) => row.kind === "customer"),
    [book.rows],
  );

  const counts = useMemo(
    () => ({
      open: rows.filter((row) => row.status === "upcoming").length,
      history: rows.filter((row) => row.status !== "upcoming").length,
    }),
    [rows],
  );

  const visible = useMemo(() => {
    const filtered = rows.filter((row) =>
      view === "open" ? row.status === "upcoming" : row.status !== "upcoming",
    );
    if (view === "open") return sortReminders(filtered, today);
    return [...filtered].sort((a, b) => (a.dueOn < b.dueOn ? 1 : a.dueOn > b.dueOn ? -1 : 0));
  }, [rows, view, today]);

  /** Today, yesterday, then the day itself — the heading the owner thinks in. */
  const groups = useMemo(() => {
    const yesterday = (() => {
      const d = new Date(`${today}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() - 1);
      return d.toISOString().slice(0, 10);
    })();
    const order: string[] = [];
    const byDay = new Map<string, PaymentReminder[]>();
    for (const row of visible) {
      if (!byDay.has(row.dueOn)) {
        byDay.set(row.dueOn, []);
        order.push(row.dueOn);
      }
      byDay.get(row.dueOn)!.push(row);
    }
    return order.map((day) => ({
      day,
      label:
        day === today
          ? t("remindersPage.today")
          : day === yesterday
            ? t("remindersPage.yesterday")
            : new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, {
                day: "numeric",
                month: "short",
                year: "numeric",
              }),
      items: byDay.get(day)!,
    }));
  }, [visible, today, t]);

  if (!hasPermission("payments.view")) {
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

  return (
    <div
      className="flex flex-col w-full min-h-full"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid="reminder-customer-page"
    >
      <StatusBar />
      <NavHeader title={t("remindersHub.customerReminder")} backTo={returnTo} />

      {isOwner && (
        <div className="px-4 pt-2 pb-2">
          <button
            type="button"
            onClick={() => setSheet({ open: true, reminder: null })}
            data-testid="reminder-customer-add"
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
          </button>
        </div>
      )}

      <div className="px-4 pb-2">
        <SegmentedTabs
          value={view}
          items={[
            { key: "open", label: `${t("paymentBook.upcoming")} · ${counts.open}` },
            { key: "history", label: `${t("remindersPage.history")} · ${counts.history}` },
          ]}
          onChange={(key) => setView(key as typeof view)}
          testId="reminder-customer-tabs"
        />
      </div>

      <div className="flex flex-col gap-4 px-4 pb-10 pt-1">
        {book.rows === null && !book.failed ? (
          <SkeletonList rows={4} tile />
        ) : book.failed ? (
          <p className="pt-8 text-center text-13" style={{ color: "var(--text-secondary)" }}>
            {t("cashPosition.remindersFailed")}
          </p>
        ) : groups.length === 0 ? (
          <div className="pt-10 flex flex-col items-center gap-2 text-center">
            <BellRing size={26} style={{ color: "var(--text-tertiary)" }} />
            <p className="text-14 font-semibold">
              {view === "open" ? t("remindersPage.noCustomerReminders") : t("remindersPage.emptyHistory")}
            </p>
            <p className="text-12" style={{ color: "var(--text-secondary)" }}>
              {view === "open" ? t("remindersPage.noCustomerRemindersHint") : t("remindersPage.emptyHistoryHint")}
            </p>
          </div>
        ) : (
          groups.map((group) => (
            <section key={group.day} data-testid={`reminder-customer-day-${group.day}`}>
              <p className="ds-section-label px-1 pb-2" style={{ color: "var(--text-secondary)" }}>
                {group.label}
              </p>
              <div className="flex flex-col gap-2">
                {group.items.map((reminder) => (
                  <PaymentReminderCard
                    key={reminder.id}
                    reminder={reminder}
                    today={today}
                    testId={`reminder-customer-${reminder.id}`}
                    onStatus={isOwner ? (status) => { void markStatus(reminder, status); } : undefined}
                    onEdit={isOwner ? () => setSheet({ open: true, reminder }) : undefined}
                    onDelete={isOwner ? () => setRemoving(reminder) : undefined}
                  />
                ))}
              </div>
            </section>
          ))
        )}
      </div>

      <PaymentReminderSheet
        open={sheet.open}
        reminder={sheet.reminder}
        defaults={{ kind: "customer" }}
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
