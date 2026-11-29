import { Download, Printer, Share2 } from "lucide-react";
import Sheet from "@/components/ui/Sheet";
import { useT } from "@/lib/i18n";
import { useUIStore } from "@/stores/uiStore";
import { formatCurrency } from "@/lib/formatters";
import { exportText } from "@/lib/exportData";
import { downloadTextFile, escapeHtml, printHtml } from "@/lib/fileActions";
import type { MoneyMovement } from "@/lib/financeMoney";

/**
 * One movement in the statement, opened.
 *
 * EVERY ROW OPENS — not only the recorded ones. The statement is one list of money from several
 * books, and a reader who taps a sale or a payment deserves the same facts and the same three
 * actions a recorded row gets. Editing stays where it belongs (the pencil opens the recorded entry
 * from the list itself), so this sheet never pretends a sale can be corrected here.
 *
 * SHARE, DOWNLOAD AND PRINT all describe this one movement. Download is a real file; print is the
 * device's print path through a hidden iframe; share is the app's one platform-sheet helper. The
 * text is identical in all three, so a printed receipt and a shared message cannot disagree.
 */
export default function StatementMovementSheet({
  open,
  row,
  sourceLabel,
  referenceLabel,
  methodLabel,
  onEdit,
  onClose,
}: {
  open: boolean;
  row: MoneyMovement | null;
  sourceLabel: (source: MoneyMovement["source"]) => string;
  referenceLabel: (row: MoneyMovement) => string;
  methodLabel: (method: string | null) => string;
  /** Present for a row this app recorded; the correction lives in its own sheet. */
  onEdit?: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const { addToast } = useUIStore();

  if (!row) {
    return (
      <Sheet open={open} title={t("statementDetail.title")} onClose={onClose}>
        <div className="h-24" />
      </Sheet>
    );
  }

  // Held in a local so the guard above narrows for the closures below: TypeScript does not carry
  // a prop's narrowing into a hoisted function.
  const movement = row;
  const incoming = movement.direction === "in";
  const signed = `${incoming ? "+" : "−"}${formatCurrency(movement.amount)}`;
  const fields = [
    { label: t("statementDetail.date"), value: row.occurredOn },
    { label: t("statementDetail.source"), value: sourceLabel(row.source) },
    { label: t("statementDetail.party"), value: row.party || "—" },
    { label: t("statementDetail.reference"), value: referenceLabel(row) || "—" },
    { label: t("statementDetail.method"), value: methodLabel(row.method) || "—" },
    { label: t("statementDetail.note"), value: row.note || "—" },
    { label: t("statementDetail.direction"), value: incoming ? t("money.in") : t("money.out") },
    {
      label: t("statementDetail.status"),
      value: row.source.startsWith("finance_") ? t("statementDetail.recorded") : t("statementDetail.readOnly"),
    },
  ];

  const lines = [
    `${t("statementDetail.title")} · ${sourceLabel(row.source)}`,
    ...fields.map((field) => `${field.label}: ${field.value}`),
    `${t("statementDetail.amount")}: ${signed}`,
  ];
  const plain = lines.join("\n");

  async function share() {
    try {
      const outcome = await exportText(plain, t("statementDetail.title"));
      addToast(outcome === "shared" ? t("statementDetail.shared") : t("statementDetail.downloaded"), "success");
    } catch {
      addToast(t("statementDetail.actionFailed"), "error");
    }
  }

  function download() {
    downloadTextFile(`movement-${movement.occurredOn}.txt`, plain);
    addToast(t("statementDetail.downloaded"), "success");
  }

  function print() {
    const html = `<!doctype html><html><head><meta charset="utf-8" />
      <title>${escapeHtml(t("statementDetail.title"))}</title>
      <style>
        body{font-family:system-ui,-apple-system,sans-serif;padding:24px;color:#111}
        h1{font-size:18px;margin:0 0 4px}
        p.sub{margin:0 0 18px;color:#666;font-size:12px}
        table{width:100%;border-collapse:collapse;font-size:13px}
        td{padding:8px 0;border-bottom:1px solid #eee;vertical-align:top}
        td.k{color:#666;width:40%}
        tr.total td{font-weight:700;font-size:16px;border-bottom:none;padding-top:14px}
      </style></head><body>
      <h1>${escapeHtml(t("statementDetail.title"))}</h1>
      <p class="sub">${escapeHtml(sourceLabel(movement.source))} · ${escapeHtml(movement.occurredOn)}</p>
      <table>
        ${fields
          .map((field) => `<tr><td class="k">${escapeHtml(field.label)}</td><td>${escapeHtml(field.value)}</td></tr>`)
          .join("")}
        <tr class="total"><td class="k">${escapeHtml(t("statementDetail.amount"))}</td><td>${escapeHtml(signed)}</td></tr>
      </table>
      </body></html>`;
    if (!printHtml(html)) {
      addToast(t("statementDetail.printFailed"), "error");
      return;
    }
  }

  return (
    <Sheet open={open} title={t("statementDetail.title")} onClose={onClose}>
      <div className="px-4 pt-1" data-testid="statement-movement-sheet">
        <div
          className="rounded-[var(--radius-card)] p-4"
          style={{ background: "var(--tone-card)" }}
        >
          <p className="text-11" style={{ color: "var(--text-secondary)" }}>
            {sourceLabel(row.source)}
          </p>
          <p
            className="text-22 font-bold tabular-nums mt-1 break-words"
            style={{ color: incoming ? "var(--brand-dark)" : "var(--text-primary)" }}
            data-testid="statement-movement-amount"
          >
            {signed}
          </p>
          <div className="flex flex-col mt-2">
            {fields.map((field) => (
              <div
                key={field.label}
                className="flex items-start justify-between gap-4 py-2"
                style={{ borderTop: "1px solid var(--divider)" }}
              >
                <span className="text-11 shrink-0" style={{ color: "var(--text-secondary)" }}>
                  {field.label}
                </span>
                <span className="text-12 font-semibold text-end min-w-0 break-words">{field.value}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 mt-3 pb-2">
          <Action icon={<Share2 size={16} />} label={t("statementDetail.share")} onClick={() => void share()} testId="statement-share" />
          <Action icon={<Download size={16} />} label={t("statementDetail.download")} onClick={download} testId="statement-download" />
          <Action icon={<Printer size={16} />} label={t("statementDetail.print")} onClick={print} testId="statement-print" />
        </div>

        {onEdit && (
          <button
            type="button"
            onClick={onEdit}
            data-testid="statement-edit"
            className="w-full h-11 mb-2 rounded-full text-12 font-semibold active:opacity-70"
            style={{ background: "var(--brand-light)", color: "var(--brand-dark)" }}
          >
            {t("common.edit")}
          </button>
        )}
      </div>
    </Sheet>
  );
}

function Action({
  icon,
  label,
  onClick,
  testId,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  testId: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      className="h-11 rounded-full flex items-center justify-center gap-1.5 text-12 font-semibold active:opacity-70"
      style={{ background: "var(--tone-sunken)", color: "var(--text-primary)" }}
    >
      {icon}
      {label}
    </button>
  );
}
