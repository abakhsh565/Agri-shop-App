import { useEffect, useState } from "react";
import { usePaymentReminderBook, type PaymentReminder } from "@/lib/paymentReminders";
import {
  useReminderRules,
  useReminderRuleEvents,
  type ReminderRule,
  type ReminderRuleEvent,
} from "@/lib/reminderRules";
import { loadAllReminderConfigs, type CustomerReminderConfig } from "@/lib/reminderEngine";

/**
 * The three reminder books, read together.
 *
 * WHY THIS FILE EXISTS. The app already owns three reminder stores — the owner's payment diary
 * (`payment_reminders`), the conditions the shop watches (`reminder_rules`), and the credit chase
 * schedules on a customer (`reminder_configs`). A single Reminders page has to draw all three in
 * one list, so it needs one read that returns all three at once.
 *
 * WHY IT HOLDS NO RULES OF ITS OWN. It does not decide what is due, what a cadence means, or what
 * a row is called. Those answers already live in each store, and the page asks them. This module
 * only gathers, so a second copy of a rule cannot appear here and start disagreeing.
 */
export interface ReminderDesk {
  diary: PaymentReminder[] | null;
  rules: ReminderRule[] | null;
  /** Results the conditions match right now (open events only). */
  events: ReminderRuleEvent[] | null;
  /** Results already dealt with — the history behind a condition. */
  closed: ReminderRuleEvent[] | null;
  /** Every schedule that chases a customer's credit. */
  chases: CustomerReminderConfig[] | null;
  failed: boolean;
  loading: boolean;
  reload: () => void;
}

export function useReminderDesk(): ReminderDesk {
  const book = usePaymentReminderBook();
  const rules = useReminderRules();
  const events = useReminderRuleEvents(false);
  const closed = useReminderRuleEvents(true);

  const [chases, setChases] = useState<CustomerReminderConfig[] | null>(null);
  const [chaseFailed, setChaseFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    void loadAllReminderConfigs().then((rows) => {
      if (!live) return;
      setChases(rows);
      setChaseFailed(false);
    });
    return () => {
      live = false;
    };
  }, [attempt]);

  return {
    diary: book.rows,
    rules: rules.rules,
    events: events.events,
    closed: closed.events,
    chases,
    failed: book.failed || rules.failed || events.failed || closed.failed || chaseFailed,
    loading:
      book.rows === null ||
      rules.rules === null ||
      events.events === null ||
      closed.events === null ||
      chases === null,
    reload: () => {
      book.retry();
      rules.retry();
      events.retry();
      closed.retry();
      setAttempt((value) => value + 1);
    },
  };
}
