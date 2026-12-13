import { MoreHorizontal, type LucideIcon } from "lucide-react";
import Sheet from "@/components/ui/Sheet";
import SheetActionGroups, { type SheetActionGroup } from "@/components/ui/SheetActionGroups";

export type { SheetActionGroup };

export interface SectionAction {
  id: string;
  icon: LucideIcon;
  title: string;
  description?: string;
  /** The one destructive action in a sheet: the label and its glyph go red. */
  danger?: boolean;
  /** A row the viewer can see but not use, such as an owner-only action for a co-owner. */
  disabled?: boolean;
  onClick: () => void;
}

interface SectionActionsSheetProps {
  open: boolean;
  onClose: () => void;
  /** Accessible name for the action list; the sheet itself draws no heading. */
  title: string;
  /** A flat list. Screens with more than three actions should pass `groups` instead. */
  actions?: SectionAction[];
  /**
   * The same actions, separated into named groups (the reference board's grammar). When present it
   * wins over `actions`, so a screen can migrate one sheet at a time without a second component.
   */
  groups?: SheetActionGroup[];
  /** Draw the name of each group above its card. */
  showGroupTitles?: boolean;
}

/**
 * The overflow, as one sheet, for every section screen.
 *
 * ONE COMPONENT because the same three things are asked of it everywhere — take the data out,
 * send a summary, and the one or two actions this screen owns — and because a menu that repeats
 * what is already visible on the screen is a menu nobody reads. Rows are `ListRow`s, so the sheet
 * has the same height, insets and icons as Settings, the customer hub and the sales overflow.
 */
export default function SectionActionsSheet({
  open,
  onClose,
  title,
  actions,
  groups,
  showGroupTitles = false,
}: SectionActionsSheetProps) {
  // A flat action list is still grouped: ordinary actions together, then the one destructive
  // action on a card of its own, so "delete" never sits shoulder-to-shoulder with "share".
  const flat = actions ?? [];
  const derivedGroups: SheetActionGroup[] = [
    { id: "actions", title: "", actions: flat.filter((action) => !action.danger) },
    { id: "danger", title: "", actions: flat.filter((action) => action.danger) },
  ].filter((group) => group.actions.length > 0);

  return (
    /* A laptop opens this beside the button that asked for it, as a menu; a phone still gets
       the sheet at the bottom, where a thumb can reach it. */
    <Sheet
      open={open}
      title={title}
      onClose={onClose}
      closeButton={false}
      hideTitle
      flush
      popover
      /* A menu of short action names: 260px reads as one piece with its rows, where the
         sheet's 340 left a hand's width of empty panel beside every label. */
      popoverWidth={260}
    >
      <SheetActionGroups groups={groups ?? derivedGroups} showTitles={showGroupTitles} />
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
