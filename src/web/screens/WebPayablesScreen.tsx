import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { X } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useCompaniesStore } from "@/stores/companiesStore";
import { fetchSupplierUnpaidBills, type SupplierUnpaidBill } from "@/lib/db";
import { formatCurrency } from "@/lib/formatters";
import { isSupplierOverdue } from "@/lib/supplierPayable";
import { pkToday } from "@/lib/pkDate";
import { WebButton, WebEmpty, WebPage, WebPill, WebStat, WebTable } from "@/web/ui";

/**
 * What the branch owes each supplier, and the bills behind it.
 *
 * A laptop has room for the second question: clicking a supplier opens a side panel with the
 * unpaid deliveries behind that balance. On the phone those bills expand under the row; both read
 * `companies.outstandingPayable`, the balance the payment RPC actually reduces.
 */
export default function WebPayablesScreen() {
  const t = useT();
  const navigate = useNavigate();
  const today = pkToday();

  const companies = useCompaniesStore((s) => s.companies);

  const [selected, setSelected] = useState<string | null>(null);
  const [bills, setBills] = useState<SupplierUnpaidBill[] | null>(null);

  const owing = useMemo(
    () =>
      companies
        .filter((company) => company.outstandingPayable > 0)
        .sort((a, b) => b.outstandingPayable - a.outstandingPayable),
    [companies],
  );

  const total = owing.reduce((sum, company) => sum + company.outstandingPayable, 0);
  const overdue = owing.filter((company) => isSupplierOverdue(company, today)).length;
  const chosen = owing.find((company) => company.id === selected) ?? null;

  useEffect(() => {
    if (!selected) {
      setBills(null);
      return;
    }
    let live = true;
    setBills(null);
    fetchSupplierUnpaidBills(selected)
      .then((rows) => {
        if (live) setBills(rows);
      })
      .catch(() => {
        if (live) setBills([]);
      });
    return () => {
      live = false;
    };
  }, [selected]);

  return (
    <WebPage
      title={t("workspace.payables.title")}
      subtitle={t("workspace.payables.subtitle", { count: String(owing.length) })}
      actions={
        <WebButton onClick={() => navigate("/admin/purchases/payments")}>
          {t("workspace.payables.payments")}
        </WebButton>
      }
    >
      <div className="grid grid-cols-3 gap-4">
        <WebStat label={t("workspace.payables.total")} value={formatCurrency(total)} />
        <WebStat label={t("workspace.payables.suppliers")} value={String(owing.length)} />
        <WebStat label={t("workspace.payables.overdue")} value={String(overdue)} />
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <WebTable
          head={[
            t("workspace.purchases.supplier"),
            t("workspace.payables.balance"),
            t("workspace.payables.due"),
            t("workspace.web.status"),
            "",
          ]}
        >
          {owing.length === 0 && (
            <tr>
              <td colSpan={5}>
                <WebEmpty>{t("workspace.payables.empty")}</WebEmpty>
              </td>
            </tr>
          )}
          {owing.map((company) => {
            const late = isSupplierOverdue(company, today);
            return (
              <tr
                key={company.id}
                className={`border-b border-border last:border-b-0 hover:bg-muted ${
                  selected === company.id ? "bg-muted" : ""
                }`}
              >
                <td className="px-4 py-2.5 text-12">
                  <button
                    type="button"
                    onClick={() => setSelected(company.id)}
                    className="block w-full text-start"
                  >
                    <span className="block truncate font-medium">{company.name}</span>
                    <span className="block truncate text-10 text-muted-foreground">
                      {company.phone ?? ""}
                    </span>
                  </button>
                </td>
                <td className="px-4 py-2.5 text-12 font-semibold tabular-nums">
                  {formatCurrency(company.outstandingPayable)}
                </td>
                <td className="whitespace-nowrap px-4 py-2.5 text-11 text-muted-foreground">
                  {company.dueDate ?? "—"}
                </td>
                <td className="px-4 py-2.5">
                  {late ? (
                    <WebPill tone="error">{t("workspace.payables.late")}</WebPill>
                  ) : (
                    <WebPill tone="brand">{t("workspace.payables.current")}</WebPill>
                  )}
                </td>
                <td className="px-4 py-2.5 text-end">
                  <button
                    type="button"
                    onClick={() => setSelected(company.id)}
                    className="text-11 font-semibold text-[var(--brand)]"
                  >
                    {t("workspace.payables.bills")}
                  </button>
                </td>
              </tr>
            );
          })}
        </WebTable>

        {chosen && (
          <aside className="rounded-2xl border border-border bg-card">
            <div className="flex items-start justify-between gap-2 border-b border-border px-3 py-2">
              <span className="min-w-0">
                <span className="block truncate text-13 font-semibold">{chosen.name}</span>
                <span className="block text-11 text-muted-foreground">
                  {formatCurrency(chosen.outstandingPayable)} {t("workspace.payables.balance")}
                </span>
              </span>
              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label={t("common.close")}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
              >
                <X size={14} />
              </button>
            </div>
            <p className="px-3 pt-2 text-10 font-semibold uppercase tracking-wide text-muted-foreground">
              {t("workspace.payables.unpaidBills")}
            </p>
            <ul className="max-h-[420px] overflow-y-auto p-2">
              {bills === null && (
                <li className="px-2 py-3 text-11 text-muted-foreground">{t("common.loading")}</li>
              )}
              {bills?.length === 0 && (
                <li className="px-2 py-3 text-11 text-muted-foreground">
                  {t("workspace.payables.noBills")}
                </li>
              )}
              {bills?.map((bill) => (
                <li key={bill.id} className="rounded-lg px-2 py-2 hover:bg-muted">
                  <span className="flex items-center justify-between gap-2">
                    <span className="min-w-0">
                      <span className="block truncate text-12 font-medium">{bill.purchaseNumber}</span>
                      <span className="block text-10 text-muted-foreground">{bill.createdAt.slice(0, 10)}</span>
                    </span>
                    <span className="shrink-0 text-12 tabular-nums">
                      {formatCurrency(bill.outstandingPayable)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </aside>
        )}
      </div>
    </WebPage>
  );
}
