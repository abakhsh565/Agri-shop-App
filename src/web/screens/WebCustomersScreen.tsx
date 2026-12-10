import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronRight, Plus, Search, Wallet } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useCustomersStore } from "@/stores/customersStore";
import { formatCurrency } from "@/lib/formatters";
import { WebButton, WebEmpty, WebPage, WebPill, WebStat, WebTable } from "@/web/ui";

type Group = "all" | "owing" | "over";

/**
 * Customers, as a web screen.
 *
 * The credit book the owner works from on a laptop: one row per account with what it owes,
 * what it may owe, and what is left of that allowance. Every figure is the store's own — the
 * same rows, the same `outstandingBalance` and `creditLimit` the phone list and the profile
 * read — so a limit raised on the approvals screen shows here without a second calculation.
 */
export default function WebCustomersScreen() {
  const t = useT();
  const navigate = useNavigate();

  const customers = useCustomersStore((s) => s.customers);
  const ready = useCustomersStore((s) => s.ready);
  const load = useCustomersStore((s) => s.load);

  const [group, setGroup] = useState<Group>("all");
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!ready) void load();
  }, [ready, load]);

  const summary = useMemo(() => {
    let owing = 0;
    let over = 0;
    let total = 0;
    for (const customer of customers) {
      const balance = Math.max(0, customer.outstandingBalance);
      total += balance;
      if (balance > 0) owing += 1;
      if (customer.creditLimit > 0 && balance > customer.creditLimit) over += 1;
    }
    return { total, owing, over };
  }, [customers]);

  const rows = useMemo(() => {
    const term = query.trim().toLowerCase();
    return customers
      .filter((customer) => {
        const balance = Math.max(0, customer.outstandingBalance);
        if (group === "owing" && balance <= 0) return false;
        if (group === "over" && !(customer.creditLimit > 0 && balance > customer.creditLimit)) {
          return false;
        }
        if (!term) return true;
        return (
          customer.name.toLowerCase().includes(term) ||
          customer.phone.toLowerCase().includes(term)
        );
      })
      .sort((a, b) => b.outstandingBalance - a.outstandingBalance || a.name.localeCompare(b.name));
  }, [customers, group, query]);

  const groups: { key: Group; label: string }[] = [
    { key: "all", label: t("workspace.web.all") },
    { key: "owing", label: t("workspace.web.owing") },
    { key: "over", label: t("workspace.web.overLimit") },
  ];

  return (
    <WebPage
      title={t("workspace.item.allCustomers")}
      subtitle={t("workspace.web.customersSubtitle", { count: String(rows.length) })}
      actions={
        <WebButton tone="brand" onClick={() => navigate("/admin/customers/new")}>
          <Plus size={15} />
          {t("workspace.web.addCustomer")}
        </WebButton>
      }
    >
      <div className="grid grid-cols-3 gap-3">
        <WebStat label={t("workspace.kpi.receivable")} value={formatCurrency(summary.total)} />
        <WebStat
          label={t("workspace.web.owing")}
          value={String(summary.owing)}
          note={t("workspace.web.owingNote")}
        />
        <WebStat
          label={t("workspace.web.overLimit")}
          value={String(summary.over)}
          note={t("workspace.web.overLimitNote")}
          onClick={() => navigate("/admin/customers/outstanding")}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {groups.map((option) => (
          <button
            key={option.key}
            type="button"
            onClick={() => setGroup(option.key)}
            aria-pressed={group === option.key}
            className={`h-9 shrink-0 rounded-full px-4 text-12 font-semibold transition-colors ${
              group === option.key
                ? "bg-foreground text-background"
                : "bg-muted text-muted-foreground hover:text-foreground"
            }`}
          >
            {option.label}
          </button>
        ))}
        <label className="relative ms-auto w-72">
          <Search
            size={14}
            className="pointer-events-none absolute inset-y-0 start-3 my-auto text-muted-foreground"
          />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("workspace.web.searchCustomers")}
            aria-label={t("workspace.web.searchCustomers")}
            className="h-9 w-full rounded-lg border border-border bg-card ps-9 pe-3 text-12 outline-none focus:border-[var(--brand)]"
          />
        </label>
      </div>

      <WebTable
        head={[
          t("workspace.web.customer"),
          t("workspace.web.phone"),
          t("workspace.web.limit"),
          t("workspace.web.outstanding"),
          t("workspace.web.available"),
          "",
        ]}
      >
        {rows.length === 0 && (
          <tr>
            <td colSpan={6}>
              <WebEmpty>{t("workspace.web.empty")}</WebEmpty>
            </td>
          </tr>
        )}
        {rows.slice(0, 200).map((customer) => {
          const balance = Math.max(0, customer.outstandingBalance);
          const available = customer.creditLimit - balance;
          const over = customer.creditLimit > 0 && balance > customer.creditLimit;
          return (
            <tr key={customer.id} className="border-b border-border last:border-b-0 hover:bg-muted">
              <td className="px-4 py-2.5">
                <button
                  type="button"
                  onClick={() => navigate(`/admin/customers/${customer.id}`)}
                  className="flex items-center gap-2 text-start text-12 font-semibold"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-11">
                    {customer.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="truncate">{customer.name}</span>
                </button>
              </td>
              <td className="px-4 py-2.5 text-12 tabular-nums text-muted-foreground">
                {customer.phone}
              </td>
              <td className="px-4 py-2.5 text-12 tabular-nums">
                {formatCurrency(customer.creditLimit)}
              </td>
              <td className="px-4 py-2.5 text-12 font-semibold tabular-nums">
                {formatCurrency(balance)}
              </td>
              <td className="px-4 py-2.5 text-12 tabular-nums">
                {over ? (
                  <WebPill tone="error">{t("workspace.web.overLimit")}</WebPill>
                ) : (
                  <span className="text-muted-foreground">{formatCurrency(available)}</span>
                )}
              </td>
              <td className="px-4 py-2.5 text-end">
                <div className="flex items-center justify-end gap-1">
                  <button
                    type="button"
                    onClick={() => navigate(`/admin/customers/${customer.id}/record-payment`)}
                    aria-label={t("workspace.web.collect")}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-2 text-11 font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <Wallet size={13} />
                    {t("workspace.web.collect")}
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate(`/admin/customers/${customer.id}`)}
                    aria-label={t("workspace.web.view")}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              </td>
            </tr>
          );
        })}
      </WebTable>
    </WebPage>
  );
}
