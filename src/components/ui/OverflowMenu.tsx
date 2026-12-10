import { useState, type ComponentType } from "react";
import { MoreVertical } from "lucide-react";
import Sheet from "@/components/ui/Sheet";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import { tNow } from "@/lib/i18n";
import { useMenuSurface } from "@/components/ui/menuSurface";

/**
 * The three dots on a detail screen's title bar.
 *
 * WHY IT EXISTS. A record's management actions — edit, stock, barcode, delete — were a card at the
 * bottom of the page, which meant the page had to be read to its end before anyone knew what could
 * be done to it, and the reader's own scroll position decided whether the actions were "there".
 * They now live behind the three dots beside the title, which is where a phone user already looks
 * for them, and the page keeps its body for the record itself (owner, 2026-11-17).
 *
 * A BOTTOM SHEET, NOT A DROPDOWN (owner, 2026-11-17). Every other three-dot control in the app —
 * the section screens' `SectionActionsSheet` — opens the same modal sheet from the bottom. A small
 * popover anchored under the title was the one screen pattern that behaved differently: it sat
 * under the thumb's own target, escaped the reachable half of the phone, and dismissed on a tap
 * that felt like it had landed on the row. Rows are `ListRow`s and the surface is `Sheet`, so the
 * height, insets, press state and dismissal (scrim, Escape, Android back) are the app's own.
 *
 * One implementation for every detail screen: product and customer (and whatever comes next)
 * cannot drift into three slightly different menus.
 */
export interface OverflowAction {
  icon: ComponentType<{ size?: number | string; style?: React.CSSProperties }>;
  label: string;
  onClick: () => void;
  /** Rendered in the error colour: deleting or archiving a record. */
  destructive?: boolean;
  disabled?: boolean;
  testId?: string;
}

/** Related actions stay together; the next card starts after a gap. */
export interface OverflowGroup {
  id: string;
  actions: OverflowAction[];
}

export default function OverflowMenu({
  actions,
  groups,
  label,
  title,
  testId,
}: {
  /** A flat list, drawn as one group. `groups` wins when both are passed. */
  actions?: OverflowAction[];
  groups?: OverflowGroup[];
  /** Accessible name for the toggle; falls back to "More". */
  label?: string;
  /**
   * Accessible name of the action list. Kept for assistive technology but never drawn: an action
   * sheet shows actions, not a heading repeating the screen behind it.
   */
  title?: string;
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  // A laptop draws this list as a dropdown; a phone draws it as a sheet. The spacing follows.
  const inMenu = useMenuSurface();
  const visibleGroups = (groups?.length ? groups : [{ id: "actions", actions: actions ?? [] }]).filter(
    (group) => group.actions.length > 0,
  );
  if (visibleGroups.length === 0) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={label ?? tNow("common.more")}
        aria-haspopup="dialog"
        data-testid={testId}
        // 44px of target around an 18px glyph, the same floor as the back arrow.
        className="flex items-center justify-center size-11 rounded-full active:opacity-60 transition-opacity -me-2.5"
        style={{ color: "var(--text-primary)" }}
      >
        <MoreVertical size={18} />
      </button>

      <Sheet
        open={open}
        title={title ?? label ?? tNow("common.more")}
        onClose={() => setOpen(false)}
        closeButton={false}
        hideTitle
        flush
        /* Under the dots on a laptop; at the bottom on a phone. */
        popover
        /* A menu of short action names: 260px reads as one piece with its rows. */
        popoverWidth={260}
      >
        {/* The reference's action sheet: separate rounded groups with space between them, not
            one card wrapped in another. Destructive rows keep the error colour. */}
        <div
          className={inMenu ? "p-3 flex flex-col gap-3.5" : "px-4 pt-2 flex flex-col gap-3"}
          style={inMenu ? undefined : { paddingBottom: "calc(16px + var(--safe-bottom))" }}
          data-testid="overflow-action-groups"
        >
          {visibleGroups.map((group) => (
            <ListCard key={group.id}>
              {group.actions.map((action) => (
                <ListRow
                  key={action.label}
                  testId={action.testId}
                  icon={action.icon as never}
                  title={action.label}
                  danger={action.destructive}
                  disabled={action.disabled}
                  onClick={() => {
                    setOpen(false);
                    action.onClick();
                  }}
                />
              ))}
            </ListCard>
          ))}
        </div>
      </Sheet>
    </>
  );
}
