import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import Photo from "@/components/ui/Photo";
import PullToRefresh from "@/components/ui/PullToRefresh";
import { SkeletonList } from "@/components/ui/Skeleton";
import SearchBar from "@/components/ui/SearchBar";
import { useCustomersStore } from "@/stores/customersStore";
import { formatCurrency } from "@/lib/formatters";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { useReturnTo } from "@/lib/useReturnTo";
import { hasPermission } from "@/lib/tenantContext";
import { Plus, ChevronRight, SlidersHorizontal, Check, UserRound } from "lucide-react";
import type { Customer } from "@/types";
import { isCreditOverdue } from "@/lib/signalEngine";
import { pkToday } from "@/lib/pkDate";
import {
  creditUsedPct,
  customerCreditState,
  summariseCustomerCollection,
  type CustomerCreditState,
} from "@/lib/customerCredit";

type SortKey = "outstanding" | "name" | "recent";
type CreditFilter = "all" | "outstanding" | "overdue" | "paid";

const SORT_OPTIONS: { key: SortKey; labelKey: "customers.sortBalance" | "customers.sortName" | "customers.sortNewest" }[] = [
  { key: "outstanding", labelKey: "customers.sortBalance" },
  { key: "name", labelKey: "customers.sortName" },
  { key: "recent", labelKey: "customers.sortNewest" },
];

function initBgColor(name: string | null | undefined) {
  const colors = ["#84cc16", "#3b82f6", "#8b5cf6", "#f59e0b", "#06b6d4", "#ec4899", "#ef4444", "#10b981"];
  let hash = 0;
  if (!name) return colors[0];
  for (const c of name) hash = (hash * 31 + c.charCodeAt(0)) & 0xffff;
  return colors[hash % colors.length];
}

/**
 * The crops recorded on this device for one customer.
 *
 * Pure and module-scope so the filter below can call it from inside a memo: it used to be
 * declared in the component body, which made it a new function on every render.
 */
function getCustomerCrops(customerId: string): string[] {
  try {
    const raw = localStorage.getItem("customer_crops_" + customerId);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

function sortCustomers(list: Customer[], sort: SortKey): Customer[] {
  const sorted = [...list];
  if (sort === "outstanding") {
    sorted.sort((a, b) => b.outstandingBalance - a.outstandingBalance);
  } else if (sort === "name") {
    sorted.sort((a, b) => a.name.localeCompare(b.name));
  } else {
    sorted.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }
  return sorted;
}

/**
 * The account list: who buys from this branch, what they owe it, and whether that debt is late.
 *
 * SHAPE (owner's reference, 2026-10-28): two headline counts, the search with its sort control,
 * four filters — All, Outstanding, Overdue, Paid — and one card per customer carrying the
 * figure, the limit it is measured against, and the state a reader would otherwise have to
 * work out from the date.
 *
 * THE FOUR FILTERS ARE THE APP'S OWN STATES. Outstanding is a balance above zero; Overdue is
 * the S1 rule (`isCreditOverdue`), the same test Reminders and Home use; Paid is the absence of
 * a balance. A customer with no credit limit keeps saying "cash customer" rather than showing a
 * usage bar measured against zero.
 *
 * THE COUNTS ARE THE LIST'S OWN ROWS, so the figures at the top can never describe a different
 * population from the cards below. Balances are the working branch's (`get_branch_customer_balances`,
 * 0242), not the shop-wide running columns.
 */
export default function CustomersListPage() {
  const navigate = useNavigate();
  const { state, search: addressQuery } = useLocation();
  const base = useShellBase();
  const t = useT();
  // The customer ledger opens from the Customers section, and from the Reports hub's tile.
  const returnTo = useReturnTo(
    base === "/admin" ? `${base}/settings/hub/customers` : `${base}/dashboard`,
  );
  const todayISO = pkToday();

  const customers = useCustomersStore((s) => s.customers);
  const ready = useCustomersStore((s) => s.ready);
  const load = useCustomersStore((s) => s.load);

  const initialFilter: CreditFilter =
    state?.filter === "credit" ? "outstanding" : "all";
  const cropFilter = state?.cropFilter as string | undefined;
  const [creditFilter, setCreditFilter] = useState<CreditFilter>(initialFilter);
  // A search started on Customers & Credit arrives as `?q=` and lands here, where searching the
  // account list actually happens — one search field, one implementation.
  const [search, setSearch] = useState(
    () => new URLSearchParams(addressQuery).get("q") ?? "",
  );
  const [sort, setSort] = useState<SortKey>("outstanding");
  const [showSortMenu, setShowSortMenu] = useState(false);
  const sortMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ready) void load();
  }, [ready, load]);

  // Close sort menu on outside click
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (sortMenuRef.current && !sortMenuRef.current.contains(e.target as Node)) {
        setShowSortMenu(false);
      }
    }
    if (showSortMenu) document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [showSortMenu]);

  // Filter and sort are one memo over the list and the controls that narrow it.
  //
  // They used to run on every render, including renders caused by a menu opening, a toast or a
  // sheet — and with a crop filter chosen they read and parsed one localStorage entry per
  // customer each time. The rows are the same rows in the same order; only the recomputation
  // is skipped when nothing that affects the list has changed.
  const sorted = useMemo(() => {
    const filtered = customers.filter((c) => {
      const term = search.trim().toLowerCase();
      const matchSearch = !term || c.name.toLowerCase().includes(term) || c.phone.includes(term);
      const matchState =
        creditFilter === "all" ||
        (creditFilter === "outstanding" && c.outstandingBalance > 0) ||
        (creditFilter === "overdue" && isCreditOverdue(c, todayISO)) ||
        (creditFilter === "paid" && c.outstandingBalance <= 0);
      return matchSearch && !c.isArchived && matchState &&
        (!cropFilter || getCustomerCrops(c.id).includes(cropFilter));
    });
    return sortCustomers(filtered, sort);
  }, [customers, search, creditFilter, cropFilter, sort, todayISO]);
  // The headline is the branch's own rows, summarised by the same function the Customers &
  // Credit screen uses — one rule for "owed" and one rule for "late" across both screens.
  const summary = useMemo(
    () => summariseCustomerCollection(customers, todayISO),
    [customers, todayISO],
  );

  async function handleRefresh() {
    await useCustomersStore.getState().load();
  }

  const filters: { key: CreditFilter; label: string }[] = [
    { key: "all", label: t("products.all") },
    { key: "outstanding", label: t("customers.filterOutstanding") },
    { key: "overdue", label: t("receivable.overdue") },
    { key: "paid", label: t("customers.filterPaid") },
  ];

  /** The chip that says which of the four states the card is in. */
  const stateChip = (status: CustomerCreditState) => {
    const label =
      status === "overdue"
        ? t("receivable.overdue")
        : status === "not_due"
          ? t("customers.notYetDue")
          : status === "no_due_date"
            ? t("reminder.statusNoDueDate")
            : t("reminder.statusPaid");
    const color =
      status === "overdue"
        ? "var(--error)"
        : status === "not_due"
          ? "var(--text-secondary)"
          : status === "no_due_date"
            ? "var(--text-tertiary)"
            : "var(--brand-dark)";
    return (
      <span
        className="text-10 font-bold px-2 py-0.5 rounded-full whitespace-nowrap"
        style={{ color, background: "var(--surface-2)" }}
      >
        {label}
      </span>
    );
  };

  return (
    <PullToRefresh onRefresh={handleRefresh}>
      <div
        className="flex flex-col w-full min-h-full"
        style={{ background: "var(--background)" }}
        data-testid="customers-list-page"
      >
        <StatusBar />
        <NavHeader
          title={t("customers.title")}
          backTo={returnTo}
          historyBack
        />

        {/* Just the list (owner's correction, 2026-10-29): every account the app holds, and the
            plain name of the screen. The money summary belongs to Customers & Credit, which is
            the screen that reports on the book; repeating it here put three figures over a list
            whose rows already carry the balance, and none of them could be acted on from here. */}
        <div className="px-4 pt-1">
          <h1 className="text-22 font-bold leading-tight">{t("customers.title")}</h1>
          <p className="text-13 mt-1" style={{ color: "var(--text-secondary)" }}>
            {t("customers.pageSubtitle")}
          </p>
        </div>

        {/* Three figures, unboxed, and nothing else (owner's correction, 2026-10-29): what these
            accounts owe, what is not late yet, and what is. This is the screen the owner opens
            after tapping Customers, so it answers the money question at a glance — no progress
            bar, no collection totals, no count tiles. The full collection plate stays on the
            Customers & Credit section, which is the screen that reports on the book. Unboxed so
            the two screens cannot be mistaken for one another. */}
        {/* Search + sort */}

        <div className="px-4 pt-3 pb-3 flex gap-2 items-center">
          <SearchBar
            containerClass="flex-1 min-w-0"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onClear={() => setSearch("")}
            placeholder={t("customers.search")}
          />

          <div className="relative" ref={sortMenuRef}>
            <button
              type="button"
              onClick={() => setShowSortMenu(!showSortMenu)}
              aria-label={t("common.sort")}
              aria-expanded={showSortMenu}
              className="size-10 rounded-full flex items-center justify-center shrink-0 active:opacity-70"
              style={{ background: "var(--surface-2)", color: "var(--text-primary)" }}
            >
              <SlidersHorizontal size={16} />
            </button>

            {showSortMenu && (
              <div
                className="absolute end-0 top-12 w-52 rounded-[var(--radius-card)] shadow-xl overflow-hidden z-50"
                style={{ background: "var(--surface)" }}
              >
                {SORT_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => { setSort(opt.key); setShowSortMenu(false); }}
                    className="flex items-center justify-between w-full px-4 py-3 text-start active:opacity-70"
                    style={{ borderBottom: "1px solid var(--divider)" }}
                  >
                    <span
                      className="text-13 font-semibold"
                      style={{ color: sort === opt.key ? "var(--brand-dark)" : "var(--text-primary)" }}
                    >
                      {t(opt.labelKey)}
                    </span>
                    {sort === opt.key && <Check size={16} style={{ color: "var(--brand)" }} />}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Add a customer, directly under the search it belongs to (owner, 2026-11-18): a floating
            pill sat over the last row of the list it was adding to, and on a page whose job is
            finding a person the create action reads as part of the search, not as an overlay. The
            plate is `--cta`, so it is dark grey in the dark theme and the pale plate in the light
            one — never a dark button on a white page. */}
        {hasPermission("customers.create") && (
          <div className="px-4 pb-3">
            <button
              type="button"
              onClick={() => navigate(`${base}/customers/new`)}
              data-testid="customers-add"
              className="w-full h-11 rounded-full flex items-center justify-center gap-2 text-14 font-bold active:scale-[0.99] transition-transform"
              style={{ background: "var(--cta)", color: "var(--brand-dark)" }}
            >
              <Plus size={18} strokeWidth={2.5} /> {t("customers.addNew")}
            </button>
          </div>
        )}

        {/* Two views of the credit book: everyone who owes, or only the late ones. */}
        <div className="flex gap-2 px-4 pb-3 overflow-x-auto no-scrollbar">
          {filters.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setCreditFilter(f.key)}
              aria-pressed={creditFilter === f.key}
              className="shrink-0 h-9 px-4 rounded-full text-12 font-semibold transition-colors active:opacity-70"
              style={{
                background: creditFilter === f.key ? "var(--brand)" : "var(--surface-2)",
                color: creditFilter === f.key ? "#0a0a0a" : "var(--text-secondary)",
              }}
            >
              {f.label}
            </button>
          ))}
        </div>

        {cropFilter && (
          <div className="px-4 pb-3">
            <button
              type="button"
              onClick={() => navigate(".", { state: { ...state, cropFilter: undefined } })}
              className="h-8 px-3 rounded-full text-12 font-semibold flex items-center gap-2"
              style={{ background: "var(--surface-2)", color: "var(--text-secondary)" }}
            >
              {cropFilter}
              <span aria-hidden>×</span>
            </button>
          </div>
        )}

        {!ready ? (
          <SkeletonList rows={5} tile />
        ) : sorted.length === 0 ? (
          <div className="flex flex-col items-center px-6 py-16 gap-2">
            <UserRound size={28} style={{ color: "var(--text-tertiary)" }} />
            <p className="text-14 font-semibold text-center" style={{ color: "var(--text-primary)" }}>
              {search || creditFilter !== "all" ? t("sale.noCustomersMatch") : t("customers.noneFound")}
            </p>
            {!search && creditFilter === "all" && (
              <p className="text-13 text-center" style={{ color: "var(--text-secondary)" }}>
                {t("customers.addNew")}
              </p>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-2 px-4 pb-24">
            {sorted.map((c) => {
              const bg = initBgColor(c.name);
              const hasDebt = c.outstandingBalance > 0;
              const used = creditUsedPct(c);
              const status = customerCreditState(c, todayISO);

              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => navigate(`${base}/customers/${c.id}`)}
                  data-testid={`customer-row-${c.id}`}
                  className="rounded-[var(--radius-card)] p-3.5 text-start active:opacity-70"
                  style={{ background: "var(--surface)" }}
                >
                  <div className="flex items-start gap-3">
                    <Photo
                      src={c.imageUrl}
                      className="rounded-full shrink-0 size-11 object-cover"
                      fallback={
                        <div
                          className="flex items-center justify-center rounded-full shrink-0 size-11 text-16 font-bold"
                          style={{ background: bg, color: "#fff" }}
                        >
                          {c.name.charAt(0).toUpperCase()}
                        </div>
                      }
                    />

                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-15 font-semibold truncate" style={{ color: "var(--text-primary)" }}>
                            {c.name}
                          </p>
                          <p className="text-12 mt-0.5 truncate" style={{ color: "var(--text-secondary)" }}>
                            {c.phone}
                          </p>
                        </div>
                        <div className="shrink-0 text-end">
                          <p
                            className="text-13 font-bold tabular-nums"
                            style={{ color: hasDebt ? "var(--text-primary)" : "var(--text-secondary)" }}
                          >
                            {hasDebt ? formatCurrency(c.outstandingBalance) : t("customers.noOutstanding")}
                          </p>
                          <ChevronRight size={14} className="ms-auto mt-1" style={{ color: "var(--text-secondary)" }} />
                        </div>
                      </div>

                      {/* How much of the limit is used. A limit of zero is not a bar measured at
                          full width, it is no limit at all — the row says so instead. */}
                      {used != null ? (
                        <div className="mt-2">
                          <div className="h-1.5 rounded-full overflow-hidden" style={{ background: "var(--surface-2)" }}>
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${used}%`,
                                background:
                                  status === "overdue"
                                    ? "var(--error)"
                                    : used >= 80
                                      ? "var(--warning)"
                                      : "var(--brand)",
                              }}
                            />
                          </div>
                          <div className="flex items-center justify-between gap-2 mt-1.5">
                            <p className="text-10" style={{ color: "var(--text-secondary)" }}>
                              {used}{t("credit.percentUsed")}
                            </p>
                            {stateChip(status)}
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2 mt-2">
                          <p className="text-10" style={{ color: "var(--text-tertiary)" }}>
                            {t("customers.creditLimit")} — {t("customers.noLimitSet")}
                          </p>
                          <span
                            className="text-10 font-bold px-2 py-0.5 rounded-full whitespace-nowrap"
                            style={{ background: "var(--surface-2)", color: "var(--text-secondary)" }}
                          >
                            {t("credit.cashCustomer")}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

    </PullToRefresh>
  );
}
