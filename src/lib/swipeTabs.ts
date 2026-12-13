import type { SwipeDirection } from "@/hooks/useSwipeNavigation";

/**
 * Who a swipe belongs to, once it is not the section bar's.
 *
 * WHY A REGISTRY. A screen can carry a segmented control (All / Credit / Paid) or a period strip
 * (Today / Week / Month), and a swipe over that screen's body should move THAT control rather than
 * jump to another tab. The screen's content is the shell's element, not the control's, so the
 * control has to say it is there. It registers when it mounts — the last one mounted is the one
 * the reader is looking at — and the shell asks it first.
 *
 * A stepper returns false when it cannot move (it is already at the first or last choice), so the
 * gesture falls through to the section bar instead of dying on a control with nowhere to go.
 */
export type SwipeStepper = (direction: SwipeDirection) => boolean;

interface Registration {
  step: SwipeStepper;
  node: HTMLElement | null;
}

const steppers: Registration[] = [];

export function registerSwipeStepper(step: SwipeStepper, node: HTMLElement | null): () => void {
  const entry: Registration = { step, node };
  steppers.push(entry);
  return () => {
    const index = steppers.lastIndexOf(entry);
    if (index >= 0) steppers.splice(index, 1);
  };
}

/** Move the control the reader is on, if there is one and it can move. */
export function stepActiveTabs(direction: SwipeDirection): boolean {
  for (let index = steppers.length - 1; index >= 0; index -= 1) {
    const entry = steppers[index];
    // A control whose screen has been unmounted is not on the page any more.
    if (entry.node && !entry.node.isConnected) continue;
    if (entry.step(direction)) return true;
  }
  return false;
}
