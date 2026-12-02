import { useT } from "@/lib/i18n";
import { formatCurrency } from "@/lib/formatters";

/**
 * What this person owes, as one block with a deliberate order: the state, the number, the three
 * totals that explain it, then the one action that changes it.
 *
 * WHY THE NUMBER IS ALONE ON ITS LINE. On the owner's reference board the headline figure is set
 * large and unadorned, and everything that qualifies it sits above or below — a caption in the
 * same row competes with it and the eye reads the words first. Here "outstanding" is a micro label
 * above, the figure is the only thing on its line, and the balance's own description is gone
 * because the label already said it.
 *
 * WHY THE TOTALS ARE A BAR. Purchases, paid and outstanding are one subtraction, so they are one
 * row of three equal columns, each with its label above and its figure below. Outstanding repeats
 * the headline in the risk colour: it is the same number, and seeing it inside the arithmetic is
 * what makes the arithmetic legible.
 */
export default function PersonMoneyCard({
  outstanding,
  statusLabel,
  statusColor,
  statusBg,
  purchases,
  received,
  canRecord,
  onRecord,
  testId = "person-money-card",
}: {
  outstanding: number;
  statusLabel: string;
  statusColor: string;
  statusBg: string;
  purchases: number;
  received: number;
  canRecord: boolean;
  onRecord: () => void;
  testId?: string;
}) {
  const t = useT();

  return (
    <div className="ds-card p-4" data-testid={testId}>
      <div className="flex items-start justify-between gap-3">
        <p className="ds-section-label">{t("money.outstandingBalance")}</p>
        <span
          className="shrink-0 text-10 font-semibold px-2.5 py-1 rounded-full"
          style={{ background: statusBg, color: statusColor }}
        >
          {statusLabel}
        </span>
      </div>

      <p
        className="mt-2 text-32 font-bold tabular-nums tracking-[-0.02em] leading-none"
        style={{ color: "var(--text-primary)" }}
      >
        {formatCurrency(outstanding)}
      </p>

      {/* Purchases and paid only. Outstanding is the number above: repeating it inside the
          arithmetic said the same thing twice and made the row look like three equals. */}
      <div className="grid grid-cols-2 gap-2 mt-4">
        {[
          { key: "purchases", label: t("money.totalPurchases"), value: purchases, tone: "var(--text-primary)" },
          { key: "paid", label: t("money.totalReceived"), value: received, tone: "var(--text-primary)" },
        ].map((tile) => (
          <div
            key={tile.key}
            className="min-w-0"
          >
            <p className="text-10 font-semibold uppercase tracking-[0.06em] truncate" style={{ color: "var(--text-tertiary)" }}>
              {tile.label}
            </p>
            <p className="text-14 font-bold mt-1 tabular-nums truncate" style={{ color: tile.tone }}>
              {formatCurrency(tile.value)}
            </p>
          </div>
        ))}
      </div>

      {/* The action is a line of text, not a green slab: on this screen the balance is the only
          thing that should shout, and green belongs to small accents. */}
      {canRecord && (
        <button
          type="button"
          onClick={onRecord}
          data-testid="money-record-payment"
          className="mt-4 w-full h-11 rounded-full text-13 font-semibold ds-pressable"
          // Filled in the page's own ink, not the brand: one solid control that reads as the
          // action, while green stays a text accent elsewhere.
          style={{ background: "var(--text-primary)", color: "var(--background)" }}
        >
          + {t("money.recordPayment")}
        </button>
      )}
    </div>
  );
}
