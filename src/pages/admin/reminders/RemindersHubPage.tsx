import { useNavigate } from "react-router-dom";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { useReturnTo } from "@/lib/useReturnTo";
import { ChevronRight, Repeat, Truck, UserRound, Wallet } from "lucide-react";
import type { LucideIcon } from "lucide-react";

/**
 * Reminders — four doors, each one the place that owns the job.
 *
 * The owner's four actions (2026-11-29):
 *
 *   Customer reminder   the reminders saved at the level of a customer's detail screen, gathered
 *                       here and grouped by day (Today, Yesterday, then the date).
 *   Payment reminder    the money question: what customers owe me, what I owe suppliers, and the
 *                       payments that are still pending — with a calendar and tabs.
 *   Supplier reminders  the payable book itself (`purchases/payments`), whose record-payment CTA
 *                       opens the supplier sheet with each supplier's own logo.
 *   Recurring reminder  the reminders that come back on a cadence until they are closed.
 *
 * Each row goes straight to that screen. There is no intermediate card whose only job is to be
 * another card: the four rows ARE the screen's four actions.
 */
export default function RemindersHubPage() {
  const t = useT();
  const navigate = useNavigate();
  const base = useShellBase();
  const returnTo = useReturnTo(`${base}/more`);

  const rows: Array<{ id: string; icon: LucideIcon; title: string; hint: string; to: string }> = [
    {
      id: "customer",
      icon: UserRound,
      title: t("remindersHub.customerReminder"),
      hint: t("remindersHub.customerReminderHint"),
      to: `${base}/reminders/customer`,
    },
    {
      id: "payment",
      icon: Wallet,
      title: t("remindersHub.paymentReminder"),
      hint: t("remindersHub.paymentReminderHint"),
      to: `${base}/reminders/payment`,
    },
    {
      id: "supplier",
      icon: Truck,
      title: t("remindersHub.supplierReminders"),
      hint: t("remindersHub.supplierRemindersHint"),
      to: `${base}/purchases/payments`,
    },
    {
      id: "recurring",
      icon: Repeat,
      title: t("remindersHub.recurringReminder"),
      hint: t("remindersHub.recurringReminderHint"),
      to: `${base}/reminders/recurring`,
    },
  ];

  return (
    <div className="flex flex-col w-full min-h-full" style={{ background: "var(--background)" }}>
      <StatusBar />
      <NavHeader title={t("remindersHub.title")} backTo={returnTo} />

      <div className="px-4 pt-2 pb-3">
        <p className="text-13" style={{ color: "var(--text-secondary)" }}>
          {t("remindersHub.subtitle")}
        </p>
      </div>

      <div className="px-4 pb-8 animate-fade-in-up">
        <ListCard>
          {rows.map(({ id, icon: Icon, title, hint, to }) => (
            <ListRow
              key={id}
              onClick={() => navigate(to)}
              testId={`reminders-hub-${id}`}
              icon={Icon}
              title={title}
              meta={hint}
              trailing={<ChevronRight size={14} style={{ color: "var(--text-secondary)" }} className="shrink-0" />}
            />
          ))}
        </ListCard>
      </div>
    </div>
  );
}
