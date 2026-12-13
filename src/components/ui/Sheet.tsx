import { useEffect, useRef, type ReactNode, type PointerEvent as ReactPointerEvent } from "react";
import { X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useT } from "@/lib/i18n";
import usePresence from "@/hooks/usePresence";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import useAnchoredPopover from "@/hooks/useAnchoredPopover";
import { MenuSurfaceContext } from "@/components/ui/menuSurface";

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
  /**
   * Show the drag handle (grabber). Only use when the sheet supports swipe/drag to expand,
   * collapse, or dismiss (e.g., more content available, multiple heights needed, forms/maps).
   * Don't use when content fits comfortably in a fixed-height sheet.
   * Default: false (no grabber for static content).
   */
  draggable?: boolean;
  /**
   * On a laptop, open as a menu beside the button that opened it instead of a dialog in the
   * middle of the window. Only for lists of actions: a form keeps the centred dialog, because a
   * form needs width, height and a clear place to type. The trigger is the focused element when
   * the menu opens, so the caller does not have to pass a ref.
   */
  popover?: boolean;
  /**
   * How wide the anchored menu is. A list of actions reads well at the default; a calendar or a
   * column picker needs a little more room to sit open beside its field.
   */
  popoverWidth?: number;
  /** How tall the anchored menu may grow before it scrolls inside itself. */
  popoverHeight?: number;
  /**
   * The control the menu belongs to, when the caller knows it. A menu anchored by focus alone did
   * not open on every engine (a button is not focused by a mouse press in macOS Safari, and a press
   * on the icon inside the button is not a press on the button), so the owner of the trigger passes
   * it here and the menu always has a place.
   */
  anchor?: Element | null;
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
  draggable = false,
  popover = false,
  popoverWidth = 340,
  popoverHeight = 420,
  anchor,
}: SheetProps) {
  const t = useT();
  // A sheet is a phone surface: it rises from the bottom edge and may take the full width,
  // because the phone is 480px wide. On a laptop that same element stretched across the window
  // reads as a full-screen page. From 1024px it is a centred dialog instead: readable width,
  // full corners, its own scrolling body.
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const popoverActive = popover && isDesktop && !centered;
  const popoverPosition = useAnchoredPopover(popoverActive && open, {
    width: popoverWidth,
    height: popoverHeight,
    anchor,
  });
  const { mounted, leaving, finishExit } = usePresence(open, SHEET_MS);
  const sheetRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef({ active: false, startY: 0, dy: 0 });

  /**
   * Swipe/drag to dismiss, only when the sheet opts in with `draggable`.
   *
   * The grabber is a promise: a sheet that draws one must answer a finger. Dragging down follows
   * the finger, springs back when released short of the threshold, and closes past it. Vertical
   * touch movement is claimed only on the handle (`touch-action: none`), so the sheet body still
   * scrolls normally.
   */
  const onDragStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggable) return;
    dragRef.current = { active: true, startY: e.clientY, dy: 0 };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onDragMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    const dy = Math.max(0, e.clientY - dragRef.current.startY);
    dragRef.current.dy = dy;
    const el = sheetRef.current;
    if (el) {
      el.style.transition = "none";
      el.style.transform = `translateY(${dy}px)`;
    }
  };
  const onDragEnd = () => {
    if (!dragRef.current.active) return;
    dragRef.current.active = false;
    const { dy } = dragRef.current;
    const el = sheetRef.current;
    if (el) {
      el.style.transition = "transform 220ms cubic-bezier(0.16, 1, 0.3, 1)";
      el.style.transform = "translateY(0px)";
      window.setTimeout(() => {
        if (!el) return;
        el.style.transition = "";
        el.style.transform = "";
      }, 240);
    }
    if (dy > 120) onClose();
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!mounted) return null;

  /**
   * The laptop menu: a small card beside the control that opened it.
   *
   * No dim layer behind it. A dropdown is not a page change — the screen around it stays usable,
   * the way every menu on a desktop works — but a full-window click catcher still closes it on the
   * next click anywhere. The element keeps `fixed inset-0 z-50` so the app's own scroll lock sees
   * it and the list behind it holds still while the menu is open.
   */
  // A menu never falls back to the dialog: if it has no place yet, it draws nothing for that
  // frame. Drawing the sheet instead is the flash that made picking a date feel broken.
  if (popoverActive && !popoverPosition) return null;

  if (popoverActive && popoverPosition) {
    return (
      <div className="fixed inset-0 z-50" onClick={leaving ? undefined : onClose}>
        <div
          ref={sheetRef}
          role="dialog"
          aria-label={title}
          data-popover={popoverPosition.placement}
          className="ds-anim-menu-in absolute flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl"
          style={{
            top: popoverPosition.top,
            left: popoverPosition.left,
            width: popoverPosition.width,
            maxHeight: popoverPosition.maxHeight,
            insetInlineStart: undefined,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* The list primitives read this and drop the sheet's cards, separators and air: a
              dropdown is one flat run of rows with a hover state, the shape a web menu has. */}
          <MenuSurfaceContext.Provider value>
            <div className="min-h-0 overflow-y-auto">{children}</div>
          </MenuSurfaceContext.Provider>
        </div>
      </div>
    );
  }

  return (
    <div
      // A floating card, not a wall: on any screen the sheet keeps a margin from the edges and caps
      // its own width, so a tablet or a wide preview does not stretch one sheet across the page.
      className={`fixed inset-0 z-50 flex flex-col ds-backdrop ${
        centered || isDesktop
          ? "items-center justify-center p-6"
          : flush
            ? "justify-end"
            : "justify-end px-4 pb-4"
      } ${leaving ? "ds-anim-backdrop-out ds-anim-leaving" : "ds-anim-backdrop-in"}`}
      onClick={leaving ? undefined : onClose}
    >
      <div
        ref={sheetRef}
        className={`ds-sheet w-full mx-auto flex flex-col ${centered ? "max-w-[412px]" : "max-w-[552px]"} ${
          flush && !isDesktop ? "rounded-t-[24px]" : "rounded-[24px]"
        } ${leaving ? "ds-anim-sheet-out" : "ds-anim-sheet-in"}`}
        style={{ maxHeight: isDesktop ? "min(84vh, 760px)" : maxHeight }}
        onAnimationEnd={finishExit}
        onClick={(e) => e.stopPropagation()}
      >
        {!centered && draggable && (
          <div
            role="presentation"
            onPointerDown={onDragStart}
            onPointerMove={onDragMove}
            onPointerUp={onDragEnd}
            onPointerCancel={onDragEnd}
            style={{ touchAction: "none", cursor: "grab" }}
          >
            <div className="ds-grabber" />
          </div>
        )}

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
        <div className={`overflow-y-auto pb-6 min-h-0 ${isDesktop ? "px-6" : ""}`}>{children}</div>
      </div>
    </div>
  );
}
