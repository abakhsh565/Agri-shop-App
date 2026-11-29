import { useNavigate } from "react-router-dom";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { useReturnTo } from "@/lib/useReturnTo";
import { BellRing, ChevronRight, Truck, UserRound, Wallet } from "lucide-react";
import type { LucideIcon } from "lucide-react";

/**
 * Reminders — one door, four books.
 *
 * Every reminder the app writes belongs to exactly one of these kinds, and each kind has a
 * different subject and a different screen that acts on it:
 *
 *   credit      a customer's udhaar schedule (who is due, who is late, what went out)
 *   customer    a note to yourself about one customer's payment
 *   supplier    what the shop owes a supplier and when it is due
 *   general     a reminder that is not tied to one person
 *
 * Before this screen the same reminder lived under Customers, under Finance and under Alerts,
 * so an owner had to remember where they had seen it. The list below is the one place to start;
 * each row opens that category's own page — its open work, its history, and the existing screens
 * that do the deeper job — instead of every row landing on one undifferentiated diary.
 */
export default function RemindersHubPage() {
  const t = useT();
  const navigate = useNavigate();
  const base = useShellBase();
  const returnTo = useReturnTo(`${base}/more`);

  const rows: Array<{ id: string; icon: LucideIcon; title: string; hint: string; to: string }> = [
    {
      id: "credit",
      icon: Wallet,
      title: t("remindersHub.credit"),
      hint: t("remindersHub.creditHint"),
      to: `${base}/reminders/credit`,
    },
    {
      id: "customer",
      icon: UserRound,
      title: t("remindersHub.customer"),
      hint: t("remindersHub.customerHint"),
      to: `${base}/reminders/customer`,
    },
    {
      id: "supplier",
      icon: Truck,
      title: t("remindersHub.supplier"),
      hint: t("remindersHub.supplierHint"),
      to: `${base}/reminders/supplier`,
    },
    {
      id: "general",
      icon: BellRing,
      title: t("remindersHub.general"),
      hint: t("remindersHub.generalHint"),
      to: `${base}/reminders/general`,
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
