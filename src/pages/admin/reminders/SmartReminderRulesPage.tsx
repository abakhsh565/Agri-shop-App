import { useEffect, useMemo, useRef, useState } from "react";
import { Navigate } from "react-router-dom";
import {
  AlertTriangle,
  BellRing,
  Check,
  ChevronRight,
  Pencil,
  Plus,
  RefreshCw,
  Repeat,
  Trash2,
} from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import SegmentedTabs from "@/components/ui/SegmentedTabs";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import Sheet from "@/components/ui/Sheet";
import Button from "@/components/ui/Button";
import Switch from "@/components/ui/Switch";
import InlineSelect from "@/components/ui/InlineSelect";
import { SkeletonList } from "@/components/ui/Skeleton";
import { useT, type I18nKey } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { useReturnTo } from "@/lib/useReturnTo";
import { useUIStore } from "@/stores/uiStore";
import { useAuthStore } from "@/stores/authStore";
import { hasPermission } from "@/lib/tenantContext";
import { formatCurrency, formatSmartDateTime } from "@/lib/formatters";
import { useCurrentTime } from "@/lib/useCurrentTime";
import {
  REMINDER_TRIGGERS,
  THRESHOLD_TRIGGERS,
  WINDOW_TRIGGERS,
  deleteReminderRule,
  evaluateReminderRules,
  resolveReminderRuleEvent,
  saveReminderRule,
  setReminderRuleActive,
  useReminderRuleEvents,
  useReminderRules,
  type ReminderRule,
  type ReminderRuleEvent,
  type ReminderTrigger,
  type RuleRepeatUnit,
} from "@/lib/reminderRules";

/**
 * Smart reminders — conditions the shop watches, not dates it remembers.
 *
 * TWO HALVES OF ONE SCREEN. "Rules" is what the owner set up (credit above a number, a bill older
 * than a window, stock below a line, a pack expiring, a quiet customer, sales or expenses crossing a
 * line, an uncounted till). "Alerts" is what those rules found in the real books. "History" keeps
 * everything already dealt with, with how it ended: by the owner or by the condition clearing.
 *
 * NOTHING IS MOCKED. Every number on a card comes from `evaluate_reminder_rules` reading the same
 * tables the rest of the app reads, and every write goes through the owner-only RPCs in 0349.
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

const REPEAT_KEY: Record<RuleRepeatUnit, I18nKey> = {
  day: "smartReminder.unit.day",
  week: "smartReminder.unit.week",
  month: "smartReminder.unit.month",
};

type View = "rules" | "alerts" | "history";

interface Draft {
  id: string | null;
  name: string;
  triggerType: ReminderTrigger;
  threshold: string;
  windowDays: string;
  repeatEvery: string;
  repeatUnit: RuleRepeatUnit;
  isActive: boolean;
}

const EMPTY_DRAFT: Draft = {
  id: null,
  name: "",
  triggerType: "credit_threshold",
  threshold: "",
  windowDays: "7",
  repeatEvery: "1",
  repeatUnit: "day",
  isActive: true,
};

export default function SmartReminderRulesPage() {
  const t = useT();
  const base = useShellBase();
  const returnTo = useReturnTo(`${base}/reminders/recurring`);
  const isOwner = useAuthStore((s) => s.user?.membershipRole === "owner");
  const { addToast } = useUIStore();
  const now = useCurrentTime();

  const rules = useReminderRules();
  const open = useReminderRuleEvents(false);
  const history = useReminderRuleEvents(true);
  const [view, setView] = useState<View>("rules");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<ReminderRule | null>(null);
  const [working, setWorking] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const evaluated = useRef(false);
  // A ref, not the state: a double tap must not run two evaluations in the same task.
  const evaluatingRef = useRef(false);

  const reload = () => {
    rules.retry();
    open.retry();
    history.retry();
  };

  // Evaluating on open is the only "schedule" this app has. It runs once per visit, after the
  // lists are readable, so the alerts below are this visit's answer rather than last week's.
  useEffect(() => {
    if (!isOwner || evaluated.current) return;
    evaluated.current = true;
    setEvaluating(true);
    evaluateReminderRules()
      .then(() => reload())
      .catch(() => {
        // 0349 missing: the screen still lists what it can and never claims the books were read.
      })
      .finally(() => setEvaluating(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOwner]);

  const resolved = useMemo(
    () => (history.events ?? []).filter((event) => event.status === "resolved"),
    [history.events],
  );

  if (!hasPermission("payments.view")) {
    return <Navigate to={`${base}/reminders`} replace />;
  }

  function startCreate() {
    setError("");
    setDraft({ ...EMPTY_DRAFT, name: t("smartReminder.defaultName") });
  }

  function startEdit(rule: ReminderRule) {
    setError("");
    setDraft({
      id: rule.id,
      name: rule.name,
      triggerType: rule.triggerType,
      threshold: rule.threshold ? String(rule.threshold) : "",
      windowDays: String(rule.windowDays || 7),
      repeatEvery: String(rule.repeatEvery || 1),
      repeatUnit: rule.repeatUnit,
      isActive: rule.isActive,
    });
  }

  async function save() {
    if (!draft || saving) return;
    const numeric = THRESHOLD_TRIGGERS.includes(draft.triggerType);
    const windowed = WINDOW_TRIGGERS.includes(draft.triggerType);
    const threshold = Number(draft.threshold);
    const windowDays = Number(draft.windowDays);
    if (!draft.name.trim()) {
      setError(t("smartReminder.nameRequired"));
      return;
    }
    if (numeric && (!Number.isFinite(threshold) || threshold <= 0)) {
      setError(t("smartReminder.thresholdRequired"));
      return;
    }
    if (windowed && (!Number.isFinite(windowDays) || windowDays < 1)) {
      setError(t("smartReminder.windowRequired"));
      return;
    }
    setSaving(true);
    setError("");
    try {
      await saveReminderRule({
        id: draft.id,
        name: draft.name,
        triggerType: draft.triggerType,
        threshold: numeric ? threshold : 0,
        windowDays: windowed ? windowDays : 0,
        repeatEvery: Math.min(60, Math.max(1, Number(draft.repeatEvery) || 1)),
        repeatUnit: draft.repeatUnit,
        isActive: draft.isActive,
      });
      addToast(t("smartReminder.ruleSaved"), "success");
      setDraft(null);
      // A saved rule is checked right away, so the owner sees its current answer instead of an
      // empty alerts tab until tomorrow.
      await evaluateReminderRules().catch(() => 0);
      reload();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : t("smartReminder.ruleSaveFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function toggle(rule: ReminderRule) {
    try {
      await setReminderRuleActive(rule.id, !rule.isActive);
      rules.retry();
      addToast(rule.isActive ? t("smartReminder.rulePaused") : t("smartReminder.ruleResumed"), "success");
    } catch {
      addToast(t("smartReminder.ruleSaveFailed"), "error");
    }
  }

  async function remove() {
    if (!removing) return;
    setWorking(true);
    try {
      await deleteReminderRule(removing.id);
      addToast(t("smartReminder.ruleDeleted"), "success");
      setRemoving(null);
      reload();
    } catch {
      addToast(t("smartReminder.ruleDeleteFailed"), "error");
    } finally {
      setWorking(false);
    }
  }

  async function resolve(event: ReminderRuleEvent, reopen = false) {
    try {
      await resolveReminderRuleEvent(event.id, reopen);
      addToast(reopen ? t("smartReminder.alertReopened") : t("smartReminder.alertResolved"), "success");
      reload();
    } catch {
      addToast(t("smartReminder.alertUpdateFailed"), "error");
    }
  }

  async function evaluateNow() {
    if (evaluatingRef.current) return;
    evaluatingRef.current = true;
    setEvaluating(true);
    try {
      await evaluateReminderRules();
      reload();
      addToast(t("smartReminder.checked"), "success");
    } catch {
      addToast(t("smartReminder.checkFailed"), "error");
    } finally {
      evaluatingRef.current = false;
      setEvaluating(false);
    }
  }

  const triggerOptions = REMINDER_TRIGGERS.map((value) => ({
    value,
    label: t(TRIGGER_KEY[value]),
  }));

  return (
    <div
      className="flex flex-col w-full min-h-full"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid="smart-reminder-page"
    >
      <StatusBar />
      <NavHeader title={t("smartReminder.title")} backTo={returnTo} />

      <div className="px-4 pt-1 pb-3">
        <p className="text-13" style={{ color: "var(--text-secondary)" }}>
          {t("smartReminder.subtitle")}
        </p>
      </div>

      <div className="px-4 pb-2">
        <SegmentedTabs
          value={view}
          items={[
            { key: "rules", label: `${t("smartReminder.rules")} · ${rules.rules?.length ?? 0}` },
            { key: "alerts", label: `${t("smartReminder.alerts")} · ${open.events?.filter((e) => e.status === "open").length ?? 0}` },
            { key: "history", label: t("smartReminder.history") },
          ]}
          onChange={(key) => setView(key as View)}
          testId="smart-reminder-tabs"
        />
      </div>

      {isOwner && (
        <div className="px-4 pb-2 flex gap-2">
          <button
            type="button"
            onClick={startCreate}
            data-testid="smart-reminder-add"
            className="flex-1 flex items-center gap-3 rounded-[var(--radius-card)] p-3 text-start active:opacity-70"
            style={{ background: "var(--tone-card)" }}
          >
            <span
              className="size-9 rounded-full flex items-center justify-center shrink-0"
              style={{ background: "var(--tone-sunken)", color: "var(--brand-dark)" }}
            >
              <Plus size={18} strokeWidth={2.5} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-13 font-bold">{t("smartReminder.add")}</span>
              <span className="block text-11 mt-0.5" style={{ color: "var(--text-secondary)" }}>
                {t("smartReminder.addHint")}
              </span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => void evaluateNow()}
            disabled={evaluating}
            aria-label={t("smartReminder.checkNow")}
            data-testid="smart-reminder-check"
            className="size-11 self-center rounded-full flex items-center justify-center shrink-0 active:opacity-70 disabled:opacity-40"
            style={{ background: "var(--tone-sunken)", color: "var(--text-secondary)" }}
          >
            <RefreshCw size={16} className={evaluating ? "animate-spin" : undefined} />
          </button>
        </div>
      )}

      <div className="flex flex-col gap-2 px-4 pb-10">
        {view === "rules" &&
          (rules.rules === null ? (
            rules.failed ? (
              <Failure onRetry={rules.retry} />
            ) : (
              <SkeletonList rows={4} tile />
            )
          ) : rules.rules.length === 0 ? (
            <Empty
              icon={<Repeat size={26} />}
              title={t("smartReminder.empty")}
              hint={t("smartReminder.emptyHint")}
            />
          ) : (
            rules.rules.map((rule) => (
              <div
                key={rule.id}
                className="rounded-[var(--radius-card)] p-3.5"
                style={{ background: "var(--tone-card)" }}
                data-testid={`smart-rule-${rule.id}`}
              >
                <div className="flex items-start gap-3">
                  <span
                    className="size-9 rounded-full flex items-center justify-center shrink-0"
                    style={{ background: "var(--tone-sunken)", color: "var(--brand-dark)" }}
                  >
                    <BellRing size={16} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-14 font-bold truncate">{rule.name}</p>
                    <p className="text-11 mt-0.5" style={{ color: "var(--text-secondary)" }}>
                      {t(TRIGGER_KEY[rule.triggerType])}
                    </p>
                    <p className="text-11 mt-1" style={{ color: "var(--text-tertiary)" }}>
                      {ruleSummary(rule, t)}
                      {" · "}
                      {t("smartReminder.every", {
                        n: rule.repeatEvery,
                        unit: t(REPEAT_KEY[rule.repeatUnit]),
                      })}
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-2 shrink-0">
                    <Switch
                      checked={rule.isActive}
                      onChange={() => void toggle(rule)}
                      label={rule.name}
                      testId={`smart-rule-toggle-${rule.id}`}
                    />
                    {rule.openEvents > 0 && (
                      <span
                        className="text-10 font-bold px-2 py-0.5 rounded-full"
                        style={{ background: "var(--error-tint, var(--surface-2))", color: "var(--error)" }}
                      >
                        {t("smartReminder.openAlerts", { n: rule.openEvents })}
                      </span>
                    )}
                  </div>
                </div>
                {isOwner && (
                  <div className="flex items-center gap-2 mt-3">
                    <button
                      type="button"
                      onClick={() => startEdit(rule)}
                      data-testid={`smart-rule-edit-${rule.id}`}
                      className="flex-1 h-9 rounded-full flex items-center justify-center gap-1.5 text-12 font-semibold active:opacity-70"
                      style={{ background: "var(--tone-sunken)", color: "var(--text-primary)" }}
                    >
                      <Pencil size={13} /> {t("common.edit")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setRemoving(rule)}
                      data-testid={`smart-rule-delete-${rule.id}`}
                      className="flex-1 h-9 rounded-full flex items-center justify-center gap-1.5 text-12 font-semibold active:opacity-70"
                      style={{ background: "var(--tone-sunken)", color: "var(--error)" }}
                    >
                      <Trash2 size={13} /> {t("common.delete")}
                    </button>
                  </div>
                )}
              </div>
            ))
          ))}

        {view === "alerts" &&
          (open.events === null ? (
            open.failed ? (
              <Failure onRetry={open.retry} />
            ) : (
              <SkeletonList rows={4} tile />
            )
          ) : open.events.filter((event) => event.status === "open").length === 0 ? (
            <Empty
              icon={<Check size={26} />}
              title={t("smartReminder.noAlerts")}
              hint={t("smartReminder.noAlertsHint")}
            />
          ) : (
            open.events
              .filter((event) => event.status === "open")
              .map((event) => (
                <AlertCard
                  key={event.id}
                  event={event}
                  now={now}
                  t={t}
                  onResolve={() => void resolve(event)}
                />
              ))
          ))}

        {view === "history" &&
          (history.events === null ? (
            history.failed ? (
              <Failure onRetry={history.retry} />
            ) : (
              <SkeletonList rows={4} tile />
            )
          ) : resolved.length === 0 ? (
            <Empty
              icon={<Check size={26} />}
              title={t("smartReminder.noHistory")}
              hint={t("smartReminder.noHistoryHint")}
            />
          ) : (
            resolved.map((event) => (
              <div
                key={event.id}
                className="rounded-[var(--radius-card)] p-3.5"
                style={{ background: "var(--tone-card)" }}
                data-testid={`smart-alert-history-${event.id}`}
              >
                <div className="flex items-start gap-3">
                  <span
                    className="size-8 rounded-full flex items-center justify-center shrink-0"
                    style={{ background: "var(--tone-sunken)", color: "var(--success)" }}
                  >
                    <Check size={14} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-13 font-bold truncate">{event.subjectName ?? event.ruleName}</p>
                    <p className="text-11 mt-0.5" style={{ color: "var(--text-secondary)" }}>
                      {event.ruleName} · {t(TRIGGER_KEY[event.triggerType])}
                    </p>
                    <p className="text-10 mt-0.5" style={{ color: "var(--text-tertiary)" }}>
                      {event.resolution === "condition_cleared"
                        ? t("smartReminder.clearedItself")
                        : t("smartReminder.resolvedByOwner")}
                      {" · "}
                      {formatSmartDateTime(event.resolvedAt ?? event.firedAt, now, t)}
                    </p>
                  </div>
                  {isOwner && (
                    <button
                      type="button"
                      onClick={() => void resolve(event, true)}
                      data-testid={`smart-alert-reopen-${event.id}`}
                      className="h-8 px-3 rounded-full text-11 font-semibold shrink-0 active:opacity-70"
                      style={{ background: "var(--tone-sunken)", color: "var(--text-primary)" }}
                    >
                      {t("smartReminder.reopen")}
                    </button>
                  )}
                </div>
              </div>
            ))
          ))}
      </div>

      <Sheet
        open={draft !== null}
        title={draft?.id ? t("smartReminder.editRule") : t("smartReminder.newRule")}
        onClose={() => {
          if (!saving) setDraft(null);
        }}
      >
        {draft && (
          <div className="px-5 flex flex-col gap-4" data-testid="smart-rule-sheet">
            <div className="flex flex-col gap-2">
              <p className="text-12 font-semibold" style={{ color: "var(--text-secondary)" }}>
                {t("smartReminder.name")}
              </p>
              <div className="ds-field">
                <input
                  value={draft.name}
                  onChange={(e) => {
                    setDraft({ ...draft, name: e.target.value });
                    if (error) setError("");
                  }}
                  maxLength={80}
                  placeholder={t("smartReminder.namePlaceholder")}
                  aria-label={t("smartReminder.name")}
                  data-testid="smart-rule-name"
                  className="flex-1 min-w-0 h-full bg-transparent outline-none text-13"
                  style={{ color: "var(--text-primary)" }}
                />
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <p className="text-12 font-semibold" style={{ color: "var(--text-secondary)" }}>
                {t("smartReminder.condition")}
              </p>
              <InlineSelect
                value={draft.triggerType}
                options={triggerOptions}
                onChange={(value) => {
                  setDraft({ ...draft, triggerType: value as ReminderTrigger });
                  setError("");
                }}
                label={t("smartReminder.condition")}
                testId="smart-rule-trigger"
              />
            </div>

            {THRESHOLD_TRIGGERS.includes(draft.triggerType) && (
              <div className="flex flex-col gap-2">
                <p className="text-12 font-semibold" style={{ color: "var(--text-secondary)" }}>
                  {t("smartReminder.threshold")}
                </p>
                <div className="ds-field">
                  <span className="text-12 font-semibold me-2 shrink-0" style={{ color: "var(--text-secondary)" }}>
                    Rs
                  </span>
                  <input
                    value={draft.threshold}
                    onChange={(e) => {
                      setDraft({ ...draft, threshold: e.target.value.replace(/[^0-9.]/g, "") });
                      if (error) setError("");
                    }}
                    inputMode="decimal"
                    placeholder="0"
                    aria-label={t("smartReminder.threshold")}
                    data-testid="smart-rule-threshold"
                    className="flex-1 h-full bg-transparent outline-none text-13 tabular-nums"
                    style={{ color: "var(--text-primary)" }}
                  />
                </div>
              </div>
            )}

            {WINDOW_TRIGGERS.includes(draft.triggerType) && (
              <div className="flex flex-col gap-2">
                <p className="text-12 font-semibold" style={{ color: "var(--text-secondary)" }}>
                  {t("smartReminder.windowDays")}
                </p>
                <div className="ds-field">
                  <input
                    value={draft.windowDays}
                    onChange={(e) => {
                      setDraft({ ...draft, windowDays: e.target.value.replace(/[^0-9]/g, "").slice(0, 4) });
                      if (error) setError("");
                    }}
                    inputMode="numeric"
                    aria-label={t("smartReminder.windowDays")}
                    data-testid="smart-rule-window"
                    className="flex-1 h-full bg-transparent outline-none text-13 tabular-nums text-center"
                    style={{ color: "var(--text-primary)" }}
                  />
                  <span className="text-12 ms-2 shrink-0" style={{ color: "var(--text-secondary)" }}>
                    {t("smartReminder.days")}
                  </span>
                </div>
              </div>
            )}

            <div className="flex flex-col gap-2">
              <p className="text-12 font-semibold" style={{ color: "var(--text-secondary)" }}>
                {t("smartReminder.howOften")}
              </p>
              <div className="flex items-center gap-2">
                <span className="text-12 shrink-0" style={{ color: "var(--text-secondary)" }}>
                  {t("smartReminder.everyLabel")}
                </span>
                <div className="ds-field" style={{ width: 76 }}>
                  <input
                    value={draft.repeatEvery}
                    onChange={(e) =>
                      setDraft({ ...draft, repeatEvery: e.target.value.replace(/[^0-9]/g, "").slice(0, 2) })
                    }
                    onBlur={() =>
                      setDraft({
                        ...draft,
                        repeatEvery: String(Math.min(60, Math.max(1, Number(draft.repeatEvery) || 1))),
                      })
                    }
                    inputMode="numeric"
                    aria-label={t("smartReminder.everyLabel")}
                    data-testid="smart-rule-repeat-every"
                    className="flex-1 min-w-0 h-full bg-transparent outline-none text-13 tabular-nums text-center"
                    style={{ color: "var(--text-primary)" }}
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <InlineSelect
                    value={draft.repeatUnit}
                    options={(["day", "week", "month"] as RuleRepeatUnit[]).map((value) => ({
                      value,
                      label: t(REPEAT_KEY[value]),
                    }))}
                    onChange={(value) => setDraft({ ...draft, repeatUnit: value as RuleRepeatUnit })}
                    label={t("smartReminder.howOften")}
                    testId="smart-rule-repeat-unit"
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-13 font-semibold">{t("smartReminder.active")}</p>
                <p className="text-11 mt-0.5" style={{ color: "var(--text-secondary)" }}>
                  {t("smartReminder.activeHint")}
                </p>
              </div>
              <Switch
                checked={draft.isActive}
                onChange={(next) => setDraft({ ...draft, isActive: next })}
                label={t("smartReminder.active")}
                testId="smart-rule-active"
              />
            </div>

            {error && (
              <p className="text-11" style={{ color: "var(--error)" }} data-testid="smart-rule-error">
                {error}
              </p>
            )}

            <Button
              fullWidth
              size="lg"
              onClick={() => void save()}
              loading={saving}
              disabled={!draft.name.trim()}
              testId="smart-rule-save"
            >
              <Check size={18} className="me-2" />
              {t("common.save")}
            </Button>
          </div>
        )}
      </Sheet>

      <ConfirmDialog
        open={removing !== null}
        title={t("smartReminder.deleteTitle")}
        message={t("smartReminder.deleteMessage", { name: removing?.name ?? "" })}
        confirmLabel={working ? t("common.saving") : t("common.delete")}
        onConfirm={() => void remove()}
        onCancel={() => setRemoving(null)}
        destructive
        loading={working}
      />
    </div>
  );
}

function ruleSummary(rule: ReminderRule, t: (key: I18nKey, vars?: Record<string, string | number>) => string): string {
  if (THRESHOLD_TRIGGERS.includes(rule.triggerType)) {
    return t("smartReminder.summary.threshold", { amount: formatCurrency(rule.threshold) });
  }
  if (WINDOW_TRIGGERS.includes(rule.triggerType)) {
    return t("smartReminder.summary.window", { days: rule.windowDays });
  }
  return t("smartReminder.summary.lastDay");
}

function AlertCard({
  event,
  now,
  t,
  onResolve,
}: {
  event: ReminderRuleEvent;
  now: Date;
  t: ReturnType<typeof useT>;
  onResolve: () => void;
}) {
  return (
    <div
      className="rounded-[var(--radius-card)] p-3.5"
      style={{ background: "var(--tone-card)" }}
      data-testid={`smart-alert-${event.id}`}
    >
      <div className="flex items-start gap-3">
        <span
          className="size-9 rounded-full flex items-center justify-center shrink-0"
          style={{ background: "var(--tone-sunken)", color: "var(--error)" }}
        >
          <AlertTriangle size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-14 font-bold truncate">{event.subjectName ?? event.ruleName}</p>
          <p className="text-11 mt-0.5" style={{ color: "var(--text-secondary)" }}>
            {t(TRIGGER_KEY[event.triggerType])} · {event.ruleName}
          </p>
          {event.detail && (
            <p className="text-11 mt-1" style={{ color: "var(--text-secondary)" }}>
              {event.detail}
            </p>
          )}
          <p className="text-10 mt-1" style={{ color: "var(--text-tertiary)" }}>
            {formatSmartDateTime(event.firedAt, now, t)}
          </p>
        </div>
        {event.amount != null && (
          <p className="text-13 font-bold tabular-nums shrink-0">{formatCurrency(event.amount)}</p>
        )}
      </div>
      <button
        type="button"
        onClick={onResolve}
        data-testid={`smart-alert-resolve-${event.id}`}
        className="w-full h-9 mt-3 rounded-full flex items-center justify-center gap-1.5 text-12 font-semibold active:opacity-70"
        style={{ background: "var(--tone-sunken)", color: "var(--text-primary)" }}
      >
        <Check size={14} /> {t("smartReminder.markDone")}
      </button>
    </div>
  );
}

function Empty({ icon, title, hint }: { icon: React.ReactNode; title: string; hint: string }) {
  return (
    <div className="pt-10 flex flex-col items-center gap-2 text-center">
      <span style={{ color: "var(--text-tertiary)" }}>{icon}</span>
      <p className="text-14 font-semibold">{title}</p>
      <p className="text-12" style={{ color: "var(--text-secondary)" }}>
        {hint}
      </p>
    </div>
  );
}

function Failure({ onRetry }: { onRetry: () => void }) {
  const t = useT();
  return (
    <div className="pt-8 flex flex-col items-center gap-3">
      <p className="text-12 text-center" style={{ color: "var(--text-secondary)" }}>
        {t("smartReminder.loadFailed")}
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="h-9 px-4 rounded-full text-12 font-semibold"
        style={{ background: "var(--brand)", color: "#0a0a0a" }}
      >
        <ChevronRight size={12} className="inline me-1" />
        {t("common.retry")}
      </button>
    </div>
  );
}
