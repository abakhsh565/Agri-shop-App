import { useEffect, useMemo, useRef, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { AlertTriangle, Check, ChevronRight, MoreVertical, Pencil, Plus, Repeat, Trash2 } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import SegmentedTabs from "@/components/ui/SegmentedTabs";
import Switch from "@/components/ui/Switch";
import Sheet from "@/components/ui/Sheet";
import ListRow from "@/components/ui/ListRow";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { SkeletonList } from "@/components/ui/Skeleton";
import { useT, type I18nKey } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { useReturnTo } from "@/lib/useReturnTo";
import { useUIStore } from "@/stores/uiStore";
import { useAuthStore } from "@/stores/authStore";
import { useThemeStore } from "@/stores/themeStore";
import { hasPermission } from "@/lib/tenantContext";
import { pkToday } from "@/lib/pkDate";
import { formatCurrency, formatSmartDateTime } from "@/lib/formatters";
import { useCurrentTime } from "@/lib/useCurrentTime";
import {
  deleteReminderRule,
  evaluateReminderRules,
  resolveReminderRuleEvent,
  setReminderRuleActive,
  useReminderRuleEvents,
  useReminderRules,
  type ReminderRule,
  type ReminderRuleEvent,
  type ReminderTrigger,
  type RuleRepeatUnit,
} from "@/lib/reminderRules";

/**
 * Reminders — one kind, one screen.
 *
 * A reminder is a condition the shop watches (credit, overdue bills, supplier dues, stock, expiry,
 * a quiet customer, sales, expenses, the till). It repeats on its own cadence, lists what it finds,
 * and clears a result when the condition goes away.
 *
 * THIS SCREEN SHOWS THREE THINGS.
 *   Reminders  the owner's reminders, newest first, grouped by the day they were made — Today,
 *              Yesterday, then the date — with the time, their cadence and how many results are
 *              open. Tapping one edits it.
 *   Results    the people, bills and products the conditions currently match. Each one opens the
 *              record it is about.
 *   History    what was dealt with, grouped by the day it closed, with how it ended.
 *
 * NO ERROR BANNER. Evaluation runs on open, quietly. A result the owner cannot act on is noise;
 * a technical failure message on this screen is more noise.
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

const CADENCE_KEY: Record<RuleRepeatUnit, I18nKey> = {
  day: "smartReminder.cadence.day",
  week: "smartReminder.cadence.week",
  month: "smartReminder.cadence.month",
};

type View = "reminders" | "results" | "history";

/** The shop's own day (Asia/Karachi), so "Today" means the day the shop is trading. */
function shopDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" });
}

function timeOf(iso: string, language: "en" | "ur"): string {
  return new Date(iso).toLocaleTimeString(language === "ur" ? "ur-PK" : "en-PK", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

function dayHeading(
  day: string,
  today: string,
  language: "en" | "ur",
  t: ReturnType<typeof useT>,
): string {
  if (day === today) return t("remindersPage.today");
  const yesterday = new Date(new Date(`${today}T00:00:00Z`).getTime() - 86_400_000)
    .toISOString()
    .slice(0, 10);
  if (day === yesterday) return t("remindersPage.yesterday");
  return new Date(`${day}T00:00:00Z`).toLocaleDateString(language === "ur" ? "ur-PK" : "en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function groupByDay<T>(rows: T[], dayOf: (row: T) => string): Array<{ day: string; rows: T[] }> {
  const groups: Array<{ day: string; rows: T[] }> = [];
  for (const row of rows) {
    const day = dayOf(row);
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.rows.push(row);
    else groups.push({ day, rows: [row] });
  }
  return groups;
}

function cadenceLabel(rule: ReminderRule, t: ReturnType<typeof useT>): string {
  if (rule.repeatEvery <= 1) return t(CADENCE_KEY[rule.repeatUnit]);
  return t("smartReminder.every", {
    n: rule.repeatEvery,
    unit: t(rule.repeatUnit === "day" ? "smartReminder.unit.day" : rule.repeatUnit === "week" ? "smartReminder.unit.week" : "smartReminder.unit.month"),
  });
}

export default function SmartReminderRulesPage() {
  const t = useT();
  const base = useShellBase();
  const navigate = useNavigate();
  const returnTo = useReturnTo(`${base}/reminders`);
  const isOwner = useAuthStore((s) => s.user?.membershipRole === "owner");
  const language = useThemeStore((s) => s.language);
  const { addToast } = useUIStore();
  const now = useCurrentTime();
  const today = pkToday();

  const rules = useReminderRules();
  const open = useReminderRuleEvents(false);
  const history = useReminderRuleEvents(true);
  const [view, setView] = useState<View>("reminders");
  const evaluated = useRef(false);
  /** The reminder whose actions are open — from the three dots or a long press on its card. */
  const [menuRule, setMenuRule] = useState<ReminderRule | null>(null);
  const [deletingRule, setDeletingRule] = useState<ReminderRule | null>(null);
  const [deleting, setDeleting] = useState(false);
  const longPress = useRef<{ timer: number | null; fired: boolean }>({ timer: null, fired: false });

  const reload = () => {
    rules.retry();
    open.retry();
    history.retry();
  };

  // The app has no scheduler: opening this screen is when the books are read. One run per visit,
  // after the lists are readable, so the results below belong to this visit.
  useEffect(() => {
    if (!isOwner || evaluated.current) return;
    evaluated.current = true;
    evaluateReminderRules()
      .then(() => reload())
      .catch(() => {
        // Offline or an environment that has not caught up: the lists still draw.
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOwner]);

  const reminderGroups = useMemo(
    () =>
      groupByDay(
        [...(rules.rules ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        (rule) => shopDay(rule.createdAt),
      ),
    [rules.rules],
  );

  /**
   * Only an active reminder has results. The database closes a paused rule's events (0352), but the
   * screen also filters here so flipping the switch empties this list immediately, before the next
   * read comes back.
   */
  const activeRuleIds = useMemo(
    () => new Set((rules.rules ?? []).filter((rule) => rule.isActive).map((rule) => rule.id)),
    [rules.rules],
  );
  const openEvents = useMemo(
    () =>
      (open.events ?? []).filter(
        (event) => event.status === "open" && activeRuleIds.has(event.ruleId),
      ),
    [open.events, activeRuleIds],
  );

  const resolved = useMemo(
    () =>
      (history.events ?? [])
        .filter((event) => event.status === "resolved")
        .sort((a, b) => (b.resolvedAt ?? b.firedAt).localeCompare(a.resolvedAt ?? a.firedAt)),
    [history.events],
  );

  const historyGroups = useMemo(
    () => groupByDay(resolved, (event) => shopDay(event.resolvedAt ?? event.firedAt)),
    [resolved],
  );

  if (!hasPermission("payments.view")) {
    return <Navigate to={`${base}/reminders`} replace />;
  }

  async function toggle(rule: ReminderRule) {
    try {
      await setReminderRuleActive(rule.id, !rule.isActive);
      // Pausing closes the rule's open events, so the Results tab and the row's count must drop
      // the moment the switch moves. Resuming asks the books again right away, so the owner does
      // not have to leave and come back to see what the reminder finds.
      if (!rule.isActive) await evaluateReminderRules().catch(() => undefined);
      reload();
      addToast(rule.isActive ? t("smartReminder.rulePaused") : t("smartReminder.ruleResumed"), "success");
    } catch {
      addToast(t("smartReminder.ruleSaveFailed"), "error");
    }
  }

  /**
   * Long press opens the same actions as the three dots.
   *
   * WHY BOTH. The dots are discoverable and reachable with one tap; the press is what a phone user
   * already tries on a row they want to change. Whichever they use, one sheet with the same two
   * answers opens, so the two gestures cannot drift into different menus.
   */
  function startLongPress(rule: ReminderRule) {
    longPress.current.fired = false;
    if (longPress.current.timer) window.clearTimeout(longPress.current.timer);
    longPress.current.timer = window.setTimeout(() => {
      longPress.current.fired = true;
      setMenuRule(rule);
    }, 500);
  }

  function cancelLongPress() {
    if (longPress.current.timer) {
      window.clearTimeout(longPress.current.timer);
      longPress.current.timer = null;
    }
  }

  async function removeRule() {
    if (!deletingRule) return;
    setDeleting(true);
    try {
      await deleteReminderRule(deletingRule.id);
      addToast(t("smartReminder.ruleDeleted"), "success");
      setDeletingRule(null);
      reload();
    } catch {
      addToast(t("smartReminder.ruleSaveFailed"), "error");
    } finally {
      setDeleting(false);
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

  /** The record a result is about: a customer, a supplier or a product. */
  function subjectTarget(event: ReminderRuleEvent): string | null {
    if (!event.subjectId) return null;
    if (
      event.triggerType === "credit_threshold" ||
      event.triggerType === "overdue" ||
      event.triggerType === "inactivity"
    ) {
      return `${base}/customers/${event.subjectId}`;
    }
    if (event.triggerType === "supplier_due") return `${base}/companies/${event.subjectId}`;
    if (event.triggerType === "stock_low" || event.triggerType === "expiry") {
      return `${base}/products/${event.subjectId}`;
    }
    return null;
  }

  return (
    <div
      className="flex flex-col w-full min-h-full"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid="smart-reminder-page"
    >
      <StatusBar />
      <NavHeader title={t("smartReminder.title")} backTo={returnTo} />

      {isOwner && (
        <div className="px-4 pt-1 pb-3">
          <button
            type="button"
            onClick={() => navigate(`${base}/reminders/recurring/new`)}
            data-testid="smart-reminder-add"
            className="w-full h-12 rounded-full flex items-center justify-center gap-2 text-14 font-bold active:opacity-80"
            style={{ background: "var(--brand)", color: "#0a0a0a" }}
          >
            <Plus size={18} strokeWidth={2.5} />
            {t("smartReminder.add")}
          </button>
        </div>
      )}

      <div className="px-4 pb-3">
        <SegmentedTabs
          value={view}
          items={[
            { key: "reminders", label: `${t("smartReminder.rules")} · ${rules.rules?.length ?? 0}` },
            { key: "results", label: `${t("smartReminder.alerts")} · ${openEvents.length}` },
            { key: "history", label: t("smartReminder.history") },
          ]}
          onChange={(key) => setView(key as View)}
          testId="smart-reminder-tabs"
        />
      </div>

      <div className="flex flex-col gap-2 px-4 pb-10">
        {view === "reminders" &&
          (rules.rules === null ? (
            rules.failed ? (
              <Empty icon={<Repeat size={26} />} title={t("smartReminder.empty")} />
            ) : (
              <SkeletonList rows={4} tile />
            )
          ) : rules.rules.length === 0 ? (
            <Empty icon={<Repeat size={26} />} title={t("smartReminder.empty")} />
          ) : (
            reminderGroups.map((group) => (
              <div key={group.day} className="flex flex-col gap-2">
                <p className="ds-section-label pt-3 pb-0.5" style={{ color: "var(--text-secondary)" }}>
                  {dayHeading(group.day, today, language, t)}
                </p>
                {group.rows.map((rule) => (
                  <div
                    key={rule.id}
                    className="rounded-[var(--radius-card)] p-3.5 flex items-start gap-2"
                    style={{ background: "var(--tone-card)" }}
                    data-testid={`smart-rule-${rule.id}`}
                    onPointerDown={() => startLongPress(rule)}
                    onPointerUp={cancelLongPress}
                    onPointerLeave={cancelLongPress}
                    onPointerCancel={cancelLongPress}
                    onContextMenu={(event) => {
                      // A long press on a phone raises the context menu; the row's actions replace it.
                      event.preventDefault();
                      setMenuRule(rule);
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        // The long press already opened the actions; do not also open the editor.
                        if (longPress.current.fired) {
                          longPress.current.fired = false;
                          return;
                        }
                        navigate(`${base}/reminders/recurring/${rule.id}`);
                      }}
                      data-testid={`smart-rule-open-${rule.id}`}
                      className="min-w-0 flex-1 text-start active:opacity-70"
                      style={{ opacity: rule.isActive ? 1 : 0.6 }}
                    >
                      <p className="text-14 font-bold leading-snug">{rule.name}</p>
                      <p className="text-11 mt-1" style={{ color: "var(--text-secondary)" }}>
                        {cadenceLabel(rule, t)} · {timeOf(rule.createdAt, language)}
                      </p>
                      {rule.openEvents > 0 && (
                        <span
                          className="inline-block mt-1.5 text-10 font-bold px-2 py-0.5 rounded-full"
                          style={{ background: "var(--tone-sunken)", color: "var(--brand-dark)" }}
                        >
                          {rule.openEvents === 1
                            ? t("smartReminder.resultCountOne")
                            : t("smartReminder.resultCount", { n: rule.openEvents })}
                        </span>
                      )}
                    </button>
                    {isOwner && (
                      <div
                        className="flex items-center gap-0.5 shrink-0"
                        onPointerDown={(event) => event.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => setMenuRule(rule)}
                          aria-label={t("common.more")}
                          aria-haspopup="dialog"
                          data-testid={`smart-rule-menu-${rule.id}`}
                          className="size-9 rounded-full flex items-center justify-center active:opacity-60"
                          style={{ color: "var(--text-secondary)" }}
                        >
                          <MoreVertical size={18} />
                        </button>
                        <Switch
                          checked={rule.isActive}
                          onChange={() => void toggle(rule)}
                          label={rule.name}
                          testId={`smart-rule-toggle-${rule.id}`}
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ))
          ))}

        {view === "results" &&
          (open.events === null ? (
            <SkeletonList rows={4} tile />
          ) : openEvents.length === 0 ? (
            <Empty icon={<Check size={26} />} title={t("smartReminder.noResultsYet")} />
          ) : (
            openEvents.map((event) => {
              const target = subjectTarget(event);
              return (
                <div
                  key={event.id}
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
                        {t(TRIGGER_KEY[event.triggerType])}
                        {event.detail && <> · {event.detail}</>}
                      </p>
                      <p className="text-10 mt-1" style={{ color: "var(--text-tertiary)" }}>
                        {formatSmartDateTime(event.firedAt, now, t)}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      {event.amount != null && (
                        <p className="text-13 font-bold tabular-nums">{formatCurrency(event.amount)}</p>
                      )}
                      {target && (
                        <button
                          type="button"
                          onClick={() => navigate(target)}
                          aria-label={t("smartReminder.openResult")}
                          data-testid={`smart-alert-open-${event.id}`}
                          className="size-8 -me-1 rounded-full flex items-center justify-center active:opacity-60"
                          style={{ color: "var(--text-secondary)" }}
                        >
                          <ChevronRight size={16} />
                        </button>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void resolve(event)}
                    data-testid={`smart-alert-resolve-${event.id}`}
                    className="w-full h-9 mt-3 rounded-full flex items-center justify-center gap-1.5 text-12 font-semibold active:opacity-70"
                    style={{ background: "var(--tone-sunken)", color: "var(--text-primary)" }}
                  >
                    <Check size={14} /> {t("smartReminder.markDone")}
                  </button>
                </div>
              );
            })
          ))}

        {view === "history" &&
          (history.events === null ? (
            <SkeletonList rows={4} tile />
          ) : resolved.length === 0 ? (
            <Empty icon={<Check size={26} />} title={t("smartReminder.noHistory")} />
          ) : (
            historyGroups.map((group) => (
              <div key={group.day} className="flex flex-col gap-2">
                <p className="ds-section-label pt-3 pb-0.5" style={{ color: "var(--text-secondary)" }}>
                  {dayHeading(group.day, today, language, t)}
                </p>
                {group.rows.map((event) => (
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
                ))}
              </div>
            ))
          ))}
      </div>

      {/* One sheet for both gestures: the three dots and a long press open the same two answers. */}
      <Sheet
        open={menuRule !== null}
        title={menuRule?.name ?? ""}
        onClose={() => setMenuRule(null)}
        closeButton={false}
      >
        <div className="px-4 pt-1">
          <ListRow
            icon={Pencil}
            title={t("smartReminder.editRule")}
            testId="smart-rule-edit"
            onClick={() => {
              const id = menuRule?.id;
              setMenuRule(null);
              if (id) navigate(`${base}/reminders/recurring/${id}`);
            }}
          />
          <ListRow
            icon={Trash2}
            title={t("smartReminder.deleteReminder")}
            danger
            testId="smart-rule-delete"
            onClick={() => {
              setDeletingRule(menuRule);
              setMenuRule(null);
            }}
          />
        </div>
      </Sheet>

      <ConfirmDialog
        open={deletingRule !== null}
        title={t("smartReminder.deleteTitle")}
        message={t("smartReminder.deleteMessage", { name: deletingRule?.name ?? "" })}
        confirmLabel={deleting ? t("common.saving") : t("common.delete")}
        destructive
        loading={deleting}
        onConfirm={() => void removeRule()}
        onCancel={() => {
          if (!deleting) setDeletingRule(null);
        }}
      />
    </div>
  );
}

function Empty({ icon, title }: { icon: React.ReactNode; title: string }) {
  return (
    <div className="pt-14 flex flex-col items-center gap-2 text-center">
      <span style={{ color: "var(--text-tertiary)" }}>{icon}</span>
      <p className="text-14 font-semibold">{title}</p>
    </div>
  );
}
