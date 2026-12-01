import { MoreHorizontal, type LucideIcon } from "lucide-react";
import Sheet from "@/components/ui/Sheet";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import SheetActionGroups, { type SheetActionGroup } from "@/components/ui/SheetActionGroups";

export type { SheetActionGroup };

export interface SectionAction {
  id: string;
  icon: LucideIcon;
  title: string;
  description?: string;
  /** The one destructive action in a sheet: the label and its glyph go red. */
  danger?: boolean;
  onClick: () => void;
}

interface SectionActionsSheetProps {
  open: boolean;
  onClose: () => void;
  /** Sheet title — the screen's own name, so the sheet always says where it came from. */
  title: string;
  /** A flat list. Screens with more than three actions should pass `groups` instead. */
  actions?: SectionAction[];
  /**
   * The same actions, separated into named groups (the reference board's grammar). When present it
   * wins over `actions`, so a screen can migrate one sheet at a time without a second component.
   */
  groups?: SheetActionGroup[];
}

/**
 * The overflow, as one sheet, for every section screen.
 *
 * ONE COMPONENT because the same three things are asked of it everywhere — take the data out,
 * send a summary, and the one or two actions this screen owns — and because a menu that repeats
 * what is already visible on the screen is a menu nobody reads. Rows are `ListRow`s, so the sheet
 * has the same height, insets and icons as Settings, the customer hub and the sales overflow.
 */
export default function SectionActionsSheet({ open, onClose, title, actions, groups }: SectionActionsSheetProps) {
  return (
    <Sheet open={open} title={title} onClose={onClose} closeButton={false}>
      {groups ? (
        <SheetActionGroups groups={groups} />
      ) : (
        <div className="px-4 pt-1">
          <ListCard>
            {(actions ?? []).map((action) => (
              <ListRow
                key={action.id}
                testId={`section-action-${action.id}`}
                icon={action.icon}
                title={action.title}
                description={action.description}
                danger={action.danger}
                onClick={action.onClick}
              />
            ))}
          </ListCard>
        </div>
      )}
    </Sheet>
  );
}

/** The app bar's right-hand control. Same size, radius and press opacity as every other one. */
export function SectionActionsButton({
  onClick,
  label,
  testId,
}: {
  onClick: () => void;
  label: string;
  testId?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-haspopup="dialog"
      data-testid={testId}
      className="flex items-center justify-center size-8 rounded-full active:opacity-60"
    >
      <MoreHorizontal size={20} style={{ color: "var(--text-primary)" }} />
    </button>
  );
}
