import { ArrowRight, Plus } from "lucide-react";
import { useT } from "@/lib/i18n";
import { formatCurrency, formatDate } from "@/lib/formatters";
import type { CustomerPayment, Sale } from "@/types";

export type KhataEntry = {
  id: string;
  kind: "payment" | "sale";
  at: string;
  title: string;
  meta: string;
  amount: number;
};

/**
 * The customer's Khata: what he bought and what he paid, newest first.
 *
 * WHY IT IS ITS OWN TAB. The overview answers "where do we stand"; the ledger answers "how did we
 * get here". On the reference board those are two panes of one screen, because a shopkeeper reading
 * a balance almost always wants to see the last two lines that produced it — and a page that mixed
 * them buried the totals under the history.
 */
export function buildKhataEntries(
  sales: Sale[],
  payments: CustomerPayment[],
  t: (key: string) => string,
): KhataEntry[] {
  const entries: KhataEntry[] = [
    ...payments.map((p) => ({
      id: `p-${p.id}`,
      kind: "payment" as const,
      at: p.createdAt,
      title: t("money.paymentReceived"),
      meta: p.method === "cash" ? t("money.cash") : String(p.method),
      amount: p.amount,
    })),
    ...sales.map((s) => ({
      id: `s-${s.id}`,
      kind: "sale" as const,
      at: s.createdAt,
      title: t("money.purchase"),
      meta: s.saleNumber,
      amount: s.totalAmount,
    })),
  ];
  return entries.sort((a, b) => b.at.localeCompare(a.at));
}

export default function PersonKhata({
  entries,
  outstanding,
  canRecord,
  onRecord,
  onViewAll,
  limited,
}: {
  entries: KhataEntry[];
  outstanding: number;
  canRecord?: boolean;
  onRecord?: () => void;
  /** Opens the full purchase history. */
  onViewAll?: () => void;
  /** The overview shows the last few; the Khata pane shows all of them. */
  limited?: boolean;
}) {
  const t = useT();
  const rows = limited ? entries.slice(0, 4) : entries;

  return (
    <div className="flex flex-col gap-3">
      <div className="ds-card p-4">
        <p className="ds-section-label">{t("money.balanceToCollect")}</p>
        <p className="text-28 font-bold mt-1 tabular-nums" style={{ color: "var(--text-primary)" }}>
          {formatCurrency(outstanding)}
        </p>
      </div>

      <div>
        <div className="px-4 flex items-center justify-between mb-2">
          <p className="ds-section">{t("money.transactions")}</p>
          {onViewAll && (
            <button
              type="button"
              onClick={onViewAll}
              className="text-12 font-semibold inline-flex items-center gap-1 ds-pressable"
              style={{ color: "var(--text-secondary)" }}
              data-testid="khata-view-all"
            >
              {t("money.viewAll")}
              <ArrowRight size={13} strokeWidth={2} className="rtl:rotate-180" />
            </button>
          )}
        </div>

        <div className="px-4">
          <div className="ds-card px-0 py-1">
            {rows.length === 0 ? (
              <p className="text-13 px-4 py-4" style={{ color: "var(--text-secondary)" }}>
                {t("money.noTransactions")}
              </p>
            ) : (
              rows.map((row, index) => (
                <div
                  key={row.id}
                  className="flex items-start gap-3 px-4 py-3"
                  style={{ borderTop: index === 0 ? "none" : "1px solid var(--hairline)" }}
                >
                  <span className="relative mt-1.5 shrink-0 flex flex-col items-center">
                    <span
                      className="block size-2 rounded-full"
                      style={{
                        background: row.kind === "payment" ? "var(--brand)" : "var(--text-tertiary)",
                      }}
                    />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-14 font-medium truncate" style={{ color: "var(--text-primary)" }}>
                      {row.title}
                    </p>
                    <p className="text-11 mt-0.5 truncate" style={{ color: "var(--text-secondary)" }}>
                      {formatDate(row.at)} · {row.meta}
                    </p>
                  </div>
                  <span
                    className="shrink-0 text-14 font-semibold tabular-nums"
                    style={{ color: row.kind === "payment" ? "var(--brand-dark)" : "var(--text-primary)" }}
                  >
                    {row.kind === "payment" ? "+" : ""}
                    {formatCurrency(row.amount)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {(canRecord || onViewAll) && (
        <div className="px-4 flex flex-col gap-2">
          {canRecord && onRecord && (
            <button
              type="button"
              onClick={onRecord}
              data-testid="khata-add-payment"
              className="h-12 rounded-full text-14 font-semibold inline-flex items-center justify-center gap-1.5 ds-pressable"
              style={{ background: "var(--brand)", color: "#0a0a0a" }}
            >
              <Plus size={16} strokeWidth={2.5} />
              {t("money.addPayment")}
            </button>
          )}
          {onViewAll && (
            <button
              type="button"
              onClick={onViewAll}
              className="h-11 rounded-full text-13 font-medium ds-pressable"
              style={{
                background: "transparent",
                color: "var(--text-primary)",
                border: "1px solid var(--divider)",
              }}
            >
              {t("money.purchaseHistory")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
