import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Check, Wallet } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import DateField from "@/components/ui/DateField";
import { Skeleton } from "@/components/ui/Skeleton";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { useReturnTo } from "@/lib/useReturnTo";
import { useUIStore } from "@/stores/uiStore";
import { useSalesStore } from "@/stores/salesStore";
import { useShopStore } from "@/stores/shopStore";
import { loadPaymentLedger } from "@/lib/paymentLedger";
import { formatCurrency } from "@/lib/formatters";
import { pkDateFromISO, pkToday } from "@/lib/pkDate";
import { supabase } from "@/lib/supabase";

/**
 * Record cash — its own screen, because counting a till is its own task.
 *
 * The count used to be a bottom sheet over the daily-cash screen: the keyboard covered half the
 * sheet and the day it was counting scrolled away underneath. Here the day is the first field, the
 * expected figure is stated beside it, and the count cannot exceed what the day should have
 * produced (the owner's rule): a number above the expected cash is a mis-tap or another day's
 * notes, and saving it would hide a real variance.
 *
 * The write is the same `record_cash_reconciliation` RPC the sheet used, so the row on this screen
 * and the row the close-of-day check reads are one row. Opening the screen for a day that already
 * has a count pre-fills it and saves as an edit, which is what "edit" on a cash record means.
 */
export default function RecordCashPage() {
  const t = useT();
  const base = useShellBase();
  const navigate = useNavigate();
  const returnTo = useReturnTo(`${base}/payments/daily-cash`);
  const [searchParams] = useSearchParams();
  const { addToast } = useUIStore();
  const activeShopId = useShopStore((s) => s.activeShopId);

  const sales = useSalesStore((s) => s.sales);
  const salesReady = useSalesStore((s) => s.ready);
  const loadSales = useSalesStore((s) => s.load);

  const today = pkToday();
  const [date, setDate] = useState(() => {
    const linked = searchParams.get("date") ?? "";
    return /^\d{4}-\d{2}-\d{2}$/.test(linked) ? linked : today;
  });
  const [entries, setEntries] = useState<Awaited<ReturnType<typeof loadPaymentLedger>>["entries"] | null>(null);
  const [existing, setExisting] = useState<number | null>(null);
  const [loadingCount, setLoadingCount] = useState(true);
  const [amount, setAmount] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // A ref, not the state: two taps in one task both see `saving === false`, so the state guard
  // cannot stop the second write.
  const submittingRef = useRef(false);

  useEffect(() => {
    if (!salesReady) void loadSales();
  }, [salesReady, loadSales]);

  useEffect(() => {
    let live = true;
    loadPaymentLedger()
      .then((ledger) => {
        if (live) setEntries(ledger.entries);
      })
      .catch(() => {
        if (live) setEntries([]);
      });
    return () => {
      live = false;
    };
  }, []);

  // The saved count for the chosen day. A missing row is "not counted yet", not zero.
  useEffect(() => {
    let live = true;
    if (!activeShopId) {
      setExisting(null);
      setLoadingCount(false);
      return;
    }
    setLoadingCount(true);
    void supabase
      .from("cash_reconciliations")
      .select("counted_cash")
      .eq("shop_id", activeShopId)
      .eq("reconciliation_date", date)
      .maybeSingle()
      .then(({ data }) => {
        if (!live) return;
        setExisting(data ? Number(data.counted_cash) : null);
        setLoadingCount(false);
      });
    return () => {
      live = false;
    };
  }, [activeShopId, date]);

  // Re-prefill whenever the day's own count arrives, but never while the reader is typing over it
  // for the same day: the effect keys on the day, so a keystroke does not reset the field.
  useEffect(() => {
    setAmount(existing == null ? "" : String(existing));
    setError("");
  }, [date, existing]);

  const cashSales = useMemo(
    () =>
      sales
        .filter(
          (sale) =>
            !sale.isVoided && sale.paymentMethod === "cash" && pkDateFromISO(sale.createdAt) === date,
        )
        .reduce(
          (sum, sale) => sum + (sale.paymentType === "full" ? sale.totalAmount : Math.max(0, sale.amountPaid)),
          0,
        ),
    [sales, date],
  );

  const flows = useMemo(
    () =>
      (entries ?? [])
        .filter((entry) => entry.method === "cash" && pkDateFromISO(entry.createdAt) === date)
        .reduce(
          (totals, entry) => {
            if (entry.direction === "in") totals.received += Math.max(0, entry.amount);
            else totals.paid += Math.max(0, entry.amount);
            return totals;
          },
          { received: 0, paid: 0 },
        ),
    [entries, date],
  );

  const expected = cashSales + flows.received - flows.paid;
  const ready = salesReady && entries !== null;

  async function save() {
    if (submittingRef.current) return;
    submittingRef.current = true;
    const value = Number(amount);
    if (amount.trim() === "" || !Number.isFinite(value) || value < 0) {
      setError(t("copy.enterCountedCash"));
      submittingRef.current = false;
      return;
    }
    if (value > expected + 0.005) {
      setError(t("cashPosition.countOverExpected", { amount: formatCurrency(expected) }));
      submittingRef.current = false;
      return;
    }
    setSaving(true);
    setError("");
    try {
      const { error: rpcError } = await supabase.rpc("record_cash_reconciliation", {
        payload: { date, expectedCash: expected, countedCash: value, notes: null },
      });
      if (rpcError) throw rpcError;
      addToast(t("cashPosition.saved"), "success");
      navigate(`${base}/payments/daily-cash?month=${date.slice(0, 7)}`, { replace: true });
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : t("cashPosition.saveFailed"));
    } finally {
      submittingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <div
      className="flex flex-col w-full min-h-full"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid="record-cash-page"
    >
      <StatusBar />
      <NavHeader title={t("cashPosition.recordTitle")} backTo={returnTo} />

      <div className="px-4 pt-2">
        <div
          className="rounded-[var(--radius-card)] p-4"
          style={{ background: "var(--tone-card)" }}
          data-testid="record-cash-summary"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-11" style={{ color: "var(--text-secondary)" }}>
                {t("cashPosition.detailExpected")}
              </p>
              {ready ? (
                <p className="text-22 font-bold tabular-nums mt-1 break-words" style={{ color: "var(--brand-dark)" }}>
                  {formatCurrency(expected)}
                </p>
              ) : (
                <Skeleton w="140px" h="26px" className="mt-1" />
              )}
            </div>
            <DateField
              value={date}
              onChange={setDate}
              max={today}
              ariaLabel={t("cashPosition.recordDate")}
              testId="record-cash-date"
              className="flex items-center gap-1.5 shrink-0 h-9 px-3 rounded-full text-11 font-semibold active:opacity-60"
            />
          </div>
          <p className="text-11 mt-3" style={{ color: "var(--text-secondary)" }}>
            {t("cashPosition.received")}: {formatCurrency(flows.received)} · {t("cashPosition.paid")}:{" "}
            {formatCurrency(flows.paid)}
          </p>
        </div>
      </div>

      <div className="px-4 pt-4 flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-13 font-semibold" style={{ color: "var(--text-secondary)" }}>
            {t("admin.countedCash")}
          </p>
          {loadingCount ? null : existing != null ? (
            <p className="text-11" style={{ color: "var(--text-tertiary)" }}>
              {t("cashPosition.recorded")}: {formatCurrency(existing)}
            </p>
          ) : (
            <p className="text-11" style={{ color: "var(--text-tertiary)" }}>
              {t("cashPosition.noRecord")}
            </p>
          )}
        </div>
        <div className="ds-field" style={{ height: 56 }}>
          <span className="text-13 font-semibold me-2 shrink-0" style={{ color: "var(--text-secondary)" }}>
            Rs
          </span>
          <input
            autoFocus
            type="number"
            inputMode="decimal"
            min="0"
            max={expected}
            step="0.01"
            value={amount}
            onChange={(event) => {
              setAmount(event.target.value);
              if (error) setError("");
            }}
            placeholder="0"
            aria-label={t("admin.countedCash")}
            data-testid="record-cash-input"
            className="flex-1 min-w-0 h-full bg-transparent outline-none text-18 tabular-nums"
            style={{ color: "var(--text-primary)" }}
          />
        </div>
        <p className="text-11" style={{ color: "var(--text-tertiary)" }}>
          {t("cashPosition.countLimitHint", { amount: formatCurrency(expected) })}
        </p>

        {existing != null && amount.trim() !== "" && Number.isFinite(Number(amount)) && (
          <p className="text-11" style={{ color: "var(--text-secondary)" }}>
            {t("admin.variance")}:{" "}
            <span
              className="font-bold tabular-nums"
              style={{ color: Number(amount) - expected === 0 ? "var(--success)" : "var(--error)" }}
            >
              {formatCurrency(Number(amount) - expected)}
            </span>
          </p>
        )}

        {error && (
          <p className="text-11" style={{ color: "var(--error)" }} data-testid="record-cash-error">
            {error}
          </p>
        )}
      </div>

      <div className="px-4 pt-4 pb-10">
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving || !ready}
          data-testid="record-cash-save"
          className="w-full h-12 rounded-[var(--radius-tile)] flex items-center justify-center gap-2 text-13 font-semibold active:opacity-80 disabled:opacity-50"
          style={{ background: "#2c2c2a", color: "var(--brand)" }}
        >
          {saving ? <Wallet size={16} /> : <Check size={16} />}
          {saving ? t("common.saving") : t("admin.saveReconciliation")}
        </button>
      </div>
    </div>
  );
}
