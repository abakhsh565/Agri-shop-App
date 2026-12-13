import { useMemo, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Plus,
  Receipt,
} from "lucide-react";
import { useT } from "@/lib/i18n";
import { useThemeStore } from "@/stores/themeStore";
import { useUIStore } from "@/stores/uiStore";
import { formatCurrency, formatSmartDateTime } from "@/lib/formatters";
import { pkAddDays, pkToday } from "@/lib/pkDate";
import { displayDate } from "@/components/ui/DateField";
import type { DayRange } from "@/components/dashboard/PerformanceDatePicker";
import DateRangeSheet from "@/components/ui/DateRangeSheet";
import { csvFileName, exportCsv, toCsv } from "@/lib/exportData";
import { useTransactions, type TransactionRow } from "@/lib/branchReports";
import { WebButton, WebPage, WebPill, WebStat, WebTable } from "@/web/ui";

type Status = "all" | "paid" | "credit" | "voided";
type OpenMenu = "date" | "status" | "employee" | null;

/** One filter's pill, with its choices dropped under it — the control a point-of-sale uses. */
function FilterMenu({
  label,
  open,
  onToggle,
  onClose,
  width = "w-60",
  children,
}: {
  label: string;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  width?: string;
  children: ReactNode;
}) {
  return (
    <div className="relative">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-muted px-3.5 text-12 font-semibold text-foreground transition-colors hover:bg-border"
      >
        {label}
        <ChevronDown
          size={13}
          className={
            "shrink-0 text-muted-foreground transition-transform" + (open ? " rotate-180" : "")
          }
        />
      </button>
      {open && (
        <>
          <button
            type="button"
            aria-hidden
            tabIndex={-1}
            onClick={onClose}
            className="fixed inset-0 z-30 cursor-default"
          />
          <div
            className={`absolute start-0 top-11 z-40 ${width} rounded-xl border border-border bg-card p-1.5 shadow-lg`}
          >
            {children}
          </div>
        </>
      )}
    </div>
  );
}

function RadioOption({
  checked,
  label,
  onClick,
}: {
  checked: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={checked}
      onClick={onClick}
      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-12 hover:bg-muted"
    >
      <span
        className={`flex size-4 shrink-0 items-center justify-center rounded-full border ${
          checked ? "border-foreground" : "border-border"
        }`}
      >
        {checked && <span className="size-2 rounded-full bg-foreground" />}
      </span>
      <span className="truncate">{label}</span>
    </button>
  );
}

/**
 * SALES, as a laptop reads them: the bill book.
 *
 * This screen answers one question — what did the shop sell, and on which bill — and deliberately
 * does not answer the other one, where the money went. A bill and a payment are two records in
 * an ERP (ERPNext: Sales Invoice vs Payment Entry): one bill can have several payments, and a
 * payment can settle several bills. Mixing the money columns into this table made Sales and
 * Transactions two doors into the same screen (owner, 2026-12-11).
 *
 * So the columns are the bill's own: its number, its customer, the branch that billed it, when,
 * how much, and whether it is paid, on credit or voided. Money received and paid has its own
 * module (`/admin/payments`, the money statement). The one money fact kept here is the bill's
 * state, because a bill whose balance is open is a different record from one that is settled.
 *
 * THE SCOPE IS THE BUSINESS, NOT THE SESSION'S BRANCH (0388). The list comes from
 * `get_transactions`, which uses the period report's own membership, `sales.view` and
 * readable-branch rules, so the Billed figure here is the dashboard's gross figure for the same
 * window. The branch column says where each bill was made, so the scope is visible.
 */
export default function WebSalesScreen() {
  const t = useT();
  const navigate = useNavigate();
  const location = useLocation();
  const language = useThemeStore((s) => s.language);
  const locale = language === "ur" ? "ur-PK" : "en-GB";
  const addToast = useUIStore((s) => s.addToast);

  const today = pkToday();
  /*
   * The dashboard's tiles carry their window here (`?from=&to=`). Without it a tile that says
   * "gross sales this month" opened today's bills, so the number and the list under it described
   * two different periods. Only a plain YYYY-MM-DD pair is accepted; anything else falls back to
   * today rather than drawing a made-up range.
   */
  const initialRange = (() => {
    const params = new URLSearchParams(location.search);
    const from = params.get("from") ?? "";
    const to = params.get("to") ?? "";
    const valid = /^\d{4}-\d{2}-\d{2}$/;
    return valid.test(from) && valid.test(to) && to >= from ? { from, to } : null;
  })();
  const [range, setRange] = useState<DayRange>(initialRange ?? { from: today, to: today });
  /** The one calendar the whole web uses — the same panel the profit report opens. */
  const [rangeOpen, setRangeOpen] = useState(false);
  const [status, setStatus] = useState<Status>("all");
  const [employee, setEmployee] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState<OpenMenu>(null);

  const { rows: periodRows, failed } = useTransactions(range.from, range.to);

  const rows = useMemo<TransactionRow[] | null>(() => {
    if (!periodRows) return null;
    const term = query.trim().toLowerCase();
    return periodRows.filter((sale) => {
      if (status === "paid" && (sale.isVoided || sale.due > 0)) return false;
      if (status === "credit" && (sale.isVoided || sale.due <= 0)) return false;
      if (status === "voided" && !sale.isVoided) return false;
      if (employee !== "all" && sale.employeeId !== employee) return false;
      if (!term) return true;
      return (
        sale.customerName.toLowerCase().includes(term) ||
        sale.saleNumber.toLowerCase().includes(term) ||
        sale.branchName.toLowerCase().includes(term) ||
        sale.customerPhone?.toLowerCase().includes(term) === true
      );
    });
  }, [periodRows, status, employee, query]);

  /** The bill book's three figures: how many, how much, and the size of an average bill. */
  const totals = useMemo(() => {
    let bills = 0;
    let billed = 0;
    for (const sale of rows ?? []) {
      if (sale.isVoided) continue;
      bills += 1;
      billed += sale.total;
    }
    return { bills, billed, average: bills > 0 ? billed / bills : 0 };
  }, [rows]);

  /** The people who sold in this window, so the filter never offers an empty answer. */
  const sellers = useMemo(() => {
    const map = new Map<string, string>();
    for (const sale of periodRows ?? []) {
      if (sale.employeeId) map.set(sale.employeeId, sale.employeeName);
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [periodRows]);

  const longDate = (day: string) =>
    new Date(`${day}T12:00:00Z`).toLocaleDateString(locale, {
      month: "long",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    });

  const rangeHeading = useMemo(
    () =>
      range.from === range.to
        ? longDate(range.from)
        : `${displayDate(range.from)} – ${displayDate(range.to)}`,
    // `longDate` is a pure reading of the two inputs; the locale is what can change it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [range, locale],
  );

  const dateLabel =
    range.from === range.to
      ? displayDate(range.from)
      : `${displayDate(range.from)} – ${displayDate(range.to)}`;

  const statusLabels: Record<Status, string> = {
    all: t("workspace.web.allStatuses"),
    paid: t("workspace.web.paidFull"),
    credit: t("workspace.web.onCredit"),
    voided: t("workspace.web.voided"),
  };

  function shiftDay(delta: number) {
    const from = pkAddDays(range.from, delta);
    const to = pkAddDays(range.to, delta);
    if (to > today) return;
    setRange({ from, to });
  }

  function statusOf(sale: TransactionRow): string {
    if (sale.isVoided) return t("workspace.web.voided");
    return sale.due > 0 ? t("workspace.web.onCredit") : t("workspace.web.paidFull");
  }

  function exportRows() {
    const csv = toCsv(
      [
        { label: t("workspace.web.when"), value: (s: TransactionRow) => s.createdAt },
        { label: t("workspace.web.bill"), value: (s: TransactionRow) => s.saleNumber },
        { label: t("workspace.web.customer"), value: (s: TransactionRow) => s.customerName },
        { label: t("workspace.perf.branch"), value: (s: TransactionRow) => s.branchName },
        { label: t("workspace.web.total"), value: (s: TransactionRow) => s.total },
        { label: t("workspace.web.status"), value: (s: TransactionRow) => statusOf(s) },
      ],
      rows ?? [],
    );
    void exportCsv(csvFileName("transactions"), csv, t("workspace.web.export")).then(
      () => addToast(t("data.exported"), "success"),
      () => addToast(t("data.exportFailed"), "error"),
    );
  }

  const count = rows?.length ?? 0;

  return (
    <WebPage
      title={t("workspace.item.allSales")}
      subtitle={`${t(
        count === 1 ? "workspace.web.salesSubtitleOne" : "workspace.web.salesSubtitle",
        { count: String(count) },
      )} · ${t("workspace.web.scopeAllBranches")}`}
      actions={
        <>
          <WebButton onClick={exportRows} disabled={!rows || rows.length === 0}>
            <Download size={15} />
            {t("workspace.web.export")}
          </WebButton>
          <WebButton tone="brand" onClick={() => navigate("/admin/sale")}>
            <Plus size={15} />
            {t("workspace.item.newSale")}
          </WebButton>
        </>
      }
    >
      {/* ── Filters ─────────────────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex h-9 shrink-0 items-center rounded-full bg-muted ps-1 pe-1">
          <button
            type="button"
            onClick={() => shiftDay(-1)}
            aria-label={t("workspace.web.previousDay")}
            className="flex size-7 items-center justify-center rounded-full text-muted-foreground hover:bg-border hover:text-foreground"
          >
            <ChevronLeft size={14} className="rtl:rotate-180" />
          </button>
          <div className="relative">
            {/* One calendar for the whole web: the panel the profit report opens, with its
                quick ranges alongside the month. This screen used the dashboard's picker, so
                the same question wore two different calendars on two screens. */}
            <button
              type="button"
              onClick={() => setRangeOpen(true)}
              aria-expanded={rangeOpen}
              data-testid="sales-date-range"
              className="flex items-center gap-1.5 rounded-full px-2 text-12 font-semibold"
            >
              <Calendar size={13} className="shrink-0 text-muted-foreground" />
              <span className="max-w-[200px] truncate">{dateLabel}</span>
              <ChevronDown size={13} className="shrink-0 text-muted-foreground" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => shiftDay(1)}
            disabled={range.to >= today}
            aria-label={t("workspace.web.nextDay")}
            className="flex size-7 items-center justify-center rounded-full text-muted-foreground hover:bg-border hover:text-foreground disabled:opacity-30"
          >
            <ChevronRight size={14} className="rtl:rotate-180" />
          </button>
        </div>

        <FilterMenu
          label={statusLabels[status]}
          open={menu === "status"}
          onToggle={() => setMenu(menu === "status" ? null : "status")}
          onClose={() => setMenu(null)}
        >
          {(["all", "paid", "credit", "voided"] as Status[]).map((key) => (
            <RadioOption
              key={key}
              checked={status === key}
              label={statusLabels[key]}
              onClick={() => {
                setStatus(key);
                setMenu(null);
              }}
            />
          ))}
        </FilterMenu>

        <FilterMenu
          label={
            employee === "all"
              ? t("workspace.web.allStaff")
              : (sellers.find(([id]) => id === employee)?.[1] ?? t("workspace.web.allStaff"))
          }
          open={menu === "employee"}
          onToggle={() => setMenu(menu === "employee" ? null : "employee")}
          onClose={() => setMenu(null)}
          width="w-64"
        >
          <RadioOption
            checked={employee === "all"}
            label={t("workspace.web.allStaff")}
            onClick={() => {
              setEmployee("all");
              setMenu(null);
            }}
          />
          {sellers.map(([id, name]) => (
            <RadioOption
              key={id}
              checked={employee === id}
              label={name}
              onClick={() => {
                setEmployee(id);
                setMenu(null);
              }}
            />
          ))}
        </FilterMenu>
      </div>

      {/* ── Search ──────────────────────────────────────────────────────────── */}
      <div className="flex items-stretch gap-0 rounded-full border border-border bg-card">
        <span className="flex shrink-0 items-center gap-1.5 rounded-s-full bg-muted px-4 text-12 font-semibold text-muted-foreground">
          {t("workspace.web.find")}
        </span>
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("workspace.web.filterSales")}
          aria-label={t("workspace.web.filterSales")}
          className="h-11 min-w-0 flex-1 rounded-e-full bg-card px-4 text-12 outline-none"
        />
      </div>

      <div className="grid grid-cols-3 gap-3">
        <WebStat label={t("workspace.web.bills")} value={String(totals.bills)} />
        <WebStat label={t("workspace.web.billed")} value={formatCurrency(totals.billed)} />
        <WebStat label={t("workspace.web.averageBill")} value={formatCurrency(totals.average)} />
      </div>

      {/* ── The window and its bills ─────────────────────────────────────────── */}
      <div className="flex flex-col gap-3">
        <h2 className="text-16 font-semibold">{rangeHeading}</h2>

        {rows === null ? (
          <div className="rounded-2xl border border-border bg-card px-6 py-24 text-center text-12 text-muted-foreground">
            {failed ? t("workspace.web.readFailed") : t("workspace.web.loading")}
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-border bg-card px-6 py-24 text-center">
            <span className="flex size-20 items-center justify-center rounded-full border border-border text-muted-foreground">
              <Receipt size={34} strokeWidth={1.4} />
            </span>
            <p className="mt-5 text-16 font-semibold">{t("workspace.web.noTransactions")}</p>
            <p className="mt-1.5 max-w-md text-12 text-muted-foreground">
              {t("workspace.web.noTransactionsBody")}
            </p>
          </div>
        ) : (
          <WebTable
            head={[
              t("workspace.web.bill"),
              t("workspace.web.customer"),
              t("workspace.perf.branch"),
              t("workspace.web.when"),
              t("workspace.web.total"),
              t("workspace.web.status"),
              "",
            ]}
          >
            {rows.slice(0, 300).map((sale) => {
              const to = `/admin/sales/${sale.saleId}`;
              return (
                <tr
                  key={sale.saleId}
                  tabIndex={0}
                  onClick={() => navigate(to)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      navigate(to);
                    }
                  }}
                  className="cursor-pointer border-b border-border outline-none last:border-b-0 hover:bg-muted focus-visible:bg-muted"
                >
                  <td className="px-4 py-2.5 text-12 font-semibold tabular-nums">
                    {sale.saleNumber}
                  </td>
                  <td className="px-4 py-2.5 text-12">
                    <span className="block truncate">{sale.customerName}</span>
                    <span className="block truncate text-10 text-muted-foreground">
                      {sale.employeeName}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-11 text-muted-foreground">
                    <span className="block truncate">{sale.branchName}</span>
                  </td>
                  <td className="px-4 py-2.5 text-11 text-muted-foreground">
                    {formatSmartDateTime(sale.createdAt, new Date(), t)}
                  </td>
                  <td className="px-4 py-2.5 text-12 font-semibold tabular-nums">
                    {formatCurrency(sale.total)}
                  </td>
                  <td className="px-4 py-2.5">
                    {sale.isVoided ? (
                      <WebPill tone="error">{t("workspace.web.voided")}</WebPill>
                    ) : sale.due > 0 ? (
                      <WebPill tone="warning">{t("workspace.web.onCredit")}</WebPill>
                    ) : (
                      <WebPill tone="brand">{t("workspace.web.paidFull")}</WebPill>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-end">
                    <ChevronRight
                      size={16}
                      className="ms-auto text-muted-foreground rtl:rotate-180"
                    />
                  </td>
                </tr>
              );
            })}
          </WebTable>
        )}
      </div>

      <DateRangeSheet
        open={rangeOpen}
        from={range.from}
        to={range.to}
        max={today}
        onClose={() => setRangeOpen(false)}
        onApply={(from, to) => {
          setRange({ from, to });
          setRangeOpen(false);
        }}
        onClear={() => {
          setRange({ from: today, to: today });
          setRangeOpen(false);
        }}
      />
    </WebPage>
  );
}
