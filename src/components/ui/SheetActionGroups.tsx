import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import type { SectionAction } from "@/components/ui/SectionActionsSheet";

export interface SheetActionGroup {
  id: string;
  title: string;
  actions: SectionAction[];
}

/**
 * The reference's grouped Actions sheet, as one component.
 *
 * WHY GROUPING. A sheet that lists six actions in one flat run makes the reader scan all six to find
 * the one they already knew they wanted. The reference board separates them into named groups with
 * a heading above each card, so "the things this screen does" and "the data actions" are different
 * places in the same sheet. This is that grammar in our own primitives: a tertiary caps heading,
 * then one `ListCard` of `ListRow`s per group.
 *
 * A group with no actions is not drawn: a heading over nothing is a promise the sheet does not keep.
 */
export default function SheetActionGroups({ groups }: { groups: SheetActionGroup[] }) {
  const visible = groups.filter((group) => group.actions.length > 0);
  return (
    <div className="px-4 pt-1 flex flex-col gap-4" data-testid="sheet-action-groups">
      {visible.map((group) => (
        <div key={group.id}>
          <p
            className="text-10 font-semibold uppercase tracking-wide px-1 pb-1.5"
            style={{ color: "var(--text-tertiary)" }}
          >
            {group.title}
          </p>
          <ListCard>
            {group.actions.map((action) => (
              <ListRow
                key={action.id}
                testId={`section-action-${action.id}`}
                icon={action.icon}
                title={action.title}
                description={action.description}
                onClick={action.onClick}
              />
            ))}
          </ListCard>
        </div>
      ))}
    </div>
  );
}
