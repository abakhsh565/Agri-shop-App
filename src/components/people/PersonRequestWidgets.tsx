import { useState } from "react";
import { CalendarClock, Package, Pencil, Trash2 } from "lucide-react";
import Sheet from "@/components/ui/Sheet";
import Input from "@/components/ui/Input";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import Button from "@/components/ui/Button";
import { useT } from "@/lib/i18n";
import { formatCurrency, formatDate } from "@/lib/formatters";
import { useUIStore } from "@/stores/uiStore";
import {
  useFarmerMessagesStore,
  type CreditRequest,
  type VisitRequest,
} from "@/stores/farmerMessagesStore";

type Kind = "credit" | "visit";
type Target = { kind: Kind; id: string };

/**
 * The individual product and visit requests, on the customer's own record.
 *
 * WHY NOT ONLY THE COUNT. The aggregate card answers "is something waiting?" but not "what did he
 * ask for?". A request is a thing with a product, an amount, a purpose and a state, so it gets its
 * own widget here and can be corrected or withdrawn while the shop has not acted on it yet.
 *
 * The edit/delete rights are not driver-side only: the RPC re-checks the request's status, so a
 * screen left open on an old state cannot change a request after the shop has answered it.
 */
export default function PersonRequestWidgets({
  requests,
  visits,
  farmerId,
  onChanged,
}: {
  requests: CreditRequest[];
  visits: VisitRequest[];
  farmerId: string;
  onChanged?: () => void;
}) {
  const t = useT();
  const addToast = useUIStore((s) => s.addToast);
  const loadThread = useFarmerMessagesStore((s) => s.loadThread);
  const updateRequest = useFarmerMessagesStore((s) => s.updateRequest);
  const deleteRequest = useFarmerMessagesStore((s) => s.deleteRequest);

  const [editing, setEditing] = useState<Target | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Target | null>(null);
  const [busy, setBusy] = useState(false);

  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [purpose, setPurpose] = useState("");

  function openEdit(target: Target) {
    const creditRow = target.kind === "credit" ? requests.find((row) => row.id === target.id) : null;
    const visitRow = target.kind === "visit" ? visits.find((row) => row.id === target.id) : null;
    setAmount(creditRow?.requested_amount != null ? String(creditRow.requested_amount) : "");
    setNote(creditRow?.requested_note ?? visitRow?.owner_note ?? "");
    setPurpose(visitRow?.purpose ?? "");
    setEditing(target);
  }

  async function reload() {
    await loadThread(farmerId, { markRead: false });
    onChanged?.();
  }

  async function save() {
    if (!editing || busy) return;
    setBusy(true);
    try {
      await updateRequest(editing.kind, editing.id, {
        amount: editing.kind === "credit" && amount.trim() ? Number(amount) : null,
        note: note.trim() || null,
        purpose: editing.kind === "visit" ? purpose.trim() || null : null,
      });
      setEditing(null);
      await reload();
      addToast(t("requests.updated"), "success");
    } catch {
      addToast(t("requests.actionFailed"), "error");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!deleteTarget || busy) return;
    setBusy(true);
    try {
      await deleteRequest(deleteTarget.kind, deleteTarget.id);
      setDeleteTarget(null);
      await reload();
      addToast(t("requests.deleted"), "success");
    } catch {
      addToast(t("requests.actionFailed"), "error");
    } finally {
      setBusy(false);
    }
  }

  const rows: Array<
    | { kind: "credit"; id: string; at: string; row: CreditRequest }
    | { kind: "visit"; id: string; at: string; row: VisitRequest }
  > = [
    ...requests.map((row) => ({ kind: "credit" as const, id: row.id, at: row.created_at, row })),
    ...visits.map((row) => ({ kind: "visit" as const, id: row.id, at: row.created_at, row })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  return (
    <section className="flex flex-col gap-3" data-testid="person-request-widgets">
      <div>
        <p className="text-15 font-bold" style={{ color: "var(--text-primary)" }}>
          {t("requests.widgetsTitle")}
        </p>
      </div>

      {rows.length === 0 ? (
        <p className="text-13 py-2" style={{ color: "var(--text-secondary)" }}>
          {t("requests.widgetsEmpty")}
        </p>
      ) : (
        rows.map(({ kind, id, at, row }) => {
          const status = row.status;
          const editable = kind === "credit" ? status === "submitted" : status === "requested";
          const creditRow = kind === "credit" ? (row as CreditRequest) : null;
          const visitRow = kind === "visit" ? (row as VisitRequest) : null;
          const lines = creditRow?.request_lines ?? [];
          return (
            <article key={`${kind}-${id}`} className="ds-card p-4 flex flex-col gap-2.5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  {kind === "credit" ? (
                    <Package size={16} strokeWidth={1.6} style={{ color: "var(--text-tertiary)" }} />
                  ) : (
                    <CalendarClock size={16} strokeWidth={1.6} style={{ color: "var(--text-tertiary)" }} />
                  )}
                  <p className="text-14 font-bold truncate" style={{ color: "var(--text-primary)" }}>
                    {kind === "credit" ? t("messages.creditRequest") : t("messages.visitRequest")}
                  </p>
                </div>
                <span
                  className="shrink-0 text-10 font-semibold px-2.5 py-1 rounded-full"
                  style={{ background: "var(--tone-sunken)", color: "var(--text-secondary)" }}
                >
                  {t(`requests.status.${status}`)}
                </span>
              </div>

              {creditRow && (
                <>
                  {lines.length > 0 && (
                    <p className="text-13 leading-relaxed" style={{ color: "var(--text-primary)" }}>
                      {lines
                        .map((line) =>
                          [line.name, line.qty ? `${line.qty} ${line.unit ?? ""}`.trim() : null]
                            .filter(Boolean)
                            .join(" · "),
                        )
                        .filter(Boolean)
                        .join(", ")}
                    </p>
                  )}
                  {creditRow.requested_amount != null && (
                    <p className="text-15 font-bold tabular-nums" style={{ color: "var(--text-primary)" }}>
                      {formatCurrency(creditRow.requested_amount)}
                    </p>
                  )}
                  {creditRow.requested_note && (
                    <p className="text-12 leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                      {creditRow.requested_note}
                    </p>
                  )}
                  {(creditRow.payment_type || creditRow.pay_now != null) && (
                    <p className="text-11" style={{ color: "var(--text-tertiary)" }}>
                      {creditRow.payment_type === "full" ? t("messages.fullPayment") : t("messages.creditPayment")}
                      {creditRow.pay_now != null ? ` · ${formatCurrency(creditRow.pay_now)} ${t("messages.paidNow")}` : ""}
                    </p>
                  )}
                </>
              )}

              {visitRow && (
                <>
                  <p className="text-13 font-semibold" style={{ color: "var(--text-primary)" }}>
                    {visitRow.purpose}
                  </p>
                  {visitRow.preferred_window && (
                    <p className="text-12" style={{ color: "var(--text-secondary)" }}>
                      {visitRow.preferred_window}
                    </p>
                  )}
                  {visitRow.scheduled_for && (
                    <p className="text-12" style={{ color: "var(--text-secondary)" }}>
                      {formatDate(visitRow.scheduled_for)}
                      {visitRow.assigned_name ? ` · ${visitRow.assigned_name}` : ""}
                    </p>
                  )}
                </>
              )}

              <p className="text-11" style={{ color: "var(--text-tertiary)" }}>
                {formatDate(at)}
              </p>

              {editable && (
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => openEdit({ kind, id })}
                    className="flex-1 h-9 rounded-full text-12 font-semibold flex items-center justify-center gap-1.5 ds-pressable"
                    style={{ background: "var(--surface-2)", color: "var(--text-primary)" }}
                    data-testid={`request-edit-${id}`}
                  >
                    <Pencil size={13} /> {t("requests.edit")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget({ kind, id })}
                    className="h-9 px-3 rounded-full text-12 font-semibold flex items-center gap-1.5 ds-pressable"
                    style={{ background: "transparent", color: "var(--error)", border: "1px solid var(--error)" }}
                    data-testid={`request-delete-${id}`}
                  >
                    <Trash2 size={13} /> {t("requests.delete")}
                  </button>
                </div>
              )}
            </article>
          );
        })
      )}

      <Sheet
        open={editing !== null}
        title={editing?.kind === "visit" ? t("requests.editVisitTitle") : t("requests.editCreditTitle")}
        onClose={() => setEditing(null)}
      >
        <div className="px-5 pb-6 flex flex-col gap-3.5">
          {editing?.kind === "credit" ? (
            <>
              <Input
                label={t("requests.amount")}
                type="number"
                inputMode="decimal"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                data-testid="request-edit-amount"
              />
              <Input
                label={t("requests.note")}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                data-testid="request-edit-note"
              />
            </>
          ) : (
            <>
              <Input
                label={t("requests.purpose")}
                value={purpose}
                onChange={(event) => setPurpose(event.target.value)}
                data-testid="request-edit-purpose"
              />
              <Input
                label={t("requests.note")}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                data-testid="request-edit-note"
              />
            </>
          )}
          <Button fullWidth loading={busy} onClick={() => void save()} testId="request-edit-save">
            {t("requests.saveChanges")}
          </Button>
        </div>
      </Sheet>

      <ConfirmDialog
        open={deleteTarget !== null}
        title={t("requests.deleteTitle")}
        message={t("requests.deleteBody")}
        confirmLabel={t("requests.delete")}
        cancelLabel={t("common.cancel")}
        onConfirm={() => void remove()}
        onCancel={() => setDeleteTarget(null)}
        destructive
        loading={busy}
      />
    </section>
  );
}
