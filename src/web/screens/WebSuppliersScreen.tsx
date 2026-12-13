import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Search, X } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useCompaniesStore } from "@/stores/companiesStore";
import { useUIStore } from "@/stores/uiStore";
import {
  fetchSupplierPayments,
  fetchSupplierUnpaidBills,
  rpcRecordSupplierPayment,
  type SupplierPaymentEntry,
  type SupplierUnpaidBill,
} from "@/lib/db";
import { formatCurrency, formatSmartDateTime } from "@/lib/formatters";
import { isSupplierOverdue, daysUntilDue } from "@/lib/supplierPayable";
import { pkToday } from "@/lib/pkDate";
import { hasPermission } from "@/lib/tenantContext";
import type { PaymentMethod } from "@/types";
import { WebButton, WebDataTable, WebPage, WebPill, WebStat } from "@/web/ui";

/**
 * The supplier book, as a desktop desk.
 *
 * WHY ONE SCREEN INSTEAD OF TWO. A supplier is one relationship with two faces: what was bought
 * ("totalPurchases") and what is still owed ("outstandingPayable"). The app already had a payables
 * page for the second face only, and a supplier detail elsewhere for the first — so an owner who
 * wanted to check an account had to visit two screens that never showed each other's number. This
 * desk lists every supplier (the phone's payables page lists only the ones still owed), keeps the
 * balance in the table, and opens the bills and the payment form in a side panel without leaving
 * the list.
 *
 * NOTHING NEW IS WRITTEN OR DERIVED. The balance is the database's own
 * `get_branch_company_balances` value that `record_supplier_payment` reduces; "late" is the shared
 * `isSupplierOverdue`; bills come from `fetchSupplierUnpaidBills`; a payment is
 * `rpcRecordSupplierPayment` with the same reentrancy ref and idempotency key the phone uses, so a
 * double press cannot pay a supplier twice.
 *
 * THE PHONE IS UNTOUCHED. This is a `WebSwitch` branch: below 1024px the same addresses show the
 * phone pages that were there before.
 */

type View = "all" | "owing" | "overdue";

export default function WebSuppliersScreen() {
  const t = useT();
  const navigate = useNavigate();
  const addToast = useUIStore((s) => s.addToast);
  const today = pkToday();
  const canPurchase = hasPermission("purchases.create");
  const canPay = hasPermission("purchases.edit") || hasPermission("purchases.create");

  const companies = useCompaniesStore((s) => s.companies);
  const companiesReady = useCompaniesStore((s) => s.ready);

  const [view, setView] = useState<View>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" }>({
    key: "outstanding",
    dir: "desc",
  });
  const [selected, setSelected] = useState<string | null>(null);

  const [bills, setBills] = useState<SupplierUnpaidBill[] | null>(null);
  const [payments, setPayments] = useState<SupplierPaymentEntry[] | null>(null);

  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState<PaymentMethod>("cash");
  const [payError, setPayError] = useState("");
  const [paying, setPaying] = useState(false);
  const payingRef = useRef(false);
  const paymentKeyRef = useRef<string | null>(null);

  const owing = useMemo(
    () => companies.filter((company) => company.outstandingPayable > 0),
    [companies],
  );
  const late = useMemo(
    () => owing.filter((company) => isSupplierOverdue(company, today)),
    [owing, today],
  );
  const totalOwed = owing.reduce((sum, company) => sum + company.outstandingPayable, 0);
  const purchased = companies.reduce((sum, company) => sum + company.totalPurchases, 0);

  const chosen = companies.find((company) => company.id === selected) ?? null;

  const visible = useMemo(() => {
    const base = view === "all" ? companies : view === "overdue" ? late : owing;
    const term = query.trim().toLowerCase();
    const filtered = base.filter((company) =>
      !term
        ? true
        : company.name.toLowerCase().includes(term) ||
          (company.phone ?? "").includes(term) ||
          (company.contactPerson ?? "").toLowerCase().includes(term),
    );
    return [...filtered].sort((a, b) => {
      const direction = sort.dir === "asc" ? 1 : -1;
      if (sort.key === "name") return a.name.localeCompare(b.name) * direction;
      if (sort.key === "purchased") return (a.totalPurchases - b.totalPurchases) * direction;
      if (sort.key === "due") {
        const left = a.dueDate ? Date.parse(a.dueDate) : Number.MAX_SAFE_INTEGER;
        const right = b.dueDate ? Date.parse(b.dueDate) : Number.MAX_SAFE_INTEGER;
        return (left - right) * direction;
      }
      return (a.outstandingPayable - b.outstandingPayable) * direction;
    });
  }, [companies, view, late, owing, query, sort]);

  useEffect(() => {
    if (!selected) {
      setBills(null);
      setPayments(null);
      return;
    }
    let live = true;
    setBills(null);
    setPayments(null);
    setPayAmount("");
    setPayError("");
    setPayMethod("cash");
    fetchSupplierUnpaidBills(selected)
      .then((rows) => live && setBills(rows))
      .catch(() => live && setBills([]));
    fetchSupplierPayments(selected)
      .then((rows) => live && setPayments(rows.slice(0, 6)))
      .catch(() => live && setPayments([]));
    return () => {
      live = false;
    };
  }, [selected]);

  function toggleSort(key: string) {
    setSort((current) =>
      current.key === key
        ? { key, dir: current.dir === "asc" ? "desc" : "asc" }
        : { key, dir: key === "name" || key === "due" ? "asc" : "desc" },
    );
  }

  async function pay() {
    if (!chosen) return;
    if (payingRef.current) return;
    const amount = Number(payAmount) || 0;
    setPayError("");
    if (amount <= 0) {
      setPayError(t("copy.enterAmount"));
      return;
    }
    if (amount > chosen.outstandingPayable) {
      setPayError(
        t("copy.amountOverPayable", { owed: formatCurrency(chosen.outstandingPayable) }),
      );
      return;
    }
    payingRef.current = true;
    if (!paymentKeyRef.current) paymentKeyRef.current = crypto.randomUUID();
    setPaying(true);
    try {
      await rpcRecordSupplierPayment({
        companyId: chosen.id,
        amount,
        method: payMethod,
        notes: "",
        idempotencyKey: paymentKeyRef.current,
      });
      paymentKeyRef.current = null;
      // The payable is a store the shell loaded once; read it back before the table repaints, so
      // the row shows the balance the payment just changed.
      await useCompaniesStore.getState().load();
      const rows = await fetchSupplierPayments(chosen.id).catch(() => []);
      setPayments(rows.slice(0, 6));
      setBills(await fetchSupplierUnpaidBills(chosen.id).catch(() => []));
      setPayAmount("");
      addToast(
        t("copy.paidToSupplier", { amount: formatCurrency(amount), name: chosen.name }),
        "success",
      );
    } catch (issue) {
      // The key is kept: the attempt may have reached the database, so a retry is the same payment.
      setPayError(issue instanceof Error ? issue.message : t("errors.recordPaymentFailed"));
    } finally {
      payingRef.current = false;
      setPaying(false);
    }
  }

  const pending = owing.length - late.length;

  return (
    <WebPage
      title={t("workspace.web.suppliersTitle")}
      subtitle={t(
        companies.length === 1
          ? "workspace.web.suppliersSubtitleOne"
          : "workspace.web.suppliersSubtitle",
        { count: String(companies.length) },
      )}
      actions={
        <>
          {canPurchase && (
            <WebButton tone="brand" onClick={() => navigate("/admin/purchases/new")}>
              {t("workspace.purchases.new")}
            </WebButton>
          )}
          <WebButton onClick={() => navigate("/admin/purchases/payments")}>
            {t("workspace.payables.payments")}
          </WebButton>
        </>
      }
    >
      <div className="grid grid-cols-4 gap-4">
        <WebStat label={t("workspace.payables.total")} value={formatCurrency(totalOwed)} />
        <WebStat
          label={t("workspace.web.overdue")}
          value={formatCurrency(late.reduce((sum, row) => sum + row.outstandingPayable, 0))}
          note={t("workspace.web.overdueNote", { count: String(late.length) })}
        />
        <WebStat label={t("workspace.web.dueSoon")} value={String(pending)} />
        <WebStat label={t("workspace.web.purchased")} value={formatCurrency(purchased)} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { id: "all" as const, label: t("workspace.web.all"), count: companies.length },
            { id: "owing" as const, label: t("workspace.web.owing"), count: owing.length },
            { id: "overdue" as const, label: t("workspace.web.overdue"), count: late.length },
          ]
        ).map((chip) => (
          <button
            key={chip.id}
            type="button"
            onClick={() => setView(chip.id)}
            data-testid={`supplier-view-${chip.id}`}
            className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-11 font-semibold ${
              view === chip.id
                ? "bg-[var(--foreground)] text-[var(--background)]"
                : "border border-border text-muted-foreground hover:bg-muted"
            }`}
          >
            {chip.label}
            <span className="opacity-70">{chip.count}</span>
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
            placeholder={t("workspace.web.searchSuppliers")}
            aria-label={t("workspace.web.searchSuppliers")}
            data-testid="supplier-search"
            className="h-9 w-full rounded-lg border border-border bg-card ps-9 pe-3 text-12 outline-none focus:border-[var(--brand)]"
          />
        </label>
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
        <WebDataTable
          state={{
            loading: !companiesReady && companies.length === 0 ? true : undefined,
            error: null,
          }}
          sort={sort}
          onSort={toggleSort}
          columns={[
            { key: "name", label: t("workspace.buy.supplier"), sortable: true },
            {
              key: "purchased",
              label: t("workspace.web.purchased"),
              sortable: true,
              align: "end",
            },
            {
              key: "outstanding",
              label: t("workspace.web.outstanding"),
              sortable: true,
              align: "end",
            },
            { key: "due", label: t("workspace.web.due"), sortable: true },
            { key: "status", label: t("workspace.web.status") },
            { key: "actions", label: "", align: "end", width: "1%" },
          ]}
        >
          {visible.length === 0 && (
            <tr>
              <td colSpan={6} className="px-4 py-10 text-center text-12 text-muted-foreground">
                {view === "all" && companies.length === 0
                  ? t("workspace.web.noSuppliers")
                  : t("workspace.web.empty")}
              </td>
            </tr>
          )}
          {visible.map((company) => {
            const overdue = isSupplierOverdue(company, today);
            const days = company.dueDate ? daysUntilDue(company.dueDate, today) : null;
            return (
              <tr
                key={company.id}
                className={`border-b border-border last:border-b-0 hover:bg-muted ${
                  selected === company.id ? "bg-muted" : ""
                }`}
              >
                <td className="px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => setSelected(company.id)}
                    className="flex w-full items-center gap-3 text-start"
                  >
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-11 font-bold text-muted-foreground">
                      {company.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="min-w-0">
                      <span className="block max-w-[15rem] truncate text-12 font-medium">
                        {company.name}
                      </span>
                      <span className="block truncate text-10 text-muted-foreground">
                        {company.phone ?? company.contactPerson ?? ""}
                      </span>
                    </span>
                  </button>
                </td>
                <td className="px-4 py-2.5 text-end text-12 tabular-nums text-muted-foreground">
                  {formatCurrency(company.totalPurchases)}
                </td>
                <td className="px-4 py-2.5 text-end text-12 font-semibold tabular-nums">
                  {company.outstandingPayable > 0
                    ? formatCurrency(company.outstandingPayable)
                    : "—"}
                </td>
                <td className="whitespace-nowrap px-4 py-2.5 text-11 text-muted-foreground">
                  {company.dueDate ?? "—"}
                  {days !== null && company.outstandingPayable > 0 && (
                    <span className="block text-10 opacity-80">
                      {days < 0
                        ? t("workspace.web.lateBy", { count: String(Math.abs(days)) })
                        : t("workspace.web.inDays", { count: String(days) })}
                    </span>
                  )}
                </td>
                <td className="px-4 py-2.5">
                  {company.outstandingPayable <= 0 ? (
                    <WebPill tone="brand">{t("workspace.purchases.cleared")}</WebPill>
                  ) : overdue ? (
                    <WebPill tone="error">{t("workspace.payables.late")}</WebPill>
                  ) : (
                    <WebPill tone="warning">{t("workspace.payables.current")}</WebPill>
                  )}
                </td>
                <td className="whitespace-nowrap px-4 py-2.5 text-end">
                  <span className="inline-flex items-center gap-1.5">
                    {canPay && company.outstandingPayable > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelected(company.id)}
                        className="rounded-md px-2 py-1 text-11 font-semibold text-[var(--brand)] hover:bg-muted"
                        data-testid={`supplier-pay-${company.id}`}
                      >
                        {t("workspace.web.recordPayment")}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelected(company.id)}
                      className="rounded-md px-2 py-1 text-11 font-medium text-muted-foreground hover:bg-muted"
                    >
                      {t("workspace.web.bills")}
                    </button>
                  </span>
                </td>
              </tr>
            );
          })}
        </WebDataTable>

        {chosen && (
          <aside className="rounded-2xl border border-border bg-card">
            <div className="flex items-start justify-between gap-2 border-b border-border px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-13 font-semibold">{chosen.name}</p>
                <p className="text-11 text-muted-foreground">
                  {formatCurrency(chosen.outstandingPayable)} {t("workspace.payables.balance")}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => navigate(`/admin/companies/${chosen.id}`)}
                  className="rounded-md px-2 py-1 text-11 font-medium text-muted-foreground hover:bg-muted"
                >
                  {t("workspace.web.openSupplier")}
                </button>
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  aria-label={t("common.close")}
                  className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
                >
                  <X size={14} />
                </button>
              </div>
            </div>

            <div className="border-b border-border px-4 py-3">
              <p className="text-10 font-semibold uppercase tracking-wide text-muted-foreground">
                {t("workspace.payables.unpaidBills")}
              </p>
              <ul className="mt-1.5 max-h-56 overflow-y-auto">
                {bills === null && (
                  <li className="py-2 text-11 text-muted-foreground">{t("common.loading")}</li>
                )}
                {bills?.length === 0 && (
                  <li className="py-2 text-11 text-muted-foreground">
                    {t("workspace.payables.noBills")}
                  </li>
                )}
                {bills?.map((bill) => (
                  <li key={bill.id}>
                    <button
                      type="button"
                      onClick={() => navigate(`/admin/purchases/${bill.id}`)}
                      className="flex w-full items-center justify-between gap-2 rounded-md px-1 py-1.5 text-start hover:bg-muted"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-12 font-medium">
                          {bill.purchaseNumber}
                        </span>
                        <span className="block text-10 text-muted-foreground">
                          {bill.createdAt.slice(0, 10)}
                        </span>
                      </span>
                      <span className="shrink-0 text-12 tabular-nums">
                        {formatCurrency(bill.outstandingPayable)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            {canPay && chosen.outstandingPayable > 0 && (
              <div className="border-b border-border px-4 py-3">
                <p className="text-10 font-semibold uppercase tracking-wide text-muted-foreground">
                  {t("workspace.web.recordPayment")}
                </p>
                <div className="mt-2 flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    value={payAmount}
                    onChange={(event) => setPayAmount(event.target.value)}
                    placeholder={formatCurrency(chosen.outstandingPayable)}
                    aria-label={t("workspace.web.payAmount")}
                    data-testid="supplier-pay-amount"
                    className="h-9 flex-1 rounded-lg border border-border bg-background px-2.5 text-12 tabular-nums outline-none focus:border-[var(--brand)]"
                  />
                  <button
                    type="button"
                    onClick={() => setPayAmount(String(chosen.outstandingPayable))}
                    className="h-9 shrink-0 rounded-lg border border-border px-2.5 text-11 font-semibold hover:bg-muted"
                  >
                    {t("workspace.web.payFull")}
                  </button>
                </div>
                <div className="mt-2 flex gap-2">
                  {(
                    [
                      { value: "cash" as const, label: t("workspace.web.methodCash") },
                      { value: "bank_transfer" as const, label: t("workspace.web.methodBank") },
                    ]
                  ).map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => setPayMethod(option.value)}
                      className={`flex-1 rounded-lg border px-2 py-1.5 text-11 font-semibold ${
                        payMethod === option.value
                          ? "border-[var(--brand)] bg-[var(--brand-tint)]"
                          : "border-border hover:bg-muted"
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
                {payError && (
                  <p role="alert" className="mt-2 text-11" style={{ color: "var(--error)" }}>
                    {payError}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => void pay()}
                  disabled={paying}
                  data-testid="supplier-pay-confirm"
                  className="mt-2 h-9 w-full rounded-full bg-[var(--brand)] text-12 font-bold text-[var(--brand-fg)] disabled:opacity-50"
                >
                  {paying ? t("common.saving") : t("workspace.web.confirmPayment")}
                </button>
              </div>
            )}

            <div className="px-4 py-3">
              <p className="text-10 font-semibold uppercase tracking-wide text-muted-foreground">
                {t("workspace.web.recentPayments")}
              </p>
              <ul className="mt-1.5">
                {payments === null && (
                  <li className="py-2 text-11 text-muted-foreground">{t("common.loading")}</li>
                )}
                {payments?.length === 0 && (
                  <li className="py-2 text-11 text-muted-foreground">
                    {t("workspace.supplierPayments.empty")}
                  </li>
                )}
                {payments?.map((payment) => (
                  <li
                    key={payment.id}
                    className="flex items-center justify-between gap-2 py-1.5 text-11"
                  >
                    <span className="min-w-0 truncate text-muted-foreground">
                      {formatSmartDateTime(payment.createdAt)} · {payment.method}
                    </span>
                    <span className="shrink-0 tabular-nums">
                      {formatCurrency(payment.amount)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </aside>
        )}
      </div>
    </WebPage>
  );
}
