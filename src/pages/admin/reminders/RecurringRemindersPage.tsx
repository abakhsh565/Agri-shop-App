import { useMemo, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { BellRing, ChevronRight, Plus, Repeat } from "lucide-react";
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
 * Recurring reminders — the ones that come back on their own.
 *
 * A reminder is recurring when its stored cadence (`repeat_unit`) is anything other than `none`.
 * The database keeps the original day and cadence and the row's next occurrence is derived from
 * them, so this page never stores a shadow copy per date. Open rows are those still upcoming;
 * history is the closed ones, kept as the record of what was decided.
 */
export default function RecurringRemindersPage() {
  const t = useT();
  const base = useShellBase();
  const navigate = useNavigate();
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
    () => (book.rows ?? []).filter((row) => row.repeatUnit !== "none"),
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
    return sortReminders(filtered, today);
  }, [rows, view, today]);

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
      data-testid="recurring-reminders-page"
    >
      <StatusBar />
      <NavHeader title={t("recurring.title")} backTo={returnTo} />

      <div className="px-4 pt-1 pb-3">
        <p className="text-13" style={{ color: "var(--text-secondary)" }}>
          {t("recurring.subtitle")}
        </p>
      </div>

      {/* The other kind of "recurring": a condition the books are watched for, rather than a
          diary line that comes back on a date. */}
      <div className="px-4 pb-2">
        <button
          type="button"
          onClick={() => navigate(`${base}/reminders/recurring/rules`)}
          data-testid="recurring-smart-link"
          className="w-full flex items-center gap-3 rounded-[var(--radius-card)] p-3 text-start active:opacity-70"
          style={{ background: "var(--tone-card)" }}
        >
          <span
            className="size-9 rounded-full flex items-center justify-center shrink-0"
            style={{ background: "var(--tone-sunken)", color: "var(--brand-dark)" }}
          >
            <BellRing size={17} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-13 font-bold">{t("smartReminder.title")}</span>
            <span className="block text-11 mt-0.5" style={{ color: "var(--text-secondary)" }}>
              {t("smartReminder.subtitle")}
            </span>
          </span>
          <ChevronRight size={16} className="shrink-0" style={{ color: "var(--text-tertiary)" }} />
        </button>
      </div>

      {isOwner && (
        <div className="px-4 pb-2">
          <button
            type="button"
            onClick={() => setSheet({ open: true, reminder: null })}
            data-testid="recurring-add"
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
              <span className="block text-13 font-bold">{t("recurring.add")}</span>
              <span className="block text-11 mt-0.5" style={{ color: "var(--text-secondary)" }}>
                {t("recurring.addHint")}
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
          testId="recurring-tabs"
        />
      </div>

      <div className="flex flex-col gap-2 px-4 pb-10">
        {book.rows === null && !book.failed ? (
          <SkeletonList rows={4} tile />
        ) : visible.length === 0 ? (
          <div className="pt-10 flex flex-col items-center gap-2 text-center">
            <Repeat size={26} style={{ color: "var(--text-tertiary)" }} />
            <p className="text-14 font-semibold">{t("recurring.empty")}</p>
            <p className="text-12" style={{ color: "var(--text-secondary)" }}>
              {t("recurring.emptyHint")}
            </p>
          </div>
        ) : (
          visible.map((reminder) => (
            <PaymentReminderCard
              key={reminder.id}
              reminder={reminder}
              today={today}
              testId={`recurring-${reminder.id}`}
              onStatus={isOwner ? (status) => { void markStatus(reminder, status); } : undefined}
              onEdit={isOwner ? () => setSheet({ open: true, reminder }) : undefined}
              onDelete={isOwner ? () => setRemoving(reminder) : undefined}
            />
          ))
        )}
      </div>

      <PaymentReminderSheet
        open={sheet.open}
        reminder={sheet.reminder}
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
