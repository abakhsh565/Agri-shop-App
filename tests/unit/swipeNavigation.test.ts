import { describe, expect, it, vi } from "vitest";
import {
  gestureAxis,
  isSwipe,
  swipeDirection,
  SWIPE_MIN_DISTANCE,
} from "@/hooks/useSwipeNavigation";
import { registerSwipeStepper, stepActiveTabs } from "@/lib/swipeTabs";

/**
 * The swipe rules are pure on purpose: the direction in each language, the axis that decides
 * whether a scroll became a swipe, and whose control answers a swipe. They are checked here so a
 * future change to the gesture is a failed test rather than a screen that navigates while scrolling.
 */
describe("swipe navigation", () => {
  it("reads a swipe towards the inline end as next, in both languages", () => {
    // English: the inline end is the right, so the finger travels left.
    expect(swipeDirection(-120, false)).toBe("next");
    expect(swipeDirection(120, false)).toBe("previous");
    // Urdu: the inline end is the left, so the same intention travels right.
    expect(swipeDirection(120, true)).toBe("next");
    expect(swipeDirection(-120, true)).toBe("previous");
  });

  it("does not call a vertical drag a swipe", () => {
    expect(gestureAxis(10, 120)).toBe("vertical");
    expect(isSwipe(10, 120)).toBe(false);
    // A list being scrolled is exactly this gesture, and it must never navigate.
    expect(isSwipe(30, 26)).toBe(false);
  });

  it("does not call a tap a swipe", () => {
    expect(gestureAxis(3, 2)).toBeNull();
    expect(isSwipe(4, 1)).toBe(false);
  });

  it("requires the full distance before it fires", () => {
    expect(isSwipe(SWIPE_MIN_DISTANCE - 1, 0)).toBe(false);
    expect(isSwipe(-SWIPE_MIN_DISTANCE, 0)).toBe(true);
  });

  it("lets the last registered control answer first, and falls through when it cannot move", () => {
    const first = vi.fn(() => true);
    const second = vi.fn(() => false);
    const stopFirst = registerSwipeStepper(first, null);
    const stopSecond = registerSwipeStepper(second, null);
    try {
      // The newest control is the one on screen; it cannot move, so the older one answers.
      expect(stepActiveTabs("next")).toBe(true);
      expect(second).toHaveBeenCalledWith("next");
      expect(first).toHaveBeenCalledWith("next");
    } finally {
      stopFirst();
      stopSecond();
    }
  });

  it("answers nothing when no control is mounted", () => {
    expect(stepActiveTabs("previous")).toBe(false);
  });

  it("stops answering once its control unmounts", () => {
    const step = vi.fn(() => true);
    const node = { isConnected: true } as unknown as HTMLElement;
    const stop = registerSwipeStepper(step, node);
    try {
      (node as unknown as { isConnected: boolean }).isConnected = false;
      expect(stepActiveTabs("next")).toBe(false);
      expect(step).not.toHaveBeenCalled();
    } finally {
      stop();
    }
  });
});
