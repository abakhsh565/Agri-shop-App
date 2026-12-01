import Photo from "@/components/ui/Photo";

export interface PersonBadge {
  label: string;
  bg: string;
  fg: string;
  /** The status dot, when the badge is about a state rather than a feature. */
  dot?: string;
}

/**
 * The top card of the one profile screen: who this is, how to reach him, and where his other
 * record lives.
 *
 * WHY ONE COMPONENT FOR BOTH RECORDS. A customer and a farmer are two records of one person, and
 * the owner asked for ONE profile screen — not a customer page and a farmer page that happen to
 * look alike. So both routes render this exact card: same avatar, same one line of facts, same
 * pill, same chevron. Only the values differ.
 *
 * WHY THE CHEVRON. As on the reference board, the leading card is also the door: on the farmer
 * side it opens his customer record, and on the customer side his conversation. The card says
 * "here is the person and the way through to the other half" without spending a second section.
 */
export default function PersonHero({
  name,
  phone,
  secondary,
  tags,
  imageUrl,
  accent = "#ec1e79",
  badge,
  note,
  onOpen,
  openLabel,
  testId,
}: {
  name: string;
  phone: string;
  /** The place this person belongs to: a customer's address, a farmer's village. */
  secondary?: string | null;
  /** What he grows, when the record knows it. */
  tags?: string[];
  imageUrl?: string | null;
  /** The initials tile's colour, so the two records keep their own identity in one shape. */
  accent?: string;
  badge?: PersonBadge;
  /** One quiet line under the badge (e.g. "Farmer since …"). */
  note?: string;
  onOpen?: () => void;
  openLabel?: string;
  testId?: string;
}) {
  const facts = [phone, secondary, ...(tags ?? [])].filter(Boolean).join(" \u00b7 ");

  const body = (
    <>
      <div className="shrink-0">
        <Photo
          src={imageUrl ?? null}
          alt={name}
          className="size-[64px] rounded-full object-cover"
          fallback={
            <div
              className="size-[64px] rounded-full flex items-center justify-center text-22 font-bold"
              style={{ background: accent, color: "#fff" }}
            >
              {name.charAt(0).toUpperCase()}
            </div>
          }
        />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-20 font-bold truncate tracking-[-0.01em]" style={{ color: "var(--text-primary)" }}>
          {name}
        </p>
        {facts && (
          <p className="text-13 mt-1 truncate" style={{ color: "var(--text-secondary)" }}>
            {facts}
          </p>
        )}
        {badge && (
          <div
            className="inline-flex items-center gap-1.5 mt-2 px-2.5 py-1 rounded-full"
            style={{ background: badge.bg }}
          >
            {badge.dot && <div className="size-1.5 rounded-full" style={{ background: badge.dot }} />}
            <span className="text-10 font-semibold" style={{ color: badge.fg }}>
              {badge.label}
            </span>
          </div>
        )}
        {note && (
          <p className="text-11 mt-2 leading-relaxed" style={{ color: "var(--text-tertiary)" }}>
            {note}
          </p>
        )}
      </div>
    </>
  );

  if (!onOpen) {
    return (
      <div
        className="ds-card flex items-center gap-4 p-4"
        data-testid={testId}
      >
        {body}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={openLabel ?? name}
      data-testid={testId}
      className="ds-card flex items-center gap-4 p-4 w-full text-start ds-pressable"
    >
      {body}
    </button>
  );
}
