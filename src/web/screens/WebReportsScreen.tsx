import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useT } from "@/lib/i18n";
import { useSalesStore } from "@/stores/salesStore";
import { useCustomersStore } from "@/stores/customersStore";
import { formatCurrency } from "@/lib/formatters";
import { WebButton, WebEmpty, WebPage, WebStat, WebTable } from "@/web/ui";

type Period = "today" | "week" | "month" | "all";

function startOf(period: Period): number {
  const now = new Date();
  if (period === "today") {
    const day = new Date(now);
    day.setHours(0, 0, 0, 0);
    return +day;
  }
  if (period === "week") return +now - 7 * 86_400_000;
  if (period === "month") return +now - 30 * 86_400_000;
  return 0;
}

/**
 * The sales report.
 *
 * Four figures an owner asks for — takings, collected, credit given, bills written — plus the two
 * rankings that explain them: what sold and who bought. Everything is summed from the sales feed
 * the rest of the app already holds, with voided bills left out, so the report cannot quote a
 * different total from the ledger it sits beside.
 */
export default function WebReportsScreen() {
  const t = useT();
  const navigate = useNavigate();
  const sales = useSalesStore((s) => s.sales);
  const customers = useCustomersStore((s) => s.customers);

  const [period, setPeriod] = useState<Period>("month");
  const from = startOf(period);

  const rows = useMemo(
    () => sales.filter((sale) => !sale.isVoided && Date.parse(sale.createdAt) >= from),
    [sales, from],
  );

  const totals = useMemo(() => {
    let taken = 0;
    let collected = 0;
    let credit = 0;
    for (const sale of rows) {
      taken += sale.totalAmount;
      collected += sale.amountPaid;
      credit += Math.max(sale.outstandingBalance, 0);
    }
    return { taken, collected, credit, count: rows.length };
  }, [rows]);

  const topProducts = useMemo(() => {
    const map = new Map<string, { name: string; qty: number; value: number }>();
    for (const sale of rows) {
      for (const item of sale.items ?? []) {
        const current = map.get(item.productId) ?? { name: item.productName, qty: 0, value: 0 };
        current.qty += item.qty;
        current.value += item.lineTotal;
        map.set(item.productId, current);
      }
    }
    return [...map.values()].sort((a, b) => b.value - a.value).slice(0, 8);
  }, [rows]);

  const topCustomers = useMemo(() => {
    const map = new Map<string, { name: string; value: number; count: number }>();
    for (const sale of rows) {
      const key = sale.customerId || "walk-in";
      const current = map.get(key) ?? {
        name: sale.customerId
          ? customers.find((customer) => customer.id === sale.customerId)?.name ?? sale.customerName
          : t("sale.walkIn"),
        value: 0,
        count: 0,
      };
      current.value += sale.totalAmount;
      current.count += 1;
      map.set(key, current);
    }
    return [...map.values()].sort((a, b) => b.value - a.value).slice(0, 8);
  }, [rows, customers, t]);

  const periods: { key: Period; label: string }[] = [
    { key: "today", label: t("workspace.money.today") },
    { key: "week", label: t("workspace.money.week") },
    { key: "month", label: t("workspace.money.month") },
    { key: "all", label: t("workspace.reports.allTime") },
  ];

  return (
    <WebPage
      title={t("workspace.reports.title")}
      subtitle={t("workspace.reports.subtitle")}
      actions={
        <WebButton onClick={() => navigate("/admin/reports/profit")}>
          {t("workspace.reports.profit")}
        </WebButton>
      }
    >
      <div className="flex flex-wrap gap-2">
        {periods.map((option) => (
          <button
            key={option.key}
            type="button"
            onClick={() => setPeriod(option.key)}
            aria-pressed={period === option.key}
            className={`h-9 rounded-full px-4 text-12 font-semibold transition-colors ${
              period === option.key
                ? "bg-foreground text-background"
                : "bg-muted text-muted-foreground hover:text-foreground"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-4 gap-4">
        <WebStat label={t("workspace.reports.taken")} value={formatCurrency(totals.taken)} />
        <WebStat label={t("workspace.reports.collected")} value={formatCurrency(totals.collected)} />
        <WebStat label={t("workspace.reports.credit")} value={formatCurrency(totals.credit)} />
        <WebStat label={t("workspace.reports.bills")} value={String(totals.count)} />
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="rounded-2xl border border-border bg-card">
          <p className="border-b border-border px-4 py-2 text-10 font-semibold uppercase tracking-wide text-muted-foreground">
            {t("workspace.reports.topProducts")}
          </p>
          <WebTable head={[t("products.title"), t("workspace.reports.qty"), t("workspace.web.total")]}>
            {topProducts.length === 0 && (
              <tr>
                <td colSpan={3}>
                  <WebEmpty>{t("workspace.reports.noSales")}</WebEmpty>
                </td>
              </tr>
            )}
            {topProducts.map((product) => (
              <tr key={product.name} className="border-b border-border last:border-b-0">
                <td className="px-4 py-2 text-12">
                  <span className="block max-w-[16rem] truncate">{product.name}</span>
                </td>
                <td className="px-4 py-2 text-11 tabular-nums text-muted-foreground">{product.qty}</td>
                <td className="px-4 py-2 text-end text-12 tabular-nums">
                  {formatCurrency(product.value)}
                </td>
              </tr>
            ))}
          </WebTable>
        </section>

        <section className="rounded-2xl border border-border bg-card">
          <p className="border-b border-border px-4 py-2 text-10 font-semibold uppercase tracking-wide text-muted-foreground">
            {t("workspace.reports.topCustomers")}
          </p>
          <WebTable head={[t("search.customers"), t("workspace.reports.bills"), t("workspace.web.total")]}>
            {topCustomers.length === 0 && (
              <tr>
                <td colSpan={3}>
                  <WebEmpty>{t("workspace.reports.noSales")}</WebEmpty>
                </td>
              </tr>
            )}
            {topCustomers.map((customer) => (
              <tr key={customer.name} className="border-b border-border last:border-b-0">
                <td className="px-4 py-2 text-12">
                  <span className="block max-w-[16rem] truncate">{customer.name}</span>
                </td>
                <td className="px-4 py-2 text-11 tabular-nums text-muted-foreground">
                  {customer.count}
                </td>
                <td className="px-4 py-2 text-end text-12 tabular-nums">
                  {formatCurrency(customer.value)}
                </td>
              </tr>
            ))}
          </WebTable>
        </section>
      </div>
    </WebPage>
  );
}
