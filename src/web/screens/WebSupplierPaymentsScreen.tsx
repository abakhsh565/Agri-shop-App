import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Search } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useCompaniesStore } from "@/stores/companiesStore";
import { fetchSupplierPayments, type SupplierPaymentEntry } from "@/lib/db";
import { formatCurrency, formatSmartDateTime } from "@/lib/formatters";
import { WebButton, WebEmpty, WebPage, WebStat, WebTable } from "@/web/ui";

/**
 * Money that went out to suppliers.
 *
 * The payable book's cash side: who was paid, how much, how, and when. Same rows as the phone's
 * supplier payments screen (`fetchSupplierPayments`), read as a table with a running total.
 */
export default function WebSupplierPaymentsScreen() {
  const t = useT();
  const navigate = useNavigate();
  const companies = useCompaniesStore((s) => s.companies);

  const [rows, setRows] = useState<SupplierPaymentEntry[] | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let live = true;
    fetchSupplierPayments()
      .then((all) => {
        if (live) setRows(all);
      })
      .catch(() => {
        if (live) setRows([]);
      });
    return () => {
      live = false;
    };
  }, []);

  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const company of companies) map.set(company.id, company.name);
    return map;
  }, [companies]);

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    return (rows ?? []).filter((row) => {
      if (!term) return true;
      const supplier = names.get(row.companyId) ?? "";
      return (
        supplier.toLowerCase().includes(term) ||
        row.method.toLowerCase().includes(term) ||
        (row.notes ?? "").toLowerCase().includes(term) ||
        (row.recordedByName ?? "").toLowerCase().includes(term)
      );
    });
  }, [rows, query, names]);

  const total = visible.reduce((sum, row) => sum + row.amount, 0);

  return (
    <WebPage
      title={t("workspace.supplierPayments.title")}
      subtitle={t("workspace.supplierPayments.subtitle", { count: String(visible.length) })}
      actions={
        <WebButton onClick={() => navigate("/admin/purchases/payables")}>
          {t("workspace.supplierPayments.payables")}
        </WebButton>
      }
    >
      <div className="grid grid-cols-3 gap-4">
        <WebStat label={t("workspace.supplierPayments.paid")} value={formatCurrency(total)} />
        <WebStat label={t("workspace.supplierPayments.count")} value={String(visible.length)} />
        <WebStat
          label={t("workspace.supplierPayments.suppliers")}
          value={String(new Set(visible.map((row) => row.companyId)).size)}
        />
      </div>

      <label className="relative w-80">
        <Search size={14} className="pointer-events-none absolute inset-y-0 start-3 my-auto text-muted-foreground" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("workspace.supplierPayments.search")}
          aria-label={t("workspace.supplierPayments.search")}
          className="h-9 w-full rounded-lg border border-border bg-card ps-9 pe-3 text-12 outline-none focus:border-[var(--brand)]"
        />
      </label>

      <WebTable
        head={[
          t("workspace.web.when"),
          t("workspace.purchases.supplier"),
          t("workspace.money.method"),
          t("workspace.supplierPayments.recordedBy"),
          t("workspace.supplierPayments.note"),
          t("workspace.web.total"),
        ]}
      >
        {visible.length === 0 && (
          <tr>
            <td colSpan={6}>
              <WebEmpty>
                {rows === null ? t("common.loading") : t("workspace.supplierPayments.empty")}
              </WebEmpty>
            </td>
          </tr>
        )}
        {visible.map((row) => (
          <tr key={row.id} className="border-b border-border last:border-b-0 hover:bg-muted">
            <td className="whitespace-nowrap px-4 py-2.5 text-11 tabular-nums text-muted-foreground">
              {formatSmartDateTime(row.createdAt)}
            </td>
            <td className="px-4 py-2.5 text-12">{names.get(row.companyId) ?? "—"}</td>
            <td className="px-4 py-2.5 text-11 text-muted-foreground">{row.method}</td>
            <td className="px-4 py-2.5 text-11 text-muted-foreground">
              {row.recordedByName ?? "—"}
            </td>
            <td className="px-4 py-2.5 text-11 text-muted-foreground">
              <span className="block max-w-[18rem] truncate">{row.notes ?? "—"}</span>
            </td>
            <td className="px-4 py-2.5 text-end text-12 font-semibold tabular-nums">
              {formatCurrency(row.amount)}
            </td>
          </tr>
        ))}
      </WebTable>
    </WebPage>
  );
}
