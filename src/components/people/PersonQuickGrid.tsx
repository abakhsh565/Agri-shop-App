import type { LucideIcon } from "lucide-react";

export interface PersonQuickAction {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  testId: string;
  /** The one action that changes the record (money), on the brand plate. */
  emphasis?: boolean;
}

/**
 * The person's actions, as one toolbar: equal columns in a single card, divided by hairlines.
 *
 * WHY NOT ONE CARD PER ACTION. Four separate tiles at phone width read as four destinations of
 * equal importance and push everything else below the fold — on a page whose job is "who is this
 * and what is open with him", the actions are a strip, not the content. One row of glyph + label
 * keeps them one glance away and one line tall, and the same row appears on both records, because
 * calling and messaging a person does not depend on which table he is stored in.
 */
export default function PersonQuickGrid({ actions }: { actions: PersonQuickAction[] }) {
  if (actions.length === 0) return null;
  return (
    <div className="flex items-stretch gap-1">
      {actions.map((action, index) => (
        <button
          key={action.testId}
          type="button"
          onClick={action.onClick}
          data-testid={action.testId}
          className="flex-1 min-w-0 flex flex-col items-center gap-2 py-1 rounded-[var(--radius-tile)] ds-pressable"
        >
          {/* 64px is the owner's floor for the four person actions: a thumb-width target that
              reads as the toolbar it is, not as four links under the hero. */}
          <span
            className="flex size-16 items-center justify-center rounded-[18px]"
            style={
              action.emphasis
                ? { background: "var(--brand-tint)", color: "var(--brand-dark)" }
                : { background: "var(--surface-2)", color: "var(--text-primary)" }
            }
          >
            <action.icon size={24} strokeWidth={1.6} />
          </span>
          <span
            className="text-10 font-medium text-center px-1 leading-tight"
            style={{ color: "var(--text-secondary)" }}
          >
            {action.label}
          </span>
        </button>
      ))}
    </div>
  );
}
