import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ChevronRight, Users } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import EmptyState from "@/components/ui/EmptyState";
import { SkeletonList } from "@/components/ui/Skeleton";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { useEmployeesStore, type EmployeePerformance } from "@/stores/employeesStore";
import { useRolesStore } from "@/stores/rolesStore";
import { useShopStore } from "@/stores/shopStore";
import { formatCurrency } from "@/lib/formatters";

interface MemberRow {
  id: string;
  name: string;
  photoUrl?: string;
  branches: string[];
  totalSales: number;
}

/**
 * Who holds one role.
 *
 * The role list is a directory of roles, not a permission editor: opening a role answers "who is
 * in it" first, and the editor is still one deliberate tap away. A person is counted here when the
 * role is their default OR when it is assigned to them in a branch, because both are real uses of
 * the role. Sales are read from the same performance RPC the employee screen uses.
 */
export default function RoleMembersPage() {
  const t = useT();
  const base = useShellBase();
  const navigate = useNavigate();
  const { roleId } = useParams<{ roleId: string }>();

  const roles = useRolesStore((s) => s.roles);
  const rolesReady = useRolesStore((s) => s.ready);
  const loadRoles = useRolesStore((s) => s.load);
  const employees = useEmployeesStore((s) => s.employees);
  const employeesReady = useEmployeesStore((s) => s.ready);
  const loadEmployees = useEmployeesStore((s) => s.load);
  const getEmployeeAccess = useEmployeesStore((s) => s.getEmployeeAccess);
  const getEmployeePerformance = useEmployeesStore((s) => s.getEmployeePerformance);
  const branches = useShopStore((s) => s.branches);

  const [rows, setRows] = useState<MemberRow[] | null>(null);

  const role = roles.find((item) => item.id === roleId) ?? null;

  useEffect(() => {
    if (!rolesReady) void loadRoles();
    if (!employeesReady) void loadEmployees();
  }, [rolesReady, loadRoles, employeesReady, loadEmployees]);

  useEffect(() => {
    if (!roleId || !employeesReady) return;
    let live = true;
    setRows(null);

    const active = employees.filter(
      (employee) => employee.isActive && employee.membershipStatus !== "pending",
    );

    void Promise.all(
      active.map(async (employee) => {
        const [access, performance] = await Promise.all([
          getEmployeeAccess(employee.id).catch(() => null),
          getEmployeePerformance(employee.id).catch(() => null as EmployeePerformance | null),
        ]);
        const branchRoleIds = Object.values(access?.branchRoles ?? {}).map((item) => item.roleId);
        const holdsRole = access?.roleId === roleId || branchRoleIds.includes(roleId);
        if (!holdsRole) return null;

        const branchIds = Object.entries(access?.branchRoles ?? {})
          .filter(([, item]) => item.roleId === roleId)
          .map(([branchId]) => branchId);
        const scope = branchIds.length > 0 ? branchIds : access?.branchScope ?? [];
        const names = scope
          .map((id) => branches.find((branch) => branch.id === id)?.name)
          .filter((name): name is string => Boolean(name));
        const performanceBranches = (performance?.branches ?? [])
          .map((line) => line.branchName)
          .filter((name): name is string => Boolean(name));

        const member: MemberRow = {
          id: employee.id,
          name: employee.name,
          photoUrl: employee.photoUrl,
          branches:
            names.length > 0
              ? [...new Set(names)]
              : performanceBranches.length > 0
                ? [...new Set(performanceBranches)]
                : [],
          totalSales: performance?.totals.revenue ?? 0,
        };
        return member;
      }),
    ).then((result) => {
      if (!live) return;
      setRows(
        result
          .filter((row): row is MemberRow => row !== null)
          .sort((left, right) => right.totalSales - left.totalSales || left.name.localeCompare(right.name)),
      );
    });

    return () => {
      live = false;
    };
  }, [
    roleId,
    employees,
    employeesReady,
    branches,
    getEmployeeAccess,
    getEmployeePerformance,
  ]);

  const branchLabel = useMemo(
    () => (names: string[]) => (names.length > 0 ? names.join(" · ") : t("people.allBranches")),
    [t],
  );

  return (
    <div
      className="flex flex-col w-full min-h-full"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid="role-members-page"
    >
      <StatusBar />
      <NavHeader
        title={role?.name ?? t("roles.accessTitle")}
        backTo={`${base}/settings/roles`}
      />

      <div className="px-4 pt-1 pb-4">
        <p className="text-12" style={{ color: "var(--text-secondary)" }}>
          {t("roles.membersHint")}
        </p>
      </div>

      <div className="flex items-baseline justify-between gap-3 px-4 pb-2.5">
        <p className="text-13 font-bold">
          {t("roles.employeesHeading")}{" "}
          <span style={{ color: "var(--text-secondary)" }}>({rows?.length ?? 0})</span>
        </p>
        {role && (
          <button
            type="button"
            onClick={() => navigate(`${base}/settings/roles/${role.id}`)}
            className="text-11 font-semibold ds-pressable"
            style={{ color: "var(--text-secondary)" }}
            data-testid="role-edit-access"
          >
            {t("roles.modify")}
          </button>
        )}
      </div>

      <div className="px-4 pb-10">
        {rows === null && <SkeletonList rows={4} />}

        {rows !== null && rows.length === 0 && (
          <EmptyState
            icon={Users}
            title={t("roles.noMembers")}
            subtitle={t("roles.noMembersHint")}
          />
        )}

        {rows !== null && rows.length > 0 && (
          <ListCard>
            {rows.map((member) => (
              <ListRow
                key={member.id}
                tile={
                  <span
                    className="size-10 rounded-full flex items-center justify-center overflow-hidden text-12 font-bold shrink-0"
                    style={{ background: "var(--tone-sunken)", color: "var(--text-primary)" }}
                    aria-hidden
                  >
                    {member.photoUrl ? (
                      <img src={member.photoUrl} alt="" className="size-full object-cover" />
                    ) : (
                      member.name.charAt(0).toUpperCase()
                    )}
                  </span>
                }
                title={member.name}
                description={branchLabel(member.branches)}
                trailing={
                  <span className="flex items-center gap-2 shrink-0">
                    <span className="text-end">
                      <span className="block text-13 font-semibold tabular-nums">
                        {formatCurrency(member.totalSales)}
                      </span>
                      <span className="block text-10" style={{ color: "var(--text-secondary)" }}>
                        {t("roles.memberSales")}
                      </span>
                    </span>
                    <ChevronRight size={15} style={{ color: "var(--text-secondary)" }} />
                  </span>
                }
                onClick={() => navigate(`${base}/employees/${member.id}`)}
                testId={`role-member-${member.id}`}
              />
            ))}
          </ListCard>
        )}
      </div>
    </div>
  );
}
