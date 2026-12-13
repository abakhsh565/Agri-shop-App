import { useEffect, useMemo, useRef, useState } from "react";
import { Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Check, ChevronRight, Trash2 } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import Button from "@/components/ui/Button";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { SkeletonList } from "@/components/ui/Skeleton";
import { useT, type I18nKey } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { useReturnTo } from "@/lib/useReturnTo";
import { useUIStore } from "@/stores/uiStore";
import { useAuthStore } from "@/stores/authStore";
import { hasPermission } from "@/lib/tenantContext";
import { formatCurrency } from "@/lib/formatters";
import {
  THRESHOLD_TRIGGERS,
  WINDOW_TRIGGERS,
  deleteReminderRule,
  isReminderTrigger,
  saveReminderRule,
  useReminderRules,
  type ReminderTrigger,
  type RuleRepeatUnit,
} from "@/lib/reminderRules";

/**
 * Making one reminder, in three short questions.
 *
 * WHY A PAGE AND NOT A SHEET. The old sheet asked for a name, a condition, an amount, a window, a
 * cadence and an on/off switch at the same time — six answers before the owner could save, inside
 * a bottom sheet that covered the screen. An owner who is not technical should answer one question
 * at a time, in their own words, and never see a field that does not apply to what they chose.
 *
 * WHAT THE OWNER NEVER TYPES. There is no name field. The reminder is named from the condition and
 * the number they chose ("Credit over Rs 75,000"), so the list always reads like a sentence and no
 * two reminders are called "test". Every value is theirs: no preset amounts, no fixed windows.
 *
 * WHAT IT WRITES. The same owner-only `save_reminder_rule` RPC the rest of the system reads, so a
 * reminder made here is the same reminder the engine evaluates and the results page lists.
 */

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

const CONDITION_GROUPS: Array<{ key: I18nKey; triggers: ReminderTrigger[] }> = [
  { key: "smartReminder.group.moneyIn", triggers: ["credit_threshold", "overdue", "inactivity"] },
  { key: "smartReminder.group.moneyOut", triggers: ["supplier_due", "expense_threshold"] },
  { key: "smartReminder.group.stock", triggers: ["stock_low", "expiry"] },
  { key: "smartReminder.group.shopDay", triggers: ["sales_threshold", "accounts_incomplete"] },
];

const CADENCE_KEY: Record<RuleRepeatUnit, I18nKey> = {
  day: "smartReminder.cadence.day",
  week: "smartReminder.cadence.week",
  month: "smartReminder.cadence.month",
};

const CADENCES: RuleRepeatUnit[] = ["day", "week", "month"];

/** Conditions that compare money (so the field is in rupees). Stock compares a quantity. */
const MONEY_TRIGGERS: ReminderTrigger[] = [
  "credit_threshold",
  "supplier_due",
  "sales_threshold",
  "expense_threshold",
];

type Stage = "choose" | "values" | "cadence";

/** The remembered sentence for a reminder, built from what the owner chose. */
export function reminderName(
  t: (key: I18nKey, vars?: Record<string, string | number>) => string,
  trigger: ReminderTrigger,
  amount: number,
  days: number,
): string {
  switch (trigger) {
    case "credit_threshold":
      return t("smartReminder.name.credit", { amount: formatCurrency(amount) });
    case "overdue":
      return t("smartReminder.name.overdue", { days });
    case "supplier_due":
      return t("smartReminder.name.supplier", { amount: formatCurrency(amount) });
    case "stock_low":
      return t("smartReminder.name.stock", { qty: String(amount) });
    case "expiry":
      return t("smartReminder.name.expiry", { days });
    case "inactivity":
      return t("smartReminder.name.inactivity", { days });
    case "sales_threshold":
      return t("smartReminder.name.sales", { amount: formatCurrency(amount), days });
    case "expense_threshold":
      return t("smartReminder.name.expense", { amount: formatCurrency(amount), days });
    default:
      return t("smartReminder.name.till");
  }
}

export default function ReminderBuilderPage() {
  const t = useT();
  const base = useShellBase();
  const navigate = useNavigate();
  const { ruleId } = useParams<{ ruleId?: string }>();
  const returnTo = useReturnTo(`${base}/reminders/recurring`);
  const isOwner = useAuthStore((s) => s.user?.membershipRole === "owner");
  const { addToast } = useUIStore();
  const book = useReminderRules();

  const editing = Boolean(ruleId);
  const existing = useMemo(
    () => (ruleId ? (book.rules ?? []).find((rule) => rule.id === ruleId) ?? null : null),
    [book.rules, ruleId],
  );

  const [trigger, setTrigger] = useState<ReminderTrigger | null>(null);
  const [amount, setAmount] = useState("");
  const [days, setDays] = useState("");
  const [cadence, setCadence] = useState<RuleRepeatUnit>("day");
  const [stage, setStage] = useState<Stage>("choose");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [working, setWorking] = useState(false);

  /*
    A purpose chosen on the Reminders page arrives as `?trigger=…`. It is read once, so a new
    reminder starts on the question that purpose needs instead of asking the owner to pick the
    same thing a second time. An edit ignores it: the reminder already knows its condition.
  */
  const [query] = useSearchParams();
  const presetTrigger = query.get("trigger");
  const presetApplied = useRef(false);
  useEffect(() => {
    if (editing || presetApplied.current) return;
    if (!presetTrigger || !isReminderTrigger(presetTrigger)) return;
    presetApplied.current = true;
    choose(presetTrigger);
    // `choose` only moves the form to the next question; it holds no state of its own.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, presetTrigger]);

  // An edit starts from the reminder itself; a new reminder starts empty.
  useEffect(() => {
    if (!existing) return;
    setTrigger(existing.triggerType);
    setAmount(existing.threshold > 0 ? String(existing.threshold) : "");
    setDays(existing.windowDays > 0 ? String(existing.windowDays) : "");
    setCadence(existing.repeatUnit);
    setStage("choose");
  }, [existing?.id]);

  if (!hasPermission("payments.view")) {
    return <Navigate to={`${base}/reminders`} replace />;
  }
  if (editing && book.rules !== null && !existing) {
    return <Navigate to={`${base}/reminders/recurring`} replace />;
  }
  if (!isOwner) {
    return <Navigate to={`${base}/reminders/recurring`} replace />;
  }

  const needsAmount = trigger ? THRESHOLD_TRIGGERS.includes(trigger) : false;
  const needsDays = trigger ? WINDOW_TRIGGERS.includes(trigger) : false;
  const needsValues = needsAmount || needsDays;
  const isMoney = trigger ? MONEY_TRIGGERS.includes(trigger) : false;
  const valuesValid =
    (!needsAmount || Number(amount) > 0) && (!needsDays || Number(days) > 0);

  function choose(next: ReminderTrigger) {
    setError("");
    setTrigger(next);
    setStage(
      THRESHOLD_TRIGGERS.includes(next) || WINDOW_TRIGGERS.includes(next) ? "values" : "cadence",
    );
  }

  function next() {
    if (!valuesValid) {
      setError(needsAmount ? t("smartReminder.thresholdRequired") : t("smartReminder.windowRequired"));
      return;
    }
    setError("");
    setStage("cadence");
  }

  async function save() {
    if (!trigger || saving) return;
    if (!valuesValid) {
      setError(needsAmount ? t("smartReminder.thresholdRequired") : t("smartReminder.windowRequired"));
      setStage("values");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await saveReminderRule({
        id: existing?.id ?? null,
        name: reminderName(t, trigger, Number(amount) || 0, Number(days) || 0),
        triggerType: trigger,
        threshold: needsAmount ? Number(amount) : 0,
        windowDays: needsDays ? Number(days) : 0,
        // A new reminder checks once per chosen period; editing one keeps the count it already had
        // when the period did not change.
        repeatEvery:
          existing && existing.repeatUnit === cadence ? existing.repeatEvery : 1,
        repeatUnit: cadence,
        isActive: existing?.isActive ?? true,
      });
      addToast(t("smartReminder.ruleSaved"), "success");
      navigate(`${base}/reminders/recurring`, { replace: true });
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : t("smartReminder.ruleSaveFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!existing) return;
    setWorking(true);
    try {
      await deleteReminderRule(existing.id);
      addToast(t("smartReminder.ruleDeleted"), "success");
      navigate(`${base}/reminders/recurring`, { replace: true });
    } catch {
      addToast(t("smartReminder.ruleDeleteFailed"), "error");
    } finally {
      setWorking(false);
      setRemoving(false);
    }
  }

  const stages: Stage[] = needsValues ? ["choose", "values", "cadence"] : ["choose", "cadence"];
  const stageIndex = stages.indexOf(stage);

  return (
    <div
      className="flex flex-col w-full min-h-full"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid="reminder-builder"
    >
      <StatusBar />
      <NavHeader
        title={editing ? t("smartReminder.editRule") : t("smartReminder.newRule")}
        backTo={returnTo}
      />

      <div className="px-4 pt-2 pb-4 flex gap-1.5" aria-hidden>
        {stages.map((item, index) => (
          <span
            key={item}
            className="h-1 flex-1 rounded-full"
            style={{ background: index <= stageIndex ? "var(--brand)" : "var(--tone-sunken)" }}
          />
        ))}
      </div>

      {stage === "choose" && (
        <div className="px-4 pb-10 animate-fade-in" data-testid="reminder-builder-choose">
          <h1 className="text-20 font-bold leading-snug pb-1">{t("smartReminder.whatTitle")}</h1>

          {CONDITION_GROUPS.map((group) => (
            <div key={group.key} className="pt-4">
              <p className="ds-section-label pb-2" style={{ color: "var(--text-secondary)" }}>
                {t(group.key)}
              </p>
              <ListCard>
                {group.triggers.map((value) => (
                  <ListRow
                    key={value}
                    testId={`reminder-condition-${value}`}
                    onClick={() => choose(value)}
                    title={t(TRIGGER_KEY[value])}
                    trailing={
                      <ChevronRight size={16} style={{ color: "var(--text-tertiary)" }} className="shrink-0" />
                    }
                  />
                ))}
              </ListCard>
            </div>
          ))}
        </div>
      )}

      {stage === "values" && trigger && (
        <div className="px-4 pb-10 animate-fade-in" data-testid="reminder-builder-values">
          <h1 className="text-20 font-bold leading-snug pb-1">
            {needsAmount && needsDays
              ? t("smartReminder.valuesBoth")
              : needsAmount
                ? isMoney
                  ? t("smartReminder.amountQuestion")
                  : t("smartReminder.qtyQuestion")
                : t("smartReminder.daysQuestion")}
          </h1>
          <p className="text-12 pb-5" style={{ color: "var(--text-secondary)" }}>
            {t(TRIGGER_KEY[trigger])}
          </p>

          <div className="flex flex-col gap-4">
            {needsAmount && (
              <label className="flex flex-col gap-2">
                <span className="text-12 font-semibold" style={{ color: "var(--text-secondary)" }}>
                  {isMoney ? t("smartReminder.amountQuestion") : t("smartReminder.qtyQuestion")}
                </span>
                <span
                  className="ds-field h-14 flex items-center px-4"
                  style={{ background: "var(--tone-card)" }}
                >
                  {isMoney && (
                    <span className="text-14 font-semibold me-2 shrink-0" style={{ color: "var(--text-secondary)" }}>
                      Rs
                    </span>
                  )}
                  <input
                    autoFocus
                    value={amount}
                    onChange={(e) => {
                      setAmount(e.target.value.replace(/[^0-9.]/g, ""));
                      if (error) setError("");
                    }}
                    inputMode="decimal"
                    placeholder="0"
                    aria-label={isMoney ? t("smartReminder.amountQuestion") : t("smartReminder.qtyQuestion")}
                    data-testid="reminder-builder-amount"
                    className="flex-1 min-w-0 h-full bg-transparent outline-none text-20 font-bold tabular-nums"
                    style={{ color: "var(--text-primary)" }}
                  />
                </span>
              </label>
            )}

            {needsDays && (
              <label className="flex flex-col gap-2">
                <span className="text-12 font-semibold" style={{ color: "var(--text-secondary)" }}>
                  {t("smartReminder.daysQuestion")}
                </span>
                <span
                  className="ds-field h-14 flex items-center px-4"
                  style={{ background: "var(--tone-card)" }}
                >
                  <input
                    autoFocus={!needsAmount}
                    value={days}
                    onChange={(e) => {
                      setDays(e.target.value.replace(/[^0-9]/g, "").slice(0, 4));
                      if (error) setError("");
                    }}
                    inputMode="numeric"
                    placeholder="0"
                    aria-label={t("smartReminder.daysQuestion")}
                    data-testid="reminder-builder-days"
                    className="flex-1 min-w-0 h-full bg-transparent outline-none text-20 font-bold tabular-nums"
                    style={{ color: "var(--text-primary)" }}
                  />
                  <span className="text-12 shrink-0" style={{ color: "var(--text-secondary)" }}>
                    {t("smartReminder.days")}
                  </span>
                </span>
              </label>
            )}
          </div>

          {error && (
            <p className="text-11 pt-3" style={{ color: "var(--error)" }} data-testid="reminder-builder-error">
              {error}
            </p>
          )}

          <div className="pt-6 flex flex-col gap-2">
            <Button fullWidth size="lg" onClick={next} disabled={!valuesValid} testId="reminder-builder-next">
              {t("smartReminder.next")}
            </Button>
            <button
              type="button"
              onClick={() => {
                setError("");
                setStage("choose");
              }}
              className="h-10 text-13 font-semibold active:opacity-60"
              style={{ color: "var(--text-secondary)" }}
            >
              {t("common.back")}
            </button>
          </div>
        </div>
      )}

      {stage === "cadence" && (
        <div className="px-4 pb-10 animate-fade-in" data-testid="reminder-builder-cadence">
          <h1 className="text-20 font-bold leading-snug pb-1">{t("smartReminder.frequencyQuestion")}</h1>
          <p className="text-12 pb-5" style={{ color: "var(--text-secondary)" }}>
            {t(TRIGGER_KEY[trigger ?? "credit_threshold"])}
            {needsAmount && Number(amount) > 0 && isMoney && <> · {formatCurrency(Number(amount))}</>}
            {needsDays && Number(days) > 0 && <> · {t("smartReminder.overDays", { days: Number(days) })}</>}
          </p>

          <ListCard>
            {CADENCES.map((unit) => {
              const selected = cadence === unit;
              return (
                <ListRow
                  key={unit}
                  testId={`reminder-cadence-${unit}`}
                  onClick={() => setCadence(unit)}
                  title={t(CADENCE_KEY[unit])}
                  trailing={
                    // One control for one choice: a radio in both states, filled when chosen. A
                    // checkmark beside empty circles read as a checklist, where two rows could be
                    // ticked; the cadence is a single answer.
                    <span
                      className="size-[20px] rounded-full border-2 flex items-center justify-center shrink-0"
                      style={{ borderColor: selected ? "var(--brand-dark)" : "var(--text-tertiary)" }}
                    >
                      {selected && (
                        <span
                          className="size-[10px] rounded-full"
                          style={{ background: "var(--brand-dark)" }}
                        />
                      )}
                    </span>
                  }
                />
              );
            })}
          </ListCard>

          {error && (
            <p className="text-11 pt-3" style={{ color: "var(--error)" }} data-testid="reminder-builder-error">
              {error}
            </p>
          )}

          <div className="pt-6 flex flex-col gap-2">
            <Button
              fullWidth
              size="lg"
              onClick={() => void save()}
              loading={saving}
              testId="reminder-builder-save"
            >
              <Check size={18} className="me-2" />
              {t("smartReminder.saveReminder")}
            </Button>
            <button
              type="button"
              onClick={() => {
                setError("");
                setStage(needsValues ? "values" : "choose");
              }}
              className="h-10 text-13 font-semibold active:opacity-60"
              style={{ color: "var(--text-secondary)" }}
            >
              {t("common.back")}
            </button>
          </div>

          {editing && existing && (
            <div className="pt-8 flex justify-center">
              <button
                type="button"
                onClick={() => setRemoving(true)}
                data-testid="reminder-builder-delete"
                className="h-10 px-4 rounded-full flex items-center gap-2 text-12 font-semibold active:opacity-60"
                style={{ color: "var(--error)" }}
              >
                <Trash2 size={15} />
                {t("smartReminder.deleteReminder")}
              </button>
            </div>
          )}
        </div>
      )}

      {editing && book.rules === null && !book.failed && (
        <div className="px-4">
          <SkeletonList rows={3} tile />
        </div>
      )}

      <ConfirmDialog
        open={removing}
        title={t("smartReminder.deleteTitle")}
        message={t("smartReminder.deleteMessage", { name: existing?.name ?? "" })}
        confirmLabel={working ? t("common.saving") : t("common.delete")}
        onConfirm={() => void remove()}
        onCancel={() => setRemoving(false)}
        destructive
        loading={working}
      />
    </div>
  );
}
