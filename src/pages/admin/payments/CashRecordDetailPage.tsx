import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Pencil, Trash2, Wallet } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { Skeleton } from "@/components/ui/Skeleton";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { useReturnTo } from "@/lib/useReturnTo";
import { useUIStore } from "@/stores/uiStore";
import { useAuthStore } from "@/stores/authStore";
import { useShopStore } from "@/stores/shopStore";
import { formatCurrency } from "@/lib/formatters";
import { displayDate } from "@/components/ui/DateField";
import { supabase } from "@/lib/supabase";

interface CashRecord {
  id: string;
  reconciliation_date: string;
  expected_cash: number;
  counted_cash: number;
  variance: number;
  notes: string | null;
  reconciled_by_name: string | null;
  created_at: string;
}

/**
 * One saved till count, opened.
 *
 * The daily-cash screen lists a month of counts; each row lands here. The detail exists so that
 * "edit" and "delete" have a place of their own rather than sitting on every row in a list, and so
 * the variance has room to be explained: expected, counted and the difference, with who saved it.
 *
 * EDIT re-opens the record-cash screen for the same day. That screen pre-fills the saved count, and
 * the table is unique per shop and day, so saving writes the same row rather than a second one.
 */
export default function CashRecordDetailPage() {
  const t = useT();
  const base = useShellBase();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const returnTo = useReturnTo(`${base}/payments/daily-cash`);
  const { addToast } = useUIStore();
  const activeShopId = useShopStore((s) => s.activeShopId);
  const isOwner = useAuthStore((s) => s.user?.membershipRole === "owner");

  const [row, setRow] = useState<CashRecord | null>(null);
  const [failed, setFailed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let live = true;
    if (!id || !activeShopId) return;
    setFailed(false);
    void supabase
      .from("cash_reconciliations")
      .select(
        "id, reconciliation_date, expected_cash, counted_cash, variance, notes, reconciled_by_name, created_at",
      )
      .eq("id", id)
      .eq("shop_id", activeShopId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!live) return;
        if (error || !data) {
          setFailed(true);
          setRow(null);
          return;
        }
        setRow({
          id: data.id,
          reconciliation_date: data.reconciliation_date,
          expected_cash: Number(data.expected_cash),
          counted_cash: Number(data.counted_cash),
          variance: Number(data.variance),
          notes: data.notes,
          reconciled_by_name: data.reconciled_by_name,
          created_at: data.created_at,
        });
      });
    return () => {
      live = false;
    };
  }, [id, activeShopId]);

  async function remove() {
    if (!row || deleting) return;
    setDeleting(true);
    try {
      const { data, error } = await supabase.rpc("delete_cash_reconciliation", { p_id: row.id });
      if (error) throw error;
      if (data === false) throw new Error("not found");
      addToast(t("cashPosition.deleted"), "success");
      navigate(returnTo ?? `${base}/payments/daily-cash`, { replace: true });
    } catch {
      addToast(t("cashPosition.deleteFailed"), "error");
    } finally {
      setDeleting(false);
      setConfirming(false);
    }
  }

  return (
    <div
      className="flex flex-col w-full min-h-full"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid="cash-record-detail"
    >
      <StatusBar />
      <NavHeader title={t("cashPosition.detailTitle")} backTo={returnTo} />

      <div className="px-4 pt-2">
        {failed ? (
          <p className="text-12" style={{ color: "var(--text-secondary)" }}>
            {t("cashPosition.noRecord")}
          </p>
        ) : !row ? (
          <div className="flex flex-col gap-2">
            <Skeleton w="100%" h="120px" />
            <Skeleton w="100%" h="56px" />
          </div>
        ) : (
          <>
            <div
              className="rounded-[var(--radius-card)] p-4"
              style={{ background: "var(--tone-card)" }}
            >
              <div className="flex items-center gap-2">
                <Wallet size={16} style={{ color: "var(--brand-dark)" }} />
                <p className="text-13 font-bold">{displayDate(row.reconciliation_date)}</p>
              </div>

              <div className="grid grid-cols-3 gap-2 mt-4">
                <Figure label={t("cashPosition.detailExpected")} value={row.expected_cash} />
                <Figure label={t("cashPosition.detailCounted")} value={row.counted_cash} />
                <Figure
                  label={t("cashPosition.detailVariance")}
                  value={row.variance}
                  tone={row.variance === 0 ? "var(--success)" : "var(--error)"}
                  signed
                />
              </div>

              <div className="mt-4 flex flex-col">
                <Detail label={t("statementDetail.date")} value={displayDate(row.reconciliation_date)} />
                <Detail
                  label={t("cashPosition.recorded")}
                  value={new Date(row.created_at).toLocaleString()}
                />
                {row.reconciled_by_name && (
                  <Detail label={t("statementDetail.party")} value={row.reconciled_by_name} />
                )}
                {row.notes && <Detail label={t("statementDetail.note")} value={row.notes} />}
              </div>
            </div>

            {isOwner && (
              <div className="flex gap-2 mt-3">
                <button
                  type="button"
                  onClick={() =>
                    navigate(`${base}/payments/daily-cash/record?date=${row.reconciliation_date}`)
                  }
                  data-testid="cash-record-edit"
                  className="flex-1 h-11 rounded-full flex items-center justify-center gap-1.5 text-12 font-semibold active:opacity-70"
                  style={{ background: "var(--tone-sunken)", color: "var(--text-primary)" }}
                >
                  <Pencil size={14} /> {t("cashPosition.editCount")}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirming(true)}
                  data-testid="cash-record-delete"
                  className="flex-1 h-11 rounded-full flex items-center justify-center gap-1.5 text-12 font-semibold active:opacity-70"
                  style={{ background: "var(--tone-sunken)", color: "var(--error)" }}
                >
                  <Trash2 size={14} /> {t("common.delete")}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      <ConfirmDialog
        open={confirming}
        title={t("cashPosition.deleteTitle")}
        message={t("cashPosition.deleteMessage", {
          date: row ? displayDate(row.reconciliation_date) : "",
        })}
        confirmLabel={deleting ? t("common.saving") : t("common.delete")}
        onConfirm={() => void remove()}
        onCancel={() => setConfirming(false)}
        destructive
        loading={deleting}
      />
    </div>
  );
}

function Figure({ label, value, tone, signed }: { label: string; value: number; tone?: string; signed?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="text-10 truncate" style={{ color: "var(--text-secondary)" }}>
        {label}
      </p>
      <p
        className="text-13 font-bold tabular-nums mt-0.5 break-words"
        style={tone ? { color: tone } : undefined}
      >
        {signed && value > 0 ? "+" : value < 0 ? "−" : ""}
        {formatCurrency(Math.abs(value))}
      </p>
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div
      className="flex items-start justify-between gap-4 py-2"
      style={{ borderTop: "1px solid var(--divider)" }}
    >
      <span className="text-11 shrink-0" style={{ color: "var(--text-secondary)" }}>
        {label}
      </span>
      <span className="text-12 font-semibold text-end min-w-0 break-words">{value}</span>
    </div>
  );
}
