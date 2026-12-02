import { useEffect } from "react";
import { Building2, UserRound } from "lucide-react";
import Sheet from "@/components/ui/Sheet";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import { useT } from "@/lib/i18n";
import { useCustomersStore } from "@/stores/customersStore";
import { useCompaniesStore } from "@/stores/companiesStore";
import { formatCurrency } from "@/lib/formatters";

/**
 * Record Payment — the side first, then the person.
 *
 * THE OWNER'S CORRECTION (2026-11-29). This sheet used to search customers and list their names
 * the moment it opened, then offer the supplier book as a row at the bottom. That answered a
 * question the owner had not been asked: the two directions are different ledgers, and a name on
 * this sheet means nothing until the side is known. Now there are exactly two choices — Customer
 * and Supplier — each carrying its total, and choosing one opens that side's own list, where the
 * person is picked with the balance and the payment action beside them.
 *
 * The totals are the same fields the lists read (`customers.outstanding_balance` and
 * `companies.outstanding_payable`), so the number on the choice and the number on the next screen
 * cannot disagree.
 */
interface RecordPaymentTargetSheetProps {
  open: boolean;
  onClose: () => void;
  /** Opens the customers book — the only way in when nobody owes anything. */
  onCustomers: () => void;
  /** Opens the suppliers the shop still owes, each with its Record Payment action. */
  onSuppliers: () => void;
}

export default function RecordPaymentTargetSheet({
  open,
  onClose,
  onCustomers,
  onSuppliers,
}: RecordPaymentTargetSheetProps) {
  const t = useT();
  const customers = useCustomersStore((s) => s.customers);
  const customersReady = useCustomersStore((s) => s.ready);
  const loadCustomers = useCustomersStore((s) => s.load);
  const companies = useCompaniesStore((s) => s.companies);
  const companiesReady = useCompaniesStore((s) => s.ready);
  const loadCompanies = useCompaniesStore((s) => s.load);

  useEffect(() => {
    if (!open) return;
    if (!customersReady) void loadCustomers();
    if (!companiesReady) void loadCompanies();
  }, [open, customersReady, loadCustomers, companiesReady, loadCompanies]);

  const receivable = customers.reduce((sum, c) => sum + Math.max(0, c.outstandingBalance), 0);
  const payable = companies.reduce((sum, c) => sum + Math.max(0, c.outstandingPayable), 0);

  return (
    <Sheet open={open} title={t("recordPayment.targetTitle")} onClose={onClose} maxHeight="60vh">
      <div className="px-4 pb-4" data-testid="record-payment-target-sheet">
        <ListCard>
          <ListRow
            icon={UserRound}
            title={t("recordPayment.targetCustomers")}
            description={
              customersReady
                ? `${t("remindersPage.receivable")} · ${formatCurrency(receivable)}`
                : t("recordPayment.targetCustomersHint")
            }
            onClick={onCustomers}
            testId="record-payment-target-customers"
          />
          <ListRow
            icon={Building2}
            title={t("recordPayment.targetSuppliers")}
            description={
              companiesReady
                ? `${t("remindersPage.payable")} · ${formatCurrency(payable)}`
                : t("recordPayment.targetSuppliersHint")
            }
            onClick={onSuppliers}
            testId="record-payment-target-suppliers"
          />
        </ListCard>
      </div>
    </Sheet>
  );
}
