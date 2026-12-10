import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import { useMenuSurface } from "@/components/ui/menuSurface";
import type { SectionAction } from "@/components/ui/SectionActionsSheet";

export interface SheetActionGroup {
  id: string;
  /** Kept for the caller's own naming and for logs; the reference draws no heading over a card. */
  title: string;
  actions: SectionAction[];
}

/**
 * The reference's Actions sheet, as one component.
 *
 * THE SHAPE (owner's reference, 2026-11-29). Every action sheet in the app is the same picture:
 * a column of rounded cards, each card a run of rows — glyph, label, hairline between them — and
 * the cards held apart by tone and space alone. There is no caption over a card: the card IS the
 * group, and a heading restating it would be a second, redundant label in a menu.
 *
 * Grouping still matters for behaviour: a screen that passes several groups gets several cards,
 * separated so the reader sees where one kind of action ends and the next begins.
 *
 * A group with no actions is not drawn: an empty card is a promise the sheet does not keep.
 */
export default function SheetActionGroups({
  groups,
  showTitles = false,
}: {
  groups: SheetActionGroup[];
  /**
   * Draw each group's name above its card. Off by default because the reference action sheet
   * groups by tone and space alone; a screen with distinct kinds of action can opt in.
   */
  showTitles?: boolean;
}) {
  const visible = groups.filter((group) => group.actions.length > 0);
  // In a laptop menu the groups are one flat list: no cards to hold apart, so no gap between them.
  const inMenu = useMenuSurface();
  return (
    <div
      /* Equal air on every side: the cards start 16px from the top and the sides, and the last
         card ends 16px above the safe area, so the sheet reads balanced instead of top-tight. */
      className={inMenu ? "p-3 flex flex-col gap-3.5" : "px-4 pt-4 flex flex-col gap-3"}
      style={inMenu ? undefined : { paddingBottom: "calc(16px + var(--safe-bottom))" }}
      data-testid="sheet-action-groups"
    >
      {visible.map((group) => (
        <div key={group.id} className={inMenu ? "flex flex-col" : "flex flex-col gap-2"}>
          {showTitles && group.title && <p className="ds-section px-1">{group.title}</p>}
          <ListCard>
            {group.actions.map((action) => (
              <ListRow
                key={action.id}
                testId={`section-action-${action.id}`}
                icon={action.icon}
                title={action.title}
                description={action.description}
                danger={action.danger}
                disabled={action.disabled}
                onClick={action.onClick}
              />
            ))}
          </ListCard>
        </div>
      ))}
    </div>
  );
}
