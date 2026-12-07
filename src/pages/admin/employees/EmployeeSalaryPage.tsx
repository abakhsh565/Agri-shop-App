import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import Button from "@/components/ui/Button";
import Sheet from "@/components/ui/Sheet";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import { SkeletonList } from "@/components/ui/Skeleton";
import SalaryFields from "@/components/admin/SalaryFields";
import { useEmployeesStore } from "@/stores/employeesStore";
import { useAuthStore } from "@/stores/authStore";
import { useShopStore } from "@/stores/shopStore";
import { useUIStore } from "@/stores/uiStore";
import { useThemeStore } from "@/stores/themeStore";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { formatCurrency } from "@/lib/formatters";
import { METHOD_KEY, stopFinanceRecurrence } from "@/lib/financeEntries";
import {
  saveEmployeeSalary,
  useEmployeeSalary,
  validateSalaryDraft,
  salaryHasErrors,
  type SalaryDraft,
  type EmployeeSalary,
} from "@/lib/salary";
import { pkToday } from "@/lib/pkDate";

function draftFromSalary(salary: EmployeeSalary): SalaryDraft {
  return {
    amount: String(salary.amount),
    payEvery: String(salary.payEvery),
    payUnit: salary.payUnit,
    payDay: String(salary.payDay ?? 1),
    startsOn: salary.startsOn,
    endMode: salary.totalPayments ? "payments" : salary.endsOn ? "date" : "never",
    endsOn: salary.endsOn ?? "",
    totalPayments: salary.totalPayments ? String(salary.totalPayments) : "",
    method: (METHOD_KEY[salary.method as keyof typeof METHOD_KEY] ? salary.method : "cash") as SalaryDraft["method"],
    addToExpenses: salary.addToExpenses,
  };
}

function SalaryKeyValue({ label, value, first = false }: { label: string; value: string; first?: boolean }) {
  return (
    <div
      className="flex min-h-11 items-center gap-3 px-4"
      style={{ borderTop: first ? "none" : "1px solid var(--divider)" }}
    >
      <span className="flex-1 min-w-0 text-13 truncate" style={{ color: "var(--text-secondary)" }}>{label}</span>
      <span className="text-14 text-end min-w-0 truncate">{value}</span>
    </div>
  );
}

export default function EmployeeSalaryPage() {
  const t = useT();
  const { employeeId } = useParams<{ employeeId: string }>();
  const navigate = useNavigate();
  const base = useShellBase();
  const language = useThemeStore((s) => s.language);
  const { addToast } = useUIStore();
  const role = useAuthStore((s) => s.user?.membershipRole);
  const activeBranchId = useShopStore((s) => s.activeBranchId);
  const employees = useEmployeesStore((s) => s.employees);
  const employeesReady = useEmployeesStore((s) => s.ready);
  const loadEmployees = useEmployeesStore((s) => s.load);
  const { salary, failed, loading, retry } = useEmployeeSalary(employeeId);
  const employee = employees.find((row) => row.id === employeeId);

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<SalaryDraft | null>(null);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [confirmStop, setConfirmStop] = useState(false);
  const [stopping, setStopping] = useState(false);
  const isOwner = role === "owner";
  const rtl = language === "ur";

  useEffect(() => {
    if (!employeesReady) void loadEmployees();
  }, [employeesReady, loadEmployees]);

  useEffect(() => {
    if (!salary) return;
    setDraft(draftFromSalary(salary));
  }, [salary]);

  const shortDate = (iso: string) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString(language === "ur" ? "ur-PK" : "en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });

  const methodLabel = (method: string) =>
    METHOD_KEY[method as keyof typeof METHOD_KEY] ? t(METHOD_KEY[method as keyof typeof METHOD_KEY]) : method;

  const cadenceLabel = (value: Pick<EmployeeSalary, "payEvery" | "payUnit" | "payDay">) => {
    if (value.payEvery <= 1) {
      if (value.payUnit === "month" && value.payDay) {
        return t("employeeSalary.cadenceMonth", { day: value.payDay });
      }
      return t("employeeSalary.cadenceEvery", {
        count: 1,
        unit: t(`employeeSalary.unit.${value.payUnit}`),
      });
    }
    return t("employeeSalary.cadenceEvery", {
      count: value.payEvery,
      unit: t(`employeeSalary.unit.${value.payUnit}`),
    });
  };

  const paidTotal = useMemo(
    () => (salary?.history ?? []).reduce((sum, row) => sum + row.amount, 0),
    [salary],
  );

  async function save() {
    if (!draft || saving) return;
    const errors = validateSalaryDraft(draft);
    setTouched(true);
    if (salaryHasErrors(errors)) return;
    setSaving(true);
    setError("");
    try {
      await saveEmployeeSalary({
        employeeId: employee!.id,
        branchId: activeBranchId,
        amount: Number(draft.amount),
        payEvery: Math.max(1, Number(draft.payEvery) || 1),
        payUnit: draft.payUnit,
        payDay: draft.payUnit === "month" ? Number(draft.payDay) || 1 : null,
        startsOn: draft.startsOn || pkToday(),
        endsOn: draft.endMode === "date" ? draft.endsOn : null,
        totalPayments: draft.endMode === "payments" ? Number(draft.totalPayments) : null,
        method: draft.method,
        addToExpenses: draft.addToExpenses,
      });
      addToast(t("employeeSalary.saved"), "success");
      setEditing(false);
      retry();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t("employeeSalary.errSave"));
    } finally {
      setSaving(false);
    }
  }

  async function stop() {
    if (!salary?.recurrenceId || stopping) return;
    setStopping(true);
    try {
      await stopFinanceRecurrence(salary.recurrenceId);
      addToast(t("employeeSalary.stopped"), "success");
      setConfirmStop(false);
      retry();
    } catch (failure) {
      addToast(failure instanceof Error ? failure.message : t("employeeSalary.errSave"), "error");
    } finally {
      setStopping(false);
    }
  }

  if (role && !isOwner) {
    return (
      <div className="flex flex-col min-h-full" style={{ background: "var(--background)", color: "var(--text-primary)" }}>
        <StatusBar />
        <NavHeader title={t("employeeSalary.title")} backTo={`${base}/employees/${employeeId ?? ""}`} />
        <div className="px-4 pt-1">
          <div className="rounded-[var(--radius-tile)] p-3.5" style={{ background: "var(--tone-card)" }}>
            <p className="text-13" style={{ color: "var(--text-secondary)" }}>{t("employeeSalary.ownerOnly")}</p>
          </div>
        </div>
      </div>
    );
  }

  if (!employeesReady && !employee) {
    return (
      <div className="flex flex-col min-h-full" style={{ background: "var(--background)" }}>
        <StatusBar />
        <NavHeader title={t("employeeSalary.title")} backTo={`${base}/employees`} />
        <SkeletonList rows={5} />
      </div>
    );
  }

  if (!employee) {
    return (
      <div className="flex flex-col min-h-full" style={{ background: "var(--background)" }}>
        <StatusBar />
        <NavHeader title={t("employeeSalary.title")} backTo={`${base}/employees`} />
        <p className="px-4 pt-4 text-12" style={{ color: "var(--text-secondary)" }}>{t("employeeSalary.notFound")}</p>
      </div>
    );
  }

  return (
    <div
      dir={rtl ? "rtl" : "ltr"}
      className="flex flex-col w-full min-h-full"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid="employee-salary-page"
    >
      <StatusBar />
      <NavHeader title={t("employeeSalary.title")} backTo={`${base}/employees/${employee.id}`} />

      <div className="px-4 pt-1" style={{ paddingBottom: "calc(28px + var(--safe-bottom))" }}>
        {failed ? (
          <div className="rounded-[var(--radius-card)] p-4" style={{ background: "var(--tone-card)" }}>
            <p className="text-14 font-medium">{t("empDetail.salaryLoadFailed")}</p>
            <Button variant="outline" size="sm" className="mt-2.5" onClick={retry}>{t("common.tryAgain")}</Button>
          </div>
        ) : loading ? (
          <SkeletonList rows={4} />
        ) : !salary ? (
          <>
            <div className="rounded-[var(--radius-card)] p-4" style={{ background: "var(--tone-card)" }}>
              <p className="text-14 font-medium">{t("employeeSalary.noSalary")}</p>
              <p className="text-12 mt-1" style={{ color: "var(--text-secondary)" }}>{t("salary.optionalHint")}</p>
              <Button
                variant="cta"
                fullWidth
                className="mt-3.5"
                onClick={() => {
                  setDraft(draftFromSalary({
                    employeeId: employee.id, employeeName: employee.name, compensationId: "", amount: 0,
                    payEvery: 1, payUnit: "month", payDay: 1, startsOn: pkToday(), endsOn: null,
                    totalPayments: null, method: "cash", addToExpenses: true, isActive: false, nextOn: null,
                    recurrenceId: null, history: [],
                  }));
                  setEditing(true);
                }}
                testId="salary-add"
              >
                {t("employeeSalary.addSalary")}
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="rounded-[var(--radius-card)] p-3.5" style={{ background: "var(--tone-card)" }}>
              <div className="flex items-center justify-between gap-3">
                <p className="text-12" style={{ color: "var(--text-secondary)" }}>{t("employeeSalary.agreed")}</p>
                <span
                  className="text-10 font-medium px-2 py-0.5 rounded-full shrink-0"
                  style={salary.isActive
                    ? { background: "var(--brand-light)", color: "var(--brand-dark)" }
                    : { background: "var(--tone-sunken)", color: "var(--text-secondary)" }}
                >
                  {salary.isActive ? t("salary.active") : t("salary.paused")}
                </span>
              </div>
              <p className="text-28 font-medium tabular-nums mt-1">{formatCurrency(salary.amount)}</p>
              <p className="text-12 mt-0.5" style={{ color: "var(--text-secondary)" }}>{cadenceLabel(salary)}</p>
            </div>

            <div className="mt-3.5">
              <ListCard separated={false}>
                <SalaryKeyValue first label={t("employeeSalary.totalPaid")} value={formatCurrency(paidTotal)} />
                <SalaryKeyValue label={t("employeeSalary.payments")} value={String(salary.history.length)} />
                <SalaryKeyValue label={t("salary.nextLabel")} value={salary.isActive && salary.nextOn ? shortDate(salary.nextOn) : "—"} />
                <SalaryKeyValue label={t("salary.method")} value={methodLabel(salary.method)} />
                <SalaryKeyValue
                  label={t("employeeSalary.posting")}
                  value={salary.addToExpenses ? t("employeeSalary.posted") : t("employeeSalary.recordedOnly")}
                />
              </ListCard>
            </div>

            <div className="flex flex-col gap-2 mt-3.5">
              <Button
                variant="cta"
                fullWidth
                onClick={() => { setDraft(draftFromSalary(salary)); setEditing(true); }}
                testId="salary-edit"
              >
                {t("employeeSalary.edit")}
              </Button>
              {salary.isActive && salary.recurrenceId && (
                <Button variant="outline" fullWidth onClick={() => setConfirmStop(true)} testId="salary-stop">
                  {t("employeeSalary.stop")}
                </Button>
              )}
            </div>

            <p className="ds-section px-1 mb-2 mt-5">{t("employeeSalary.history")}</p>
            {salary.history.length === 0 ? (
              <div className="rounded-[var(--radius-card)] p-4" style={{ background: "var(--tone-card)" }}>
                <p className="text-12" style={{ color: "var(--text-secondary)" }}>{t("employeeSalary.noHistory")}</p>
              </div>
            ) : (
              <ListCard>
                {salary.history.map((payment) => (
                  <ListRow key={payment.id}>
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="min-w-0 flex-1">
                        <p className="text-14 font-semibold">{shortDate(payment.occurredOn)}</p>
                        <p className="text-12 mt-0.5 truncate" style={{ color: "var(--text-secondary)" }}>
                          {methodLabel(payment.method)}{payment.note ? ` · ${payment.note}` : ""}
                        </p>
                      </div>
                      <p className="text-14 font-medium tabular-nums shrink-0">{formatCurrency(payment.amount)}</p>
                    </div>
                  </ListRow>
                ))}
              </ListCard>
            )}
          </>
        )}
      </div>

      <Sheet
        open={editing}
        title={t(salary ? "employeeSalary.edit" : "employeeSalary.addSalary")}
        onClose={() => !saving && setEditing(false)}
        closeButton={false}
      >
        <div className="px-4 pb-2">
          {draft && (
            <SalaryFields
              value={draft}
              onChange={setDraft}
              errors={touched ? validateSalaryDraft(draft) : {}}
            />
          )}
          {error && <p className="text-11 mt-2" style={{ color: "var(--error)" }}>{error}</p>}
          <div className="flex gap-2 mt-4">
            <Button variant="outline" className="flex-1" onClick={() => setEditing(false)}>
              {t("common.cancel")}
            </Button>
            <Button variant="cta" className="flex-1" onClick={() => void save()} loading={saving} testId="salary-save">
              {t("common.save")}
            </Button>
          </div>
        </div>
      </Sheet>

      <Sheet
        open={confirmStop}
        title={t("employeeSalary.stopTitle")}
        onClose={() => !stopping && setConfirmStop(false)}
        closeButton={false}
        hideTitle
      >
        <div className="px-4 pb-2">
          <p className="text-16 font-semibold">{t("employeeSalary.stopTitle")}</p>
          <p className="text-12 mt-2 leading-relaxed" style={{ color: "var(--text-secondary)" }}>
            {t("employeeSalary.stopHint")}
          </p>
          <div className="flex flex-col gap-2 mt-5">
            <Button variant="danger" fullWidth loading={stopping} onClick={() => void stop()}>
              {t("employeeSalary.stop")}
            </Button>
            <Button variant="outline" fullWidth disabled={stopping} onClick={() => setConfirmStop(false)}>
              {t("employeeSalary.keep")}
            </Button>
          </div>
        </div>
      </Sheet>
    </div>
  );
}
