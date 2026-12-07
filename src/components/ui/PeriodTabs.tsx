import { SlidersHorizontal } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import { useSwipeNavigation, type SwipeDirection } from "@/hooks/useSwipeNavigation";
import { registerSwipeStepper, type SwipeStepper } from "@/lib/swipeTabs";

/**
 * The app's one period tab: three presets in a sunken pill, and the range filter beside it.
 *
 * WHY IT IS A COMPONENT. The same three choices — today, this week, this month — were drawn
 * separately by every screen that needed a window, so each one had its own height, weight and
 * selected treatment. This is the shape from the owner's reference: one capsule holding the
 * presets, the selected one a slightly raised pill with its own edge, and a separate round
 * button to the right carrying the filter glyph for a hand-picked range — except on the report
 * variant (`underline`), where that control is the word "Custom" instead (owner, 2026-11-12).
 *
 * `value` may be `null`: that is how a screen says "the figures cover a custom range, no preset
 * is selected". The filter button then takes the selected treatment instead, so the strip always
 * shows what the numbers below it are measuring.
 */
export interface PeriodOption<K extends string> {
  key: K;
  label: string;
}

interface PeriodTabsProps<K extends string> {
  options: readonly PeriodOption<K>[];
  value: K | null;
  onChange: (key: K) => void;
  /**
   * `pill` (the default) is the capsule every list screen wears. `underline` is the report
   * variant from the owner's reference: the presets sit on one hairline and the chosen one is
   * marked by a heavier rule under it, so a report reads as figures rather than as a filter.
   * That hairline spans the whole strip and runs on beneath the Custom control to the end of the
   * row (owner's reference, 2026-11-12) — Custom is the strip's last stop, not a floating control
   * beside it. Only the treatment changes — the choices, the test ids and the behaviour are the
   * same.
   */
  variant?: "pill" | "underline";
  /** Draws the filter button. Omit it on a screen with no range to pick. */
  onFilter?: () => void;
  /** Highlights the filter button — a custom range is what the screen is showing. */
  filterActive?: boolean;
  /** Accessible name for the strip itself, e.g. "Period". */
  label: string;
  /** Accessible name for the filter button; the glyph alone does not say what it does. */
  filterLabel: string;
  /** Stable prefix for the test ids: `${testIdPrefix}-${key}` and `${testIdPrefix}-filter`. */
  testIdPrefix?: string;
}

export default function PeriodTabs<K extends string>({
  options,
  value,
  onChange,
  variant = "pill",
  onFilter,
  filterActive = false,
  label,
  filterLabel,
  testIdPrefix = "period",
}: PeriodTabsProps<K>) {
  const t = useT();
  const underline = variant === "underline";

  /**
   * The selected preset is a raised pill that SLIDES between presets, the way the reference's
   * Day/Week control does. Painting the background onto whichever button is selected was the same
   * shape in the same place, but it teleported — and on a screen whose whole purpose is switching
   * a window, the movement is what tells the eye the figures below changed for a reason.
   *
   * Measured rather than assumed: the presets are `flex-1`, their widths change with the label and
   * the language, and the strip is re-measured when it resizes (rotation, split view, Urdu).
   */
  const stripRef = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ left: number; width: number } | null>(null);

  /** The same swipe rule as every tab: towards the inline end is the next choice. */
  const step = useCallback<SwipeStepper>(
    (direction: SwipeDirection) => {
      const index = options.findIndex((option) => option.key === value);
      if (index < 0) return false;
      const next = options[index + (direction === "next" ? 1 : -1)];
      if (!next) return false;
      onChange(next.key);
      return true;
    },
    [options, value, onChange],
  );

  const stepRef = useRef(step);
  stepRef.current = step;
  useEffect(() => registerSwipeStepper((direction) => stepRef.current(direction), stripRef.current), []);

  const swipe = useSwipeNavigation({ onSwipe: (direction) => void step(direction) });

  useLayoutEffect(() => {
    if (underline) return;
    const strip = stripRef.current;
    if (!strip) return;
    const measure = () => {
      const buttons = Array.from(strip.querySelectorAll<HTMLButtonElement>("[data-period-key]"));
      const index = options.findIndex((option) => option.key === value);
      const el = index >= 0 ? buttons[index] : undefined;
      setThumb(el ? { left: el.offsetLeft, width: el.offsetWidth } : null);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [value, options, underline]);

  return (
    <div className="flex items-center gap-2">
      <div
        ref={stripRef}
        className={
          underline
            ? "flex-1 flex items-end gap-1 min-w-0 border-b"
            : "flex-1 flex items-center gap-1 p-1 rounded-full min-w-0 relative overflow-hidden"
        }
        style={underline ? { borderColor: "var(--hairline)" } : { background: "var(--tone-sunken)" }}
        role="group"
        aria-label={label}
        {...swipe}
      >
        {!underline && thumb && (
          <span
            aria-hidden="true"
            className="absolute rounded-full pointer-events-none"
            style={{
              left: thumb.left,
              width: thumb.width,
              top: 4,
              bottom: 4,
              background: "var(--tone-card)",
              boxShadow: "0 1px 2px rgba(0,0,0,0.06)",
              transition: "left var(--dur-2) var(--ease-out), width var(--dur-2) var(--ease-out)",
            }}
          />
        )}
        {options.map((option, index) => {
          const selected = value === option.key;
          return (
            <button
              key={option.key}
              type="button"
              onClick={() => onChange(option.key)}
              aria-pressed={selected}
              data-testid={`${testIdPrefix}-${option.key}`}
              data-period-key={option.key}
              data-period-index={index}
              className={
                underline
                  ? "flex-1 h-10 px-1 text-13 font-semibold transition-colors truncate border-b-2 -mb-px"
                  : "flex-1 h-9 px-1 rounded-full text-13 font-semibold transition-colors truncate relative z-10"
              }
              style={
                underline
                  ? {
                      background: "transparent",
                      color: selected ? "var(--text-primary)" : "var(--text-secondary)",
                      borderColor: selected ? "var(--text-primary)" : "transparent",
                    }
                  : { background: "transparent", color: selected ? "var(--text-primary)" : "var(--text-secondary)" }
              }
            >
              {option.label}
            </button>
          );
        })}

        {/* The hand-picked range on a report is a WORD, not a glyph, and it is the strip's last
            stop: the hairline under the presets runs on beneath it to the end of the row
            (owner, 2026-11-12). Same control, same test id, same active state as the pill
            variant's filter button — only the label and its place in the strip differ. */}
        {underline && onFilter && (
          <button
            type="button"
            onClick={onFilter}
            aria-label={filterLabel}
            aria-pressed={filterActive}
            data-testid={`${testIdPrefix}-filter`}
            className="shrink-0 h-10 px-1 text-13 font-semibold ds-pressable"
            style={{
              color: filterActive ? "var(--brand-dark)" : "var(--text-secondary)",
            }}
          >
            {t("overall.custom")}
          </button>
        )}
      </div>

      {onFilter && !underline && (
        <>
          <button
            type="button"
            onClick={onFilter}
            aria-label={filterLabel}
            aria-pressed={filterActive}
            data-testid={`${testIdPrefix}-filter`}
            className="size-11 shrink-0 rounded-full flex items-center justify-center ds-pressable"
            style={
              filterActive
                ? { background: "var(--brand-light)", color: "var(--brand-dark)" }
                : { background: "var(--tone-sunken)", color: "var(--text-secondary)" }
            }
          >
            <SlidersHorizontal size={16} />
          </button>
        </>
      )}
    </div>
  );
}
