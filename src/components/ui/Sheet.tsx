import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useT } from "@/lib/i18n";
import usePresence from "@/hooks/usePresence";

/** Matches --dur-3, the sheet duration token. */
const SHEET_MS = 280;

interface SheetProps {
  open: boolean;
  title: string;
  onClose: () => void;
  /**
   * Whether to draw the leading close button. **Default false (owner's instruction,
   * 2026-11-29): no bottom sheet in the app shows a cross icon.** The grabber, the scrim, the
   * Escape key and the Android back button all still dismiss it, so a sheet that collects
   * values keeps a visible Cancel/action where one is genuinely needed.
   */
  closeButton?: boolean;
  /**
   * Keep the title for assistive technology without drawing it (owner's instruction,
   * 2026-12-04): an action sheet is a list of actions, not a second page heading. Menus that
   * only carry actions pass this; forms and pickers keep their visible title.
   */
  hideTitle?: boolean;
  /** Optional single trailing icon action, as on the reference board. */
  actionIcon?: LucideIcon;
  actionLabel?: string;
  onAction?: () => void;
  children: ReactNode;
  maxHeight?: string;
  /** A centred popup instead of the bottom sheet, for a short confirmation of state. */
  centered?: boolean;
  /**
   * Draw the sheet edge-to-edge at the bottom, without the floating-card margin. Action menus use
   * this so their grouped rows sit on the sheet itself instead of becoming a card inside a card.
   */
  flush?: boolean;
}

/**
 * The reference's modal sheet: grabber, centered bold title, a circular close
 * on the leading side and one circular icon action on the trailing side.
 *
 * Deviation from the board, deliberate: the reference presents this as a
 * near-full-height modal card inset from the top, because it is a whole screen
 * of a desktop-sized phone app. Here it is anchored to the bottom and capped in
 * height, which is the reachable pattern one-handed on a phone with a keyboard
 * open — the anatomy (grabber, centred title, leading close, trailing action,
 * 40pt top corners, tone backdrop) is unchanged.
 *
 * `fixed inset-0 z-50` is required: index.css locks background scroll via
 * `body:has(.fixed.inset-0.z-50)`.
 */
export default function Sheet({
  open,
  title,
  onClose,
  closeButton = false,
  hideTitle = false,
  actionIcon: ActionIcon,
  actionLabel,
  onAction,
  children,
  // A sheet never becomes the screen: this reserves a strip of the page above it even on a
  // short phone, and the body scrolls inside the cap. 85vh covered almost the whole phone and
  // left no backdrop to tap.
  maxHeight = "min(76dvh, calc(100dvh - 92px))",
  centered = false,
  flush = false,
}: SheetProps) {
  const t = useT();
  const { mounted, leaving, finishExit } = usePresence(open, SHEET_MS);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!mounted) return null;

  return (
    <div
      // A floating card, not a wall: on any screen the sheet keeps a margin from the edges and caps
      // its own width, so a tablet or a wide preview does not stretch one sheet across the page.
      className={`fixed inset-0 z-50 flex flex-col ds-backdrop ${
        centered
          ? "items-center justify-center p-6"
          : flush
            ? "justify-end"
            : "justify-end px-4 pb-4"
      } ${leaving ? "ds-anim-backdrop-out ds-anim-leaving" : "ds-anim-backdrop-in"}`}
      onClick={leaving ? undefined : onClose}
    >
      <div
        className={`ds-sheet w-full mx-auto flex flex-col ${centered ? "max-w-[412px]" : "max-w-[552px]"} ${
          flush ? "rounded-t-[24px]" : "rounded-[24px]"
        } ${leaving ? "ds-anim-sheet-out" : "ds-anim-sheet-in"}`}
        style={{ maxHeight }}
        onAnimationEnd={finishExit}
        onClick={(e) => e.stopPropagation()}
      >
        {!centered && <div className="ds-grabber" />}

        {hideTitle ? (
          <h2 className="sr-only">{title}</h2>
        ) : (
          <div className="relative flex items-center justify-center px-16 pt-3 pb-2">
            {closeButton && (
              <button
                type="button"
                onClick={onClose}
                aria-label={t("common.close")}
                data-testid="sheet-close"
                className="ds-iconbtn absolute start-4"
              >
                <X size={18} />
              </button>
            )}
            <p className="ds-title-sheet text-center">{title}</p>
            {ActionIcon && (
              <button
                type="button"
                onClick={onAction}
                aria-label={actionLabel}
                className="ds-iconbtn absolute end-4"
              >
                <ActionIcon size={18} />
              </button>
            )}
          </div>
        )}

        {/*
          `min-h-0` belongs with `overflow-y-auto` here: a flex item's default `min-height` is its
          CONTENT height, so without it this box will not shrink and the sheet's `maxHeight` cannot
          bind — the scrolling would happen nowhere and a long sheet's last rows would sit past the
          bottom edge. Sheets in this app carry variable-length content (the location picker's
          result list is one), so the body is made shrinkable on purpose.
        */}
        <div className="overflow-y-auto pb-6 min-h-0">{children}</div>
      </div>
    </div>
  );
}
