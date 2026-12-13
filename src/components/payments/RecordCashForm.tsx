import { useEffect, useRef, useState } from "react";
import { Check, Wallet } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useUIStore } from "@/stores/uiStore";
import { formatCurrency } from "@/lib/formatters";
import { supabase } from "@/lib/supabase";

/**
 * Counting one till — the fields, not the frame.
 *
 * The count is shown in a bottom sheet over daily cash (owner's instruction, 2026-11-29: the
 * action opens a sheet, not a screen), and the deep-linked record screen uses the same fields,
 * so a count saved from either place is the same row with the same validation.
 *
 * THE DAY COMES FROM THE CALLER. Daily cash hands over the day its calendar holds, so opening the
 * sheet cannot silently count a different day than the one on screen. The record screen owns its
 * own day and picks it before this form.
 *
 * The expected figure is stated above the field and the count cannot exceed it (the owner's rule):
 * a number above what the day should hold is a mis-tap or another day's notes, and saving it would
 * hide a real variance.
 */
export default function RecordCashForm({
  date,
  expected,
  ready,
  existing,
  onSaved,
}: {
  /** YYYY-MM-DD — the day being counted. */
  date: string;
  /** What the day should hold, from sales and cash payments. */
  expected: number;
  /** False while the day's sales and ledger are still being read. */
  ready: boolean;
  /** The count already saved for the day, or null when the day is uncounted. */
  existing: number | null;
  /** Called after the RPC succeeded and the toast was raised. */
  onSaved: () => void;
}) {
  const t = useT();
  const { addToast } = useUIStore();

  const [amount, setAmount] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // A ref, not the state: two taps in one task both see `saving === false`, so the state guard
  // cannot stop the second write.
  const submittingRef = useRef(false);

  // Re-prefill when the day's own count arrives, but never on a keystroke: the effect keys on the
  // day and the saved count, not on the field.
  useEffect(() => {
    setAmount(existing == null ? "" : String(existing));
    setError("");
  }, [date, existing]);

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
      onSaved();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : t("cashPosition.saveFailed"));
    } finally {
      submittingRef.current = false;
      setSaving(false);
    }
  }

  const variance =
    existing != null && amount.trim() !== "" && Number.isFinite(Number(amount))
      ? Number(amount) - expected
      : null;

  return (
    <div className="flex flex-col gap-3 px-4 pt-2" data-testid="record-cash-form">
      <div
        className="rounded-[var(--radius-card)] p-4"
        style={{ background: "var(--tone-card)" }}
        data-testid="record-cash-summary"
      >
        <p className="text-11" style={{ color: "var(--text-secondary)" }}>
          {t("cashPosition.detailExpected")}
        </p>
        <p
          className="text-22 font-bold tabular-nums mt-1 break-words"
          style={{ color: "var(--brand-dark)" }}
        >
          {ready ? formatCurrency(expected) : "—"}
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-13 font-semibold" style={{ color: "var(--text-secondary)" }}>
            {t("admin.countedCash")}
          </p>
          {existing != null && (
            <p className="text-11" style={{ color: "var(--text-tertiary)" }}>
              {t("cashPosition.recorded")}: {formatCurrency(existing)}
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

        {variance != null && (
          <p className="text-11" style={{ color: "var(--text-secondary)" }}>
            {t("admin.variance")}:{" "}
            <span
              className="font-bold tabular-nums"
              style={{ color: variance === 0 ? "var(--success)" : "var(--error)" }}
            >
              {formatCurrency(variance)}
            </span>
          </p>
        )}

        {error && (
          <p className="text-11" style={{ color: "var(--error)" }} data-testid="record-cash-error">
            {error}
          </p>
        )}
      </div>

      <button
        type="button"
        onClick={() => void save()}
        disabled={saving || !ready}
        data-testid="record-cash-save"
        className="w-full h-12 rounded-[var(--radius-tile)] flex items-center justify-center gap-2 text-13 font-semibold active:opacity-80 disabled:opacity-50"
        style={{ background: "var(--dark-plate)", color: "var(--brand)" }}
      >
        {saving ? <Wallet size={16} /> : <Check size={16} />}
        {saving ? t("common.saving") : t("admin.saveReconciliation")}
      </button>
    </div>
  );
}
