import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  ChevronRight,
  Copy,
  Download,
  History,
  Lock,
  Mail,
  Pencil,
  Phone,
  Search,
  ShieldCheck,
  Store,
  Trash2,
  TrendingUp,
  UserCheck,
  UserX,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import ListRow from "@/components/ui/ListRow";
import ListCard from "@/components/ui/ListCard";
import Sheet from "@/components/ui/Sheet";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import SegmentedTabs from "@/components/ui/SegmentedTabs";
import SectionActionsSheet, {
  SectionActionsButton,
  type SheetActionGroup,
} from "@/components/ui/SectionActionsSheet";
import { Skeleton, SkeletonList } from "@/components/ui/Skeleton";
import { useT } from "@/lib/i18n";
import { useThemeStore } from "@/stores/themeStore";
import {
  useEmployeesStore,
  type EmployeeBranchRole,
  type EmployeePerformance,
} from "@/stores/employeesStore";
import { useShopStore } from "@/stores/shopStore";
import { useRolesStore } from "@/stores/rolesStore";
import { useAuthStore } from "@/stores/authStore";
import { useUIStore } from "@/stores/uiStore";
import { hasPermission } from "@/lib/tenantContext";
import { useShellBase } from "@/lib/useShellBase";
import { isCoOwner } from "@/lib/experience";
import { useEmployeeSalary } from "@/lib/salary";
import {
  formatCurrency,
  formatDate,
  formatPhoneDisplay,
  formatSmartDateTime,
} from "@/lib/formatters";
import type { MembershipRole } from "@/types";

interface EmployeeAccessSummary {
  roleId: string | null;
  membershipRole: MembershipRole;
  branchScope: string[] | null;
  branchRoles: Record<string, EmployeeBranchRole>;
  effectivePermissions: number;
}

type ConfirmAction = "deactivate" | "cancelInvite" | "reactivate" | "remove";

function initialsOf(name: string): string {
  return name
    .split(" ")
    .filter(Boolean)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function RowIcon({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span
      className="size-8 rounded-[var(--radius-tile)] grid place-items-center shrink-0"
      style={{ background: "var(--tone-sunken)", color: "var(--text-secondary)" }}
    >
      <Icon size={16} />
    </span>
  );
}

function SectionLabel({ children, first = false }: { children: ReactNode; first?: boolean }) {
  return (
    <p className={`ds-section px-1 mb-2 ${first ? "" : "mt-5"}`}>{children}</p>
  );
}

function QuickAction({
  icon: Icon,
  label,
  onClick,
  testId,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  testId?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      className="min-h-14 rounded-[var(--radius-tile)] flex flex-col items-center justify-center gap-0.5 text-12 active:opacity-60"
      style={{
        border: "1px solid var(--border-control)",
        background: "transparent",
        color: "var(--text-primary)",
      }}
    >
      <Icon size={18} />
      <span>{label}</span>
    </button>
  );
}

function KeyValueRow({
  label,
  value,
  first = false,
}: {
  label: string;
  value: ReactNode;
  first?: boolean;
}) {
  return (
    <div
      className="flex min-h-11 items-center gap-3 px-4"
      style={{ borderTop: first ? "none" : "1px solid var(--divider)" }}
    >
      <span className="flex-1 min-w-0 text-13" style={{ color: "var(--text-secondary)" }}>
        {label}
      </span>
      <span className="text-14 text-end min-w-0 truncate" style={{ color: "var(--text-primary)" }}>
        {value}
      </span>
    </div>
  );
}

/**
 * Salary is owner-only at the database, so the hook only runs when this row is rendered. The
 * profile never asks for a figure a co-owner cannot see.
 */
function SalarySummaryRow({ employeeId, onClick }: { employeeId: string; onClick: () => void }) {
  const t = useT();
  const { salary, failed, loading } = useEmployeeSalary(employeeId);
  const meta = loading
    ? t("common.loading")
    : failed
      ? t("empDetail.salaryLoadFailed")
      : salary
        ? `${formatCurrency(salary.amount)} · ${t(`salary.unit.${salary.payUnit}`)}${
            salary.isActive ? "" : ` · ${t("empDetail.paused")}`
          }`
        : t("empDetail.salaryNotSet");

  return (
    <ListRow
      tile={<RowIcon icon={Wallet} />}
      testId="employee-salary-row"
      title={t("empDetail.salaryAndPayments")}
      meta={meta}
      trailing={<ChevronRight size={15} className="shrink-0" style={{ color: "var(--text-secondary)" }} />}
      onClick={onClick}
    />
  );
}

/**
 * The employee's front page, rebuilt against the owner's 2026-12 profile prototype.
 *
 * One screen answers who this person is, what their work has produced, and where the rest of
 * their record lives. It is intentionally state-led: an invitation, a turned-off account and a
 * failed performance read each change the page rather than showing a zero that looks like data.
 * Access editing, branch assignment, salary and invitation repair stay on their own screens.
 */
export default function EmployeeDetailPage() {
  const { employeeId } = useParams<{ employeeId: string }>();
  const navigate = useNavigate();
  const base = useShellBase();
  const { language } = useThemeStore();
  const t = useT();
  const { addToast } = useUIStore();
  const { user } = useAuthStore();
  const canViewActivity = hasPermission("activity.view");
  const employees = useEmployeesStore((s) => s.employees);
  const employeesReady = useEmployeesStore((s) => s.ready);
  const getEmployeeAccess = useEmployeesStore((s) => s.getEmployeeAccess);
  const getEmployeePerformance = useEmployeesStore((s) => s.getEmployeePerformance);
  const setActiveAction = useEmployeesStore((s) => s.setActive);
  const removeAction = useEmployeesStore((s) => s.removePermanently);
  const updateDetailsAction = useEmployeesStore((s) => s.updateEmployeeDetails);
  const roles = useRolesStore((s) => s.roles);
  const loadRoles = useRolesStore((s) => s.load);
  const branches = useShopStore((s) => s.branches);
  const branchesLoaded = useShopStore((s) => s.branchesLoaded);
  const loadBranches = useShopStore((s) => s.loadBranches);
  const [access, setAccess] = useState<EmployeeAccessSummary | null>(null);
  const [performance, setPerformance] = useState<EmployeePerformance | null>(null);
  const [performanceState, setPerformanceState] = useState<"loading" | "ready" | "error">("loading");
  const [performanceAttempt, setPerformanceAttempt] = useState(0);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState("");
  const [editJobTitle, setEditJobTitle] = useState("");
  const [editNumber, setEditNumber] = useState("");
  const [editError, setEditError] = useState("");
  const [editSaving, setEditSaving] = useState(false);
  const editSavingRef = useRef(false);
  const [period, setPeriod] = useState<"all" | "today">("all");
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [statusBusy, setStatusBusy] = useState(false);
  const statusBusyRef = useRef(false);

  const emp = employees.find((employee) => employee.id === employeeId);
  const isUrdu = language === "ur";
  const employeesParent = base === "/co-owner" ? `${base}/team` : `${base}/employees`;

  useEffect(() => { void loadRoles(); }, [loadRoles]);
  useEffect(() => {
    if (!branchesLoaded) void loadBranches();
  }, [branchesLoaded, loadBranches]);

  useEffect(() => {
    if (!employeeId) return;
    let cancelled = false;
    setAccess(null);
    getEmployeeAccess(employeeId)
      .then((next) => {
        if (!cancelled) {
          setAccess({
            roleId: next.roleId,
            membershipRole: next.membershipRole,
            branchScope: next.branchScope,
            branchRoles: next.branchRoles,
            effectivePermissions: next.effective.length,
          });
        }
      })
      .catch(() => { if (!cancelled) setAccess(null); });
    return () => { cancelled = true; };
  }, [employeeId, getEmployeeAccess]);

  useEffect(() => {
    if (!employeeId) return;
    let cancelled = false;
    setPerformance(null);
    setPerformanceState("loading");
    getEmployeePerformance(employeeId)
      .then((next) => {
        if (!cancelled) {
          setPerformance(next);
          setPerformanceState("ready");
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPerformance(null);
          setPerformanceState("error");
        }
      });
    return () => { cancelled = true; };
  }, [employeeId, getEmployeePerformance, performanceAttempt]);

  const assignedBranches = useMemo(() => {
    if (!access) return [];
    return access.branchScope === null
      ? branches
      : branches.filter((branch) => access.branchScope?.includes(branch.id));
  }, [access, branches]);

  const chartRows = useMemo(() => {
    const lineByBranch = new Map(
      (performance?.branches ?? []).map((line) => [line.branchId, line]),
    );
    const rows = assignedBranches.length > 0
      ? assignedBranches.map((branch) => {
          const line = lineByBranch.get(branch.id);
          return {
            id: branch.id,
            name: branch.name,
            value: (period === "today" ? line?.todayRevenue : line?.revenue) ?? 0,
          };
        })
      : (performance?.branches ?? []).map((line) => ({
          id: line.branchId ?? line.branchName ?? "branch",
          name: line.branchName ?? "—",
          value: period === "today" ? line.todayRevenue : line.revenue,
        }));
    return rows.sort((left, right) => right.value - left.value);
  }, [assignedBranches, performance, period]);
  const hasChart = chartRows.some((row) => row.value > 0);

  if (!emp) {
    return (
      <div style={{ background: "var(--background)", color: "var(--text-primary)" }} className="flex flex-col min-h-full">
        <StatusBar />
        <NavHeader title={t("admin.employees")} backTo={employeesParent} />
        {employeesReady ? (
          <div className="flex flex-col items-center py-20 gap-2">
            <Search size={28} className="mx-auto block" style={{ color: "var(--text-tertiary)" }} />
            <p className="text-sm" style={{ color: "var(--text-secondary)" }}>{t("empDetail.notFound")}</p>
          </div>
        ) : (
          <SkeletonList rows={4} />
        )}
      </div>
    );
  }

  const targetIsOwner = access?.membershipRole === "owner" || emp.isOriginalOwner;
  const viewerIsOwner = !isCoOwner(user) && user?.membershipRole === "owner";
  const canManage = viewerIsOwner && !emp.isOriginalOwner;
  const canEditAccess = canManage;
  const canSeeSalary = canManage;
  const isInvited = emp.membershipStatus === "pending" && emp.isActive;
  const isOff = !emp.isActive;
  const role = access?.roleId ? roles.find((candidate) => candidate.id === access.roleId) ?? null : null;
  const roleName = targetIsOwner
    ? t("empDetail.ownerFull")
    : role?.name ?? emp.roleName ?? t("empDetail.noRole");
  const permissionCount = access?.effectivePermissions ?? role?.permissionCount;
  const roleMeta = permissionCount === undefined
    ? roleName
    : `${roleName} · ${permissionCount} ${t("empDetail.permissions")}`;
  const assignedCount = access === null
    ? null
    : access.branchScope === null
      ? branches.length
      : assignedBranches.length;
  const branchMeta = assignedCount === null || !branchesLoaded
    ? "…"
    : t("empDetail.branchSummary", { count: assignedCount, total: branches.length });
  const actorName = emp.deactivatedBy
    ? emp.deactivatedBy === user?.id
      ? user?.name
      : employees.find((candidate) => candidate.id === emp.deactivatedBy)?.name
    : null;
  const offWhen = emp.deactivatedAt
    ? `${formatDate(emp.deactivatedAt)}${actorName ? ` ${t("empDetail.by")} ${actorName}` : ""}`
    : "";
  const lastLogin = emp.lastLoginAt
    ? formatSmartDateTime(emp.lastLoginAt, new Date(), t)
    : t("empDetail.neverLoggedIn");
  const memberSince = new Date(emp.createdAt).toLocaleDateString(isUrdu ? "ur-PK" : "en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  const statusLabel = isInvited
    ? t("employees.invited")
    : isOff
      ? t("empDetail.turnedOff")
      : t("employees.active");
  const statusStyle = isInvited
    ? { background: "var(--warning-bg)", color: "var(--warning)" }
    : isOff
      ? { background: "var(--error-bg)", color: "var(--error)" }
      : { background: "var(--brand-light)", color: "var(--brand-dark)" };
  const totals = performance?.totals ?? {
    salesCount: 0,
    revenue: 0,
    itemsSold: 0,
    customers: 0,
    todaySales: 0,
    todayRevenue: 0,
  };
  const shownRevenue = period === "today" ? totals.todayRevenue : totals.revenue;
  const metricCards = period === "all"
    ? [
        { label: t("empDetail.revenue"), value: formatCurrency(shownRevenue), testId: "employee-revenue" },
        { label: t("empDetail.totalSales"), value: totals.salesCount.toLocaleString("en-PK") },
        { label: t("employee.itemsSold"), value: totals.itemsSold.toLocaleString("en-PK") },
        { label: t("empDetail.customers"), value: totals.customers.toLocaleString("en-PK") },
      ]
    : [
        { label: t("empDetail.revenue"), value: formatCurrency(shownRevenue), testId: "employee-revenue" },
        { label: t("empDetail.totalSales"), value: totals.todaySales.toLocaleString("en-PK") },
      ];
  const maxBranchValue = Math.max(1, ...chartRows.map((row) => row.value));

  function closeAndGo(path: string) {
    setActionsOpen(false);
    navigate(path);
  }

  async function copyIdentifier() {
    const value = emp!.employeeNumber ?? emp!.phone;
    try {
      await navigator.clipboard.writeText(value);
      addToast(
        t(emp!.employeeNumber ? "empDetail.copyIdDone" : "empDetail.copyPhoneDone"),
        "success",
      );
    } catch {
      addToast(t("common.error"), "error");
    }
  }

  function callEmployee() {
    window.location.href = `tel:${emp!.phone}`;
  }

  function openEdit() {
    setEditName(emp!.name);
    setEditJobTitle(emp!.jobTitle ?? "");
    setEditNumber(emp!.employeeNumber ?? "");
    setEditError("");
    setActionsOpen(false);
    setEditOpen(true);
  }

  async function saveDetails() {
    if (editSavingRef.current) return;
    editSavingRef.current = true;
    if (!editName.trim()) {
      setEditError(t("empDetail.nameRequired"));
      editSavingRef.current = false;
      return;
    }
    setEditSaving(true);
    setEditError("");
    try {
      await updateDetailsAction(emp!.id, {
        name: editName.trim(),
        jobTitle: editJobTitle.trim() || null,
        employeeNumber: editNumber.trim() || null,
      });
      setEditOpen(false);
      addToast(t("empDetail.detailsSaved"), "success");
    } catch (error) {
      setEditError(error instanceof Error ? error.message : t("common.error"));
    } finally {
      editSavingRef.current = false;
      setEditSaving(false);
    }
  }

  function exportDetails() {
    const rows: Array<Array<string | number>> = [
      [t("empDetail.name"), emp!.name],
      [t("empDetail.phone"), emp!.phone],
      [t("empDetail.employeeNumber"), emp!.employeeNumber ?? ""],
      [t("empDetail.rolePermissions"), roleName],
      [t("empDetail.branches"), branchMeta],
      [t("empDetail.accountStatus"), statusLabel],
      [t("empDetail.lastLogin"), lastLogin],
      [t("empDetail.memberSince"), memberSince],
      [t("empDetail.revenue"), totals.revenue],
      [t("empDetail.totalSales"), totals.salesCount],
      [t("employee.itemsSold"), totals.itemsSold],
      [t("empDetail.customers"), totals.customers],
    ];
    const csv = rows
      .map((row) => row.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(","))
      .join("\r\n");
    const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${emp!.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "employee"}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setActionsOpen(false);
    addToast(t("empDetail.exported"), "success");
  }

  async function updateStatus(next: boolean) {
    try {
      await setActiveAction(emp!.id, next, user?.id);
      addToast(
        next
          ? t("empDetail.reactivated", { name: emp!.name })
          : isInvited
            ? t("empDetail.inviteCancelled", { name: emp!.name })
            : t("empDetail.deactivated", { name: emp!.name }),
        next ? "success" : "info",
      );
    } catch (error) {
      addToast(error instanceof Error ? error.message : t("common.error"), "error");
    }
  }

  async function runStatusChange() {
    if (statusBusyRef.current || !confirmAction) return;
    statusBusyRef.current = true;
    setStatusBusy(true);
    try {
      if (confirmAction === "remove") {
        await removeAction(emp!.id);
        addToast(t("empDetail.deletePermanentlyDone", { name: emp!.name }), "success");
        setConfirmAction(null);
        navigate(employeesParent, { replace: true });
        return;
      }
      await updateStatus(confirmAction === "reactivate");
      setConfirmAction(null);
    } catch (error) {
      addToast(error instanceof Error ? error.message : t("common.error"), "error");
    } finally {
      statusBusyRef.current = false;
      setStatusBusy(false);
    }
  }

  function askTo(action: ConfirmAction) {
    setActionsOpen(false);
    setConfirmAction(action);
  }

  const confirmQuestion = confirmAction === "remove"
    ? t("empDetail.deletePermanentlyQ", { name: emp.name })
    : confirmAction === "cancelInvite"
      ? t("empDetail.cancelInviteQ", { name: emp.name })
      : confirmAction === "reactivate"
        ? t("empDetail.reactivateQ", { name: emp.name })
        : t("empDetail.deactivateQ", { name: emp.name });
  const confirmHint = confirmAction === "remove"
    ? t("empDetail.deletePermanentlyHint")
    : confirmAction === "cancelInvite"
      ? t("empDetail.cancelInviteHint")
      : confirmAction === "reactivate"
        ? t("empDetail.reactivateSheetHint")
        : t("empDetail.deactivateHint");
  const confirmLabel = confirmAction === "remove"
    ? t("empDetail.deletePermanently")
    : confirmAction === "cancelInvite"
      ? t("empDetail.cancelInvite")
      : confirmAction === "reactivate"
        ? t("empDetail.reactivate")
        : t("empDetail.turnOffAccount");

  const actionGroups: SheetActionGroup[] = [
    {
      id: "share",
      title: t("empDetail.shareExportGroup"),
      actions: [
        ...(isInvited
          ? [{
              id: "resend",
              icon: Mail,
              title: t("empDetail.resendInvitation"),
              description: t("empDetail.resendHint"),
              onClick: () => closeAndGo(`${base}/employees/${emp.id}/invitation`),
            }]
          : []),
        {
          id: "export",
          icon: Download,
          title: t("empDetail.exportShort"),
          description: t("empDetail.exportHint"),
          onClick: exportDetails,
        },
      ],
    },
    ...(canManage
      ? [{
          id: "manage",
          title: t("empDetail.manageGroup"),
          actions: [
            {
              id: "edit-details",
              icon: Pencil,
              title: t("empDetail.editDetails"),
              description: t("empDetail.editDetailsHint"),
              onClick: openEdit,
            },
            {
              id: "access",
              icon: ShieldCheck,
              title: t("empDetail.rolePermissions"),
              description: t("empDetail.roleHintAction"),
              onClick: () => closeAndGo(`${base}/employees/${emp.id}/role`),
            },
            {
              id: "branches",
              icon: Store,
              title: t("empDetail.branches"),
              description: t("empDetail.branchesHint"),
              onClick: () => closeAndGo(`${base}/employees/${emp.id}/branches`),
            },
            ...(canSeeSalary
              ? [{
                  id: "salary",
                  icon: Wallet,
                  title: t("empDetail.salaryAndPayments"),
                  description: t("empDetail.salaryActionHint"),
                  onClick: () => closeAndGo(`${base}/employees/${emp.id}/salary`),
                }]
              : []),
            ...(canViewActivity
              ? [{
                  id: "activity",
                  icon: History,
                  title: t("nav.activity"),
                  description: t("empDetail.activityHint"),
                  onClick: () => closeAndGo(`${base}/settings/hub/people/activity/${emp.id}`),
                }]
              : []),
            ...(canViewActivity
              ? [{
                  id: "access-history",
                  icon: History,
                  title: t("empDetail.viewAccessHistory"),
                  description: t("empDetail.accessHistoryHint"),
                  onClick: () => closeAndGo(`${base}/settings/hub/people/activity/${emp.id}`),
                }]
              : []),
            ...(canEditAccess
              ? [{
                  id: "customize",
                  icon: UserCheck,
                  title: t("empDetail.customize"),
                  description: t("empDetail.actionCustomizeHint"),
                  onClick: () => closeAndGo(`${base}/employees/${emp.id}/role?customize=1`),
                }]
              : []),
          ],
        }]
      : []),
    {
      id: "account",
      title: t("empDetail.accountGroup"),
      actions: canManage
        ? [
            ...(isOff
              ? [{
                  id: "reactivate",
                  icon: UserCheck,
                  title: t("empDetail.reactivateAction"),
                  onClick: () => askTo("reactivate"),
                }]
              : []),
            ...(isInvited
              ? [{
                  id: "cancel-invite",
                  icon: UserX,
                  danger: true,
                  title: t("empDetail.cancelInvite"),
                  onClick: () => askTo("cancelInvite"),
                }]
              : !isOff
                ? [{
                    id: "deactivate",
                    icon: UserX,
                    danger: true,
                    title: t("empDetail.turnOffAccount"),
                    onClick: () => askTo("deactivate"),
                  }]
                : []),
            {
              id: "delete",
              icon: Trash2,
              danger: true,
              title: t("empDetail.deletePermanently"),
              onClick: () => askTo("remove"),
            },
          ]
        : [{
            id: "owner-only",
            icon: Lock,
            title: t("empDetail.accountOwnerOnly"),
            description: t("empDetail.ownerOnly"),
            disabled: true,
            onClick: () => {},
          }],
    },
  ];

  return (
    <div
      dir={isUrdu ? "rtl" : "ltr"}
      className="flex flex-col w-full min-h-full"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid="employee-profile-page"
    >
      <StatusBar />
      <NavHeader
        title={t("empDetail.profileTitle")}
        backTo={employeesParent}
        right={
          <SectionActionsButton
            onClick={() => setActionsOpen(true)}
            label={t("empDetail.actions")}
            testId="employee-actions"
          />
        }
      />

      {/* One column, at every width (owner, 2026-12-12): the person and the ways to reach them,
          then performance, access, pay, history and the account, top to bottom. */}
      <div className="px-4 pt-1.5 lg:w-full lg:px-0 lg:pt-2" style={{ paddingBottom: "calc(28px + var(--safe-bottom))" }}>
        <div className="flex flex-col lg:mb-0">
        <div className="flex items-center gap-3.5 mb-3.5">
          <span
            className="size-16 rounded-full grid place-items-center text-20 font-semibold shrink-0"
            style={{ background: "var(--info-bg)", color: "var(--info-fg)" }}
            aria-hidden="true"
          >
            {initialsOf(emp.name)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-18 font-medium truncate">{emp.name}</p>
            <p className="text-12 mt-0.5 truncate" style={{ color: "var(--text-secondary)" }}>
              {roleName}{emp.jobTitle ? ` · ${emp.jobTitle}` : ""}
            </p>
            <span
              className="inline-flex mt-1.5 text-11 font-medium px-2 py-0.5 rounded-[10px]"
              style={statusStyle}
            >
              {statusLabel}
            </span>
          </div>
        </div>

        <div
          className="grid gap-2 mb-3.5"
          style={{ gridTemplateColumns: canManage ? "repeat(3, minmax(0, 1fr))" : "repeat(2, minmax(0, 1fr))" }}
        >
          <QuickAction icon={Phone} label={t("empDetail.call")} onClick={callEmployee} testId="employee-call" />
          <QuickAction
            icon={Copy}
            label={emp.employeeNumber ? t("empDetail.copyId") : t("empDetail.copyPhone")}
            onClick={() => void copyIdentifier()}
            testId="employee-copy"
          />
          {canManage && (
            <QuickAction
              icon={Pencil}
              label={t("empDetail.editDetails")}
              onClick={openEdit}
              testId="employee-edit-details"
            />
          )}
        </div>

        {isInvited && (
          <div
            className="rounded-[var(--radius-tile)] p-3.5 mb-3.5"
            style={{ background: "var(--warning-bg)" }}
          >
            <p className="text-15 font-medium" style={{ color: "var(--warning)" }}>
              {t("empDetail.invitationPending")}
            </p>
            <p className="text-12 mt-0.5 leading-relaxed" style={{ color: "var(--warning)" }}>
              {t("empDetail.shareInviteHint", {
                name: emp.name.split(" ")[0],
                phone: formatPhoneDisplay(emp.phone) ?? emp.phone,
              })}
            </p>
            <Button
              variant="cta"
              fullWidth
              className="mt-2.5"
              onClick={() => navigate(`${base}/employees/${emp.id}/invitation`)}
              testId="employee-share-invitation"
            >
              {t("empDetail.shareInvitation")}
            </Button>
          </div>
        )}

        {isOff && (
          <div
            className="rounded-[var(--radius-tile)] p-3.5 mb-3.5"
            style={{ background: "var(--tone-sunken)" }}
          >
            <p className="text-15 font-semibold">{t("empDetail.accountOffTitle")}</p>
            <p className="text-12 mt-0.5 leading-relaxed" style={{ color: "var(--text-secondary)" }}>
              {offWhen
                ? t("empDetail.accountOffHint", { when: offWhen })
                : t("empDetail.accountOffHintNoDate")}
            </p>
            {canManage && (
              <Button
                variant="cta"
                fullWidth
                className="mt-2.5"
                onClick={() => setConfirmAction("reactivate")}
                testId="employee-reactivate"
              >
                {t("empDetail.reactivateAction")}
              </Button>
            )}
          </div>
        )}

        </div>

        <div className="flex flex-col lg:pt-0">
        <SectionLabel>{t("empDetail.performance")}</SectionLabel>
        <ListCard variant="outline">
          <div className="p-3" data-testid="employee-performance-overview">
            {isInvited ? (
              <p className="text-12 py-1.5 leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                {t("empDetail.invitedPerformance")}
              </p>
            ) : (
              <>
                <SegmentedTabs
                  items={[
                    { key: "all", label: t("empDetail.allTime") },
                    { key: "today", label: t("empDetail.today") },
                  ]}
                  value={period}
                  onChange={setPeriod}
                  semantics="tab"
                  ariaLabel={t("empDetail.performance")}
                  testId="employee-performance-period"
                />

                {performanceState === "loading" ? (
                  <div className="grid grid-cols-2 gap-2.5 mt-3" aria-busy="true">
                    {[0, 1, 2, 3].map((key) => (
                      <div
                        key={key}
                        className="rounded-[var(--radius-tile)] p-3"
                        style={{ background: "var(--tone-sunken)" }}
                      >
                        <Skeleton w="44%" h="12px" />
                        <Skeleton w="66%" h="20px" className="mt-2" />
                      </div>
                    ))}
                  </div>
                ) : performanceState === "error" ? (
                  <div
                    className="rounded-[var(--radius-tile)] p-3 mt-3"
                    style={{ background: "var(--tone-sunken)" }}
                    data-testid="employee-performance-error"
                  >
                    <p className="text-14 font-medium">{t("empDetail.couldNotLoadPerformance")}</p>
                    <p className="text-12 mt-1 leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                      {t("empDetail.performanceErrorHint")}
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-2.5"
                      onClick={() => setPerformanceAttempt((value) => value + 1)}
                      testId="employee-performance-retry"
                    >
                      {t("empDetail.tryAgain")}
                    </Button>
                  </div>
                ) : (
                  <>
                    {/* One figure per line, label beside it: stacked rows read down, where a
                        2x2 grid of tiles made the eye find the next number across the card. */}
                    <div className="mt-3 flex flex-col">
                      {metricCards.map((stat, index) => (
                        <div
                          key={stat.label}
                          className="flex items-center justify-between gap-3 py-2.5"
                          style={index > 0 ? { borderTop: "1px solid var(--divider)" } : undefined}
                        >
                          <p className="text-12" style={{ color: "var(--text-secondary)" }}>{stat.label}</p>
                          <p
                            className="text-16 font-semibold tabular-nums"
                            data-testid={stat.testId}
                          >
                            {stat.value}
                          </p>
                        </div>
                      ))}
                    </div>

                    <div className="mt-3" data-testid="employee-branch-performance">
                      <p className="text-12 px-1 mb-2" style={{ color: "var(--text-secondary)" }}>
                        {t("empDetail.byBranch")}
                      </p>
                      {!hasChart ? (
                        <p className="text-12 px-1" style={{ color: "var(--text-tertiary)" }}>
                          {t("empDetail.branchPerformanceEmpty")}
                        </p>
                      ) : (
                        <div className="flex flex-col gap-2.5">
                          {chartRows.map((row) => (
                            <div key={row.id} className="px-1">
                              <div className="flex items-baseline justify-between gap-3 text-13">
                                <span className="truncate">{row.name}</span>
                                <span className="font-medium tabular-nums shrink-0">{formatCurrency(row.value)}</span>
                              </div>
                              <div
                                className="mt-1 h-1.5 rounded-full overflow-hidden"
                                style={{ background: "var(--tone-sunken)" }}
                              >
                                <div
                                  className="h-full rounded-full"
                                  style={{
                                    width: `${row.value > 0 ? Math.max(4, Math.round((row.value / maxBranchValue) * 100)) : 0}%`,
                                    background: "var(--brand)",
                                  }}
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        </ListCard>

        {!isInvited && (
          <div className="mt-3.5">
            <ListCard variant="outline">
              <ListRow
                tile={<RowIcon icon={TrendingUp} />}
                title={t("empDetail.fullPerformance")}
                meta={t("empDetail.fullPerformanceHint")}
                trailing={<ChevronRight size={15} className="shrink-0" style={{ color: "var(--text-secondary)" }} />}
                onClick={() => navigate(`${base}/employees/${emp.id}/performance`)}
                testId="employee-full-performance"
              />
            </ListCard>
          </div>
        )}

        <SectionLabel>{t("empDetail.access")}</SectionLabel>
        <ListCard variant="outline">
          <ListRow
            tile={<RowIcon icon={ShieldCheck} />}
            testId="employee-role-row"
            title={t("empDetail.rolePermissions")}
            meta={roleMeta}
            trailing={
              viewerIsOwner ? (
                <ChevronRight size={15} className="shrink-0" style={{ color: "var(--text-secondary)" }} />
              ) : (
                <Lock size={15} className="shrink-0" style={{ color: "var(--text-tertiary)" }} />
              )
            }
            onClick={() => navigate(`${base}/employees/${emp.id}/role`)}
          />
          <ListRow
            tile={<RowIcon icon={Store} />}
            testId="employee-branches-row"
            title={t("empDetail.branches")}
            meta={branchMeta}
            trailing={
              viewerIsOwner ? (
                <ChevronRight size={15} className="shrink-0" style={{ color: "var(--text-secondary)" }} />
              ) : (
                <Lock size={15} className="shrink-0" style={{ color: "var(--text-tertiary)" }} />
              )
            }
            onClick={() => navigate(`${base}/employees/${emp.id}/branches`)}
          />
        </ListCard>

        {canSeeSalary && (
          <>
            <SectionLabel>{t("empDetail.pay")}</SectionLabel>
            <ListCard variant="outline">
              <SalarySummaryRow
                employeeId={emp.id}
                onClick={() => navigate(`${base}/employees/${emp.id}/salary`)}
              />
            </ListCard>
          </>
        )}

        {canViewActivity && (
          <>
            <SectionLabel>{t("empDetail.history")}</SectionLabel>
            <ListCard variant="outline">
              <ListRow
                tile={<RowIcon icon={History} />}
                testId="emp-activity-link"
                title={t("nav.activity")}
                meta={t("empDetail.activityHint")}
                trailing={<ChevronRight size={15} className="shrink-0" style={{ color: "var(--text-secondary)" }} />}
                onClick={() => navigate(`${base}/settings/hub/people/activity/${emp.id}`)}
              />
            </ListCard>
          </>
        )}

        <SectionLabel>{t("empDetail.account")}</SectionLabel>
        <ListCard variant="outline" separated={false}>
          <KeyValueRow first label={t("empDetail.employeeNumber")} value={emp.employeeNumber ?? "—"} />
          <KeyValueRow label={t("empDetail.phone")} value={formatPhoneDisplay(emp.phone) ?? emp.phone} />
          <KeyValueRow label={t("empDetail.lastLogin")} value={lastLogin} />
          <KeyValueRow label={t("empDetail.memberSince")} value={memberSince} />
        </ListCard>
        </div>
      </div>

      <Sheet
        open={editOpen}
        title={t("empDetail.editDetails")}
        onClose={() => !editSaving && setEditOpen(false)}
        closeButton={false}
      >
        <div className="px-4 pb-2 flex flex-col gap-4">
          <Input
            label={t("empDetail.nameLabel")}
            value={editName}
            onChange={(event) => setEditName(event.target.value)}
            data-testid="employee-edit-name"
            autoFocus
          />
          <Input
            label={t("empDetail.jobTitle")}
            value={editJobTitle}
            placeholder={t("empDetail.jobTitlePlaceholder")}
            onChange={(event) => setEditJobTitle(event.target.value)}
            data-testid="employee-edit-job-title"
          />
          <Input
            label={t("empDetail.phone")}
            type="tel"
            value={formatPhoneDisplay(emp.phone) ?? emp.phone}
            disabled
            readOnly
            hint={t("empDetail.phoneSignInHint")}
          />
          <Input
            label={t("empDetail.employeeNumber")}
            value={editNumber}
            onChange={(event) => setEditNumber(event.target.value)}
            data-testid="employee-edit-number"
          />
          {editError && <p className="text-11" style={{ color: "var(--error)" }}>{editError}</p>}
          <Button
            variant="cta"
            fullWidth
            loading={editSaving}
            onClick={() => void saveDetails()}
            testId="employee-edit-save"
          >
            {t("empDetail.saveDetails")}
          </Button>
        </div>
      </Sheet>

      <Sheet
        open={confirmAction !== null}
        title={confirmQuestion}
        onClose={() => !statusBusy && setConfirmAction(null)}
        closeButton={false}
        hideTitle
      >
        <div className="px-4 pb-2">
          <p className="text-14 font-semibold leading-relaxed">{confirmQuestion}</p>
          <p className="text-12 mt-2 leading-relaxed" style={{ color: "var(--text-secondary)" }}>
            {confirmHint}
          </p>
          <div className="flex flex-col gap-2 mt-5">
            <Button
              variant={confirmAction === "reactivate" ? "cta" : "danger"}
              fullWidth
              loading={statusBusy}
              onClick={() => void runStatusChange()}
              testId="employee-confirm-status"
            >
              {confirmLabel}
            </Button>
            <Button
              variant="outline"
              fullWidth
              disabled={statusBusy}
              onClick={() => setConfirmAction(null)}
            >
              {t("empDetail.keepAsIs")}
            </Button>
          </div>
        </div>
      </Sheet>

      <SectionActionsSheet
        open={actionsOpen}
        title={t("empDetail.actions")}
        onClose={() => setActionsOpen(false)}
        groups={actionGroups}
        showGroupTitles
      />
    </div>
  );
}
