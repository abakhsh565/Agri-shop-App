import { useEffect, useMemo, useState } from "react";
import { Clock } from "lucide-react";
import Sheet from "@/components/ui/Sheet";
import Button from "@/components/ui/Button";
import { useT } from "@/lib/i18n";

/**
 * A time, chosen the way this app chooses things: a field, then a sheet.
 *
 * WHY NOT `<input type="time">`. The control is drawn by the browser: three tiny segments, the
 * platform's own order, and a picker whose design language is the operating system's rather than
 * the shop's. Beside the app's own calendar it looked like a different product, and on a phone the
 * segments are 14px tall. Here the field states the time the way every other field states its
 * value, and the answer is picked from hour, minute and AM/PM columns — whole 44px targets, in the
 * same sheet, with the result visible before it is applied.
 *
 * The value is `HH:mm` in 24-hour form, which is what the database and `new Date(\`…T…\`)` want;
 * the reader only ever sees 12-hour time ("10:30 am"), the same way the chat shows message times.
 */

function parse(value: string): { hour: number; minute: number; pm: boolean } | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) return null;
  const h24 = Number(match[1]);
  return { hour: h24 % 12 === 0 ? 12 : h24 % 12, minute: Number(match[2]), pm: h24 >= 12 };
}

/** The time a person reads: 10:30 am. Empty when nothing has been chosen. */
export function displayTime(value: string): string {
  const parsed = parse(value);
  if (!parsed) return "";
  return `${parsed.hour}:${String(parsed.minute).padStart(2, "0")} ${parsed.pm ? "pm" : "am"}`;
}

function toValue(hour: number, minute: number, pm: boolean): string {
  const h24 = pm ? (hour === 12 ? 12 : hour + 12) : hour === 12 ? 0 : hour;
  return `${String(h24).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

interface TimeFieldProps {
  /** HH:mm, or "" for a time not chosen yet. */
  value: string;
  onChange: (value: string) => void;
  /** The sheet's heading; defaults to "Choose time". */
  title?: string;
  ariaLabel?: string;
  testId?: string;
  className?: string;
  /** Minutes offered in the column. The value's own minute is always offered too. */
  minuteStep?: number;
}

export default function TimeField({
  value,
  onChange,
  title,
  ariaLabel,
  testId,
  className,
  minuteStep = 5,
}: TimeFieldProps) {
  const t = useT();
  const [open, setOpen] = useState(false);

  const seed = useMemo(() => {
    const parsed = parse(value);
    if (parsed) return parsed;
    // Nothing chosen yet: start at the next quarter hour, which is the soonest a person would
    // plausibly book a visit. The reader can still pick any hour, minute and half of the day.
    const now = new Date();
    const next = new Date(now.getTime() + (15 - (now.getMinutes() % 15)) * 60000);
    return {
      hour: next.getHours() % 12 === 0 ? 12 : next.getHours() % 12,
      minute: next.getMinutes(),
      pm: next.getHours() >= 12,
    };
  }, [value]);

  const [hour, setHour] = useState(seed.hour);
  const [minute, setMinute] = useState(seed.minute);
  const [pm, setPm] = useState(seed.pm);

  useEffect(() => {
    if (!open) return;
    setHour(seed.hour);
    setMinute(seed.minute);
    setPm(seed.pm);
  }, [open, seed]);

  const minutes = useMemo(() => {
    const list: number[] = [];
    for (let m = 0; m < 60; m += minuteStep) list.push(m);
    if (!list.includes(seed.minute)) list.push(seed.minute);
    return list.sort((a, b) => a - b);
  }, [minuteStep, seed.minute]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={ariaLabel ?? t("timeField.title")}
        aria-haspopup="dialog"
        data-testid={testId}
        className={
          className ??
          "w-full h-12 rounded-[var(--radius-field)] border border-[var(--field-border)] px-3 flex items-center justify-between gap-2 text-13 text-start active:opacity-70"
        }
        style={{ background: "var(--field-bg)", color: value ? "var(--text-primary)" : "var(--text-tertiary)" }}
      >
        {/* A time is one token, not words to reorder: left-to-right even in Urdu, so 10:30 am
            never reads back as "am 10:30". */}
        <span className="truncate" dir="ltr">
          {value ? displayTime(value) : t("timeField.empty")}
        </span>
        <Clock size={15} className="shrink-0" style={{ color: "var(--text-secondary)" }} />
      </button>

      {/* A time is one answer, so on a laptop it opens beside its field, not over the screen. */}
      <Sheet
        open={open}
        title={title ?? t("timeField.title")}
        onClose={() => setOpen(false)}
        closeButton={false}
        popover
        popoverWidth={320}
      >
        <div className="px-4 pb-2" data-testid={testId ? `${testId}-sheet` : undefined}>
          <p className="text-center text-22 font-semibold tabular-nums mb-4" aria-live="polite" dir="ltr">
            {displayTime(toValue(hour, minute, pm))}
          </p>

          <div className="flex gap-2">
            <div className="flex-1 min-w-0 flex flex-col gap-2">
              <span className="ds-section-label">{t("timeField.hour")}</span>
              <div className="flex flex-col gap-1 max-h-44 overflow-y-auto ds-note-scroll" role="group" aria-label={t("timeField.hour")}>
                {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => (
                  <button
                    key={h}
                    type="button"
                    aria-pressed={hour === h}
                    onClick={() => setHour(h)}
                    className="h-10 shrink-0 rounded-[var(--radius-field)] text-13 font-semibold tabular-nums active:opacity-70"
                    style={
                      hour === h
                        ? { background: "var(--brand-tint)", color: "var(--brand-dark)" }
                        : { background: "transparent", color: "var(--text-secondary)" }
                    }
                  >
                    {h}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 min-w-0 flex flex-col gap-2">
              <span className="ds-section-label">{t("timeField.minute")}</span>
              <div className="flex flex-col gap-1 max-h-44 overflow-y-auto ds-note-scroll" role="group" aria-label={t("timeField.minute")}>
                {minutes.map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={minute === m}
                    onClick={() => setMinute(m)}
                    className="h-10 shrink-0 rounded-[var(--radius-field)] text-13 font-semibold tabular-nums active:opacity-70"
                    style={
                      minute === m
                        ? { background: "var(--brand-tint)", color: "var(--brand-dark)" }
                        : { background: "transparent", color: "var(--text-secondary)" }
                    }
                  >
                    {String(m).padStart(2, "0")}
                  </button>
                ))}
              </div>
            </div>

            <div className="w-[84px] shrink-0 flex flex-col gap-2">
              <span className="ds-section-label">&nbsp;</span>
              <div className="flex flex-col gap-1" role="group">
                {[
                  { key: false, label: t("timeField.am") },
                  { key: true, label: t("timeField.pm") },
                ].map((option) => (
                  <button
                    key={String(option.key)}
                    type="button"
                    aria-pressed={pm === option.key}
                    onClick={() => setPm(option.key)}
                    className="h-10 shrink-0 rounded-[var(--radius-field)] text-12 font-semibold active:opacity-70"
                    style={
                      pm === option.key
                        ? { background: "var(--brand-tint)", color: "var(--brand-dark)" }
                        : { background: "var(--tone-sunken)", color: "var(--text-secondary)" }
                    }
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <Button
            fullWidth
            className="mt-4"
            onClick={() => {
              onChange(toValue(hour, minute, pm));
              setOpen(false);
            }}
            testId={testId ? `${testId}-apply` : undefined}
          >
            {t("reports.apply")}
          </Button>
        </div>
      </Sheet>
    </>
  );
}
