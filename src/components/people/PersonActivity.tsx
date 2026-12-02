import type { LucideIcon } from "lucide-react";
import { useT } from "@/lib/i18n";

export interface ActivityItem {
  id: string;
  icon: LucideIcon;
  title: string;
  meta: string;
  /** Who did it: the farmer who asked, or the officer a visit was given to. */
  actor?: string;
  amount?: string;
  /** A payment is money in (brand); a purchase is money out (neutral). */
  tone?: "credit" | "debit";
}

/**
 * The story of this person, as one chain.
 *
 * WHY ONE CHAIN. A purchase and a payment are two movements in one relationship, so they share one
 * rail: a marker per event and a hairline that joins the ones between, newest first. Reading them
 * as separate blocks made the owner compare two lists to answer "what happened".
 *
 * WHY THE AMOUNT SITS IN THE TITLE. "Payment received · Rs. 500" is one sentence; splitting the
 * figure into a right-hand column made the eye travel for a number that belongs to the words.
 */
export default function PersonActivity({
  items,
  title,
  subtitle,
}: {
  items: ActivityItem[];
  title?: string;
  subtitle?: string;
}) {
  const t = useT();

  return (
    <section className="flex flex-col">
      <div className="px-4">
        <p className="text-15 font-bold" style={{ color: "var(--text-primary)" }}>
          {title ?? t("timeline.title")}
        </p>
        <p className="text-12 mt-0.5" style={{ color: "var(--text-secondary)" }}>
          {subtitle ?? t("activity.subtitle")}
        </p>
      </div>

      <div className="px-4 mt-4">
        {items.length === 0 ? (
          <p className="text-13 py-4" style={{ color: "var(--text-secondary)" }}>
            {t("activity.empty")}
          </p>
        ) : (
          <div className="flex flex-col">
            {items.map((item, index) => (
              <div key={item.id} className="flex items-start gap-3">
                <div className="flex flex-col items-center self-stretch pt-1.5">
                  <span
                    className="size-[9px] rounded-full shrink-0"
                    style={{
                      border: `1.5px solid ${item.tone === "credit" ? "var(--brand-dark)" : "var(--text-tertiary)"}`,
                    }}
                  />
                  {index < items.length - 1 && (
                    <span className="w-px flex-1 my-1" style={{ background: "var(--divider)" }} />
                  )}
                </div>

                <div className="flex-1 min-w-0 pb-4">
                  <p className="text-14 font-bold truncate" style={{ color: "var(--text-primary)" }}>
                    {item.amount ? `${item.title} · ${item.amount}` : item.title}
                  </p>
                  <p className="text-11 mt-1 truncate" style={{ color: "var(--text-tertiary)" }}>
                    {item.meta}
                  </p>
                  {item.actor && (
                    <p className="text-11 mt-0.5 truncate" style={{ color: "var(--text-secondary)" }}>
                      {t("activity.byPerson", { name: item.actor })}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
