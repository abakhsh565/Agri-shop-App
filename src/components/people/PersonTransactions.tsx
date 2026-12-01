import { ArrowRight } from "lucide-react";
import { useT } from "@/lib/i18n";
import { formatCurrency, formatDate } from "@/lib/formatters";
import type { KhataEntry } from "@/components/people/PersonKhata";

/**
 * The last few movements on this person's Khata, on the overview.
 *
 * WHY HERE. The ledger tab holds the whole book, but the question the owner actually arrives with
 * is "what happened lately?" — and answering it meant switching tabs. Two or three rows, newest
 * first, are enough to answer it and the tab keeps the rest.
 *
 * WHY IT IS FLAT. A page of stacked cards reads as a dashboard; a heading, a link and a short list
 * of rows separated by breathing room reads as a record. The money already has one card on this
 * screen — the balance — and everything else stays on the page's own surface.
 */
export default function PersonTransactions({
  entries,
  onViewAll,
  limit = 3,
}: {
  entries: KhataEntry[];
  /** "View all" — omitted when this already is the full ledger. */
  onViewAll?: () => void;
  limit?: number;
}) {
  const t = useT();
  if (entries.length === 0) return null;
  const rows = entries.slice(0, limit);

  return (
    <section className="px-4 pt-1">
      <div className="flex items-center justify-between gap-3">
        <span className="ds-section-label">{t("money.transactions")}</span>
        {onViewAll && (
          <button
            type="button"
            onClick={onViewAll}
            className="inline-flex items-center gap-1 text-12 font-semibold ds-pressable"
            style={{ color: "var(--text-secondary)" }}
            data-testid="transactions-view-all"
          >
            {t("money.viewAll")}
            <ArrowRight size={13} strokeWidth={2} className="rtl:rotate-180" />
          </button>
        )}
      </div>

      <div className="flex flex-col mt-3">
        {rows.map((entry, index) => {
          const isPayment = entry.kind === "payment";
          return (
            <div key={entry.id} className="flex items-start gap-3">
              {/* The rail: one dot per movement, a hairline through the ones between, so the rows
                  read as one sequence rather than three unrelated lines. */}
              <div className="flex flex-col items-center self-stretch pt-1.5">
                <span
                  className="size-[7px] rounded-full shrink-0"
                  style={{ background: isPayment ? "var(--brand-dark)" : "var(--text-tertiary)" }}
                />
                {index < rows.length - 1 && (
                  <span
                    className="w-px flex-1 my-1"
                    style={{ background: "var(--divider)" }}
                  />
                )}
              </div>

              <div className="flex-1 min-w-0 pb-4">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="text-14 font-semibold truncate" style={{ color: "var(--text-primary)" }}>
                    {entry.title}
                  </p>
                  <p
                    className="text-14 font-bold tabular-nums shrink-0"
                    style={{ color: isPayment ? "var(--brand-dark)" : "var(--text-primary)" }}
                  >
                    {isPayment ? "+" : ""}
                    {formatCurrency(entry.amount)}
                  </p>
                </div>
                <p className="text-11 mt-0.5 truncate" style={{ color: "var(--text-tertiary)" }}>
                  {formatDate(entry.at)} · {entry.meta}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
