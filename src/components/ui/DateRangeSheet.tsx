import { useEffect, useMemo, useState } from "react";
import Sheet from "@/components/ui/Sheet";
import DateField from "@/components/ui/DateField";
import CalendarGrid from "@/components/ui/CalendarGrid";
import { useT } from "@/lib/i18n";
import { pkAddDays, pkMonthStartOf, pkWeekStart } from "@/lib/pkDate";

/**
 * Pick a hand-entered window: From and To, no future dates, no backwards range.
 *
 * ON A LAPTOP IT IS ONE PANEL, THE WAY A WEB REPORT ASKS FOR A PERIOD.
 *
 * Quick ranges down the leading edge, the month on the right, and the two ends under it. A person
 * filtering a report says "this month" far more often than they pick two days, so the common
 * answer is one click and the calendar is there for the rest. The panel stays open while the pair
 * is built, and the apply button is the only thing that changes the screen.
 *
 * The phone keeps exactly what it had: two fields and the two buttons in a sheet at the bottom,
 * where a thumb reaches. Every new part of this file is hidden below 1024px.
 *
 * `max` is today, and it is enforced twice: the grid refuses later days, and the change handler
 * drops a typed one. The ledger has no rows in the future, so a later To could only make the
 * figures look like they cover more than they do.
 */
interface DateRangeSheetProps {
  open: boolean;
  from: string;
  to: string;
  /** YYYY-MM-DD in the shop's timezone — the newest day the range may end on. */
  max: string;
  onClose: () => void;
  onApply: (from: string, to: string) => void;
  onClear: () => void;
}

interface QuickRange {
  id: string;
  labelKey: string;
  from: string;
  to: string;
}

export default function DateRangeSheet({ open, from, to, max, onClose, onApply, onClear }: DateRangeSheetProps) {
  const t = useT();
  const [draftFrom, setDraftFrom] = useState(from);
  const [draftTo, setDraftTo] = useState(to);
  /** Which end the next day clicked in the grid belongs to. */
  const [side, setSide] = useState<"from" | "to">("from");

  // Reopening starts from what the screen is actually showing, not from the last abandoned draft.
  // A default "To" past today is clamped rather than shown: the month's last day can be tomorrow
  // (a screen opened on the 30th of a 31-day month), and a range that ends in the future fails the
  // input's own validity with no explanation. The draft is the one thing Apply reads, so clamping
  // here is what makes the button trustworthy.
  useEffect(() => {
    if (open) {
      setDraftFrom(from > max ? max : from);
      setDraftTo(to > max ? max : to);
      setSide("from");
    }
  }, [open, from, to, max]);

  const quick = useMemo<QuickRange[]>(() => {
    const weekStart = pkWeekStart();
    const monthStart = pkMonthStartOf(max);
    const lastMonthStart = pkMonthStartOf(max, -1);
    const year = Number(max.slice(0, 4));
    return [
      { id: "today", labelKey: "period.today", from: max, to: max },
      { id: "yesterday", labelKey: "dateRange.yesterday", from: pkAddDays(max, -1), to: pkAddDays(max, -1) },
      { id: "week", labelKey: "dateRange.thisWeek", from: weekStart, to: max },
      { id: "last-week", labelKey: "dateRange.lastWeek", from: pkAddDays(weekStart, -7), to: pkAddDays(weekStart, -1) },
      { id: "month", labelKey: "dateRange.thisMonth", from: monthStart, to: max },
      { id: "last-month", labelKey: "dateRange.lastMonth", from: lastMonthStart, to: pkAddDays(monthStart, -1) },
      { id: "year", labelKey: "dateRange.thisYear", from: `${year}-01-01`, to: max },
      { id: "last-year", labelKey: "dateRange.lastYear", from: `${year - 1}-01-01`, to: `${year - 1}-12-31` },
    ];
  }, [max]);

  /** A day clicked in the grid goes to the end being built, then hands over to the other end. */
  function pickDay(day: string) {
    if (side === "from") {
      setDraftFrom(day);
      if (draftTo && day > draftTo) setDraftTo(day);
      setSide("to");
      return;
    }
    setDraftTo(day);
    if (draftFrom && day < draftFrom) setDraftFrom(day);
    setSide("from");
  }

  const valid = Boolean(draftFrom && draftTo) && draftFrom <= max && draftTo <= max && draftFrom <= draftTo;
  const activeQuick = quick.find((entry) => entry.from === draftFrom && entry.to === draftTo)?.id;

  // This panel collects two values, so it keeps the visible close: the scrim and Escape dismiss
  // it, but neither is a thing the reader can see.
  return (
    <Sheet
      open={open}
      title={t("admin.selectDateRange")}
      onClose={onClose}
      popover
      popoverWidth={720}
      popoverHeight={580}
    >
      <div className="px-5 pb-4 lg:grid lg:grid-cols-[188px_minmax(0,1fr)] lg:px-0 lg:pb-0">
        {/* Quick ranges: the answer most periods are, one click each. */}
        <div className="hidden border-e border-border p-2 lg:flex lg:flex-col lg:gap-0.5">
          <p className="px-3 pb-1.5 pt-1 text-10 font-semibold uppercase tracking-wide text-muted-foreground">
            {t("dateRange.presets")}
          </p>
          {quick.map((entry) => {
            const chosen = entry.id === activeQuick;
            return (
              <button
                key={entry.id}
                type="button"
                data-testid={`range-quick-${entry.id}`}
                onClick={() => {
                  setDraftFrom(entry.from);
                  setDraftTo(entry.to);
                }}
                className={`flex h-9 items-center rounded-lg px-3 text-start text-13 transition-colors ${
                  chosen
                    ? "bg-muted font-semibold text-foreground"
                    : "text-[var(--text-secondary)] hover:bg-muted hover:text-foreground"
                }`}
              >
                {t(entry.labelKey)}
              </button>
            );
          })}
          <button
            type="button"
            data-testid="range-quick-custom"
            onClick={() => setSide("from")}
            className={`mt-1 flex h-9 items-center rounded-lg px-3 text-start text-13 transition-colors ${
              activeQuick ? "text-[var(--text-secondary)] hover:bg-muted hover:text-foreground" : "bg-muted font-semibold text-foreground"
            }`}
          >
            {t("dateRange.custom")}
          </button>
        </div>

        <div className="lg:p-4">
          {/* The month, where a web period picker puts it. */}
          <div className="hidden lg:block lg:pb-3">
            <CalendarGrid
              value={side === "to" && draftTo ? draftTo : draftFrom}
              min={undefined}
              max={max}
              rangeFrom={draftFrom}
              rangeTo={draftTo}
              onPick={pickDay}
            />
          </div>

          <div className="flex gap-3">
            <div className="flex-1 min-w-0">
              <span className="ds-section-label block mb-1">
                {t("dateRange.start")}
              </span>
              <DateField
                value={draftFrom}
                max={draftTo || max}
                onChange={(next) => {
                  setDraftFrom(next);
                  if (next && draftTo && next > draftTo) setDraftTo(next);
                }}
                testId="range-from"
              />
            </div>
            <div className="flex-1 min-w-0">
              <span className="ds-section-label block mb-1">{t("dateRange.end")}</span>
              <DateField
                value={draftTo}
                min={draftFrom || undefined}
                max={max}
                onChange={setDraftTo}
                testId="range-to"
              />
            </div>
          </div>

          <div className="mt-3 flex gap-2 lg:justify-end">
            <button
              type="button"
              onClick={onClear}
              data-testid="range-clear"
              className="h-11 flex-1 rounded-full px-4 text-13 font-semibold ds-pressable lg:flex-none"
              style={{ background: "var(--surface-2)", color: "var(--text-secondary)" }}
            >
              {t("reports.clear")}
            </button>
            <button
              type="button"
              onClick={() => onApply(draftFrom, draftTo)}
              disabled={!valid}
              data-testid="range-apply"
              className="h-11 flex-1 rounded-full px-5 text-13 font-bold ds-pressable disabled:opacity-45 lg:flex-none"
              style={{ background: "var(--text-primary)", color: "var(--background)" }}
            >
              {t("reports.apply")}
            </button>
          </div>
        </div>
      </div>
    </Sheet>
  );
}
