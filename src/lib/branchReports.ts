import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

/**
 * The period read behind the reports that are about more than one branch.
 *
 * `get_branch_period_report` answers one window for every branch this account may read: gross
 * sales, refunds, net sales, recorded COGS and profit. It is a database read on purpose — the
 * session's own sales feed is scoped to the branch it is working in, so a client-side grouping
 * could only ever draw one branch and call it the business.
 *
 * A figure is `number | null`, and null means "not readable", never zero. `unknown_lines` says
 * how many sale lines in that branch had no recorded cost: while it is above zero, `profit` is a
 * floor, and the screen says so instead of presenting it as exact.
 */
export interface BranchPeriodReport {
  branchId: string;
  branchName: string;
  isCurrent: boolean;
  /** What the goods were ticketed at, before any discount was given. */
  listSales: number | null;
  /** Everything taken off, bill-level and line-level, in one number. */
  discounts: number | null;
  /** What was actually charged — cash, credit and profit are all built on this. */
  grossSales: number | null;
  returns: number | null;
  netSales: number | null;
  cogs: number | null;
  unknownLines: number;
  profit: number | null;
}

/** The same window's cash, per branch. A null column means the caller may not read it. */
export interface BranchCash {
  branchId: string;
  branchName: string;
  isCurrent: boolean;
  cashTaken: number | null;
  received: number | null;
  paid: number | null;
}

interface RawBranchPeriodReport {
  branch_id: string;
  branch_name: string;
  is_current: boolean;
  list_sales: number | string | null;
  discounts: number | string | null;
  gross_sales: number | string | null;
  returns: number | string | null;
  net_sales: number | string | null;
  cogs: number | string | null;
  unknown_lines: number | string | null;
  profit: number | string | null;
}

interface RawBranchCash {
  branch_id: string;
  branch_name: string;
  is_current: boolean;
  cash_taken: number | string | null;
  received: number | string | null;
  paid: number | string | null;
}

const numberOrNull = (value: number | string | null | undefined): number | null =>
  value == null ? null : Number(value);

/**
 * One window per branch, read once.
 *
 * `rows` is null until the answer lands, so a caller cannot mistake "still reading" for "no
 * branches" — the two look identical in a list of zeros. `failed` is a state of its own for the
 * same reason: an RPC that is not deployed yet must not be drawn as a quiet period.
 */
export function useBranchPeriodReport(from: string, to: string, refreshKey?: string): {
  rows: BranchPeriodReport[] | null;
  failed: boolean;
  retry: () => void;
} {
  const [rows, setRows] = useState<BranchPeriodReport[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setRows(null);
    setFailed(false);
    void supabase
      .rpc("get_branch_period_report", { p_from: from, p_to: to })
      .then(({ data, error }) => {
        if (!live) return;
        if (error) {
          setFailed(true);
          return;
        }
        const mapped = ((data as RawBranchPeriodReport[] | null) ?? []).map((row) => ({
          branchId: row.branch_id,
          branchName: row.branch_name,
          isCurrent: Boolean(row.is_current),
          listSales: numberOrNull(row.list_sales),
          discounts: numberOrNull(row.discounts),
          grossSales: numberOrNull(row.gross_sales),
          returns: numberOrNull(row.returns),
          netSales: numberOrNull(row.net_sales),
          cogs: numberOrNull(row.cogs),
          unknownLines: Number(row.unknown_lines ?? 0),
          profit: numberOrNull(row.profit),
        }));
        setRows(mapped);
      });
    return () => {
      live = false;
    };
    // `refreshKey` is the branch the reader is standing in: switching branch changes which row is
    // `is_current` at the database, so the answer is re-read rather than relabelled.
  }, [from, to, attempt, refreshKey]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return { rows, failed, retry };
}

/**
 * The sales line behind the laptop dashboard, one bucket at a time.
 *
 * `get_sales_series` (0387) reads the same window and the same readable branches as the period
 * report, so the chart and the totals above it cannot describe two different businesses. A single
 * day comes back by the hour and a longer window by the day; `slot` is a Pakistan wall-clock
 * timestamp with no offset, printed as `YYYY-MM-DDTHH:mm:ss`.
 */
export interface SalesSeriesPoint {
  slot: string;
  gross: number;
  bills: number;
  credit: number;
}

export function useSalesSeries(from: string, to: string, refreshKey?: string): {
  rows: SalesSeriesPoint[] | null;
  failed: boolean;
} {
  const [rows, setRows] = useState<SalesSeriesPoint[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    setRows(null);
    setFailed(false);
    void supabase
      .rpc("get_sales_series", { p_from: from, p_to: to })
      .then(({ data, error }) => {
        if (!live) return;
        if (error) {
          setFailed(true);
          return;
        }
        setRows(
          ((data as Array<{ slot: string; gross: number | string; bills: number | string; credit: number | string }> | null) ?? []).map(
            (row) => ({
              slot: row.slot,
              gross: Number(row.gross ?? 0),
              bills: Number(row.bills ?? 0),
              credit: Number(row.credit ?? 0),
            }),
          ),
        );
      });
    return () => {
      live = false;
    };
  }, [from, to, refreshKey]);

  return { rows, failed };
}

/** The records the setup checklist is ticked by, counted for the working branch (0393). */
export interface SetupProgress {
  products: number;
  customers: number;
  team: number;
  sales: number;
  creditLimits: number;
  branches: number;
}

export function useSetupProgress(refreshKey?: string): {
  progress: SetupProgress | null;
  failed: boolean;
} {
  const [progress, setProgress] = useState<SetupProgress | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    setFailed(false);
    void supabase.rpc("get_setup_progress").then(({ data, error }) => {
      if (!live) return;
      if (error) {
        setFailed(true);
        return;
      }
      const row = (data ?? {}) as Record<string, number | string>;
      setProgress({
        products: Number(row.products ?? 0),
        customers: Number(row.customers ?? 0),
        team: Number(row.team ?? 0),
        sales: Number(row.sales ?? 0),
        creditLimits: Number(row.creditLimits ?? 0),
        branches: Number(row.branches ?? 0),
      });
    });
    return () => {
      live = false;
    };
  }, [refreshKey]);

  return { progress, failed };
}

/**
 * One bill, as the transactions screen reads it (0388).
 *
 * The row carries the branch it was billed in, because the screen shows the whole business and a
 * reader must be able to see which shop a line belongs to. `customerName` is the name the bill
 * was written with; it is a snapshot, so a renamed customer cannot silently rewrite history.
 */
export interface TransactionRow {
  saleId: string;
  saleNumber: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string | null;
  employeeId: string | null;
  employeeName: string;
  branchId: string;
  branchName: string;
  createdAt: string;
  total: number;
  paid: number;
  due: number;
  method: string;
  isVoided: boolean;
}

interface RawTransactionRow {
  sale_id: string;
  sale_number: string;
  customer_id: string | null;
  customer_name: string;
  customer_phone: string | null;
  employee_id: string | null;
  employee_name: string;
  branch_id: string;
  branch_name: string;
  created_at: string;
  total: number | string;
  paid: number | string;
  due: number | string;
  method: string;
  is_voided: boolean;
}

/**
 * The bills of one window, for every branch the account may read.
 *
 * This is a database read on purpose: the session's sales store is scoped by row-level security
 * to the branch it is standing in, so a list built on it could show 0 bills under a dashboard
 * total that summed the whole business. `rows` is null until the answer lands, so "still reading"
 * and "nothing sold" cannot be drawn as the same thing.
 */
export function useTransactions(from: string, to: string, refreshKey?: string): {
  rows: TransactionRow[] | null;
  failed: boolean;
} {
  const [rows, setRows] = useState<TransactionRow[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    setRows(null);
    setFailed(false);
    void supabase
      .rpc("get_transactions", { p_from: from, p_to: to })
      .then(({ data, error }) => {
        if (!live) return;
        if (error) {
          setFailed(true);
          return;
        }
        setRows(
          ((data as RawTransactionRow[] | null) ?? []).map((row) => ({
            saleId: row.sale_id,
            saleNumber: row.sale_number,
            customerId: row.customer_id,
            customerName: row.customer_name,
            customerPhone: row.customer_phone,
            employeeId: row.employee_id,
            employeeName: row.employee_name,
            branchId: row.branch_id,
            branchName: row.branch_name,
            createdAt: row.created_at,
            total: Number(row.total ?? 0),
            paid: Number(row.paid ?? 0),
            due: Number(row.due ?? 0),
            method: row.method,
            isVoided: Boolean(row.is_voided),
          })),
        );
      });
    return () => {
      live = false;
    };
  }, [from, to, refreshKey]);

  return { rows, failed };
}

/** One row of the report's rankings, read across every branch the caller may see. */
export interface RankedProduct {
  name: string;
  qty: number;
  value: number;
  store: string;
}

export interface RankedCustomer {
  name: string;
  bills: number;
  value: number;
}

interface RawRankings {
  products?: { name: string; qty: number | string; value: number | string; store?: string }[];
  customers?: { name: string; bills: number | string; value: number | string }[];
}

/**
 * The report's two rankings, for the same window and the same rule as its totals.
 *
 * Before this, the lists were grouped from the session's own sales feed — one branch — under
 * four figures read across the business. `null` means "not read yet", `failed` means the read
 * did not happen; neither is an empty list.
 */
export function useBusinessRankings(from: string, to: string): {
  products: RankedProduct[] | null;
  customers: RankedCustomer[] | null;
  failed: boolean;
} {
  const [products, setProducts] = useState<RankedProduct[] | null>(null);
  const [customers, setCustomers] = useState<RankedCustomer[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    setProducts(null);
    setCustomers(null);
    setFailed(false);
    void supabase
      // Every argument is sent: a function added after the API's schema cache was built is
      // resolved by its full signature, and an omitted argument reads as a missing function.
      .rpc("get_business_rankings", { p_from: from, p_to: to, p_limit: 8 })
      .then(({ data, error }) => {
        if (!live) return;
        if (error) {
          setFailed(true);
          return;
        }
        const answer = (data ?? {}) as RawRankings;
        setProducts(
          (answer.products ?? []).map((row) => ({
            name: row.name,
            qty: Number(row.qty ?? 0),
            value: Number(row.value ?? 0),
            store: row.store ?? "",
          })),
        );
        setCustomers(
          (answer.customers ?? []).map((row) => ({
            name: row.name,
            bills: Number(row.bills ?? 0),
            value: Number(row.value ?? 0),
          })),
        );
      });
    return () => {
      live = false;
    };
  }, [from, to]);

  return { products, customers, failed };
}

/** The cash answer for the same window. Nulls are permissions, not empty tills. */
export function useBranchCash(from: string, to: string): {
  rows: BranchCash[] | null;
  failed: boolean;
  retry: () => void;
} {
  const [rows, setRows] = useState<BranchCash[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setRows(null);
    setFailed(false);
    void supabase
      .rpc("get_branch_cash", { p_from: from, p_to: to })
      .then(({ data, error }) => {
        if (!live) return;
        if (error) {
          setFailed(true);
          return;
        }
        const mapped = ((data as RawBranchCash[] | null) ?? []).map((row) => ({
          branchId: row.branch_id,
          branchName: row.branch_name,
          isCurrent: Boolean(row.is_current),
          cashTaken: numberOrNull(row.cash_taken),
          received: numberOrNull(row.received),
          paid: numberOrNull(row.paid),
        }));
        setRows(mapped);
      });
    return () => {
      live = false;
    };
  }, [from, to, attempt]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return { rows, failed, retry };
}
