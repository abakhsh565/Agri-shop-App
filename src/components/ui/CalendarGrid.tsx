import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useT } from "@/lib/i18n";
import { pkToday } from "@/lib/pkDate";
import { displayDate } from "@/components/ui/DateField";

/**
 * A month grid, for a single day or for a range.
 *
 * WHY IT IS NOT THE CALENDAR SHEET'S OWN GRID. The sheet answers one question and closes on the
 * answer. The range panel keeps two answers side by side and shows the span between them, so it
 * needs a selection state the sheet does not have. The month arithmetic, the weekday row and the
 * day buttons are the same in both, so this file owns them once and the sheet keeps its own copy
 * only because it is a modal that closes itself; both draw the same picture.
 */
export interface CalendarGridProps {
  /** The day the grid opens on (YYYY-MM-DD). */
  value: string;
  min?: string;
  max?: string;
  /** The other end of the span, when the grid is showing a range. */
  rangeFrom?: string;
  rangeTo?: string;
  onPick: (day: string) => void;
}

function parseISO(value: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
}

function iso(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export default function CalendarGrid({
  value,
  min,
  max,
  rangeFrom,
  rangeTo,
  onPick,
}: CalendarGridProps) {
  const t = useT();
  const today = pkToday();
  const seed = parseISO(value) ?? parseISO(today)!;
  const [shown, setShown] = useState({ y: seed.y, m: seed.m });

  // The grid follows the day it is showing: opening it for a new end of the range must not leave
  // the reader on the month of the previous end.
  useEffect(() => {
    const next = parseISO(value) ?? parseISO(today)!;
    setShown({ y: next.y, m: next.m });
  }, [value, today]);

  const first = new Date(shown.y, shown.m - 1, 1);
  const daysInMonth = new Date(shown.y, shown.m, 0).getDate();
  const leading = first.getDay();
  const monthLabel = first.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  const weekdays = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

  function step(delta: number) {
    const next = new Date(shown.y, shown.m - 1 + delta, 1);
    setShown({ y: next.getFullYear(), m: next.getMonth() + 1 });
  }

  const outside = (day: string) => (max != null && day > max) || (min != null && day < min);

  return (
    /* Latin weekday labels and Sunday first, left to right in both languages: the grid is a
       calendar, not a paragraph, and reversing it would put Saturday under S. */
    <div dir="ltr">
      <div className="mb-2 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => step(-1)}
          aria-label={t("calendar.previous")}
          className="flex size-9 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--tone-sunken)]"
        >
          <ChevronLeft size={18} />
        </button>
        <p className="text-14 font-semibold" aria-live="polite">
          {monthLabel}
        </p>
        <button
          type="button"
          onClick={() => step(1)}
          aria-label={t("calendar.next")}
          className="flex size-9 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--tone-sunken)]"
        >
          <ChevronRight size={18} />
        </button>
      </div>

      <div className="mb-1 grid grid-cols-7">
        {weekdays.map((label) => (
          <span
            key={label}
            className="py-1 text-center text-10 font-semibold"
            style={{ color: "var(--text-tertiary)" }}
          >
            {label}
          </span>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-y-1">
        {Array.from({ length: leading }, (_, index) => (
          <span key={`pad-${index}`} />
        ))}
        {Array.from({ length: daysInMonth }, (_, index) => {
          const day = iso(shown.y, shown.m, index + 1);
          const selected = day === value;
          const isToday = day === today;
          const inRange =
            rangeFrom != null &&
            rangeTo != null &&
            day > rangeFrom &&
            day < rangeTo;
          const isEdge = day === rangeFrom || day === rangeTo;
          const disabled = outside(day);
          return (
            <button
              key={day}
              type="button"
              disabled={disabled}
              aria-pressed={selected || isEdge}
              aria-label={displayDate(day)}
              data-testid={`calendar-day-${day}`}
              onClick={() => onPick(day)}
              className={`mx-auto flex size-9 items-center justify-center rounded-full text-13 font-semibold transition-colors disabled:opacity-25 ${
                selected || isEdge
                  ? "bg-[var(--text-primary)] text-[var(--background)]"
                  : inRange
                    ? "bg-[var(--tone-sunken)] text-[var(--text-primary)]"
                    : isToday
                      ? "bg-[var(--surface-2)] text-[var(--text-primary)]"
                      : "text-[var(--text-primary)] hover:bg-[var(--tone-sunken)]"
              }`}
            >
              {index + 1}
            </button>
          );
        })}
      </div>
    </div>
  );
}
