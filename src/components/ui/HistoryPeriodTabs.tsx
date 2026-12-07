import { useCallback, useEffect, useRef } from "react";
import { useT, type I18nKey } from "@/lib/i18n";
import { useSwipeNavigation, type SwipeDirection } from "@/hooks/useSwipeNavigation";
import { registerSwipeStepper, type SwipeStepper } from "@/lib/swipeTabs";

/**
 * The date strip a ledger is read through: today, this week, this month, three months,
 * a year, and a hand-picked range.
 *
 * WHY IT IS A COMPONENT. Two screens read a ledger by the same six choices — the History
 * screen and Stock movements. The strip used to live inside the History screen only, so the
 * stock ledger had no date filter at all. Keeping the markup here means the two screens cannot
 * disagree about the choices or their order, and the swipe that moves them is registered once
 * (through `swipeTabs`) instead of being implemented a second time.
 *
 * THE SWIPE IS THE STRIP'S OWN, AND THE SHELL'S. A flick over the strip moves to the next
 * period; a flick anywhere else on the screen asks the shell, which asks the registered
 * stepper first. `useSwipeNavigation` stops a handled gesture from bubbling, so one flick is
 * one move rather than two.
 */
export type HistoryPeriodId = "1d" | "1w" | "1m" | "3m" | "1y" | "custom";

const PERIODS: Array<{ id: HistoryPeriodId; labelKey: I18nKey }> = [
  { id: "1d", labelKey: "history.period1d" },
  { id: "1w", labelKey: "history.period1w" },
  { id: "1m", labelKey: "history.period1m" },
  { id: "3m", labelKey: "history.period3m" },
  { id: "1y", labelKey: "history.period1y" },
  { id: "custom", labelKey: "history.custom" },
];

export const HISTORY_PERIOD_DAYS: Record<Exclude<HistoryPeriodId, "custom">, number> = {
  "1d": 0,
  "1w": 6,
  "1m": 29,
  "3m": 89,
  "1y": 364,
};

/** The first day of the window, as a local calendar day. */
export function historyDaysAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;
}

interface HistoryPeriodTabsProps {
  value: HistoryPeriodId;
  onChange: (period: Exclude<HistoryPeriodId, "custom">) => void;
  /** Opens the range sheet; "custom" is a decision, not a preset. */
  onCustom: () => void;
  testIdPrefix?: string;
}

export default function HistoryPeriodTabs({
  value,
  onChange,
  onCustom,
  testIdPrefix = "history",
}: HistoryPeriodTabsProps) {
  const t = useT();

  const choose = useCallback(
    (id: HistoryPeriodId) => {
      if (id === "custom") onCustom();
      else onChange(id);
    },
    [onChange, onCustom],
  );

  /** The same swipe rule as every tab: towards the inline end is the next choice. */
  const step = useCallback<SwipeStepper>(
    (direction: SwipeDirection) => {
      const index = PERIODS.findIndex((period) => period.id === value);
      if (index < 0) return false;
      const next = PERIODS[index + (direction === "next" ? 1 : -1)];
      if (!next) return false;
      choose(next.id);
      return true;
    },
    [value, choose],
  );

  const stepRef = useRef(step);
  stepRef.current = step;
  const stripRef = useRef<HTMLDivElement>(null);
  useEffect(() => registerSwipeStepper((direction) => stepRef.current(direction), stripRef.current), []);

  const swipe = useSwipeNavigation({ onSwipe: (direction) => void step(direction) });

  return (
    <div ref={stripRef} className="px-4" data-testid={`${testIdPrefix}-periods`} {...swipe}>
      <div className="flex items-stretch justify-between" style={{ borderBottom: "1px solid var(--divider)" }}>
        {PERIODS.map((period) => {
          const active = value === period.id;
          return (
            <button
              key={period.id}
              type="button"
              onClick={() => choose(period.id)}
              aria-pressed={active}
              className="relative flex-1 h-11 text-13 font-semibold"
              style={{ color: active ? "var(--text-primary)" : "var(--text-secondary)" }}
              data-testid={`${testIdPrefix}-period-${period.id}`}
            >
              {t(period.labelKey)}
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-2 bottom-0 h-[2px] rounded-full"
                  style={{ background: "var(--text-primary)" }}
                />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
