import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import DateField from "@/components/ui/DateField";
import RecordCashForm from "@/components/payments/RecordCashForm";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { useReturnTo } from "@/lib/useReturnTo";
import { useSalesStore } from "@/stores/salesStore";
import { useShopStore } from "@/stores/shopStore";
import { loadPaymentLedger } from "@/lib/paymentLedger";
import { pkDateFromISO, pkToday } from "@/lib/pkDate";
import { supabase } from "@/lib/supabase";

/**
 * Record cash — the deep link.
 *
 * Counting a till is opened as a bottom sheet over daily cash (owner's instruction, 2026-11-29),
 * but the route stays: a notification, a bookmark or an old link must still land on a screen that
 * can record the count. The day is the screen's own first field, and the fields below it are the
 * same `RecordCashForm` the sheet uses, so both paths write the same row through the same
 * `record_cash_reconciliation` RPC.
 */
export default function RecordCashPage() {
  const t = useT();
  const base = useShellBase();
  const navigate = useNavigate();
  const returnTo = useReturnTo(`${base}/payments/daily-cash`);
  const [searchParams] = useSearchParams();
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
      return;
    }
    void supabase
      .from("cash_reconciliations")
      .select("counted_cash")
      .eq("shop_id", activeShopId)
      .eq("reconciliation_date", date)
      .maybeSingle()
      .then(({ data }) => {
        if (!live) return;
        setExisting(data ? Number(data.counted_cash) : null);
      });
    return () => {
      live = false;
    };
  }, [activeShopId, date]);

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

  return (
    <div
      className="flex flex-col w-full min-h-full"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid="record-cash-page"
    >
      <StatusBar />
      <NavHeader title={t("cashPosition.recordTitle")} backTo={returnTo} />

      <div className="flex justify-end px-4 pt-2">
        <DateField
          value={date}
          onChange={setDate}
          max={today}
          ariaLabel={t("cashPosition.recordDate")}
          testId="record-cash-date"
          className="flex items-center gap-1.5 shrink-0 h-9 px-3 rounded-full text-11 font-semibold active:opacity-60"
        />
      </div>

      <div className="pt-2 pb-10">
        <RecordCashForm
          date={date}
          expected={expected}
          ready={ready}
          existing={existing}
          onSaved={() => navigate(`${base}/payments/daily-cash`, { replace: true })}
        />
      </div>
    </div>
  );
}
