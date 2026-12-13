import { useEffect, useRef, useState } from "react";
import { Check, ChevronRight, MapPin, UserRound } from "lucide-react";
import Sheet from "@/components/ui/Sheet";
import LogoTile from "@/components/ui/LogoTile";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import DateField from "@/components/ui/DateField";
import TimeField from "@/components/ui/TimeField";

import Skeleton from "@/components/ui/Skeleton";
import { useT } from "@/lib/i18n";
import { formatDateTime } from "@/lib/formatters";
import { useNavigate } from "react-router-dom";
import { useShellBase } from "@/lib/useShellBase";
import { pkToday } from "@/lib/pkDate";
import { useFarmerMessagesStore, type AssignableOfficer } from "@/stores/farmerMessagesStore";
import { scheduleCustomerVisit } from "@/lib/customerFarmer";

/**
 * Book a field visit for the customer who is already on the screen.
 *
 * WHY THE CUSTOMER IS NOT A FIELD. Opening this sheet from a customer's record is the statement
 * that the visit is for that person; asking again would let the two disagree. The three real
 * questions are who goes, when, and why — and the answer reaches two places at once: the officer's
 * Visits queue and the farmer's conversation/notification, because the server writes both in the
 * same transaction as the visit row.
 *
 * WHY IT ENDS IN A SUCCESS SCREEN. A scheduled visit is a promise to two people. A toast would
 * disappear before the owner has read the day and the visitor back, so the sheet states the plan
 * it just made and closes only when the owner says it is right.
 */
export interface CustomerVisitDraft {
  officerId: string;
  day: string;
  clock: string;
  note: string;
  purpose: string;
}

export default function ScheduleVisitSheet({
  open,
  customerId,
  customerName,
  customerPhone,
  connected,
  canConnect = false,
  initialDraft = null,
  onClose,
  onConnect,
  onScheduled,
}: {
  open: boolean;
  customerId: string;
  customerName: string;
  customerPhone: string;
  /** A farmer profile is linked, so the visit can be sent to him as well as to the officer. */
  connected: boolean;
  /** A same-phone Farmer App conversation exists, so Connect is a real step. */
  canConnect?: boolean;
  /** Answers restored after the officer screen returns to this customer. */
  initialDraft?: CustomerVisitDraft | null;
  onClose: () => void;
  onConnect: () => void;
  onScheduled: () => void;
}) {
  const t = useT();
  const base = useShellBase();
  const navigate = useNavigate();
  const [officers, setOfficers] = useState<AssignableOfficer[]>([]);
  const [loadingOfficers, setLoadingOfficers] = useState(false);
  const [officerId, setOfficerId] = useState("");
  const [day, setDay] = useState("");
  const [clock, setClock] = useState("");
  const [purpose, setPurpose] = useState("");
  const [note, setNote] = useState("");
  /**
   * One lifecycle, not three flags.
   *
   * `idle → saving → scheduled | failed` are mutually exclusive by construction: a stale error
   * cannot sit under a success screen, and a spinner cannot outlive the request that owns it.
   * The ref is what stops a second tap in the same task from booking the same visit twice; the
   * state is only what the screen paints.
   */
  type SubmitState =
    | { phase: "idle" }
    | { phase: "saving" }
    | { phase: "failed"; message: string }
    | { phase: "scheduled"; when: string; officer: string };
  const [submission, setSubmit] = useState<SubmitState>({ phase: "idle" });
  const busy = submission.phase === "saving";
  const error = submission.phase === "failed" ? submission.message : "";
  const done = submission.phase === "scheduled" ? submission : null;
  const busyRef = useRef(false);

  /** A field edit clears a refusal; it never touches a request that is in flight. */
  function clearError() {
    setSubmit((current) => (current.phase === "failed" ? { phase: "idle" } : current));
  }

  useEffect(() => {
    if (!open) return;
    let active = true;
    setSubmit({ phase: "idle" });
    setOfficerId(initialDraft?.officerId ?? "");
    setDay(initialDraft?.day ?? "");
    setClock(initialDraft?.clock ?? "");
    setPurpose(initialDraft?.purpose ?? "");
    setNote(initialDraft?.note ?? "");
    setLoadingOfficers(true);
    useFarmerMessagesStore
      .getState()
      .listOfficers()
      .then((rows) => {
        if (!active) return;
        setOfficers(rows);
        // One person on the roster is not a question: preselect him and leave the field readable.
        if (rows.length === 1) setOfficerId(rows[0].user_id);
      })
      .catch(() => {
        if (active) setOfficers([]);
      })
      .finally(() => {
        if (active) setLoadingOfficers(false);
      });
    return () => {
      active = false;
    };
  }, [open, initialDraft]);

  async function submit() {
    if (busyRef.current) return;
    if (!connected) {
      setSubmit({ phase: "failed", message: t("customerProfile.visitNeedsConnection") });
      return;
    }
    if (!officerId) {
      setSubmit({ phase: "failed", message: t("customerProfile.visitNeedsOfficer") });
      return;
    }
    if (!day || !clock) {
      setSubmit({ phase: "failed", message: t("customerProfile.visitNeedsTime") });
      return;
    }
    const when = new Date(`${day}T${clock}`);
    if (Number.isNaN(when.getTime())) {
      setSubmit({ phase: "failed", message: t("customerProfile.visitNeedsTime") });
      return;
    }
    busyRef.current = true;
    setSubmit({ phase: "saving" });
    try {
      const visit = await scheduleCustomerVisit({
        customerId,
        employeeId: officerId,
        scheduledFor: when.toISOString(),
        purpose: purpose.trim() || null,
        note: note.trim() || null,
      });
      setSubmit({
        phase: "scheduled",
        when: formatDateTime(visit.scheduled_for),
        officer: officers.find((row) => row.user_id === officerId)?.name ?? "",
      });
      onScheduled();
    } catch (e) {
      setSubmit({
        phase: "failed",
        message: e instanceof Error ? e.message : t("customerProfile.visitFailed"),
      });
    } finally {
      busyRef.current = false;
      // A success stays on screen; only a request that never resolved falls back to idle.
      setSubmit((current) => (current.phase === "saving" ? { phase: "idle" } : current));
    }
  }

  const selectedOfficer = officers.find((row) => row.user_id === officerId);

  function chooseOfficer() {
    navigate(`${base}/customers/${customerId}/visit-officer`, {
      state: {
        returnTo: `${base}/customers/${customerId}`,
        draft: { officerId, day, clock, note, purpose },
      },
    });
  }

  return (
    <Sheet
      open={open}
      title={done ? t("customerProfile.visitScheduledTitle") : t("customerProfile.scheduleVisitTitle")}
      onClose={onClose}
      draggable={true}>

      {done ? (
        <div className="px-5 pb-6 flex flex-col items-center text-center" data-testid="visit-scheduled">
          <div
            className="size-16 rounded-full flex items-center justify-center"
            style={{ background: "var(--brand)", boxShadow: "0 0 0 8px var(--brand-tint)" }}
          >
            <Check size={30} strokeWidth={2.6} style={{ color: "#0a0a0a" }} />
          </div>
          <p className="text-20 font-bold mt-4">{t("customerProfile.visitScheduledTitle")}</p>
          <p className="text-13 mt-1.5 leading-relaxed" style={{ color: "var(--text-secondary)" }}>
            {t("customerProfile.visitScheduledBody")}
          </p>

          <div
            className="w-full rounded-[var(--radius-card)] p-4 mt-5 flex flex-col gap-3 text-start"
            style={{ background: "var(--tone-sunken)" }}
          >
            <div className="flex items-center gap-2.5">
              <LogoTile name={customerName} size={34} />
              <div className="min-w-0">
                <p className="text-13 font-semibold truncate">{customerName}</p>
                <p className="text-11 truncate" style={{ color: "var(--text-secondary)" }}>
                  {customerPhone}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2.5">
              <span
                className="flex size-8 shrink-0 items-center justify-center rounded-full"
                style={{ background: "var(--brand-tint)", color: "var(--brand-dark)" }}
              >
                <UserRound size={15} strokeWidth={1.6} />
              </span>
              <p className="text-13 font-medium">{done.officer}</p>
            </div>
            <div className="flex items-center gap-2.5">
              <span
                className="flex size-8 shrink-0 items-center justify-center rounded-full"
                style={{ background: "var(--brand-tint)", color: "var(--brand-dark)" }}
              >
                <MapPin size={15} strokeWidth={1.6} />
              </span>
              <p className="text-13 font-medium">{done.when}</p>
            </div>
          </div>

          <p className="text-12 leading-relaxed mt-3" style={{ color: "var(--text-secondary)" }}>
            {t("customerProfile.visitInformed", {
              officer: done.officer || selectedOfficer?.name || "",
              name: customerName,
            })}
          </p>
          <Button fullWidth className="mt-5" onClick={onClose} testId="visit-scheduled-done">
            {t("customerProfile.visitDone")}
          </Button>
        </div>
      ) : (
        <div className="px-4 pb-6 flex flex-col gap-3.5">
          <p className="text-13" style={{ color: "var(--text-secondary)" }}>
            {t("customerProfile.scheduleVisitHint")}
          </p>

          <div
            className="rounded-[var(--radius-card)] p-3 flex items-center gap-2.5"
            style={{ background: "var(--tone-sunken)" }}
          >
            <LogoTile name={customerName} size={38} />
            <div className="min-w-0 flex-1">
              <p className="text-14 font-semibold truncate">{customerName}</p>
              <p className="text-11 truncate" style={{ color: "var(--text-secondary)" }}>
                {customerPhone}
              </p>
            </div>
            <span
              className="shrink-0 text-10 font-semibold px-2 py-1 rounded-full"
              style={{ background: "var(--brand-tint)", color: "var(--brand-dark)" }}
            >
              {t("customerProfile.title")}
            </span>
          </div>

          {!connected ? (
            canConnect ? (
              <>
                <p className="text-12 leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                  {t("customerProfile.visitNeedsConnection")}
                </p>
                <Button fullWidth onClick={onConnect} testId="visit-connect-farmer">
                  {t("customerProfile.visitConnect")}
                </Button>
              </>
            ) : (
              <p className="text-12 leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                {t("customerProfile.visitNoFarmer")}
              </p>
            )
          ) : (
            <>
              <div className="flex flex-col gap-2">
                <span className="text-11 font-semibold tracking-wide" style={{ color: "var(--text-secondary)" }}>
                  {t("customerProfile.visitOfficer")}
                </span>
                {loadingOfficers ? (
                  <Skeleton className="h-12 w-full" />
                ) : (
                  <button
                    type="button"
                    onClick={chooseOfficer}
                    data-testid="customer-visit-officer"
                    className="w-full h-12 rounded-[var(--radius-field)] border px-3.5 flex items-center justify-between gap-2 text-start active:opacity-70"
                    style={{ borderColor: "var(--field-border)", background: "var(--field-bg)" }}
                  >
                    <span
                      className="text-13 truncate"
                      style={{ color: selectedOfficer ? "var(--text-primary)" : "var(--text-tertiary)" }}
                    >
                      {selectedOfficer?.name ?? t("customerProfile.visitOfficerPlaceholder")}
                    </span>
                    <ChevronRight size={16} className="rtl:rotate-180 shrink-0" style={{ color: "var(--text-tertiary)" }} />
                  </button>
                )}
                {!loadingOfficers && officers.length === 0 && (
                  <p className="text-11" style={{ color: "var(--text-tertiary)" }}>
                    {t("customerProfile.visitNoOfficers")}
                  </p>
                )}
              </div>

              <div className="flex items-end gap-2">
                <div className="flex-1 min-w-0 flex flex-col gap-2">
                  <span className="text-11 font-semibold tracking-wide" style={{ color: "var(--text-secondary)" }}>
                    {t("customerProfile.visitDay")}
                  </span>
                  <DateField
                    value={day}
                    min={pkToday()}
                    onChange={(next) => {
                      setDay(next);
                      clearError();
                    }}
                    title={t("customerProfile.visitDay")}
                    ariaLabel={t("customerProfile.visitDay")}
                    testId="customer-visit-day"
                    className="w-full h-12 rounded-[var(--radius-field)] border border-[var(--field-border)] px-3 flex items-center justify-between gap-2 text-13 text-start active:opacity-70"
                  />
                </div>
                <div className="w-[122px] shrink-0 flex flex-col gap-2">
                  <span className="text-11 font-semibold tracking-wide" style={{ color: "var(--text-secondary)" }}>
                    {t("customerProfile.visitTime")}
                  </span>
                  <TimeField
                    value={clock}
                    onChange={(next) => {
                      setClock(next);
                      clearError();
                    }}
                    title={t("customerProfile.visitTime")}
                    ariaLabel={t("customerProfile.visitTime")}
                    testId="customer-visit-time"
                    className="w-full h-12 rounded-[var(--radius-field)] border border-[var(--field-border)] px-3 flex items-center justify-between gap-2 text-13 text-start active:opacity-70"
                  />
                </div>
              </div>

              <Input
                label={t("customerProfile.visitPurpose")}
                placeholder={t("customerProfile.visitPurposePlaceholder")}
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                data-testid="customer-visit-purpose"
              />
              <Input
                label={t("customerProfile.visitNote")}
                placeholder={t("customerProfile.visitNotePlaceholder")}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                data-testid="customer-visit-note"
              />

              {error && (
                <p className="text-11" style={{ color: "var(--error)" }} data-testid="customer-visit-error">
                  {error}
                </p>
              )}
              <Button fullWidth loading={busy} onClick={() => void submit()} testId="customer-visit-schedule">
                {t("customerProfile.scheduleVisit")}
              </Button>
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}
