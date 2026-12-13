import { useLayoutEffect, useRef, useState } from "react";

/**
 * Where a menu should sit when it is opened from a control on a laptop.
 *
 * A phone shows an action list as a sheet at the bottom of the screen, because a thumb cannot
 * reach the top and the sheet is the reachable place. On a laptop the pressed control is right
 * there under the pointer, so the list belongs beside it — the reader should not have to move
 * the eye to the bottom of the window to find the actions of the button they just pressed.
 *
 * The trigger is the element that had focus when the menu opened, which is the button the click
 * landed on. The menu drops below it, flips above when there is no room, and stays inside the
 * window on the other edge. It is re-measured on scroll and resize, so a menu opened in a
 * scrolling panel does not drift away from its button.
 */
export interface PopoverPosition {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  placement: "below" | "above";
}

const GAP = 8;
const EDGE = 12;

/**
 * The element that was pressed last.
 *
 * `document.activeElement` is the trigger for a click on a button, but not for everything that
 * can open a menu: a long press on a chat bubble, a right-click, or a row that is a plain `div`
 * leaves focus on the body. Without this fallback the menu had no anchor at all and fell back to
 * a dialog in the middle of the window — the phone pattern the laptop must not show. The pointer
 * target is always a real, measured element, so the menu opens beside what was pressed.
 */
let lastPointerTarget: Element | null = null;

/**
 * The control a press belongs to.
 *
 * The pressed node is often not the button: it is the 18px icon inside it. An `SVGElement` is not
 * an `HTMLElement`, so the old check dropped the target entirely, and a click that landed on the
 * dots opened nothing on a laptop. Walk up to the control, then keep whatever element was hit.
 */
function pressedControl(node: EventTarget | null): Element | null {
  if (!(node instanceof Element)) return null;
  return node.closest('button, [role="button"], a[href]') ?? node;
}

if (typeof document !== "undefined") {
  const remember = (event: Event) => {
    lastPointerTarget = pressedControl(event.target);
  };
  // Both, because a WebView may send one and not the other. This runs before React's own
  // handlers, so the value is already set when the menu's layout effect asks for its anchor.
  document.addEventListener("pointerdown", remember, true);
  document.addEventListener("mousedown", remember, true);
}

function measure(
  trigger: Element,
  preferredWidth: number,
  preferredHeight: number,
): PopoverPosition {
  const rect = trigger.getBoundingClientRect();
  const viewportW = window.innerWidth;
  const viewportH = window.innerHeight;
  const width = Math.min(preferredWidth, viewportW - EDGE * 2);
  const maxHeight = Math.min(preferredHeight, viewportH - EDGE * 2);

  let placement: PopoverPosition["placement"] = "below";
  let top = rect.bottom + GAP;

  /**
   * A menu opened from inside another menu goes to its side.
   *
   * The custom range shows two date fields and Apply; opening the calendar straight below the
   * "From" field covered the range card and left a sliver of its dark Apply button sticking out
   * from behind, which read as a broken card. A sub-menu beside its parent keeps both readable,
   * the way a desktop menu has always opened a second level.
   */
  const parent = trigger.closest("[data-popover]");
  if (parent instanceof HTMLElement) {
    const parentRect = parent.getBoundingClientRect();
    const alignedTop = Math.min(Math.max(EDGE, rect.top), Math.max(EDGE, viewportH - EDGE - maxHeight));
    const after = parentRect.right + GAP;
    const before = parentRect.left - GAP - width;
    const rtl = getComputedStyle(document.documentElement).direction === "rtl";
    const first = rtl ? before : after;
    const second = rtl ? after : before;
    if (first >= EDGE && first + width <= viewportW - EDGE) {
      return { top: alignedTop, left: first, width, maxHeight, placement: "below" };
    }
    if (second >= EDGE && second + width <= viewportW - EDGE) {
      return { top: alignedTop, left: second, width, maxHeight, placement: "below" };
    }
    // No room on either side: fall back to the normal below/above rule.
  }

  if (top + maxHeight > viewportH - EDGE) {
    const above = rect.top - GAP - maxHeight;
    if (above >= EDGE) {
      placement = "above";
      top = above;
    } else {
      top = Math.max(EDGE, viewportH - EDGE - maxHeight);
    }
  }

  // The menu opens on the same side the button is aligned to: start edge in LTR, start edge in
  // RTL as well, so a menu in the sidebar's direction never hangs past the window.
  const rtl = getComputedStyle(document.documentElement).direction === "rtl";
  const preferredLeft = rtl ? rect.right - width : rect.left;
  const left = Math.min(Math.max(EDGE, preferredLeft), viewportW - EDGE - width);

  return { top, left, width, maxHeight, placement };
}

export default function useAnchoredPopover(
  active: boolean,
  { width = 340, height = 420, anchor }: { width?: number; height?: number; anchor?: Element | null } = {},
): PopoverPosition | null {
  const triggerRef = useRef<Element | null>(null);
  const [position, setPosition] = useState<PopoverPosition | null>(null);

  // Laid out, not painted: the menu's place is known before the first frame. With `useEffect`
  // the first paint had no position yet, and the caller fell back to a dialog in the middle of
  // the window for one frame — the click on a date looked like a flash, not a dropdown.
  useLayoutEffect(() => {
    if (!active) return;
    const focused = document.activeElement;
    /*
     * AN EXPLICIT ANCHOR WINS. Focus is not a reliable way to find the control: macOS Safari and
     * some WebViews do not focus a button on a mouse press, and a click that lands on the icon
     * inside the button is not a press on the button at all. A caller that owns the trigger passes
     * it, so the menu opens beside the dots on every engine instead of drawing nothing.
     */
    const trigger =
      anchor ??
      (focused instanceof Element && focused !== document.body ? focused : lastPointerTarget);
    if (!trigger || !trigger.isConnected) {
      setPosition(null);
      return;
    }
    triggerRef.current = trigger;
    const update = () => setPosition(measure(trigger, width, height));
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [active, width, height, anchor]);

  return position;
}
