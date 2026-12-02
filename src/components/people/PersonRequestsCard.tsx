import type { LucideIcon } from "lucide-react";
import { useT } from "@/lib/i18n";

export interface RequestItem {
  id: string;
  icon: LucideIcon;
  label: string;
  text: string;
  meta: string;
  /** Open requests are the ones the shop still owes an answer. */
  open: boolean;
}

/**
 * What the farmer app asked the shop for, in the shop's own record of the person.
 *
 * WHY ONE CARD PER REQUEST. A request is a decision, not a row of data: it needs its own title, the
 * state it is in, and a single action that answers it. Stacking them inside one list made three
 * decisions look like one list of facts.
 *
 * WHY THE ACTION IS OUTLINED. Reviewing a request is not the page's primary act — the money is — so
 * it borrows the page's own surface and pairs an outline with the same neutral weight as every other
 * secondary control. Green stays for the few places that are genuinely the next step.
 */
export default function PersonRequestsCard({
  items,
  onOpen,
}: {
  items: RequestItem[];
  onOpen: (item: RequestItem) => void;
}) {
  const t = useT();
  const pending = items.filter((item) => item.open).length;

  return (
    <section className="px-4 flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-15 font-bold" style={{ color: "var(--text-primary)" }}>
          {t("requests.fromFarmerApp")}
        </p>
        {pending > 0 && (
          <span className="text-11 shrink-0" style={{ color: "var(--text-secondary)" }} data-testid="requests-pending">
            {t("requests.pending", { count: String(pending) })}
          </span>
        )}
      </div>

      {items.length === 0 ? (
        <p className="text-13" style={{ color: "var(--text-secondary)" }}>
          {t("messages.requestsEmpty")}
        </p>
      ) : (
        items.map((item) => (
          <div key={item.id} className="ds-card p-4 flex flex-col gap-2.5">
            <div className="flex items-start justify-between gap-3">
              <p className="text-14 font-bold min-w-0 truncate" style={{ color: "var(--text-primary)" }}>
                {item.label}
                {item.text ? ` · ${item.text}` : ""}
              </p>
              <item.icon size={16} strokeWidth={1.6} className="shrink-0 mt-0.5" style={{ color: "var(--text-tertiary)" }} />
            </div>
            <p className="text-11" style={{ color: "var(--text-tertiary)" }}>
              {item.meta}
            </p>
            <button
              type="button"
              onClick={() => onOpen(item)}
              data-testid={`request-review-${item.id}`}
              className="mt-1 h-9 rounded-full text-12 font-semibold ds-pressable"
              style={{ background: "transparent", color: "var(--text-primary)", border: "1px solid var(--divider)" }}
            >
              {t("requests.review")}
            </button>
          </div>
        ))
      )}
    </section>
  );
}
