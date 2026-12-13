import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

/**
 * The owner's watched conditions — "tell me when", not "remind me on".
 *
 * A payment reminder (`paymentReminders.ts`) is a diary line: one payment, one day. A rule is the
 * other kind of reminder: it names a condition in the books and the database reads it whenever the
 * reminder screen opens. The app has no scheduler, so nothing here claims a notification was
 * delivered; `evaluateReminderRules` is called by the screen and its result is what is shown.
 *
 * DUPLICATES ARE THE DATABASE'S JOB. An open alert is unique per rule and subject (0349's partial
 * index), and evaluation also closes the alerts whose subject no longer matches. This module never
 * filters for that itself: two screens evaluating at once must still produce one alert.
 */

export type ReminderTrigger =
  | "credit_threshold"
  | "overdue"
  | "supplier_due"
  | "stock_low"
  | "expiry"
  | "inactivity"
  | "sales_threshold"
  | "expense_threshold"
  | "accounts_incomplete";

export type RuleRepeatUnit = "day" | "week" | "month";

export interface ReminderRule {
  id: string;
  name: string;
  triggerType: ReminderTrigger;
  threshold: number;
  windowDays: number;
  repeatEvery: number;
  repeatUnit: RuleRepeatUnit;
  isActive: boolean;
  lastCheckedOn: string | null;
  /** When the owner made the reminder (`created_at`, 0351). */
  createdAt: string;
  openEvents: number;
}

export interface ReminderRuleEvent {
  id: string;
  ruleId: string;
  ruleName: string;
  triggerType: ReminderTrigger;
  subjectKey: string;
  subjectId: string | null;
  subjectName: string | null;
  amount: number | null;
  detail: string | null;
  status: "open" | "resolved";
  resolution: "owner" | "condition_cleared" | null;
  firedAt: string;
  resolvedAt: string | null;
}

interface RawRule {
  id: string;
  name: string;
  trigger_type: string;
  threshold: number | string | null;
  window_days: number | string | null;
  repeat_every: number | string | null;
  repeat_unit: string | null;
  is_active: boolean | null;
  last_checked_on: string | null;
  created_at: string;
  open_events: number | string | null;
}

interface RawEvent {
  id: string;
  rule_id: string;
  rule_name: string;
  trigger_type: string;
  subject_key: string;
  subject_id: string | null;
  subject_name: string | null;
  amount: number | string | null;
  detail: string | null;
  status: string;
  resolution: string | null;
  fired_at: string;
  resolved_at: string | null;
}

/** Every condition the builder offers, in the order the sheet lists them. */
export const REMINDER_TRIGGERS: ReminderTrigger[] = [
  "credit_threshold",
  "overdue",
  "supplier_due",
  "stock_low",
  "expiry",
  "inactivity",
  "sales_threshold",
  "expense_threshold",
  "accounts_incomplete",
];

/**
 * The conditions that compare a number (so the form shows a value field).
 *
 * `stock_low` belongs here: the evaluator reads `threshold` as the watch line and falls back to the
 * product's own low-stock level only when it is zero (0349). Without it in this list the number was
 * silently dropped on save, so "tell me when stock is low" could never say how low.
 */
export const THRESHOLD_TRIGGERS: ReminderTrigger[] = [
  "credit_threshold",
  "supplier_due",
  "stock_low",
  "sales_threshold",
  "expense_threshold",
];

/**
 * The conditions that look back over a period (so the builder shows the day window).
 *
 * Sales and expenses belong here too: the evaluator already sums them over `window_days`, so a
 * "sales below a line" reminder that did not ask for the window would silently mean one day. The
 * form asks the owner for the period instead of assuming it.
 */
export const WINDOW_TRIGGERS: ReminderTrigger[] = [
  "overdue",
  "expiry",
  "inactivity",
  "sales_threshold",
  "expense_threshold",
];

const TRIGGER_SET = new Set<string>(REMINDER_TRIGGERS);

export function isReminderTrigger(value: string): value is ReminderTrigger {
  return TRIGGER_SET.has(value);
}

function useRows<T>(read: () => Promise<T>, deps: unknown[]): {
  rows: T | null;
  failed: boolean;
  retry: () => void;
} {
  const [rows, setRows] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setFailed(false);
    read()
      .then((value) => {
        if (live) setRows(value);
      })
      .catch(() => {
        if (!live) return;
        // 0349 missing (an environment that has not caught up) draws no rules, never a false
        // "nothing to watch": the screen shows the reason instead.
        setRows(null);
        setFailed(true);
      });
    return () => {
      live = false;
    };
    // The caller names the read's own dependencies; the function is rebuilt with them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt, ...deps]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return { rows, failed, retry };
}

export function useReminderRules(): {
  rules: ReminderRule[] | null;
  failed: boolean;
  retry: () => void;
} {
  const { rows, failed, retry } = useRows(async () => {
    const { data, error } = await supabase.rpc("get_reminder_rules");
    if (error) throw new Error(error.message);
    return ((data as RawRule[] | null) ?? []).map((row): ReminderRule => ({
      id: row.id,
      name: row.name,
      triggerType: (isReminderTrigger(row.trigger_type) ? row.trigger_type : "credit_threshold") as ReminderTrigger,
      threshold: Number(row.threshold ?? 0),
      windowDays: Number(row.window_days ?? 0),
      repeatEvery: Number(row.repeat_every ?? 1),
      repeatUnit: (row.repeat_unit ?? "day") as RuleRepeatUnit,
      isActive: row.is_active !== false,
      lastCheckedOn: row.last_checked_on,
      createdAt: row.created_at,
      openEvents: Number(row.open_events ?? 0),
    }));
  }, []);
  return { rules: rows, failed, retry };
}

export function useReminderRuleEvents(includeResolved: boolean): {
  events: ReminderRuleEvent[] | null;
  failed: boolean;
  retry: () => void;
} {
  const { rows, failed, retry } = useRows(async () => {
    const { data, error } = await supabase.rpc("get_reminder_rule_events", {
      p_include_resolved: includeResolved,
    });
    if (error) throw new Error(error.message);
    return ((data as RawEvent[] | null) ?? []).map((row): ReminderRuleEvent => ({
      id: row.id,
      ruleId: row.rule_id,
      ruleName: row.rule_name,
      triggerType: (isReminderTrigger(row.trigger_type) ? row.trigger_type : "credit_threshold") as ReminderTrigger,
      subjectKey: row.subject_key,
      subjectId: row.subject_id,
      subjectName: row.subject_name,
      amount: row.amount == null ? null : Number(row.amount),
      detail: row.detail,
      status: row.status === "resolved" ? "resolved" : "open",
      resolution: row.resolution === "owner" || row.resolution === "condition_cleared" ? row.resolution : null,
      firedAt: row.fired_at,
      resolvedAt: row.resolved_at,
    }));
  }, [includeResolved]);
  return { events: rows, failed, retry };
}

/**
 * Ask the database to read the books now and write what the rules found. Returns how many new
 * alerts were written. The caller reloads both lists when the number is above zero — and also when
 * it is zero, because alerts can have been resolved by the same run.
 */
export async function evaluateReminderRules(): Promise<number> {
  const { data, error } = await supabase.rpc("evaluate_reminder_rules");
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}

export interface SaveReminderRuleInput {
  id?: string | null;
  name: string;
  triggerType: ReminderTrigger;
  threshold: number;
  windowDays: number;
  repeatEvery: number;
  repeatUnit: RuleRepeatUnit;
  isActive: boolean;
}

export async function saveReminderRule(input: SaveReminderRuleInput): Promise<string> {
  const { data, error } = await supabase.rpc("save_reminder_rule", {
    p_name: input.name.trim(),
    p_trigger_type: input.triggerType,
    p_threshold: THRESHOLD_TRIGGERS.includes(input.triggerType) ? input.threshold : 0,
    p_window_days: WINDOW_TRIGGERS.includes(input.triggerType) ? input.windowDays : 0,
    p_repeat_every: Math.min(60, Math.max(1, input.repeatEvery || 1)),
    p_repeat_unit: input.repeatUnit,
    p_is_active: input.isActive,
    p_id: input.id ?? null,
  });
  if (error) throw new Error(error.message);
  return data as string;
}

export async function setReminderRuleActive(id: string, active: boolean): Promise<void> {
  const { error } = await supabase.rpc("set_reminder_rule_active", {
    p_id: id,
    p_active: active,
  });
  if (error) throw new Error(error.message);
}

export async function deleteReminderRule(id: string): Promise<void> {
  const { error } = await supabase.rpc("delete_reminder_rule", { p_id: id });
  if (error) throw new Error(error.message);
}

export async function resolveReminderRuleEvent(id: string, reopen = false): Promise<void> {
  const { error } = await supabase.rpc("resolve_reminder_rule_event", {
    p_id: id,
    p_reopen: reopen,
  });
  if (error) throw new Error(error.message);
}
