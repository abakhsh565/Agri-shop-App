import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { useT, type I18nKey } from "@/lib/i18n";
import { hubSection } from "@/lib/settingsHub";
import { useBranchPeriodReport } from "@/lib/branchReports";
import { grossProfitOf, netProfitOf, useFinanceTotals } from "@/lib/financeEntries";
import { useMoneyTotals } from "@/lib/financeMoney";
import { formatCompactCurrency, formatCurrency } from "@/lib/formatters";
import { pkMonthStart, pkToday } from "@/lib/pkDate";
import { useCustomersStore } from "@/stores/customersStore";
import { useCompaniesStore } from "@/stores/companiesStore";
import { WebEmpty, WebPage, WebStat } from "@/web/ui";

/**
 * Finance, as a laptop screen.
 *
 * The phone draws this as a period plate plus rows. A laptop shows the same figures at once in
 * one band, then the two standing balances, then the doors to the ledgers — the shape an owner
 * checks at a desk. Every number comes from the reads the phone screen uses
 * (`get_branch_period_report`, `get_finance_totals`, `get_money_totals`), so the two surfaces
 * cannot disagree about the same month.
 *
 * A read that has not answered yet says so instead of printing a zero: zero is a figure, and a
 * figure the app made up is worse than an empty screen.
 */
export default function WebFinanceScreen() {
  const t = useT();
  const navigate = useNavigate();

  const from = pkMonthStart();
  const to = pkToday();

  const reports = useBranchPeriodReport(from, to);
  const totals = useFinanceTotals(from, to);
  const movement = useMoneyTotals(from, to);
  const customers = useCustomersStore((s) => s.customers);
  const companies = useCompaniesStore((s) => s.companies);

  const current = reports.rows?.find((row) => row.isCurrent) ?? null;
  const read = reports.rows !== null && totals.totals !== null && movement.totals !== null;

  const netSales = current?.netSales ?? null;
  const cogs = current?.cogs ?? null;
  const expenses = totals.totals?.expense ?? null;
  const netProfit = netProfitOf(netSales, cogs, expenses);
  const grossProfit = grossProfitOf(netSales, cogs);
  const moneyIn = movement.totals?.moneyIn ?? null;
  const moneyOut = movement.totals?.moneyOut ?? null;

  const receivable = useMemo(
    () => customers.reduce((sum, row) => sum + Math.max(0, row.outstandingBalance), 0),
    [customers],
  );
  const payable = useMemo(
    () => companies.reduce((sum, row) => sum + Math.max(0, row.outstandingPayable), 0),
    [companies],
  );

  /** A figure in short form; a read that has not answered prints a dash, never a zero. */
  const money = (value: number | null | undefined) =>
    value == null ? "—" : formatCompactCurrency(value);

  const section = hubSection("finance");
  const doors = [
    ...(section?.rows ?? []).map((row) => ({
      id: row.id,
      label: t(row.labelKey as I18nKey),
      to: `/admin${row.to}`,
    })),
    { id: "profit", label: t("workspace.item.profit"), to: "/admin/reports/profit" },
  ];

  return (
    <WebPage
      title={t("financeHub.financialOverview")}
      subtitle={`${t("period.month")} · ${t("finance.netProfitRule")}`}
    >
      {!read ? (
        <WebEmpty>{t("common.loading")}</WebEmpty>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-4">
            <WebStat label={t("finance.netProfit")} value={money(netProfit)} />
            <WebStat label={t("finance.grossProfit")} value={money(grossProfit)} />
            <WebStat label={t("finance.metric.netSales")} value={money(netSales)} />
            <WebStat label={t("finance.cogs")} value={money(cogs)} />
            <WebStat label={t("finance.operatingExpenses")} value={money(expenses)} />
            <WebStat
              label={t("finance.moneyIn")}
              value={money(moneyIn)}
              note={`${t("finance.moneyOut")} · ${money(moneyOut)}`}
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <WebStat
              label={t("overall.customerReceivable")}
              value={formatCurrency(receivable)}
              note={t("overall.oweYou")}
              onClick={() => navigate("/admin/settings/overview/customers")}
            />
            <WebStat
              label={t("overall.supplierPayable")}
              value={formatCurrency(payable)}
              note={t("overall.youOwe")}
              onClick={() => navigate("/admin/settings/overview/suppliers")}
            />
          </div>

          <div className="overflow-hidden rounded-2xl border border-border bg-card">
            {doors.map((door, index) => (
              <button
                key={door.id}
                type="button"
                onClick={() => navigate(door.to)}
                className={`flex w-full items-center gap-3 px-5 py-3 text-start text-13 hover:bg-muted ${
                  index === 0 ? "" : "border-t border-border"
                }`}
              >
                <span className="min-w-0 flex-1 truncate font-medium">{door.label}</span>
                <ChevronRight size={15} className="shrink-0 text-muted-foreground rtl:rotate-180" />
              </button>
            ))}
          </div>
        </>
      )}
    </WebPage>
  );
}
