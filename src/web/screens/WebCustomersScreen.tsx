import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronRight, Plus, Search, Wallet } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useCustomersStore } from "@/stores/customersStore";
import { formatCurrencyExact } from "@/lib/formatters";
import { pkToday } from "@/lib/pkDate";
import Photo from "@/components/ui/Photo";
import { WebButton, WebDataTable, WebEmpty, WebPage, WebPill, WebStat } from "@/web/ui";

type Group = "all" | "owing" | "overdue" | "over";
type SortKey = "name" | "limit" | "outstanding" | "due";

/**
 * Customers, as a web desk.
 *
 * The credit book the owner works from on a laptop: one row per account with what it owes, what
 * it may owe, and what is left of that allowance. Every figure is the store's own — the same rows,
 * the same `outstandingBalance` and `creditLimit` the phone list and the profile read — so a limit
 * raised on the approvals screen shows here without a second calculation.
 *
 * The four saved views are the four questions a credit book is opened for: who is on the books,
 * who owes something, who is late, and who is past their limit. Late is decided by the stored due
 * date, not by a new rule, and the day is the shop's own `pkToday`.
 *
 * This is a WEB screen (`WebSwitch` mounts it at 1024px and up). The phone list is untouched.
 */
export default function WebCustomersScreen() {
  const t = useT();
  const navigate = useNavigate();

  const customers = useCustomersStore((s) => s.customers);
  const ready = useCustomersStore((s) => s.ready);
  const loading = useCustomersStore((s) => s.loading);
  const failure = useCustomersStore((s) => s.error);
  const load = useCustomersStore((s) => s.load);

  const [group, setGroup] = useState<Group>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({
    key: "outstanding",
    dir: "desc",
  });

  useEffect(() => {
    if (!ready) void load();
  }, [ready, load]);

  const today = pkToday();
  const failed = !!failure && customers.length === 0;
  const busy = loading || (!ready && !failed);

  const isOverdue = (dueDate: string | null, balance: number) =>
    balance > 0 && !!dueDate && dueDate < today;

  const summary = useMemo(() => {
    let owing = 0;
    let overdue = 0;
    let over = 0;
    let total = 0;
    for (const customer of customers) {
      const balance = Math.max(0, customer.outstandingBalance);
      total += balance;
      if (balance > 0) owing += 1;
      if (isOverdue(customer.dueDate, balance)) overdue += 1;
      if (customer.creditLimit > 0 && balance > customer.creditLimit) over += 1;
    }
    return { total, owing, overdue, over };
    // `today` is the day this list is read: a row that becomes late must move the count.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customers, today]);

  const rows = useMemo(() => {
    const term = query.trim().toLowerCase();
    return customers
      .filter((customer) => {
        const balance = Math.max(0, customer.outstandingBalance);
        if (group === "owing" && balance <= 0) return false;
        if (group === "overdue" && !isOverdue(customer.dueDate, balance)) return false;
        if (group === "over" && !(customer.creditLimit > 0 && balance > customer.creditLimit)) {
          return false;
        }
        if (!term) return true;
        return (
          customer.name.toLowerCase().includes(term) ||
          customer.phone.toLowerCase().includes(term)
        );
      })
      .sort((a, b) => {
        const direction = sort.dir === "asc" ? 1 : -1;
        switch (sort.key) {
          case "name":
            return a.name.localeCompare(b.name) * direction;
          case "limit":
            return (a.creditLimit - b.creditLimit) * direction;
          case "due":
            return ((a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999")) * direction;
          case "outstanding":
          default:
            return (
              (a.outstandingBalance - b.outstandingBalance) * direction ||
              a.name.localeCompare(b.name)
            );
        }
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customers, group, query, sort, today]);

  const views: { key: Group; label: string; count: number }[] = [
    { key: "all", label: t("workspace.web.all"), count: customers.length },
    { key: "owing", label: t("workspace.web.owing"), count: summary.owing },
    { key: "overdue", label: t("workspace.web.overdue"), count: summary.overdue },
    { key: "over", label: t("workspace.web.overLimit"), count: summary.over },
  ];

  function toggleSort(key: string) {
    const next = key as SortKey;
    setSort((current) =>
      current.key === next
        ? { key: next, dir: current.dir === "asc" ? "desc" : "asc" }
        : { key: next, dir: next === "name" ? "asc" : "desc" },
    );
  }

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
      <div className="grid grid-cols-4 gap-3">
        <WebStat label={t("workspace.kpi.receivable")} value={formatCurrencyExact(summary.total)} />
        <WebStat
          label={t("workspace.web.owing")}
          value={String(summary.owing)}
          note={t("workspace.web.owingNote")}
        />
        <WebStat
          label={t("workspace.web.overdue")}
          value={String(summary.overdue)}
          onClick={() => setGroup("overdue")}
        />
        <WebStat
          label={t("workspace.web.overLimit")}
          value={String(summary.over)}
          note={t("workspace.web.overLimitNote")}
          onClick={() => navigate("/admin/customers/outstanding")}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {views.map((view) => (
          <button
            key={view.key}
            type="button"
            onClick={() => setGroup(view.key)}
            aria-pressed={group === view.key}
            data-testid={`customer-view-${view.key}`}
            className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-11 font-semibold transition-colors ${
              group === view.key
                ? "bg-foreground text-background"
                : "border border-border text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            {view.label}
            <span className="tabular-nums opacity-70">{view.count}</span>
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

      <WebDataTable
        sort={sort}
        onSort={toggleSort}
        state={{ loading: busy, error: failed ? t("workspace.web.loadFailed") : null }}
        columns={[
          { key: "name", label: t("workspace.web.customer"), sortable: true },
          { key: "phone", label: t("workspace.web.phone") },
          { key: "limit", label: t("workspace.web.limit"), align: "end", sortable: true },
          { key: "outstanding", label: t("workspace.web.outstanding"), align: "end", sortable: true },
          { key: "due", label: t("workspace.web.due"), sortable: true },
          { key: "available", label: t("workspace.web.available"), align: "end" },
          { key: "actions", label: "", align: "end", width: "168px" },
        ]}
      >
        {!busy && !failed && rows.length === 0 && (
          <tr>
            <td colSpan={7}>
              <WebEmpty>{t("workspace.web.empty")}</WebEmpty>
            </td>
          </tr>
        )}
        {!busy &&
          !failed &&
          rows.slice(0, 200).map((customer) => {
            const balance = Math.max(0, customer.outstandingBalance);
            const available = customer.creditLimit - balance;
            const over = customer.creditLimit > 0 && balance > customer.creditLimit;
            const late = isOverdue(customer.dueDate, balance);
            return (
              <tr key={customer.id} className="border-b border-border last:border-b-0 hover:bg-muted">
                <td className="px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => navigate(`/admin/customers/${customer.id}`)}
                    className="flex items-center gap-2 text-start text-12 font-semibold"
                  >
                    {/* The customer's own photo, as the phone list shows it. Initials stay as the
                        fallback for an account with no picture. */}
                    <Photo
                      src={customer.imageUrl}
                      alt={customer.name}
                      className="size-8 shrink-0 rounded-full object-cover"
                      fallback={
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-11">
                          {customer.name.slice(0, 1).toUpperCase()}
                        </span>
                      }
                    />
                    <span className="truncate">{customer.name}</span>
                  </button>
                </td>
                <td className="px-4 py-2.5 text-12 tabular-nums text-muted-foreground">
                  {customer.phone}
                </td>
                <td className="px-4 py-2.5 text-end text-12 tabular-nums">
                  {formatCurrencyExact(customer.creditLimit)}
                </td>
                <td className="px-4 py-2.5 text-end text-12 font-semibold tabular-nums">
                  {formatCurrencyExact(balance)}
                </td>
                <td className="px-4 py-2.5 text-12 tabular-nums">
                  {customer.dueDate ? (
                    <span
                      className={late ? "font-semibold text-[var(--error)]" : "text-muted-foreground"}
                      data-testid={`customer-due-${customer.id}`}
                    >
                      {customer.dueDate}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>
                <td className="px-4 py-2.5 text-end text-12 tabular-nums">
                  {over ? (
                    <WebPill tone="error">{t("workspace.web.overLimit")}</WebPill>
                  ) : (
                    <span className="text-muted-foreground">{formatCurrencyExact(available)}</span>
                  )}
                </td>
                <td className="px-4 py-2.5">
                  <div className="flex items-center justify-end gap-1">
                    <button
                      type="button"
                      onClick={() => navigate(`/admin/customers/${customer.id}/record-payment`)}
                      aria-label={t("workspace.web.collect")}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-2 text-11 font-medium text-muted-foreground hover:bg-card hover:text-foreground"
                    >
                      <Wallet size={13} />
                      {t("workspace.web.collect")}
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate(`/admin/customers/${customer.id}`)}
                      aria-label={t("workspace.web.view")}
                      className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-card hover:text-foreground"
                    >
                      <ChevronRight size={16} />
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
      </WebDataTable>

      {failed && (
        <div className="flex justify-center">
          <WebButton onClick={() => void load()}>{t("workspace.web.retry")}</WebButton>
        </div>
      )}
    </WebPage>
  );
}
