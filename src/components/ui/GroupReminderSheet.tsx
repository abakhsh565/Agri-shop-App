import { useState, useEffect } from "react";
import { useDelayedDismiss } from "@/hooks/usePresence";
import { useMediaQuery } from "@/hooks/useMediaQuery";

/** Matches --dur-3, the sheet duration token. */
const SHEET_MS = 280;
import { Users } from "lucide-react";
import SelectorField from "./SelectorField";
import InlineSelect from "./InlineSelect";
import DateField from "./DateField";
import NumberStepper from "./NumberStepper";
import { useT } from "@/lib/i18n";
import CustomerSelector from "./CustomerSelector";
import type { ReminderConfig, ReminderRepeat, ReminderEnds, ReminderAnchor } from "@/types";
import { DEFAULT_ESCALATION, escalationIsOrdered } from "@/lib/reminderEngine";

const DEFAULT_CONFIG: ReminderConfig = {
  id: "new-group-" + Date.now(),
  enabled: true,
  startDays: 3,
  anchor: "before_due",
  repeat: "interval",
  intervalN: 2,
  intervalUnit: "days",
  // The escalating sequence ships with the form: choosing "Escalating sequence"
  // with an empty list used to render nothing at all, and the engine then collapsed
  // the reminder to a single stage — the escalation silently did not happen.
  escalation: DEFAULT_ESCALATION.map((s) => ({ ...s })),
  ends: "paid",
  endsDate: null,
  endsCount: 5,
};

const ANCHOR_KEYS: Record<ReminderAnchor, string> = {
  after_credit: "reminder.afterCreditGiven",
  after_due: "reminder.afterDueDateFull",
  before_due: "reminder.beforeDueDateFull",
  before_harvest: "reminder.beforeHarvestFull",
};

function buildSummary(config: ReminderConfig, t: (key: string, fallback?: string) => string): string {
  const anchorText = t(ANCHOR_KEYS[config.anchor]);
  let endsText = "";
  if (config.ends === "paid") endsText = t("reminder.untilPaid", "stops when paid");
  else if (config.ends === "date") endsText = t("reminder.specificDate") + " — " + (config.endsDate || "");
  else endsText = t("reminder.afterCount") + " — " + config.endsCount;

  if (config.repeat === "once") {
    return config.startDays + " " + t("reminder.days") + " " + anchorText + " — " + endsText;
  } else if (config.repeat === "interval") {
    return config.startDays + " " + t("reminder.days") + " " + anchorText + ", " + t("reminder.every") + " " + config.intervalN + " " + t("reminder." + config.intervalUnit, config.intervalUnit) + " — " + endsText;
  } else {
    const steps = config.escalation.length > 0 ? config.escalation : DEFAULT_ESCALATION;
    const parts = steps.map(s => s.day + " " + t("reminder.day", "day"));
    return config.startDays + " " + t("reminder.days") + " " + anchorText + " — " + parts.join(", ") + " — " + endsText;
  }
}

interface Props {
  groupName?: string;
  config?: ReminderConfig | null;
  selectedCustomerIds?: string[];
  onSave: (config: ReminderConfig, customerIds: string[], groupName: string) => void;
  onClose: () => void;
}

export default function GroupReminderSheet({ groupName: initGroupName, config: initConfig, selectedCustomerIds: initSelected, onSave, onClose }: Props) {
  const t = useT();
  // Laptop: a dialog, not a full-width strip across the bottom of the window.
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const [step, setStep] = useState<"customers" | "config">("customers");
  const [groupName, setGroupName] = useState(initGroupName || "");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set(initSelected || []));
  const [config, setConfig] = useState<ReminderConfig>(initConfig ?? { ...DEFAULT_CONFIG, id: "new-group-" + Date.now() });
  const { closing, dismiss } = useDelayedDismiss(onClose, SHEET_MS);

  useEffect(() => {
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = ""; };
  }, []);

  function updateConfig<K extends keyof ReminderConfig>(key: K, value: ReminderConfig[K]) {
    setConfig(prev => ({ ...prev, [key]: value }));
  }

  /** Choosing the escalating sequence always brings its steps with it. */
  function setRepeat(repeat: ReminderRepeat) {
    setConfig(prev => ({
      ...prev,
      repeat,
      escalation:
        repeat === "escalate" && prev.escalation.length === 0
          ? DEFAULT_ESCALATION.map((s) => ({ ...s }))
          : prev.escalation,
    }));
  }

  const escalationOrdered = escalationIsOrdered(config.escalation);
  const escalationInvalid = config.repeat === "escalate" && !escalationOrdered;

  const fieldStyle = {
    background: "var(--field-bg)",
    color: "var(--text-primary)",
    borderRadius: "24px",
  };
  const labelCls = "ds-section-label mb-2 block";

  return (
    <div
      className={`fixed inset-0 z-50 flex ds-backdrop ${
        isDesktop ? "items-center justify-center p-6" : "items-end"
      } ${
        closing ? "ds-anim-backdrop-out ds-anim-leaving" : "ds-anim-backdrop-in"
      }`}
      onClick={closing ? undefined : dismiss}
    >
      <div
        className={`w-full flex flex-col ${
          isDesktop ? "max-w-[620px] rounded-[24px]" : "rounded-t-[24px]"
        } ${
          closing ? "ds-anim-sheet-out" : "ds-anim-sheet-in"
        }`}
        style={{ background: "var(--tone-sheet)", maxHeight: isDesktop ? "min(86vh, 760px)" : "92vh" }}
        onClick={(e) => e.stopPropagation()}
      >

        <div className="px-5 pb-3 flex items-center justify-center">
          <p className="text-14 font-semibold" style={{ color: "var(--text-primary)" }}>
            {t("inline.create_group_reminder")}
          </p>
        </div>

        {/* Step indicator */}
        <div className="px-5 pb-3 flex gap-2">
          <button
            onClick={() => setStep("customers")}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-11 font-semibold"
            style={{
              background: step === "customers" ? "var(--brand)" : "var(--surface-2)",
              color: step === "customers" ? "#0a0a0a" : "var(--text-secondary)",
            }}
          >
            <Users size={12} />
            {t("inline.select_customers")}
          </button>
          <button
            onClick={() => setStep("config")}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-11 font-semibold"
            style={{
              background: step === "config" ? "var(--brand)" : "var(--surface-2)",
              color: step === "config" ? "#0a0a0a" : "var(--text-secondary)",
            }}
          >
            {t("inline.configure")}
          </button>
        </div>

        {/* `min-h-0` is what makes the contact list scroll: a flex child's default minimum is its
            content height, so without it this box grew past the sheet and the rows below the fold
            were unreachable (owner, 2026-11-29). */}
        <div className="px-5 pb-6 flex flex-col gap-4 overflow-y-auto min-h-0" style={{ flex: 1 }}>
          {step === "customers" ? (
            <>
              {/* Group name */}
              <div>
                <label className={labelCls} style={{ color: "var(--text-secondary)" }}>
                  {t("inline.group_name")}
                </label>
                <input
                  type="text"
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder={t("inline.e_g_credit_payment_follow_up")}
                  className="w-full h-12 px-4 text-13 outline-none font-medium"
                  style={fieldStyle}
                />
              </div>

              {/* Customer selector */}
              <CustomerSelector
                selectedIds={selectedIds}
                onChange={setSelectedIds}
                listClassName="max-h-[46vh]"
              />

              {selectedIds.size > 0 && (
                <button
                  onClick={() => setStep("config")}
                  className="w-full h-12 rounded-full text-14 font-bold"
                  style={{ background: "var(--brand)", color: "#0a0a0a" }}
                >
                  {t("common.nextWithCount", { count: selectedIds.size })}
                </button>
              )}
            </>
          ) : (
            <>
              {/* Back to customers */}
              <button
                onClick={() => setStep("customers")}
                className="text-12 font-semibold flex items-center gap-1"
                style={{ color: "var(--brand-dark, #65a30d)" }}
              >
                ← {t("inline.back_to_customers")}
              </button>

              {/* Config form (same fields as ReminderConfigSheet) */}
              <div>
                <p className={labelCls} style={{ color: "var(--text-secondary)" }}>{t("reminder.startReminders")}</p>
                <div className="flex items-center gap-2">
                  <NumberStepper value={config.startDays} min={0} width={104}
                    ariaLabel={t("reminder.startReminders")}
                    inputTestId="group-reminder-start-days"
                    onChange={(v) => updateConfig("startDays", v)} />
                  <span className="text-13" style={{ color: "var(--text-secondary)" }}>{t("reminder.days")}</span>
                  <div className="flex-1">
                    {/* A value from a short list opens under its own field, inside this sheet.
                        A second overlay for four words was two scrims for one answer. */}
                    <InlineSelect
                      value={config.anchor}
                      options={[
                        { value: "after_credit", label: t("reminder.afterCreditGiven") },
                        { value: "before_due", label: t("reminder.beforeDueDateFull") },
                        { value: "after_due", label: t("reminder.afterDueDateFull") },
                        { value: "before_harvest", label: t("reminder.beforeHarvestFull") },
                      ]}
                      label={t("reminder.startReminders")}
                      testId="group-reminder-anchor"
                      onChange={(v) => updateConfig("anchor", v as ReminderAnchor)}
                    />
                  </div>
                </div>
              </div>

              <div>
                <p className={labelCls} style={{ color: "var(--text-secondary)" }}>{t("reminder.repeat")}</p>
                <InlineSelect
                  value={config.repeat}
                  options={[
                    { value: "once", label: t("reminder.oneTimeReminder") },
                    { value: "interval", label: t("reminder.fixedInterval") },
                    { value: "escalate", label: t("reminder.escalatingSeq") },
                  ]}
                  label={t("reminder.repeat")}
                  testId="group-reminder-repeat"
                  onChange={(v) => setRepeat(v as ReminderRepeat)}
                />
              </div>

              {config.repeat === "interval" && (
                <div className="ps-4">
                  <div className="flex items-center gap-2">
                    <span className="text-13" style={{ color: "var(--text-secondary)" }}>{t("reminder.every")}</span>
                    <NumberStepper value={config.intervalN} min={1} width={92}
                      ariaLabel={t("reminder.repeat")}
                      inputTestId="group-reminder-interval"
                      onChange={(v) => updateConfig("intervalN", v)} />
                    <div className="w-[116px]">
                      <InlineSelect
                        value={config.intervalUnit}
                        options={[
                          { value: "days", label: t("reminder.days") },
                          { value: "weeks", label: t("reminder.weeks") },
                        ]}
                        label={t("reminder.repeat")}
                        testId="group-reminder-interval-unit"
                        onChange={(v) => updateConfig("intervalUnit", v as "days" | "weeks")}
                      />
                    </div>
                  </div>
                </div>
              )}

              {config.repeat === "escalate" && (
                <div className="ps-4 flex flex-col gap-3">
                  {config.escalation.map((step, i) => (
                    <div key={i} className="flex items-center gap-3">
                      <span className="text-13 w-[88px] shrink-0 font-medium" style={{ color: "var(--text-secondary)" }}>
                        {step.label === "Gentle" ? t("reminder.gentle") : step.label === "Firmer" ? t("reminder.firmer") : t("reminder.finalNotice")}
                      </span>
                      <span className="text-12 shrink-0" style={{ color: "var(--text-secondary)" }}>{t("reminder.day")}</span>
                      {/* The stepper takes whatever the row has left, so the three stages line up
                          and the row reaches the sheet's edge instead of stopping short (owner,
                          2026-11-29). */}
                      <div className="flex-1 min-w-0">
                        <NumberStepper value={step.day} min={0} width="100%"
                          ariaLabel={`${t("reminder.day")} ${i + 1}`}
                          inputTestId={`group-reminder-step-${i}`}
                          onChange={(v) => {
                            const esc = [...config.escalation];
                            esc[i] = { ...esc[i], day: v };
                            updateConfig("escalation", esc);
                          }} />
                      </div>
                    </div>
                  ))}
                  {escalationInvalid && (
                    <p className="text-12 leading-snug" style={{ color: "var(--error)" }}>
                      {t("reminder.escalationOrder")}
                    </p>
                  )}
                </div>
              )}

              <div>
                <p className={labelCls} style={{ color: "var(--text-secondary)" }}>{t("reminder.ends")}</p>
                <InlineSelect
                  value={config.ends}
                  options={[
                    { value: "paid", label: t("reminder.untilPaid") },
                    { value: "date", label: t("reminder.specificDate") },
                    { value: "count", label: t("reminder.afterCount") },
                  ]}
                  label={t("reminder.ends")}
                  testId="group-reminder-ends"
                  onChange={(v) => updateConfig("ends", v as ReminderEnds)}
                />
              </div>

              {config.ends === "date" && (
                <DateField
                  value={config.endsDate ?? ""}
                  onChange={(v) => updateConfig("endsDate", v || null)}
                  testId="group-reminder-ends-date"
                />
              )}

              {config.ends === "count" && (
                <div className="flex items-center gap-2">
                  <NumberStepper value={config.endsCount} min={1} width={104}
                    ariaLabel={t("reminder.reminders")}
                    inputTestId="group-reminder-ends-count"
                    onChange={(v) => updateConfig("endsCount", v)} />
                  <span className="text-13" style={{ color: "var(--text-secondary)" }}>{t("reminder.reminders")}</span>
                </div>
              )}

              {/* Summary */}
              <div className="rounded-[var(--radius-card)] p-4 text-13 leading-relaxed"
                style={{ background: "var(--surface-2)", color: "var(--text-primary)", border: "1px solid var(--brand, #639922)", borderLeft: "3px solid var(--brand, #639922)" }}>
                {buildSummary(config, t)}
              </div>

              {/* Group summary */}
              <div className="rounded-[var(--radius-card)] p-3 text-12" style={{ background: "var(--tone-card)" }}>
                <p style={{ color: "var(--text-secondary)" }}>
                  {t("groupReminderSheet.groupLabel", { name: groupName })}
                </p>
                <p className="font-semibold mt-1" style={{ color: "var(--text-primary)" }}>
                  {selectedIds.size} {t("inline.customers_selected")}
                </p>
              </div>

              <button
                onClick={() => onSave({ ...config, id: config.id || "new-group-" + Date.now(), enabled: true }, Array.from(selectedIds), groupName)}
                disabled={!groupName.trim() || selectedIds.size === 0 || escalationInvalid}
                className="w-full h-12 rounded-full text-14 font-bold transition-opacity active:opacity-80 disabled:opacity-50"
                style={{ background: "var(--brand)", color: "#0a0a0a" }}
              >
                {t("inline.save_group_reminder")}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
