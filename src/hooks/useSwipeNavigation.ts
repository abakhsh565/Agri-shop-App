import { useRef, type PointerEvent as ReactPointerEvent, type TouchEvent as ReactTouchEvent } from "react";

/**
 * Horizontal swipe → the next or previous thing, app-wide.
 *
 * WHY IT IS A HOOK, NOT A SCREEN FEATURE. Swiping between sections and tabs is one gesture with
 * one meaning, so it is decided once: the axis test, the distance, the direction and the controls
 * a gesture must never start on are the same on the tab bar, on a segmented control and on the
 * report period strip. A screen that wants the gesture spreads these handlers; it never writes
 * touch maths of its own.
 *
 * WHAT IT DELIBERATELY IGNORES.
 *  - A gesture that begins on a field, a dialog, a sheet, or anything marked `data-no-swipe`.
 *    Typing, selecting and dismissing are not navigation.
 *  - A gesture that begins inside a horizontally scrolling strip (a row of chips, a carousel):
 *    there the finger is dragging the strip, and stealing it would make that strip unusable.
 *  - A mostly vertical gesture: scrolling a list must never change the screen under the thumb.
 *
 * NOTHING IS PREVENTED. The handlers only read the gesture, so momentum scrolling, text selection
 * and the keyboard all keep working exactly as before; the decision is taken on release.
 */

export type SwipeDirection = "next" | "previous";
export type SwipeAxis = "horizontal" | "vertical" | null;

/** How far a finger must travel before it counts as a swipe rather than a sloppy tap. */
export const SWIPE_MIN_DISTANCE = 56;

/** Horizontal must beat vertical by this much before the gesture is treated as a swipe. */
export const SWIPE_AXIS_RATIO = 1.4;

/** Elements a swipe must never start on: they own the gesture themselves. */
const IGNORE_SELECTOR = [
  "input",
  "textarea",
  "select",
  "[contenteditable='true']",
  "[data-no-swipe]",
  "[role='dialog']",
  "[aria-modal='true']",
  ".ds-backdrop",
  ".ds-sheet",
].join(",");

/**
 * Which way the finger was going. Pure, so the rule is testable without a browser.
 *
 * "next" always means *towards the inline end*: left in English, right in Urdu. A gesture is read
 * in the reader's direction rather than in pixels, which is what makes it feel the same in both
 * languages instead of backwards in one of them.
 */
export function swipeDirection(dx: number, isRtl: boolean): SwipeDirection {
  const towardsEnd = dx < 0;
  return towardsEnd !== isRtl ? "next" : "previous";
}

/** The gesture's axis once it is clearly one or the other; `null` while it is still a tap. */
export function gestureAxis(dx: number, dy: number): SwipeAxis {
  if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return null;
  return Math.abs(dx) > Math.abs(dy) * SWIPE_AXIS_RATIO ? "horizontal" : "vertical";
}

/** Did this release travel far enough, in the right axis, to be a swipe? */
export function isSwipe(dx: number, dy: number, threshold = SWIPE_MIN_DISTANCE): boolean {
  return (
    Math.abs(dx) >= threshold &&
    Math.abs(dx) > Math.abs(dy) * SWIPE_AXIS_RATIO
  );
}

function readingDirection(): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.dir === "rtl";
}

/** An ancestor the finger was dragging sideways, not a page it was navigating. */
function startsInHorizontalScroller(node: HTMLElement | null): boolean {
  let el: HTMLElement | null = node;
  for (let depth = 0; el && depth < 8; depth += 1) {
    if (el.scrollWidth > el.clientWidth + 8) {
      const overflow = getComputedStyle(el).overflowX;
      if (overflow === "auto" || overflow === "scroll") return true;
    }
    el = el.parentElement;
  }
  return false;
}

interface Options {
  onSwipe: (direction: SwipeDirection) => void;
  enabled?: boolean;
  threshold?: number;
}

interface Start {
  x: number;
  y: number;
  axis: SwipeAxis;
}

export function useSwipeNavigation({ onSwipe, enabled = true, threshold = SWIPE_MIN_DISTANCE }: Options) {
  const start = useRef<Start | null>(null);
  const handler = useRef(onSwipe);
  handler.current = onSwipe;

  function begin(target: EventTarget | null, x: number, y: number) {
    if (!enabled) return;
    const el = target as HTMLElement | null;
    if (el?.closest?.(IGNORE_SELECTOR)) return;
    if (startsInHorizontalScroller(el)) return;
    start.current = { x, y, axis: null };
  }

  function track(x: number, y: number) {
    const current = start.current;
    if (!current || current.axis) return;
    current.axis = gestureAxis(x - current.x, y - current.y);
  }

  /**
   * Settle one gesture. Returns true when it was a swipe, so the caller can stop it bubbling.
   *
   * STOPPING THE BUBBLE IS THE POINT. A control that carries its own swipe (the period strip,
   * a segmented control) sits inside the shell's content, and both listeners receive the same
   * release. Without this, one flick advanced the control twice — once by the control and once
   * by the shell asking the same registered stepper.
   */
  function finish(x: number, y: number): boolean {
    const current = start.current;
    start.current = null;
    if (!current || !enabled) return false;
    const dx = x - current.x;
    const dy = y - current.y;
    if (current.axis === "vertical") return false;
    if (!isSwipe(dx, dy, threshold)) return false;
    handler.current(swipeDirection(dx, readingDirection()));
    return true;
  }

  return {
    onTouchStart: (event: ReactTouchEvent) => {
      const touch = event.touches[0];
      if (touch) begin(event.target, touch.clientX, touch.clientY);
    },
    onTouchMove: (event: ReactTouchEvent) => {
      const touch = event.touches[0];
      if (touch) track(touch.clientX, touch.clientY);
    },
    onTouchEnd: (event: ReactTouchEvent) => {
      const touch = event.changedTouches[0];
      if (touch && finish(touch.clientX, touch.clientY)) event.stopPropagation();
    },
    // A mouse drag is the same gesture on a desktop preview or a tablet with a trackpad. Touch
    // pointers are skipped here: they already arrive through the touch handlers above.
    onPointerDown: (event: ReactPointerEvent) => {
      if (event.pointerType !== "mouse") return;
      begin(event.target, event.clientX, event.clientY);
    },
    onPointerUp: (event: ReactPointerEvent) => {
      if (event.pointerType !== "mouse") return;
      if (finish(event.clientX, event.clientY)) event.stopPropagation();
    },
  };
}
