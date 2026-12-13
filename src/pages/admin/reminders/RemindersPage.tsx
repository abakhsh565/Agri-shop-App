import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import {
  BellRing,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  Pause,
  Pencil,
  Play,
  Plus,
  Trash2,
  Truck,
  UserRound,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import SearchBar from "@/components/ui/SearchBar";
import Input from "@/components/ui/Input";
import DateField from "@/components/ui/DateField";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import PaymentReminderSheet from "@/components/ui/PaymentReminderSheet";
import ReminderConfigSheet from "@/components/ui/ReminderConfigSheet";
import { SkeletonList } from "@/components/ui/Skeleton";
import { repeatWords } from "@/components/ui/PaymentReminderCard";
import { useT, type I18nKey } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { useReturnTo } from "@/lib/useReturnTo";
import { useUIStore } from "@/stores/uiStore";
import { useAuthStore } from "@/stores/authStore";
import { useCustomersStore } from "@/stores/customersStore";
import { useCompaniesStore } from "@/stores/companiesStore";
import { hasPermission } from "@/lib/tenantContext";
import { pkToday } from "@/lib/pkDate";
import { formatCurrency } from "@/lib/formatters";
import {
  deletePaymentReminder,
  reminderParty,
  reminderWhen,
  savePaymentReminder,
  setPaymentReminderStatus,
  type PaymentReminder,
} from "@/lib/paymentReminders";
import {
  evaluateReminderRules,
  deleteReminderRule,
  resolveReminderRuleEvent,
  saveReminderRule,
  setReminderRuleActive,
  THRESHOLD_TRIGGERS,
  WINDOW_TRIGGERS,
  type ReminderRule,
  type ReminderTrigger,
  type RuleRepeatUnit,
} from "@/lib/reminderRules";
import {
  deleteReminderConfig,
  loadReminderLogs,
  saveReminderConfig,
  type CustomerReminderConfig,
} from "@/lib/reminderEngine";
import { reminderName } from "@/pages/admin/reminders/ReminderBuilderPage";
import { useCompletePaymentReminder } from "@/hooks/useCompletePaymentReminder";
import { useReminderDesk } from "@/lib/reminderDesk";
import type { ReminderConfig } from "@/types";

/**
 * Reminders — one page for every promise the shop makes to itself.
 *
 * THE PRODUCT, IN ONE SENTENCE. An owner adds one thing at a time — "give Ahmed 50,000 on Friday",
 * "tell me when urea runs low", "keep asking Imran for the old bill" — and sees the result in one
 * list ordered by when it needs them.
 *
 * THREE KINDS, BECAUSE THE ENGINE HAS THREE. A reminder is either a day ("collect on Friday"), a
 * condition ("when stock is low"), or a chase ("keep asking until paid"). That is the only choice
 * the owner makes, and it is made with three words, not thirteen.
 *
 * WHY ADDING STARTS ON THE PAGE. One line says "Add a reminder". Tapping it opens a small panel in
 * place with a title and two rows. Nothing covers the list, nothing is asked that the kind does not
 * need, and the optional parts (amount, repeat, note) sit behind one "More options" line.
 *
 * WHY A ROW OPENS IN PLACE. Tapping a reminder shows everything stored about it — every value, the
 * results it found, the messages it sent — plus its actions, without leaving the list.
 *
 * WHAT IS REUSED. Saving goes through `save_payment_reminder`, `save_reminder_rule`,
 * `set_reminder_rule_active`, `resolve_reminder_rule_event` and `saveReminderConfig`. The name comes
 * from `reminderName`. The customer detail screen and the payment reminder book are untouched.
 */

/* ── the three kinds ─────────────────────────────────────────────────────── */

type Mode = "payment" | "watch" | "chase";

const REPEATS: Array<{ unit: "none" | "day" | "week" | "month"; label: I18nKey }> = [
  { unit: "none", label: "remindersDesk.repeatOnce" },
  { unit: "day", label: "remindersDesk.repeatDaily" },
  { unit: "week", label: "remindersDesk.repeatWeekly" },
  { unit: "month", label: "remindersDesk.repeatMonthly" },
];

const CADENCES: Array<{ unit: RuleRepeatUnit; label: I18nKey }> = [
  { unit: "day", label: "remindersDesk.repeatDaily" },
  { unit: "week", label: "remindersDesk.repeatWeekly" },
  { unit: "month", label: "remindersDesk.repeatMonthly" },
];

const ANCHOR_KEY: Record<ReminderConfig["anchor"], I18nKey> = {
  after_credit: "reminder.afterCredit",
  before_due: "reminder.beforeDueDate",
  after_due: "reminder.afterDueDate",
  before_harvest: "reminder.beforeHarvest",
};

const CHASE_REPEAT_KEY: Record<ReminderConfig["repeat"], I18nKey> = {
  once: "reminder.oneTime",
  interval: "reminder.every",
  escalate: "reminder.escalating",
};

const ENDS_KEY: Record<ReminderConfig["ends"], I18nKey> = {
  paid: "remindersDesk.endsPaid",
  date: "remindersDesk.endsOn",
  count: "remindersDesk.endsAfter",
};

const TRIGGER_KEY: Record<ReminderTrigger, I18nKey> = {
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

/** The order the shop owner thinks in: money in, money out, stock, then the rest. */
const TRIGGER_ORDER: ReminderTrigger[] = [
  "overdue",
  "credit_threshold",
  "inactivity",
  "supplier_due",
  "expense_threshold",
  "stock_low",
  "expiry",
  "sales_threshold",
  "accounts_incomplete",
];

/** Money conditions print a currency; every other number is a quantity or a count. */
const MONEY_TRIGGERS: ReminderTrigger[] = [
  "credit_threshold",
  "supplier_due",
  "sales_threshold",
  "expense_threshold",
];

type Tone = "late" | "due" | "quiet" | "paused" | "done";

interface DeskRow {
  key: string;
  kind: "diary" | "rule" | "chase";
  title: string;
  meta: string;
  tone: Tone;
  found: number;
  dueOn: string | null;
  diary?: PaymentReminder;
  rule?: ReminderRule;
  chase?: CustomerReminderConfig;
}

function valueText(value: number, trigger: ReminderTrigger): string {
  return MONEY_TRIGGERS.includes(trigger) ? formatCurrency(value) : String(value);
}

function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export default function RemindersPage() {
  const t = useT();
  const base = useShellBase();
  const navigate = useNavigate();
  const returnTo = useReturnTo(`${base}/more`);
  const isOwner = useAuthStore((s) => s.user?.membershipRole === "owner");
  const { addToast } = useUIStore();

  const customers = useCustomersStore((s) => s.customers);
  const customersReady = useCustomersStore((s) => s.ready);
  const loadCustomers = useCustomersStore((s) => s.load);
  const companies = useCompaniesStore((s) => s.companies);
  const companiesReady = useCompaniesStore((s) => s.ready);
  const loadCompanies = useCompaniesStore((s) => s.load);

  const today = pkToday();
  const desk = useReminderDesk();
  const completeDiary = useCompletePaymentReminder();

  /* ── add a reminder ── */
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>("payment");
  const [title, setTitle] = useState("");
  const [trigger, setTrigger] = useState<ReminderTrigger>("overdue");
  const [who, setWho] = useState<{ id: string; name: string; kind: "customer" | "supplier" } | null>(null);
  const [whoOpen, setWhoOpen] = useState(false);
  const [whoSearch, setWhoSearch] = useState("");
  const [amount, setAmount] = useState("");
  const [days, setDays] = useState("");
  const [day, setDay] = useState(today);
  const [repeat, setRepeat] = useState<"none" | "day" | "week" | "month">("none");
  const [cadence, setCadence] = useState<RuleRepeatUnit>("week");
  const [note, setNote] = useState("");
  const [more, setMore] = useState(false);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);

  /* ── the list ── */
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [showResting, setShowResting] = useState(false);
  const [editing, setEditing] = useState<PaymentReminder | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [chaseSheet, setChaseSheet] = useState<{ customerId: string; config: ReminderConfig | null } | null>(null);
  const [deleting, setDeleting] = useState<DeskRow | null>(null);
  const [working, setWorking] = useState(false);
  const [snoozeFor, setSnoozeFor] = useState<DeskRow | null>(null);
  const [logs, setLogs] = useState<Record<string, Array<{ id: string; channel: string; tone: string; sentAt: string }>>>({});

  const evaluated = useRef(false);
  const reloadRef = useRef(desk.reload);
  reloadRef.current = desk.reload;

  useEffect(() => {
    if (!customersReady) void loadCustomers();
    if (!companiesReady) void loadCompanies();
  }, [customersReady, loadCustomers, companiesReady, loadCompanies]);

  /* No scheduler exists: opening this page is when the conditions are read. One run a visit. */
  useEffect(() => {
    if (!isOwner || evaluated.current) return;
    evaluated.current = true;
    evaluateReminderRules()
      .then(() => reloadRef.current())
      .catch(() => undefined);
  }, [isOwner]);

  const nameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const customer of customers) map.set(customer.id, customer.name);
    for (const company of companies) map.set(company.id, company.name);
    return map;
  }, [customers, companies]);

  const outstandingById = useMemo(() => {
    const map = new Map<string, number>();
    for (const customer of customers) map.set(customer.id, customer.outstandingBalance);
    return map;
  }, [customers]);

  const rows = useMemo<DeskRow[]>(() => {
    const out: DeskRow[] = [];

    for (const reminder of desk.diary ?? []) {
      const when = reminderWhen(reminder, today);
      out.push({
        key: `diary-${reminder.id}`,
        kind: "diary",
        title: reminder.title,
        // A private note carries its own words in the title; printing them twice is noise.
        meta:
          [
            reminderParty(reminder) === reminder.title ? null : reminderParty(reminder),
            reminder.amount == null ? null : formatCurrency(reminder.amount),
            reminder.repeatUnit === "none" ? null : repeatWords(reminder.repeatUnit, reminder.repeatEvery, t),
          ]
            .filter(Boolean)
            .join(" · ") || "",
        tone:
          reminder.status !== "upcoming"
            ? "done"
            : when.late
              ? "late"
              : when.dueToday
                ? "due"
                : "quiet",
        found: 0,
        dueOn: when.on,
        diary: reminder,
      });
    }

    const foundByRule = new Map<string, number>();
    for (const event of desk.events ?? []) {
      foundByRule.set(event.ruleId, (foundByRule.get(event.ruleId) ?? 0) + 1);
    }

    for (const rule of desk.rules ?? []) {
      const found = foundByRule.get(rule.id) ?? 0;
      const cadenceWords =
        rule.repeatEvery <= 1
          ? t(rule.repeatUnit === "day" ? "remindersDesk.repeatDaily" : rule.repeatUnit === "week" ? "remindersDesk.repeatWeekly" : "remindersDesk.repeatMonthly")
          : t("smartReminder.every", {
              n: rule.repeatEvery,
              unit: t(
                rule.repeatUnit === "day"
                  ? "smartReminder.unit.day"
                  : rule.repeatUnit === "week"
                    ? "smartReminder.unit.week"
                    : "smartReminder.unit.month",
              ),
            });
      out.push({
        key: `rule-${rule.id}`,
        kind: "rule",
        title: rule.name,
        meta: found > 0 ? `${cadenceWords} · ${t("remindersDesk.foundCount", { n: found })}` : cadenceWords,
        tone: !rule.isActive ? "paused" : found > 0 ? "due" : "quiet",
        found,
        dueOn: null,
        rule,
      });
    }

    for (const chase of desk.chases ?? []) {
      out.push({
        key: `chase-${chase.id}`,
        kind: "chase",
        title: nameById.get(chase.customerId) ?? t("common.customer"),
        meta: `${chase.startDays} ${t("reminder.days")} ${t(ANCHOR_KEY[chase.anchor])} · ${t(CHASE_REPEAT_KEY[chase.repeat])}`,
        tone: chase.enabled ? "quiet" : "paused",
        found: 0,
        dueOn: null,
        chase,
      });
    }

    return out;
  }, [desk.diary, desk.rules, desk.events, desk.chases, nameById, t, today]);

  const weekEnd = useMemo(() => addDays(today, 7), [today]);

  const groups = useMemo(() => {
    const late = rows.filter((row) => row.tone === "late");
    const due = rows.filter((row) => row.tone === "due");
    const week = rows.filter((row) => row.tone === "quiet" && row.dueOn !== null && row.dueOn <= weekEnd);
    const later = rows.filter((row) => row.tone === "quiet" && (row.dueOn === null || row.dueOn > weekEnd));
    const resting = rows.filter((row) => row.tone === "paused" || row.tone === "done");
    const byDate = (a: DeskRow, b: DeskRow) =>
      a.dueOn && b.dueOn && a.dueOn !== b.dueOn ? (a.dueOn < b.dueOn ? -1 : 1) : a.title.localeCompare(b.title);
    return {
      late: [...late].sort(byDate),
      due: [...due].sort(byDate),
      week: [...week].sort(byDate),
      later: [...later].sort(byDate),
      resting,
    };
  }, [rows, weekEnd]);

  /*
    A chase is always about a customer's credit, so the chase tab never offers a supplier. Offering
    one and then refusing it ("a chase needs a customer") was an error the owner could not avoid.
  */
  const whoOptions = useMemo(() => {
    const people = customers.map((customer) => ({ id: customer.id, name: customer.name, kind: "customer" as const }));
    const suppliers = companies.map((company) => ({ id: company.id, name: company.name, kind: "supplier" as const }));
    const source = mode === "chase" ? people : [...people, ...suppliers];
    const needle = whoSearch.trim().toLowerCase();
    return (needle ? source.filter((option) => option.name.toLowerCase().includes(needle)) : source).slice(0, 6);
  }, [companies, customers, mode]);

  if (!hasPermission("payments.view")) {
    return <Navigate to={`${base}/reminders`} replace />;
  }

  function reset() {
    setOpen(false);
    setMode("payment");
    setTitle("");
    setTrigger("overdue");
    setWho(null);
    setWhoOpen(false);
    setWhoSearch("");
    setAmount("");
    setDays("");
    setDay(today);
    setRepeat("none");
    setCadence("week");
    setNote("");
    setMore(false);
    setPicking(false);
  }

  async function saveDiary() {
    const paymentKind = who ? who.kind : "general";
    const name = title.trim() || who?.name || "";
    if (!name) {
      addToast(t("remindersDesk.needTitle"), "error");
      return;
    }
    setSaving(true);
    try {
      await savePaymentReminder({
        title: name,
        kind: paymentKind,
        customerId: who?.kind === "customer" ? who.id : null,
        companyId: who?.kind === "supplier" ? who.id : null,
        person: paymentKind === "general" ? name : "",
        amount: amount.trim() ? Number(amount) : null,
        dueOn: day,
        dueTime: "09:00",
        repeatEvery: 1,
        repeatUnit: repeat,
        notes: note.trim() || null,
      });
      addToast(t("remindersDesk.saved"), "success");
      reset();
      desk.reload();
    } catch (error) {
      // A record the table refuses because it is closed or belongs to another shop says so in
      // plain words; any other failure stays a plain "could not save".
      const raw = error instanceof Error ? error.message : "";
      addToast(t(raw.includes("INVALID_PARTY") ? "remindersDesk.partyInactive" : "remindersDesk.saveFailed"), "error");
    } finally {
      setSaving(false);
    }
  }

  async function saveRule() {
    if (THRESHOLD_TRIGGERS.includes(trigger) && !(Number(amount) > 0)) {
      addToast(t("remindersDesk.needValue"), "error");
      return;
    }
    if (WINDOW_TRIGGERS.includes(trigger) && !(Number(days) > 0)) {
      addToast(t("remindersDesk.needValue"), "error");
      return;
    }
    setSaving(true);
    try {
      await saveReminderRule({
        name: title.trim() || reminderName(t, trigger, Number(amount) || 0, Number(days) || 0),
        triggerType: trigger,
        threshold: THRESHOLD_TRIGGERS.includes(trigger) ? Number(amount) : 0,
        windowDays: WINDOW_TRIGGERS.includes(trigger) ? Number(days) : 0,
        repeatEvery: 1,
        repeatUnit: cadence,
        isActive: true,
      });
      addToast(t("remindersDesk.saved"), "success");
      reset();
      await evaluateReminderRules().catch(() => undefined);
      desk.reload();
    } catch {
      addToast(t("remindersDesk.saveFailed"), "error");
    } finally {
      setSaving(false);
    }
  }

  function save() {
    if (mode === "payment") void saveDiary();
    else if (mode === "watch") void saveRule();
    else {
      if (!who || who.kind !== "customer") {
        addToast(t("remindersDesk.needWho"), "error");
        return;
      }
      setChaseSheet({ customerId: who.id, config: null });
    }
  }

  const loadLogs = useCallback(
    (customerId: string) => {
      if (logs[customerId]) return;
      void loadReminderLogs(customerId).then((entries) => {
        setLogs((current) => ({
          ...current,
          [customerId]: entries.map((entry) => ({
            id: entry.id,
            channel: entry.channel,
            tone: entry.tone ?? "",
            sentAt: entry.sentAt,
          })),
        }));
      });
    },
    [logs],
  );

  function toggleRow(row: DeskRow) {
    const next = openKey === row.key ? null : row.key;
    setOpenKey(next);
    if (next && row.chase) loadLogs(row.chase.customerId);
  }

  async function snooze(row: DeskRow, daysToAdd: number) {
    const reminder = row.diary;
    if (!reminder) return;
    const next = addDays(reminderWhen(reminder, today).on, daysToAdd);
    setWorking(true);
    try {
      await savePaymentReminder({
        id: reminder.id,
        title: reminder.title,
        kind: reminder.kind,
        customerId: reminder.customerId,
        companyId: reminder.companyId,
        person: reminder.person ?? "",
        amount: reminder.amount,
        dueOn: next,
        dueTime: reminder.dueTime,
        repeatEvery: reminder.repeatEvery,
        repeatUnit: reminder.repeatUnit,
        notes: reminder.notes,
      });
      addToast(t("remindersDesk.snoozed", { date: next }), "success");
      setSnoozeFor(null);
      desk.reload();
    } catch {
      addToast(t("remindersDesk.actionFailed"), "error");
    } finally {
      setWorking(false);
    }
  }

  async function toggleRule(rule: ReminderRule) {
    setWorking(true);
    try {
      await setReminderRuleActive(rule.id, !rule.isActive);
      if (!rule.isActive) await evaluateReminderRules().catch(() => undefined);
      desk.reload();
      addToast(t(rule.isActive ? "smartReminder.rulePaused" : "smartReminder.ruleResumed"), "success");
    } catch {
      addToast(t("remindersDesk.actionFailed"), "error");
    } finally {
      setWorking(false);
    }
  }

  async function toggleChase(chase: CustomerReminderConfig) {
    setWorking(true);
    try {
      await saveReminderConfig(chase.customerId, {
        id: chase.id,
        enabled: !chase.enabled,
        startDays: chase.startDays,
        anchor: chase.anchor,
        repeat: chase.repeat,
        intervalN: chase.intervalN,
        intervalUnit: chase.intervalUnit,
        escalation: chase.escalation,
        ends: chase.ends,
        endsDate: chase.endsDate,
        endsCount: chase.endsCount,
        groupId: chase.groupId,
        groupName: chase.groupName,
      });
      addToast(t("remindersDesk.saved"), "success");
      desk.reload();
    } catch {
      addToast(t("remindersDesk.saveFailed"), "error");
    } finally {
      setWorking(false);
    }
  }

  async function finishResults(rule: ReminderRule) {
    const found = (desk.events ?? []).filter((event) => event.ruleId === rule.id);
    setWorking(true);
    try {
      for (const event of found) await resolveReminderRuleEvent(event.id);
      addToast(t("remindersDesk.resultsDone"), "success");
      desk.reload();
    } catch {
      addToast(t("remindersDesk.actionFailed"), "error");
    } finally {
      setWorking(false);
    }
  }

  async function remove() {
    const row = deleting;
    if (!row) return;
    setWorking(true);
    try {
      if (row.diary) await deletePaymentReminder(row.diary.id);
      else if (row.rule) await deleteReminderRule(row.rule.id);
      else if (row.chase) await deleteReminderConfig(row.chase.id);
      addToast(t("remindersDesk.deleted"), "success");
      setDeleting(null);
      setOpenKey(null);
      desk.reload();
    } catch {
      addToast(t("remindersDesk.actionFailed"), "error");
    } finally {
      setWorking(false);
    }
  }

  const needsAmount = THRESHOLD_TRIGGERS.includes(trigger);
  const needsDays = WINDOW_TRIGGERS.includes(trigger);

  function renderRow(row: DeskRow) {
    const expanded = openKey === row.key;
    const Icon: LucideIcon =
      row.kind === "diary"
        ? row.diary?.kind === "supplier"
          ? Truck
          : row.diary?.kind === "customer"
            ? UserRound
            : BellRing
        : row.kind === "rule"
          ? CalendarClock
          : UserRound;

    const stateLabel =
      row.tone === "late"
        ? t("remindersDesk.stateLate")
        : row.tone === "due"
          ? t("remindersDesk.stateDue")
          : row.tone === "paused"
            ? t("remindersDesk.statePaused")
            : row.tone === "done"
              ? t("remindersDesk.stateDone")
              : t("remindersDesk.stateLater");

    const dotColor =
      row.tone === "late" ? "var(--error)" : row.tone === "due" ? "var(--text-primary)" : "var(--text-tertiary)";

    return (
      <div
        key={row.key}
        className="rounded-[var(--radius-card)] overflow-hidden"
        style={{ background: "var(--tone-card)" }}
        data-testid={`reminders-row-${row.key}`}
      >
        <button
          type="button"
          onClick={() => toggleRow(row)}
          aria-expanded={expanded}
          data-testid={`reminders-toggle-${row.key}`}
          className="w-full flex items-start gap-3 p-3.5 text-start active:opacity-70"
        >
          <span
            className="size-8 rounded-full flex items-center justify-center shrink-0 mt-0.5"
            style={{ background: "var(--tone-sunken)", color: "var(--text-secondary)" }}
          >
            <Icon size={15} strokeWidth={1.5} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              <span className="inline-block size-1.5 rounded-full shrink-0" style={{ background: dotColor }} aria-hidden />
              <span className="text-13 font-semibold truncate">{row.title}</span>
            </span>
            {row.meta && (
              <span className="block text-11 mt-0.5 truncate" style={{ color: "var(--text-secondary)" }}>
                {row.meta}
              </span>
            )}
          </span>
          <span className="shrink-0 flex flex-col items-end gap-1">
            <span className="text-10 font-semibold" style={{ color: dotColor }}>
              {stateLabel}
            </span>
            {expanded ? (
              <ChevronUp size={14} style={{ color: "var(--text-tertiary)" }} />
            ) : (
              <ChevronDown size={14} style={{ color: "var(--text-tertiary)" }} />
            )}
          </span>
        </button>

        {expanded && (
          <div className="px-3.5 pb-3.5">
            <div style={{ borderTop: "1px solid var(--hairline)" }} className="pt-3 flex flex-col gap-3">
              <p className="text-12 leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                {row.kind === "diary"
                  ? t("remindersDesk.watchesDiary")
                  : row.kind === "chase"
                    ? t("remindersDesk.watchesChase")
                    : t("remindersDesk.watchesRule")}
              </p>

              <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
                {row.diary && (
                  <>
                    <Field label={t("remindersDesk.fieldWho")} value={reminderParty(row.diary) ?? "—"} />
                    <Field
                      label={t("remindersDesk.fieldAmount")}
                      value={row.diary.amount == null ? "—" : formatCurrency(row.diary.amount)}
                    />
                    <Field label={t("remindersDesk.fieldNext")} value={`${row.diary.dueOn} · ${row.diary.dueTime}`} />
                    <Field
                      label={t("remindersDesk.fieldRepeat")}
                      value={repeatWords(row.diary.repeatUnit, row.diary.repeatEvery, t)}
                    />
                    <Field label={t("remindersDesk.fieldStatus")} value={stateLabel} />
                    {row.diary.createdByName && (
                      <Field label={t("remindersDesk.fieldMadeBy")} value={row.diary.createdByName} />
                    )}
                  </>
                )}

                {row.rule && (
                  <>
                    <Field label={t("remindersDesk.fieldCondition")} value={t(TRIGGER_KEY[row.rule.triggerType])} />
                    {THRESHOLD_TRIGGERS.includes(row.rule.triggerType) && (
                      <Field label={t("remindersDesk.fieldLimit")} value={valueText(row.rule.threshold, row.rule.triggerType)} />
                    )}
                    {WINDOW_TRIGGERS.includes(row.rule.triggerType) && (
                      <Field label={t("remindersDesk.fieldWindow")} value={String(row.rule.windowDays)} />
                    )}
                    <Field
                      label={t("remindersDesk.fieldRepeat")}
                      value={
                        row.rule.repeatEvery <= 1
                          ? t(
                              row.rule.repeatUnit === "day"
                                ? "remindersDesk.repeatDaily"
                                : row.rule.repeatUnit === "week"
                                  ? "remindersDesk.repeatWeekly"
                                  : "remindersDesk.repeatMonthly",
                            )
                          : t("smartReminder.every", {
                              n: row.rule.repeatEvery,
                              unit: t(
                                row.rule.repeatUnit === "day"
                                  ? "smartReminder.unit.day"
                                  : row.rule.repeatUnit === "week"
                                    ? "smartReminder.unit.week"
                                    : "smartReminder.unit.month",
                              ),
                            })
                      }
                    />
                    <Field label={t("remindersDesk.fieldChecked")} value={row.rule.lastCheckedOn ?? "—"} />
                    <Field label={t("remindersDesk.fieldMadeOn")} value={row.rule.createdAt.slice(0, 10)} />
                    <Field label={t("remindersDesk.labelFound")} value={String(row.found)} />
                    <Field
                      label={t("remindersDesk.labelClosed")}
                      value={String((desk.closed ?? []).filter((event) => event.ruleId === row.rule!.id).length)}
                    />
                  </>
                )}

                {row.chase && (
                  <>
                    <Field label={t("remindersDesk.labelCustomer")} value={row.title} />
                    <Field
                      label={t("remindersDesk.labelOutstanding")}
                      value={formatCurrency(outstandingById.get(row.chase.customerId) ?? 0)}
                    />
                    <Field
                      label={t("remindersDesk.fieldStarts")}
                      value={`${row.chase.startDays} ${t("reminder.days")} ${t(ANCHOR_KEY[row.chase.anchor])}`}
                    />
                    <Field label={t("remindersDesk.fieldRepeat")} value={t(CHASE_REPEAT_KEY[row.chase.repeat])} />
                    <Field
                      label={t("remindersDesk.fieldEnds")}
                      value={
                        row.chase.ends === "date" && row.chase.endsDate
                          ? row.chase.endsDate
                          : row.chase.ends === "count"
                            ? t("remindersDesk.endsAfter", { n: row.chase.endsCount })
                            : t(ENDS_KEY[row.chase.ends])
                      }
                    />
                    {row.chase.groupName && (
                      <Field label={t("remindersDesk.fieldGroup")} value={row.chase.groupName} />
                    )}
                  </>
                )}
              </dl>

              {row.rule && row.found > 0 && (
                <div className="flex flex-col gap-1.5">
                  <p className="ds-section-label" style={{ color: "var(--text-secondary)" }}>
                    {t("remindersDesk.results")}
                  </p>
                  <ListCard>
                    {(desk.events ?? [])
                      .filter((event) => event.ruleId === row.rule!.id)
                      .slice(0, 5)
                      .map((event) => (
                        <ListRow
                          key={event.id}
                          title={event.subjectName ?? row.rule!.name}
                          meta={
                            event.amount == null
                              ? event.detail ?? undefined
                              : `${valueText(event.amount, row.rule!.triggerType)}${event.detail ? ` · ${event.detail}` : ""}`
                          }
                          trailing={
                            <span className="text-10" style={{ color: "var(--text-tertiary)" }}>
                              {event.firedAt.slice(0, 10)}
                            </span>
                          }
                        />
                      ))}
                  </ListCard>
                </div>
              )}

              {row.chase && row.chase.escalation.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <p className="ds-section-label" style={{ color: "var(--text-secondary)" }}>
                    {t("remindersDesk.fieldStages")}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {row.chase.escalation.map((stage) => (
                      <span
                        key={`${stage.label}-${stage.day}`}
                        className="text-10 font-semibold px-2 py-1 rounded-full"
                        style={{ background: "var(--tone-sunken)", color: "var(--text-secondary)" }}
                      >
                        {stage.label} · {t("remindersDesk.dayN", { n: stage.day })}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {row.diary?.notes && (
                <p className="text-12 leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                  {row.diary.notes}
                </p>
              )}

              {row.chase && (
                <div className="flex flex-col gap-1.5">
                  <p className="ds-section-label" style={{ color: "var(--text-secondary)" }}>
                    {t("remindersDesk.labelSent")}
                  </p>
                  {(logs[row.chase.customerId] ?? []).length === 0 ? (
                    <p className="text-11" style={{ color: "var(--text-tertiary)" }}>
                      {t("remindersDesk.noMessages")}
                    </p>
                  ) : (
                    <div className="flex flex-col gap-1">
                      {(logs[row.chase.customerId] ?? []).slice(0, 3).map((log) => (
                        <p key={log.id} className="text-11 truncate" style={{ color: "var(--text-secondary)" }}>
                          {log.sentAt.slice(0, 10)} · {(log.channel || "").toUpperCase()}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {isOwner && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  <RowAction
                    testId={`reminders-edit-${row.key}`}
                    icon={Pencil}
                    label={t("remindersDesk.edit")}
                    onClick={() => {
                      if (row.diary) {
                        setEditing(row.diary);
                        setEditOpen(true);
                      } else if (row.rule) {
                        navigate(`${base}/reminders/recurring/${row.rule.id}`);
                      } else if (row.chase) {
                        setChaseSheet({ customerId: row.chase.customerId, config: row.chase });
                      }
                    }}
                  />
                  {row.diary?.status === "upcoming" && (
                    <RowAction
                      testId={`reminders-snooze-${row.key}`}
                      icon={CalendarClock}
                      label={t("remindersDesk.snooze")}
                      onClick={() => setSnoozeFor(row)}
                    />
                  )}
                  {(row.rule || row.diary?.status === "upcoming") && (
                    <RowAction
                      testId={`reminders-done-${row.key}`}
                      icon={Check}
                      label={t("remindersDesk.done")}
                      disabled={working}
                      onClick={() => {
                        if (row.diary) void completeDiary(row.diary, () => desk.reload());
                        else if (row.rule) void finishResults(row.rule);
                      }}
                    />
                  )}
                  {(row.rule || row.chase) && (
                    <RowAction
                      testId={`reminders-pause-${row.key}`}
                      icon={(row.rule?.isActive ?? row.chase?.enabled) ? Pause : Play}
                      label={t((row.rule?.isActive ?? row.chase?.enabled) ? "remindersDesk.pause" : "remindersDesk.resume")}
                      disabled={working}
                      onClick={() => {
                        if (row.rule) void toggleRule(row.rule);
                        else if (row.chase) void toggleChase(row.chase);
                      }}
                    />
                  )}
                  {row.diary && row.diary.status !== "upcoming" && (
                    <RowAction
                      testId={`reminders-reopen-${row.key}`}
                      icon={Play}
                      label={t("remindersDesk.resume")}
                      disabled={working}
                      onClick={() => {
                        void setPaymentReminderStatus(row.diary!.id, "upcoming")
                          .then(() => desk.reload())
                          .catch(() => addToast(t("remindersDesk.actionFailed"), "error"));
                      }}
                    />
                  )}
                  {row.diary?.status === "upcoming" && (
                    <RowAction
                      testId={`reminders-cancel-${row.key}`}
                      icon={X}
                      label={t("remindersDesk.cancel")}
                      disabled={working}
                      onClick={() => {
                        void setPaymentReminderStatus(row.diary!.id, "cancelled")
                          .then(() => desk.reload())
                          .catch(() => addToast(t("remindersDesk.actionFailed"), "error"));
                      }}
                    />
                  )}
                  <RowAction
                    testId={`reminders-delete-${row.key}`}
                    icon={Trash2}
                    label={t("remindersDesk.delete")}
                    danger
                    onClick={() => setDeleting(row)}
                  />
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className="flex flex-col w-full min-h-full"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid="reminders-page"
    >
      <StatusBar />
      <NavHeader title={t("remindersDesk.title")} backTo={returnTo} />

      <div className="px-4 pb-3">
        <p className="text-12" style={{ color: "var(--text-secondary)" }}>
          {t("remindersDesk.summary", { due: groups.late.length + groups.due.length, watching: groups.week.length + groups.later.length })}
        </p>
      </div>

      {/* ── Add a reminder: one line, then a small panel in place ─────────── */}
      <div className="px-4 pb-4">
        {!open ? (
          <button
            type="button"
            onClick={() => setOpen(true)}
            data-testid="reminders-add-open"
            className="w-full flex items-center gap-2 rounded-[var(--radius-card)] p-3.5 text-start active:opacity-70"
            style={{ background: "var(--tone-card)" }}
          >
            <span
              className="size-8 rounded-full flex items-center justify-center shrink-0"
              style={{ background: "var(--tone-sunken)", color: "var(--text-secondary)" }}
            >
              <Plus size={16} />
            </span>
            <span className="text-13 font-semibold flex-1" style={{ color: "var(--text-secondary)" }}>
              {t("remindersDesk.addOpen")}
            </span>
          </button>
        ) : (
          <div
            className="rounded-[var(--radius-card)] p-3.5 flex flex-col gap-3"
            style={{ background: "var(--tone-card)" }}
            data-testid="reminders-composer"
          >
            <Input
              autoFocus
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={t("remindersDesk.addTitle")}
              data-testid="reminders-title"
            />

            {/* The only choice that matters: a day, a condition, or a chase. */}
            <div className="flex gap-1.5">
              {(
                [
                  { key: "payment" as Mode, label: "remindersDesk.tabPayment" as I18nKey },
                  { key: "watch" as Mode, label: "remindersDesk.tabWatch" as I18nKey },
                  { key: "chase" as Mode, label: "remindersDesk.tabChase" as I18nKey },
                ]
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    setMode(tab.key);
                    setWho(null);
                    setWhoOpen(false);
                    setPicking(false);
                  }}
                  aria-pressed={mode === tab.key}
                  data-testid={`reminders-mode-${tab.key}`}
                  className="h-8 px-3 rounded-full text-11 font-semibold active:opacity-70"
                  style={{
                    background: mode === tab.key ? "var(--text-primary)" : "var(--tone-sunken)",
                    color: mode === tab.key ? "var(--tone-page)" : "var(--text-secondary)",
                  }}
                >
                  {t(tab.label)}
                </button>
              ))}
            </div>

            {mode === "watch" && (
              <div className="flex flex-col gap-1.5">
                <button
                  type="button"
                  onClick={() => setPicking((value) => !value)}
                  data-testid="reminders-pick-condition"
                  className="w-full flex items-center gap-2 rounded-[var(--radius-card)] px-3 py-2.5 text-start active:opacity-70"
                  style={{ background: "var(--tone-sunken)" }}
                >
                  <CalendarClock size={14} style={{ color: "var(--text-tertiary)" }} />
                  <span className="flex-1 text-12 font-semibold">{t(TRIGGER_KEY[trigger])}</span>
                  <ChevronDown size={13} style={{ color: "var(--text-tertiary)" }} />
                </button>
                {picking && (
                  <ListCard>
                    {TRIGGER_ORDER.map((option) => (
                      <ListRow
                        key={option}
                        testId={`reminders-condition-${option}`}
                        title={t(TRIGGER_KEY[option])}
                        onClick={() => {
                          setTrigger(option);
                          setPicking(false);
                        }}
                        trailing={
                          option === trigger ? <Check size={14} style={{ color: "var(--text-primary)" }} /> : undefined
                        }
                      />
                    ))}
                  </ListCard>
                )}
              </div>
            )}

            {(mode === "payment" || mode === "chase") && (
              <div className="flex flex-col gap-1.5">
                {who ? (
                  <div className="flex items-center gap-2">
                    <span
                      className="h-9 px-3 rounded-full flex items-center gap-1.5 text-12 font-semibold"
                      style={{ background: "var(--surface-2)" }}
                    >
                      {who.kind === "supplier" ? <Truck size={13} /> : <UserRound size={13} />}
                      {who.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setWho(null);
                        setWhoOpen(true);
                      }}
                      className="text-11 font-semibold underline underline-offset-2"
                      style={{ color: "var(--text-secondary)" }}
                    >
                      {t("remindersDesk.change")}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setWhoOpen((value) => !value)}
                    data-testid="reminders-open-who"
                    className="w-full flex items-center gap-2 rounded-[var(--radius-card)] px-3 py-2.5 text-start active:opacity-70"
                    style={{ background: "var(--tone-sunken)" }}
                  >
                    <UserRound size={14} style={{ color: "var(--text-tertiary)" }} />
                    <span className="flex-1 text-12 font-semibold" style={{ color: "var(--text-secondary)" }}>
                      {mode === "chase" ? t("remindersDesk.labelCustomer") : t("remindersDesk.noteOnly")}
                    </span>
                    <ChevronDown size={13} style={{ color: "var(--text-tertiary)" }} />
                  </button>
                )}
                {whoOpen && (
                  <div className="flex flex-col gap-2">
                    <SearchBar
                      value={whoSearch}
                      onChange={(event) => setWhoSearch(event.target.value)}
                      placeholder={t("remindersDesk.searchWho")}
                      onClear={() => setWhoSearch("")}
                    />
                    {/* One list, one card: a person is chosen from a list, not from loose blocks. */}
                    <div
                      className="max-h-64 overflow-y-auto rounded-[var(--radius-card)]"
                      style={{ background: "var(--tone-sunken)" }}
                      data-testid="reminders-who-list"
                    >
                      <ListCard>
                        {whoOptions.map((option) => (
                          <ListRow
                            key={option.id}
                            testId={`reminders-who-${option.id}`}
                            icon={option.kind === "supplier" ? Truck : UserRound}
                            title={option.name}
                            onClick={() => {
                              setWho(option);
                              setWhoOpen(false);
                              setWhoSearch("");
                            }}
                          />
                        ))}
                        {mode === "payment" && (
                          <ListRow
                            testId="reminders-who-note"
                            icon={Pencil}
                            title={t("remindersDesk.noteOption")}
                            onClick={() => {
                              setWho(null);
                              setWhoOpen(false);
                              setWhoSearch("");
                            }}
                          />
                        )}
                        {whoOptions.length === 0 && (
                          <ListRow title={t("remindersDesk.noPerson")} />
                        )}
                      </ListCard>
                    </div>
                  </div>
                )}
              </div>
            )}

            {mode === "payment" && (
              <div className="flex flex-col gap-1.5">
                <p className="text-10 font-semibold uppercase tracking-wide" style={{ color: "var(--text-tertiary)" }}>
                  {t("remindersDesk.fieldDay")}
                </p>
                <DateField value={day} onChange={setDay} testId="reminders-day" />
              </div>
            )}

            {mode === "watch" && (needsAmount || needsDays) && (
              <div className="flex flex-col gap-2">
                {needsAmount && (
                  <Input
                    label={t(trigger === "stock_low" ? "remindersDesk.fieldQty" : "remindersDesk.fieldAmount")}
                    value={amount}
                    onChange={(event) => setAmount(event.target.value.replace(/[^\d.]/g, ""))}
                    inputMode="decimal"
                    data-testid="reminders-amount"
                  />
                )}
                {needsDays && (
                  <Input
                    label={t("remindersDesk.fieldDays")}
                    value={days}
                    onChange={(event) => setDays(event.target.value.replace(/[^\d]/g, ""))}
                    inputMode="numeric"
                    data-testid="reminders-days"
                  />
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => setMore((value) => !value)}
              data-testid="reminders-more"
              className="flex items-center gap-1.5 text-11 font-semibold self-start"
              style={{ color: "var(--text-secondary)" }}
            >
              {more ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
              {t(more ? "remindersDesk.fewerOptions" : "remindersDesk.moreOptions")}
            </button>

            {more && (
              <div className="flex flex-col gap-3">
                {mode === "payment" && (
                  <>
                    <Input
                      label={t("remindersDesk.fieldAmount")}
                      value={amount}
                      onChange={(event) => setAmount(event.target.value.replace(/[^\d.]/g, ""))}
                      inputMode="decimal"
                      data-testid="reminders-diary-amount"
                    />
                    <div className="flex flex-col gap-1.5">
                      <p className="text-10 font-semibold uppercase tracking-wide" style={{ color: "var(--text-tertiary)" }}>
                        {t("remindersDesk.fieldRepeat")}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {REPEATS.map((option) => (
                          <Chip
                            key={option.unit}
                            active={repeat === option.unit}
                            label={t(option.label)}
                            onClick={() => setRepeat(option.unit)}
                          />
                        ))}
                      </div>
                    </div>
                  </>
                )}
                {mode === "watch" && (
                  <div className="flex flex-col gap-1.5">
                    <p className="text-10 font-semibold uppercase tracking-wide" style={{ color: "var(--text-tertiary)" }}>
                      {t("remindersDesk.fieldCheck")}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {CADENCES.map((option) => (
                        <Chip
                          key={option.unit}
                          active={cadence === option.unit}
                          label={t(option.label)}
                          onClick={() => setCadence(option.unit)}
                        />
                      ))}
                    </div>
                  </div>
                )}
                {mode === "payment" && (
                  <Input
                    label={t("remindersDesk.fieldNote")}
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    placeholder={t("remindersDesk.notePlaceholder")}
                  />
                )}
              </div>
            )}

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={save}
                disabled={saving}
                data-testid="reminders-save"
                className="h-10 px-4 rounded-full text-12 font-semibold active:opacity-70 disabled:opacity-50"
                style={{ background: "var(--text-primary)", color: "var(--tone-page)" }}
              >
                {mode === "chase" ? t("remindersDesk.chooseSchedule") : t("remindersDesk.save")}
              </button>
              <button
                type="button"
                onClick={reset}
                data-testid="reminders-cancel"
                className="h-10 px-3 rounded-full text-12 font-semibold"
                style={{ color: "var(--text-secondary)" }}
              >
                {t("remindersDesk.close")}
              </button>
            </div>
          </div>
        )}
      </div>

      {snoozeFor && (
        <div className="px-4 pb-3">
          <div
            className="rounded-[var(--radius-card)] p-3 flex flex-col gap-2"
            style={{ background: "var(--tone-card)" }}
            data-testid="reminders-snooze-panel"
          >
            <div className="flex items-center justify-between">
              <p className="text-11 font-semibold" style={{ color: "var(--text-secondary)" }}>
                {t("remindersDesk.snoozeHint", { title: snoozeFor.title })}
              </p>
              <button type="button" onClick={() => setSnoozeFor(null)} aria-label={t("remindersDesk.close")}>
                <X size={14} style={{ color: "var(--text-tertiary)" }} />
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Chip active={false} label={t("remindersDesk.snoozeTomorrow")} onClick={() => void snooze(snoozeFor, 1)} />
              <Chip active={false} label={t("remindersDesk.snoozeThree")} onClick={() => void snooze(snoozeFor, 3)} />
              <Chip active={false} label={t("remindersDesk.snoozeWeek")} onClick={() => void snooze(snoozeFor, 7)} />
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-5 px-4 pb-10">
        {desk.loading ? (
          <SkeletonList rows={4} tile />
        ) : rows.length === 0 ? (
          <div className="pt-8 flex flex-col items-center gap-2 text-center">
            <BellRing size={26} style={{ color: "var(--text-tertiary)" }} />
            <p className="text-14 font-semibold">{t("remindersDesk.emptyAll")}</p>
            <p className="text-12 px-6" style={{ color: "var(--text-secondary)" }}>
              {t("remindersDesk.emptyAllHint")}
            </p>
          </div>
        ) : (
          <>
            <Group title={t("remindersDesk.sectionOverdue")} rows={groups.late} render={renderRow} />
            <Group title={t("remindersDesk.sectionToday")} rows={groups.due} render={renderRow} />
            <Group title={t("remindersDesk.sectionWeek")} rows={groups.week} render={renderRow} />
            <Group title={t("remindersDesk.sectionLater")} rows={groups.later} render={renderRow} />
            {groups.resting.length > 0 && (
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => setShowResting((value) => !value)}
                  data-testid="reminders-resting-toggle"
                  className="flex items-center gap-2 px-1 text-start"
                  aria-expanded={showResting}
                >
                  <span className="ds-section-label" style={{ color: "var(--text-secondary)" }}>
                    {t("remindersDesk.sectionQuiet")} · {groups.resting.length}
                  </span>
                  {showResting ? (
                    <ChevronUp size={13} style={{ color: "var(--text-tertiary)" }} />
                  ) : (
                    <ChevronDown size={13} style={{ color: "var(--text-tertiary)" }} />
                  )}
                </button>
                {showResting && <div className="flex flex-col gap-2">{groups.resting.map(renderRow)}</div>}
              </div>
            )}
          </>
        )}
      </div>

      <PaymentReminderSheet
        open={editOpen}
        reminder={editing}
        onClose={() => {
          setEditOpen(false);
          setEditing(null);
        }}
        onSaved={() => {
          desk.reload();
          addToast(t("remindersDesk.saved"), "success");
        }}
      />

      {chaseSheet && (
        <ReminderConfigSheet
          config={chaseSheet.config}
          onClose={() => setChaseSheet(null)}
          onSave={(config) => {
            const customerId = chaseSheet.customerId;
            setChaseSheet(null);
            setWorking(true);
            saveReminderConfig(customerId, config)
              .then(() => {
                addToast(t("remindersDesk.saved"), "success");
                reset();
                desk.reload();
              })
              .catch(() => addToast(t("remindersDesk.saveFailed"), "error"))
              .finally(() => setWorking(false));
          }}
        />
      )}

      <ConfirmDialog
        open={deleting !== null}
        title={t("remindersDesk.deleteTitle")}
        message={t("remindersDesk.deleteMessage", { title: deleting?.title ?? "" })}
        confirmLabel={working ? t("common.saving") : t("remindersDesk.delete")}
        onConfirm={() => {
          void remove();
        }}
        onCancel={() => setDeleting(null)}
        destructive
        loading={working}
      />
    </div>
  );
}

/* ── small parts ─────────────────────────────────────────────────────────── */

function Group({
  title,
  rows,
  render,
}: {
  title: string;
  rows: DeskRow[];
  render: (row: DeskRow) => ReactNode;
}) {
  if (rows.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <p className="ds-section-label px-1" style={{ color: "var(--text-secondary)" }}>
        {title} · {rows.length}
      </p>
      <div className="flex flex-col gap-2">{rows.map(render)}</div>
    </section>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-10 uppercase tracking-wide" style={{ color: "var(--text-tertiary)" }}>
        {label}
      </dt>
      <dd className="text-12 font-semibold truncate" style={{ color: "var(--text-primary)" }}>
        {value}
      </dd>
    </div>
  );
}

function Chip({ active, label, onClick }: { active: boolean; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className="h-8 px-3 rounded-full text-11 font-semibold active:opacity-70"
      style={{
        background: active ? "var(--text-primary)" : "var(--tone-sunken)",
        color: active ? "var(--tone-page)" : "var(--text-secondary)",
      }}
    >
      {label}
    </button>
  );
}

function RowAction({
  testId,
  icon: Icon,
  label,
  onClick,
  danger,
  disabled,
}: {
  testId: string;
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
      className="h-8 px-3 rounded-full flex items-center gap-1.5 text-11 font-semibold active:opacity-70 disabled:opacity-50"
      style={{
        background: danger ? "var(--error-soft)" : "var(--tone-sunken)",
        color: danger ? "var(--error)" : "var(--text-secondary)",
      }}
    >
      <Icon size={13} strokeWidth={1.5} />
      {label}
    </button>
  );
}
