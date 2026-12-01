import type { LiveSignal, SignalCategory, SignalSeverity } from "@/lib/signalEngine";
import { formatCurrency } from "@/lib/formatters";
import type { ReminderRule, ReminderRuleEvent, ReminderTrigger } from "@/lib/reminderRules";

/**
 * The reminder results belong in the Action Center too.
 *
 * A result is already the thing the owner has to act on (a customer over their line, a supplier to
 * pay, a pack about to expire). Keeping it only on the reminders screen meant the same shop fact
 * had two homes and the Action Center could say "nothing critical" while a reminder was pointing
 * at a customer. These rows join the signal list so there is one place to work from.
 *
 * NO DUPLICATE ROWS. The signal engine already watches overdue credit, supplier payable, low stock
 * and expiry. A reminder on the same subject is the same fact, so a rule signal yields to the
 * engine's row instead of repeating it. Only conditions the engine does not compute (a chosen
 * credit line, a quiet customer, sales/expenses, the till) add a new row.
 *
 * PAUSED REMINDERS HAVE NO RESULTS. Only events whose rule is active are mapped, so switching a
 * reminder off removes its Action Center rows on the next read; the database also closes them
 * (0352), which makes the same thing true for every other reader.
 */

const TRIGGER_CATEGORY: Record<ReminderTrigger, SignalCategory> = {
  // `credit_limit` is the engine's own "outstanding reached a line" fact, so the merge below can
  // recognise that the same customer is already on the list and not print them twice.
  credit_threshold: "credit_limit",
  overdue: "overdue_credit",
  supplier_due: "supplier_payable",
  stock_low: "low_stock",
  expiry: "expiry_approaching",
  inactivity: "watched_condition",
  sales_threshold: "watched_condition",
  expense_threshold: "watched_condition",
  accounts_incomplete: "watched_condition",
};

const TRIGGER_SEVERITY: Record<ReminderTrigger, SignalSeverity> = {
  credit_threshold: "warning",
  overdue: "warning",
  supplier_due: "warning",
  stock_low: "warning",
  expiry: "warning",
  inactivity: "info",
  sales_threshold: "info",
  expense_threshold: "info",
  accounts_incomplete: "info",
};

const TRIGGER_ENTITY: Record<
  ReminderTrigger,
  "customer" | "company" | "variant" | "period"
> = {
  credit_threshold: "customer",
  overdue: "customer",
  supplier_due: "company",
  stock_low: "variant",
  expiry: "variant",
  inactivity: "customer",
  sales_threshold: "period",
  expense_threshold: "period",
  accounts_incomplete: "period",
};

const TRIGGER_KEY: Record<ReminderTrigger, string> = {
  credit_threshold: "smartReminder.trigger.credit_threshold",
  overdue: "smartReminder.trigger.overdue",
  supplier_due: "smartReminder.trigger.supplier_due",
  stock_low: "smartReminder.trigger.stock_low",
  expiry: "smartReminder.trigger.expiry",
  inactivity: "smartReminder.trigger.inactivity",
  sales_threshold: "smartReminder.trigger.sales_threshold",
  expense_threshold: "smartReminder.trigger.expense_threshold",
  accounts_incomplete: "smartReminder.trigger.accounts_incomplete",
};

/** The engine's categories, collapsed to the fact they describe. */
function engineGroup(category: SignalCategory): string {
  if (category === "overdue_credit" || category === "credit_limit" || category === "no_due_date") {
    return "credit";
  }
  if (category === "low_stock" || category === "out_of_stock") return "stock";
  return category;
}

export function buildRuleEventSignals(
  events: ReminderRuleEvent[],
  rules: ReminderRule[],
): LiveSignal[] {
  const active = new Set(rules.filter((rule) => rule.isActive).map((rule) => rule.id));
  return events
    .filter((event) => event.status === "open" && active.has(event.ruleId))
    .map((event) => {
      const trigger = event.triggerType;
      return {
        id: `rule-${event.id}`,
        category: TRIGGER_CATEGORY[trigger],
        severity: TRIGGER_SEVERITY[trigger],
        priority: TRIGGER_SEVERITY[trigger] === "warning" ? 55 : 30,
        entity_type: TRIGGER_ENTITY[trigger],
        entity_id: event.subjectId ?? event.subjectKey,
        entity_name: event.subjectName ?? event.ruleName,
        title: event.subjectName ?? event.ruleName,
        // A credit result names the balance it found; "Credit is high" alone made the owner open
        // the customer to learn the one number the reminder already knew.
        detailKey:
          trigger === "credit_threshold" && event.amount !== null
            ? "smartReminder.signal.credit"
            : TRIGGER_KEY[trigger],
        detailParams:
          trigger === "credit_threshold" && event.amount !== null
            ? { amount: formatCurrency(event.amount) }
            : undefined,
        value: event.amount ?? undefined,
        created_at: event.firedAt,
        signalAction: "view_entity",
      } satisfies LiveSignal;
    });
}

/**
 * Engine rows win over a reminder row about the same subject. The check is by entity and the fact
 * group, not by id, because the engine names the customer where the reminder names a bill.
 */
export function mergeRuleSignals(base: LiveSignal[], extra: LiveSignal[]): LiveSignal[] {
  const covered = new Set(
    base.map((signal) => `${signal.entity_type}:${signal.entity_id}:${engineGroup(signal.category)}`),
  );
  const added = extra.filter((signal) => {
    const group = engineGroup(signal.category);
    const key = `${signal.entity_type}:${signal.entity_id}:${group}`;
    if (covered.has(key)) return false;
    covered.add(key);
    return true;
  });
  return [...base, ...added];
}
