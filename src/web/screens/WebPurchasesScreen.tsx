import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Plus, Search } from "lucide-react";
import { useT } from "@/lib/i18n";
import { fetchPurchases } from "@/lib/db";
import { formatCurrency, formatDate } from "@/lib/formatters";
import { hasPermission } from "@/lib/tenantContext";
import type { Purchase } from "@/types";
import { WebButton, WebEmpty, WebPage, WebPill, WebStat, WebTable } from "@/web/ui";

/**
 * Deliveries, as a web ledger.
 *
 * One row per delivery: what came in, who supplied it, what it cost and how much of it is still
 * owed. The phone shows that as cards with a tap-through; a laptop reads it as a table, which is
 * how a supplier account is checked.
 */
export default function WebPurchasesScreen() {
  const t = useT();
  const navigate = useNavigate();
  const canRecord = hasPermission("purchases.create");

  const [rows, setRows] = useState<Purchase[] | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let live = true;
    fetchPurchases()
      .then((all) => {
        if (live) setRows([...all].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)));
      })
      .catch(() => {
        if (live) setRows([]);
      });
    return () => {
      live = false;
    };
  }, []);

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    return (rows ?? []).filter((row) => {
      if (!term) return true;
      return (
        row.purchaseNumber.toLowerCase().includes(term) ||
        row.companyName.toLowerCase().includes(term) ||
        (row.note ?? "").toLowerCase().includes(term)
      );
    });
  }, [rows, query]);

  const totals = useMemo(() => {
    let delivered = 0;
    let paid = 0;
    let owed = 0;
    for (const row of rows ?? []) {
      delivered += row.totalAmount;
      paid += row.amountPaid;
      owed += Math.max(row.outstandingPayable, 0);
    }
    return { delivered, paid, owed };
  }, [rows]);

  return (
    <WebPage
      title={t("workspace.purchases.title")}
      subtitle={t("workspace.purchases.subtitle", { count: String(visible.length) })}
      actions={
        canRecord ? (
          <WebButton tone="brand" onClick={() => navigate("/admin/purchases/new")}>
            <Plus size={15} />
            {t("workspace.purchases.new")}
          </WebButton>
        ) : undefined
      }
    >
      <div className="grid grid-cols-3 gap-4">
        <WebStat label={t("workspace.purchases.delivered")} value={formatCurrency(totals.delivered)} />
        <WebStat label={t("workspace.purchases.paid")} value={formatCurrency(totals.paid)} />
        <WebStat label={t("workspace.purchases.owed")} value={formatCurrency(totals.owed)} />
      </div>

      <label className="relative w-80">
        <Search size={14} className="pointer-events-none absolute inset-y-0 start-3 my-auto text-muted-foreground" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("workspace.purchases.search")}
          aria-label={t("workspace.purchases.search")}
          className="h-9 w-full rounded-lg border border-border bg-card ps-9 pe-3 text-12 outline-none focus:border-[var(--brand)]"
        />
      </label>

      <WebTable
        head={[
          t("workspace.purchases.bill"),
          t("workspace.purchases.supplier"),
          t("workspace.web.when"),
          t("workspace.purchases.items"),
          t("workspace.web.total"),
          t("workspace.purchases.paidColumn"),
          t("workspace.purchases.owed"),
        ]}
      >
        {visible.length === 0 && (
          <tr>
            <td colSpan={7}>
              <WebEmpty>{rows === null ? t("common.loading") : t("workspace.purchases.empty")}</WebEmpty>
            </td>
          </tr>
        )}
        {visible.slice(0, 300).map((row) => (
          <tr key={row.id} className="border-b border-border last:border-b-0 hover:bg-muted">
            <td className="px-4 py-2.5 text-12 font-semibold tabular-nums">{row.purchaseNumber}</td>
            <td className="px-4 py-2.5 text-12">
              <span className="block truncate">{row.companyName}</span>
              {row.note && (
                <span className="block max-w-[16rem] truncate text-10 text-muted-foreground">
                  {row.note}
                </span>
              )}
            </td>
            <td className="whitespace-nowrap px-4 py-2.5 text-11 text-muted-foreground">
              {formatDate(row.createdAt)}
            </td>
            <td className="px-4 py-2.5 text-11 tabular-nums text-muted-foreground">
              {row.items.length}
            </td>
            <td className="px-4 py-2.5 text-12 tabular-nums">{formatCurrency(row.totalAmount)}</td>
            <td className="px-4 py-2.5 text-12 tabular-nums">{formatCurrency(row.amountPaid)}</td>
            <td className="px-4 py-2.5">
              {row.outstandingPayable > 0 ? (
                <WebPill tone="warning">{formatCurrency(row.outstandingPayable)}</WebPill>
              ) : (
                <WebPill tone="brand">{t("workspace.purchases.cleared")}</WebPill>
              )}
            </td>
          </tr>
        ))}
      </WebTable>
    </WebPage>
  );
}
