import { useMemo, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useThemeStore } from "@/stores/themeStore";
import { pkAddDays, pkToday } from "@/lib/pkDate";
import { displayDate } from "@/components/ui/DateField";

/**
 * The performance card's date control.
 *
 * The owner asked for the picker a modern point-of-sale shows (screenshots, 2026-12-11): a list of
 * quick windows on the left, a month grid on the right, and the month heading itself opening a
 * year-and-month chooser. A day is picked by two clicks — the first starts the span, the second
 * ends it, and Apply closes the panel. Days after today are disabled, because a report of tomorrow
 * is not a report yet.
 *
 * Months are printed by `Intl`, so the same grid reads in English and in Urdu; the weekday row
 * stays Latin and Sunday-first in both, exactly as the app's other calendar does.
 */

export const PRESET_KEYS = [
  "today",
  "yesterday",
  "thisWeek",
  "lastWeek",
  "thisMonth",
  "lastMonth",
  "thisYear",
  "lastYear",
] as const;

export type PresetKey = (typeof PRESET_KEYS)[number];

export interface DayRange {
  from: string;
  to: string;
}

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

function iso(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function parse(day: string): { y: number; m: number; d: number } {
  const [y, m, d] = day.split("-").map(Number);
  return { y, m, d };
}

export default function PerformanceDatePicker({
  value,
  preset,
  onPickPreset,
  onPickRange,
}: {
  value: DayRange;
  preset: PresetKey | "custom";
  onPickPreset: (key: PresetKey) => void;
  onPickRange: (range: DayRange) => void;
}) {
  const t = useT();
  const language = useThemeStore((s) => s.language);
  const locale = language === "ur" ? "ur-PK" : "en-GB";
  const today = pkToday();

  const seed = parse(value.from);
  const [view, setView] = useState({ y: seed.y, m: seed.m });
  const [mode, setMode] = useState<"grid" | "months">("grid");
  const [pending, setPending] = useState<{ from?: string; to?: string }>({
    from: value.from,
    to: value.to !== value.from ? value.to : undefined,
  });

  const monthLabel = useMemo(
    () =>
      new Date(Date.UTC(view.y, view.m - 1, 1)).toLocaleDateString(locale, {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      }),
    [view, locale],
  );

  const monthShort = (m: number) =>
    new Date(Date.UTC(2020, m - 1, 1)).toLocaleDateString(locale, {
      month: "short",
      timeZone: "UTC",
    });

  const monthNames = Array.from({ length: 12 }, (_, index) => monthShort(index + 1));

  const first = new Date(Date.UTC(view.y, view.m - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(view.y, view.m, 0)).getUTCDate();

  function stepMonth(delta: number) {
    const next = new Date(Date.UTC(view.y, view.m - 1 + delta, 1));
    setView({ y: next.getUTCFullYear(), m: next.getUTCMonth() + 1 });
  }

  function pickDay(day: string) {
    if (!pending.from || (pending.from && pending.to)) {
      setPending({ from: day });
      return;
    }
    const from = pending.from;
    setPending(from <= day ? { from, to: day } : { from: day, to: from });
  }

  const presets: { key: PresetKey; label: string }[] = [
    { key: "today", label: t("workspace.perf.today") },
    { key: "yesterday", label: t("workspace.perf.yesterday") },
    { key: "thisWeek", label: t("workspace.perf.thisWeek") },
    { key: "lastWeek", label: t("workspace.perf.lastWeek") },
    { key: "thisMonth", label: t("workspace.perf.thisMonth") },
    { key: "lastMonth", label: t("workspace.perf.lastMonth") },
    { key: "thisYear", label: t("workspace.perf.thisYear") },
    { key: "lastYear", label: t("workspace.perf.lastYear") },
  ];

  return (
    <div className="grid grid-cols-[150px_minmax(0,1fr)] gap-4">
      <div className="flex flex-col border-e border-border pe-3">
        {presets.map((option) => (
          <button
            key={option.key}
            type="button"
            onClick={() => onPickPreset(option.key)}
            className={`rounded-md px-2 py-1.5 text-start text-12 hover:bg-muted ${
              preset === option.key ? "bg-muted font-semibold" : ""
            }`}
          >
            {option.label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            setPending({});
            setMode("grid");
          }}
          className={`rounded-md px-2 py-1.5 text-start text-12 hover:bg-muted ${
            preset === "custom" ? "bg-muted font-semibold" : ""
          }`}
        >
          {t("workspace.perf.custom")}
        </button>
      </div>

      <div>
        {mode === "grid" ? (
          <>
            <div className="mb-3 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => stepMonth(-1)}
                aria-label={t("calendar.previous")}
                className="flex size-9 items-center justify-center rounded-full text-muted-foreground hover:bg-muted"
              >
                <ChevronLeft size={18} />
              </button>
              <button
                type="button"
                onClick={() => setMode("months")}
                aria-expanded="false"
                className="flex items-center gap-1.5 text-15 font-semibold hover:text-foreground"
              >
                {monthLabel}
                <ChevronDown size={16} className="text-muted-foreground" />
              </button>
              <button
                type="button"
                onClick={() => stepMonth(1)}
                aria-label={t("calendar.next")}
                className="flex size-9 items-center justify-center rounded-full text-muted-foreground hover:bg-muted"
              >
                <ChevronRight size={18} />
              </button>
            </div>

            <div className="mb-1 grid grid-cols-7">
              {WEEKDAYS.map((label) => (
                <span key={label} className="py-1 text-center text-10 font-semibold text-muted-foreground">
                  {label}
                </span>
              ))}
            </div>

            <div className="grid grid-cols-7">
              {Array.from({ length: first }, (_, index) => (
                <span key={`pad-${index}`} />
              ))}
              {Array.from({ length: daysInMonth }, (_, index) => {
                const day = iso(view.y, view.m, index + 1);
                const future = day > today;
                const isFrom = pending.from === day;
                const isTo = pending.to === day;
                const edge = isFrom || isTo;
                const within =
                  pending.from != null &&
                  pending.to != null &&
                  day > pending.from &&
                  day < pending.to;
                return (
                  <button
                    key={day}
                    type="button"
                    disabled={future}
                    aria-pressed={edge}
                    aria-label={displayDate(day)}
                    onClick={() => pickDay(day)}
                    className={`mx-auto flex size-9 items-center justify-center rounded-full text-13 font-semibold transition-colors disabled:opacity-30 ${
                      edge
                        ? "bg-foreground text-background"
                        : within
                          ? "bg-muted text-foreground"
                          : "text-foreground hover:bg-muted"
                    }`}
                  >
                    {index + 1}
                  </button>
                );
              })}
            </div>
          </>
        ) : (
          <>
            <div className="mb-4 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setView({ ...view, y: view.y - 1 })}
                aria-label={t("calendar.previous")}
                className="flex size-9 items-center justify-center rounded-full text-muted-foreground hover:bg-muted"
              >
                <ChevronLeft size={18} />
              </button>
              <div className="flex items-center gap-3 text-13">
                {[view.y - 1, view.y, view.y + 1].map((year) => (
                  <button
                    key={year}
                    type="button"
                    onClick={() => setView({ ...view, y: year })}
                    className={
                      year === view.y
                        ? "rounded-md bg-muted px-2 py-1 font-semibold"
                        : "px-2 py-1 text-muted-foreground hover:text-foreground"
                    }
                  >
                    {year}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setView({ ...view, y: view.y + 1 })}
                aria-label={t("calendar.next")}
                className="flex size-9 items-center justify-center rounded-full text-muted-foreground hover:bg-muted"
              >
                <ChevronRight size={18} />
              </button>
            </div>

            <div className="grid grid-cols-4 gap-1">
              {monthNames.map((name, index) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => {
                    setView({ ...view, m: index + 1 });
                    setMode("grid");
                  }}
                  className={`rounded-lg px-2 py-2 text-12 hover:bg-muted ${
                    index + 1 === view.m ? "bg-muted font-semibold" : ""
                  }`}
                >
                  {name}
                </button>
              ))}
            </div>
          </>
        )}

        <div className="mt-4 flex items-center justify-between border-t border-border pt-3">
          <span className="text-11 text-muted-foreground">
            {pending.from
              ? pending.to && pending.to !== pending.from
                ? `${displayDate(pending.from)} – ${displayDate(pending.to)}`
                : displayDate(pending.from)
              : ""}
          </span>
          <button
            type="button"
            disabled={!pending.from}
            onClick={() => {
              if (!pending.from) return;
              onPickRange({
                from: pending.from,
                to: pending.to && pending.to >= pending.from ? pending.to : pending.from,
              });
            }}
            className="inline-flex h-9 items-center rounded-lg bg-foreground px-4 text-12 font-semibold text-background disabled:opacity-40"
          >
            {t("workspace.perf.apply")}
          </button>
        </div>
      </div>
    </div>
  );
}

/** The window a quick choice means, in plain PK days. */
export function presetRangeFor(key: PresetKey, today: string): DayRange {
  const weekStart = pkAddDays(today, -new Date(`${today}T12:00:00Z`).getUTCDay());
  const monthStart = `${today.slice(0, 7)}-01`;
  const lastMonthStart = pkAddDays(monthStart, -1).slice(0, 7) + "-01";
  const year = today.slice(0, 4);
  switch (key) {
    case "yesterday":
      return { from: pkAddDays(today, -1), to: pkAddDays(today, -1) };
    case "thisWeek":
      return { from: weekStart, to: today };
    case "lastWeek":
      return { from: pkAddDays(weekStart, -7), to: pkAddDays(weekStart, -1) };
    case "thisMonth":
      return { from: monthStart, to: today };
    case "lastMonth":
      return { from: lastMonthStart, to: pkAddDays(monthStart, -1) };
    case "thisYear":
      return { from: `${year}-01-01`, to: today };
    case "lastYear":
      return { from: `${Number(year) - 1}-01-01`, to: `${Number(year) - 1}-12-31` };
    case "today":
    default:
      return { from: today, to: today };
  }
}
