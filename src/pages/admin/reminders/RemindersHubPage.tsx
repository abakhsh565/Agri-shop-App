import { useNavigate } from "react-router-dom";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { useReturnTo } from "@/lib/useReturnTo";
import { BellRing, ChevronRight, UserRound, Wallet } from "lucide-react";
import type { LucideIcon } from "lucide-react";

/**
 * Reminders — three doors, each one the place that owns the job.
 *
 *   Customer reminder   the notes saved at the level of a customer's detail screen, gathered here
 *                       and grouped by day (Today, Yesterday, then the date).
 *   Payment reminder    the money question: what customers owe me, what I owe suppliers, the
 *                       reminders already set on those parties, and the payments still pending.
 *   Smart reminder      ONE reminder system. Every reminder is a condition the shop watches
 *                       (credit, overdue bills, supplier dues, stock, expiry, sales, expenses,
 *                       the till) that repeats on its own and clears when the condition is gone.
 *
 * The supplier book is no longer a separate door: supplier dues and their reminders are read in
 * the payment reminder screen's "Money to pay" tab, and the supplier's own page owns payment.
 * The date-only recurring diary is gone too — a reminder is now the conditional, repeating kind.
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
      id: "smart",
      icon: BellRing,
      title: t("remindersHub.smartReminder"),
      hint: t("remindersHub.smartReminderHint"),
      to: `${base}/reminders/recurring`,
    },
  ];

  return (
    <div className="flex flex-col w-full min-h-full" style={{ background: "var(--background)" }}>
      <StatusBar />
      <NavHeader title={t("remindersHub.title")} backTo={returnTo} />

      <div className="px-4 pt-3 pb-8 animate-fade-in-up">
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
