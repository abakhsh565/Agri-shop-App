import { useEffect, useRef, useState } from "react";
import { tNow } from "@/lib/i18n";

interface NumberStepperProps {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** `sm` for a field that sits inside a sheet row; `md` for a standalone control. */
  size?: "sm" | "md";
  /** Width of the whole plate. A count needs less room than a quantity. */
  width?: number | string;
  /** The number the field holds, e.g. "Days" or "Reminders" — read by a screen reader. */
  ariaLabel?: string;
  /** Test handle for the input itself, so a lane can still type a value directly. */
  inputTestId?: string;
  /**
   * Report each typed digit as it is entered, instead of only on blur/Enter.
   *
   * The draft stays (the field must be able to show "" and "0" while a number is being typed),
   * but the form hears about it as it happens. That matters when the form GROWS in response to
   * this value: a section that mounts only on blur moves everything below it during the very
   * tap that caused the blur, and the browser then delivers the pointerup somewhere else — the
   * button never receives a click. Measured on Add Product: typing 50 in stock and tapping Save
   * created nothing, because the payment block mounted under the finger (2026-12-03).
   */
  live?: boolean;
  disabled?: boolean;
}

/**
 * A number that is stepped, not spun.
 *
 * The browser's own number field brings two 8px arrows painted in the platform's colours, they
 * sit on top of the value on a phone, and they cannot be styled. This is the app's own control:
 * one rounded plate, a minus key, the number, a plus key — the same shape the quantity counter
 * uses in the cart, small enough to sit in a reminder row beside its label.
 *
 * The number is an ordinary text box with a numeric keyboard, so it is still typed directly
 * (a shopkeeper who knows the number should not have to tap a plus fifteen times), and the
 * step buttons move it by one, clamped to the field's own floor and ceiling.
 *
 * Sizes are deliberately not fixed: `width` lets a two-digit day count stay compact while a
 * stock threshold gets the room its three digits need.
 */
export default function NumberStepper({
  value,
  onChange,
  min = 0,
  max,
  step = 1,
  size = "sm",
  width = 116,
  ariaLabel,
  inputTestId,
  live = false,
  disabled = false,
}: NumberStepperProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // A value changed from outside (a form reset, a schedule loaded) is what the field shows.
    if (draft !== null && document.activeElement !== inputRef.current) setDraft(null);
  }, [value, draft]);

  const clamp = (n: number) => {
    const stepped = Math.round(n / step) * step;
    const floor = Math.max(min, stepped);
    return Math.round((max != null ? Math.min(floor, max) : floor) * 1000) / 1000;
  };

  const commit = (raw: string) => {
    const parsed = Number(raw.replace(/[^\d.-]/g, ""));
    if (Number.isFinite(parsed)) onChange(clamp(parsed));
    setDraft(null);
  };

  // The centre number must always be readable. A plate narrower than its two keys plus a digit
  // was the "minus and plus show, the number does not" bug in the reminder sheet: 92px of plate
  // held 2x32px keys and left 20px for the value. The keys are round (48/46px targets) and the
  // plate refuses to be narrower than the keys plus room for the number.
  const height = size === "sm" ? 44 : 48;
  const key = size === "sm" ? 40 : 46;
  const plateWidth =
    typeof width === "number" ? Math.max(width, key * 2 + 44) : width;

  return (
    <div
      className="ds-stepper inline-flex items-center shrink-0 rounded-full p-0.5"
      style={{ background: "var(--surface-2)", height, width: plateWidth }}
      data-testid={inputTestId ? `${inputTestId}-stepper` : undefined}
    >
      <button
        type="button"
        onClick={() => onChange(clamp(value - step))}
        disabled={disabled || value <= min}
        aria-label={tNow("common.decrease")}
        className="flex items-center justify-center shrink-0 rounded-full ds-pressable disabled:opacity-30"
        style={{ height: key, width: key, background: "var(--background)", color: "var(--text-primary)" }}
      >
        <span className="font-semibold leading-none" style={{ fontSize: 16 }}>−</span>
      </button>

      <input
        ref={inputRef}
        type="text"
        inputMode="numeric"
        value={draft ?? String(value)}
        onChange={(e) => {
          const next = e.target.value.replace(/[^\d.]/g, "");
          setDraft(next);
          if (live && next.trim() !== "") {
            const typed = Number(next);
            if (Number.isFinite(typed)) onChange(clamp(typed));
          }
        }}
        onFocus={() => { setDraft(String(value)); requestAnimationFrame(() => inputRef.current?.select()); }}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); commit((e.target as HTMLInputElement).value); }
          if (e.key === "ArrowUp") { e.preventDefault(); onChange(clamp(value + step)); setDraft(null); }
          if (e.key === "ArrowDown") { e.preventDefault(); onChange(clamp(value - step)); setDraft(null); }
        }}
        disabled={disabled}
        aria-label={ariaLabel}
        data-testid={inputTestId}
        className="flex-1 min-w-0 h-full bg-transparent text-center font-semibold outline-none tabular-nums"
        style={{ color: "var(--text-primary)", fontSize: 15, border: "none", height: "100%" }}
      />

      <button
        type="button"
        onClick={() => onChange(clamp(value + step))}
        disabled={disabled || (max != null && value >= max)}
        aria-label={tNow("common.increase")}
        className="flex items-center justify-center shrink-0 rounded-full ds-pressable disabled:opacity-30"
        style={{ height: key, width: key, background: "var(--background)", color: "var(--text-primary)" }}
      >
        <span className="font-semibold leading-none" style={{ fontSize: 16 }}>+</span>
      </button>
    </div>
  );
}
