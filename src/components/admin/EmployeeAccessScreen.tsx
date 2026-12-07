import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Check, ChevronRight, Lock, ShieldCheck, Store } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import Button from "@/components/ui/Button";
import SelectSheet from "@/components/ui/SelectSheet";
import ListCard from "@/components/ui/ListCard";
import { SkeletonList } from "@/components/ui/Skeleton";
import { useT } from "@/lib/i18n";
import { useThemeStore } from "@/stores/themeStore";
import { useEmployeesStore } from "@/stores/employeesStore";
import { usePermissionsStore } from "@/stores/permissionsStore";
import { useRolesStore } from "@/stores/rolesStore";
import { useAuthStore } from "@/stores/authStore";
import { useUIStore } from "@/stores/uiStore";
import { useShopStore } from "@/stores/shopStore";
import { isCoOwner } from "@/lib/experience";
import { useShellBase } from "@/lib/useShellBase";
import { branchNameOnly } from "@/lib/branchKind";
import { usePermissionLabels } from "@/lib/permissionLabels";
import { applyOverrides, diffOverrides, overrideCount, overridesToStore } from "@/lib/accessModel";
import type { MembershipRole } from "@/types";

type AccessTab = "role" | "branches";

interface AccessSnapshot {
  roleId: string | null;
  membershipRole: MembershipRole;
  branchScope: string[] | null;
  defaults: string[];
  overrides: Record<string, boolean>;
  branchRoles: Record<string, { roleId: string | null }>;
}

/**
 * The employee's access, as one screen with two tabs.
 *
 * The reference treats role and branches as two panes of one decision, not two destinations:
 * the tab bar stays put, the rule that only the owner may edit is stated once, and both panes
 * close with the same primary action. The write paths are the existing ones — role, overrides,
 * branch scope and per-branch roles all go through `update_employee_access` /
 * `set_employee_branch_roles`; this component only changes how the decision is presented.
 */
export default function EmployeeAccessScreen({
  initialTab,
  testId,
}: {
  initialTab: AccessTab;
  testId: string;
}) {
  const { employeeId } = useParams<{ employeeId: string }>();
  const navigate = useNavigate();
  const base = useShellBase();
  const { language } = useThemeStore();
  const t = useT();
  const { areaLabel, actionLabel } = usePermissionLabels();
  const { addToast } = useUIStore();
  const { user } = useAuthStore();
  const employees = useEmployeesStore((s) => s.employees);
  const employeesReady = useEmployeesStore((s) => s.ready);
  const getEmployeeAccess = useEmployeesStore((s) => s.getEmployeeAccess);
  const updateAccess = useEmployeesStore((s) => s.updateAccess);
  const setBranchRoles = useEmployeesStore((s) => s.setBranchRoles);
  const permissions = usePermissionsStore((s) => s.permissions);
  const loadPermissions = usePermissionsStore((s) => s.load);
  const roles = useRolesStore((s) => s.roles);
  const rolesReady = useRolesStore((s) => s.ready);
  const loadRoles = useRolesStore((s) => s.load);
  const loadRolePermissions = useRolesStore((s) => s.loadRolePermissions);
  const getRoleMemberCount = useRolesStore((s) => s.getRoleMemberCount);
  const branches = useShopStore((s) => s.branches);
  const branchesLoaded = useShopStore((s) => s.branchesLoaded);
  const loadBranches = useShopStore((s) => s.loadBranches);
  const [tab, setTab] = useState<AccessTab>(initialTab);
  const [accessState, setAccessState] = useState<"loading" | "ready" | "error">("loading");
  const [roleId, setRoleId] = useState<string | null>(null);
  const [membershipRole, setMembershipRole] = useState<MembershipRole>("employee");
  const [branchScope, setBranchScope] = useState<string[] | null>(null);
  const [roleDefaults, setRoleDefaults] = useState<Set<string>>(new Set());
  const [storedOverrides, setStoredOverrides] = useState<Record<string, boolean>>({});
  const [editPerms, setEditPerms] = useState<Set<string>>(new Set());
  const [selectedBranches, setSelectedBranches] = useState<string[]>([]);
  const [editBranchRoles, setEditBranchRoles] = useState<Record<string, string>>({});
  const [branchRolesDirty, setBranchRolesDirty] = useState(false);
  const [roleSheetBranch, setRoleSheetBranch] = useState<string | null>(null);
  const [memberCounts, setMemberCounts] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState(false);
  const [branchError, setBranchError] = useState("");

  const emp = employees.find((row) => row.id === employeeId);
  const rtl = language === "ur";
  const role = roleId ? roles.find((candidate) => candidate.id === roleId) ?? null : null;
  const targetIsOwner = membershipRole === "owner" || emp?.isOriginalOwner === true;
  const viewerIsOwner = !isCoOwner(user) && user?.membershipRole === "owner";
  const canEditAccess = viewerIsOwner && !!emp && !emp.isOriginalOwner && !targetIsOwner;
  const firstName = emp?.name.split(" ")[0] ?? "";

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    void loadPermissions();
    void loadRoles();
    if (!branchesLoaded) void loadBranches();
  }, [loadPermissions, loadRoles, branchesLoaded, loadBranches]);

  function applyAccess(access: AccessSnapshot) {
    setRoleId(access.roleId);
    setMembershipRole(access.membershipRole);
    setBranchScope(access.branchScope);
    setRoleDefaults(new Set(access.defaults));
    setStoredOverrides(access.overrides);
    setEditPerms(new Set(applyOverrides(access.defaults, access.overrides)));
    setEditBranchRoles(Object.fromEntries(
      Object.entries(access.branchRoles)
        .filter(([, value]) => !!value.roleId)
        .map(([branchId, value]) => [branchId, value.roleId as string]),
    ));
    setBranchRolesDirty(false);
    setAccessState("ready");
  }

  useEffect(() => {
    if (!employeeId) return;
    let cancelled = false;
    setAccessState("loading");
    getEmployeeAccess(employeeId)
      .then((access) => { if (!cancelled) applyAccess(access); })
      .catch(() => { if (!cancelled) setAccessState("error"); });
    return () => { cancelled = true; };
  }, [employeeId, getEmployeeAccess]);

  function reloadAccess() {
    if (!employeeId) return;
    setAccessState("loading");
    void getEmployeeAccess(employeeId)
      .then((access) => applyAccess(access))
      .catch(() => setAccessState("error"));
  }

  async function retryAccess() {
    setAccessState("loading");
    reloadAccess();
  }

  useEffect(() => {
    if (accessState !== "ready" || branches.length === 0) return;
    setSelectedBranches(branchScope === null ? branches.map((branch) => branch.id) : branchScope);
  }, [accessState, branchScope, branches]);

  useEffect(() => {
    if (!rolesReady || roles.length === 0) return;
    let cancelled = false;
    void Promise.all(roles.map(async (candidate) => {
      try {
        return [candidate.id, await getRoleMemberCount(candidate.id)] as const;
      } catch {
        return [candidate.id, 0] as const;
      }
    })).then((entries) => {
      if (!cancelled) setMemberCounts(Object.fromEntries(entries));
    });
    return () => { cancelled = true; };
  }, [rolesReady, roles, getRoleMemberCount]);

  const changeTab = (next: AccessTab) => {
    setTab(next);
    if (!emp) return;
    navigate(`${base}/employees/${emp.id}/${next === "role" ? "role" : "branches"}`, { replace: true });
  };

  const rolePermissionCodes = useMemo(
    () => permissions.filter((permission) => roleDefaults.has(permission.code)),
    [permissions, roleDefaults],
  );
  const permissionModules = useMemo(
    () => [...new Set(rolePermissionCodes.map((permission) => permission.module))],
    [rolePermissionCodes],
  );
  const changeCount = overrideCount(diffOverrides(editPerms, roleDefaults));
  const storedCount = overrideCount(storedOverrides);
  const hasOverridesToClear = changeCount > 0 || storedCount > 0;

  async function selectRole(nextRoleId: string) {
    if (!canEditAccess) return;
    setRoleId(nextRoleId);
    const { codes, error } = await loadRolePermissions(nextRoleId);
    if (error) {
      addToast(error, "error");
      return;
    }
    setRoleDefaults(new Set(codes));
    setEditPerms(applyOverrides(codes, storedOverrides));
  }

  function togglePermission(code: string) {
    if (!canEditAccess) return;
    const next = new Set(editPerms);
    if (next.has(code)) next.delete(code);
    onChangePermissions(next);
  }

  function onChangePermissions(next: Set<string>) {
    setEditPerms(next);
  }

  function toggleBranch(branchId: string) {
    if (!canEditAccess) return;
    setBranchError("");
    setSelectedBranches((current) => {
      if (current.includes(branchId)) return current.filter((id) => id !== branchId);
      setEditBranchRoles((previous) => ({
        ...previous,
        [branchId]: previous[branchId] ?? roleId ?? "",
      }));
      return [...current, branchId];
    });
  }

  async function saveAccessChanges() {
    if (!employeeId || !canEditAccess) return;
    if (selectedBranches.length === 0) {
      setTab("branches");
      setBranchError(t("empAccess.assignBranch"));
      return;
    }
    setSaving(true);
    try {
      const overrides = overridesToStore(editPerms, roleDefaults, storedOverrides);
      await updateAccess(employeeId, { roleId, overrides, branchScope: selectedBranches });
      if (branchRolesDirty) {
        await setBranchRoles(employeeId, Object.fromEntries(
          selectedBranches
            .map((id) => [id, editBranchRoles[id] ?? roleId] as const)
            .filter((entry): entry is readonly [string, string] => !!entry[1]),
        ));
      }
      setBranchRolesDirty(false);
      addToast(t("empDetail.accessUpdated"), "success");
    } catch (error) {
      addToast(error instanceof Error ? error.message : t("common.error"), "error");
    } finally {
      setSaving(false);
    }
  }

  async function saveBranches() {
    if (!employeeId || !canEditAccess) return;
    if (selectedBranches.length === 0) {
      setBranchError(t("empAccess.assignBranch"));
      return;
    }
    setSaving(true);
    try {
      await updateAccess(employeeId, { roleId, branchScope: selectedBranches });
      const branchRoles = Object.fromEntries(
        selectedBranches
          .map((id) => [id, editBranchRoles[id] ?? roleId] as const)
          .filter((entry): entry is readonly [string, string] => !!entry[1]),
      );
      if (Object.keys(branchRoles).length > 0) await setBranchRoles(employeeId, branchRoles);
      setBranchRolesDirty(false);
      setBranchError("");
      addToast(t("empDetail.accessUpdated"), "success");
    } catch (error) {
      addToast(error instanceof Error ? error.message : t("common.error"), "error");
    } finally {
      setSaving(false);
    }
  }

  async function resetToRoleDefaults() {
    if (!employeeId || !canEditAccess) return;
    setSaving(true);
    try {
      await updateAccess(employeeId, { roleId, resetOverrides: true });
      setStoredOverrides({});
      setEditPerms(new Set(roleDefaults));
      addToast(t("empDetail.roleOnlyDone", { name: emp?.name ?? "" }), "success");
    } catch (error) {
      addToast(error instanceof Error ? error.message : t("common.error"), "error");
    } finally {
      setSaving(false);
    }
  }

  if (!emp) {
    return (
      <div style={{ background: "var(--background)", color: "var(--text-primary)" }} className="flex flex-col min-h-full">
        <StatusBar />
        <NavHeader title={t("empAccess.title")} backTo={`${base}/employees`} />
        {employeesReady ? (
          <p className="text-13 text-center py-16" style={{ color: "var(--text-secondary)" }}>{t("empDetail.notFound")}</p>
        ) : (
          <SkeletonList rows={4} />
        )}
      </div>
    );
  }

  const roleSub = `${role?.permissionCount ?? roleDefaults.size} ${t("empDetail.permissions")} · ${
    t("roles.employees", { count: memberCounts[roleId ?? ""] ?? 0 })
  }`;
  const branchRoleFor = (branchId: string) =>
    editBranchRoles[branchId] ??
    roleId ??
    "";

  return (
    <div
      dir={rtl ? "rtl" : "ltr"}
      className="flex flex-col w-full min-h-full"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid={testId}
    >
      <StatusBar />
      <NavHeader title={t("empAccess.title")} backTo={`${base}/employees/${emp.id}`} />

      <div className="px-4 pt-1" style={{ paddingBottom: "calc(28px + var(--safe-bottom))" }}>
        <div className="grid grid-cols-2 gap-2.5 mb-3.5">
          {(["role", "branches"] as const).map((key) => {
            const active = tab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => changeTab(key)}
                className="min-h-10 rounded-[var(--radius-field)] text-12 font-semibold active:opacity-70"
                style={{
                  background: active ? "var(--text-primary)" : "var(--tone-card)",
                  color: active ? "var(--background)" : "var(--text-secondary)",
                  border: active ? "1px solid var(--text-primary)" : "1px solid var(--border-control)",
                }}
              >
                {key === "role" ? t("empDetail.rolePermissions") : t("empDetail.branches")}
              </button>
            );
          })}
        </div>

        {!canEditAccess && (
          <div
            className="rounded-[var(--radius-tile)] p-3.5 mb-3.5 flex items-center gap-2.5"
            style={{ background: "var(--tone-card)" }}
          >
            <Lock size={16} className="shrink-0" style={{ color: "var(--text-secondary)" }} />
            <span className="text-13 leading-snug" style={{ color: "var(--text-secondary)" }}>
              {t("empAccess.ownerOnly")}
            </span>
          </div>
        )}

        {accessState === "loading" ? (
          <SkeletonList rows={4} />
        ) : accessState === "error" ? (
          <div className="rounded-[var(--radius-card)] p-4" style={{ background: "var(--tone-card)" }}>
            <p className="text-13 font-medium">{t("empAccess.loadFailed")}</p>
            <Button variant="outline" size="sm" className="mt-2.5" onClick={() => void retryAccess()}>
              {t("empDetail.tryAgain")}
            </Button>
          </div>
        ) : tab === "role" ? (
          <>
            <p className="ds-section px-1 mb-2">{t("empAccess.role")}</p>
            {canEditAccess ? (
              <ListCard>
                {roles.map((candidate) => {
                  const selected = candidate.id === roleId;
                  return (
                    <button
                      key={candidate.id}
                      type="button"
                      onClick={() => void selectRole(candidate.id)}
                      className="ds-row w-full text-start"
                      style={{ background: "transparent" }}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="text-14 font-semibold truncate">{candidate.name}</span>
                          {candidate.isSystem && (
                            <span
                              className="text-9 font-medium px-1.5 py-0.5 rounded-full shrink-0"
                              style={{ background: "var(--tone-sunken)", color: "var(--text-secondary)" }}
                            >
                              {t("roles.builtIn")}
                            </span>
                          )}
                        </span>
                        <span className="block text-12 mt-0.5 truncate" style={{ color: "var(--text-secondary)" }}>
                          {candidate.permissionCount ?? 0} {t("empDetail.permissions")} · {
                            t("roles.employees", { count: memberCounts[candidate.id] ?? 0 })
                          }
                        </span>
                      </span>
                      <span
                        className="size-[22px] rounded-md grid place-items-center shrink-0"
                        style={{
                          background: selected ? "var(--text-primary)" : "transparent",
                          border: selected ? "none" : "1.5px solid var(--border-control)",
                          color: "var(--background)",
                        }}
                        aria-hidden="true"
                      >
                        {selected && <Check size={13} strokeWidth={3} />}
                      </span>
                    </button>
                  );
                })}
              </ListCard>
            ) : targetIsOwner ? (
              <ListCard>
                <div className="ds-row">
                  <span className="size-8 rounded-[var(--radius-tile)] grid place-items-center shrink-0" style={{ background: "var(--tone-sunken)", color: "var(--text-secondary)" }}>
                    <ShieldCheck size={16} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="text-14 font-semibold block">{t("empDetail.ownerFull")}</span>
                    <span className="text-12 block mt-0.5" style={{ color: "var(--text-secondary)" }}>{t("empDetail.fullAccess")}</span>
                  </span>
                </div>
              </ListCard>
            ) : (
              <ListCard>
                <div className="ds-row">
                  <span className="size-8 rounded-[var(--radius-tile)] grid place-items-center shrink-0" style={{ background: "var(--tone-sunken)", color: "var(--text-secondary)" }}>
                    <ShieldCheck size={16} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="text-14 font-semibold block">{role?.name ?? emp.roleName ?? t("empDetail.noRole")}</span>
                    <span className="text-12 block mt-0.5" style={{ color: "var(--text-secondary)" }}>{roleSub}</span>
                  </span>
                </div>
              </ListCard>
            )}

            <p className="ds-section px-1 mb-2 mt-5 flex items-baseline gap-1.5">
              <span>{t("empAccess.whatCanDo", { name: firstName })}</span>
              {canEditAccess && (
                <span className="normal-case tracking-normal font-normal" style={{ color: "var(--text-tertiary)" }}>
                  {t("empAccess.untick")}
                </span>
              )}
            </p>
            <div className="flex flex-col gap-3.5">
              {permissionModules.map((module) => {
                const areaPermissions = rolePermissionCodes.filter((permission) => permission.module === module);
                const selectedCount = areaPermissions.filter((permission) => editPerms.has(permission.code)).length;
                return (
                  <ListCard key={module} separated={false}>
                    <div
                      className="flex items-center gap-3 px-4 py-2.5"
                      style={{ background: "var(--tone-sunken)" }}
                    >
                      <span className="text-13 font-semibold flex-1">{areaLabel(module)}</span>
                      <span className="text-12 tabular-nums" style={{ color: "var(--text-secondary)" }}>
                        {selectedCount}/{areaPermissions.length}
                      </span>
                    </div>
                    {areaPermissions.map((permission) => {
                      const on = editPerms.has(permission.code);
                      return (
                        <button
                          key={permission.code}
                          type="button"
                          role="checkbox"
                          aria-checked={on}
                          aria-disabled={!canEditAccess}
                          data-testid={`emp-perm-${permission.code}`}
                          onClick={() => togglePermission(permission.code)}
                          disabled={!canEditAccess}
                          className="w-full flex items-center gap-3 px-4 py-2.5 text-start disabled:opacity-100"
                          style={{ borderTop: "1px solid var(--divider)" }}
                        >
                          <span
                            className="size-[22px] rounded-md grid place-items-center shrink-0"
                            style={{
                              background: on ? "var(--text-primary)" : "transparent",
                              border: on ? "none" : "1.5px solid var(--border-control)",
                              color: "var(--background)",
                            }}
                            aria-hidden="true"
                          >
                            {on && <Check size={13} strokeWidth={3} />}
                          </span>
                          <span
                            className="text-14 min-w-0 flex-1 truncate"
                            style={{ color: on ? "var(--text-primary)" : "var(--text-secondary)" }}
                          >
                            {actionLabel(permission.action)}
                          </span>
                          {!on && roleDefaults.has(permission.code) && (
                            <span
                              className="text-10 font-semibold px-1.5 py-0.5 rounded-full shrink-0"
                              style={{ background: "var(--error-bg)", color: "var(--error)" }}
                            >
                              {t("empDetail.markOff")}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </ListCard>
                );
              })}
              {permissionModules.length === 0 && (
                <p className="text-12 px-1" style={{ color: "var(--text-secondary)" }}>
                  {t("empDetail.noRoleDescription")}
                </p>
              )}
            </div>

            {canEditAccess && (
              <div className="flex flex-col gap-2 mt-4">
                <Button variant="cta" fullWidth loading={saving} onClick={() => void saveAccessChanges()}>
                  {t("empAccess.saveAccess")}
                </Button>
                <Button
                  variant="outline"
                  fullWidth
                  disabled={saving || !hasOverridesToClear}
                  onClick={() => void resetToRoleDefaults()}
                >
                  {t("empDetail.roleOnly")}
                </Button>
              </div>
            )}
          </>
        ) : (
          <>
            <p className="ds-section px-1 mb-2">{t("empAccess.whereWorks", { name: firstName })}</p>
            <ListCard separated={false}>
              {branches.map((branch) => {
                const selected = selectedBranches.includes(branch.id);
                const branchRoleId = branchRoleFor(branch.id);
                const branchRoleName = branchRoleId
                  ? roles.find((candidate) => candidate.id === branchRoleId)?.name ?? emp.roleName
                  : emp.roleName;
                return (
                  <div
                    key={branch.id}
                    className="flex items-center gap-3 px-4 py-2.5 min-h-[54px]"
                    style={{ borderTop: branch.id === branches[0]?.id ? "none" : "1px solid var(--divider)" }}
                  >
                    <button
                      type="button"
                      onClick={() => toggleBranch(branch.id)}
                      disabled={!canEditAccess}
                      className="flex items-center gap-3 min-w-0 flex-1 text-start disabled:opacity-100"
                    >
                      <span
                        className="size-[22px] rounded-md grid place-items-center shrink-0"
                        style={{
                          background: selected ? "var(--text-primary)" : "transparent",
                          border: selected ? "none" : "1.5px solid var(--border-control)",
                          color: "var(--background)",
                        }}
                        aria-hidden="true"
                      >
                        {selected && <Check size={13} strokeWidth={3} />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-14 font-semibold truncate">{branchNameOnly(branch.name)}</span>
                        <span className="block text-12 mt-0.5 truncate" style={{ color: "var(--text-secondary)" }}>
                          {selected ? t("empAccess.roleInBranch") : t("empAccess.notAssigned")}
                          {selected && !canEditAccess ? ` · ${branchRoleName}` : ""}
                        </span>
                      </span>
                    </button>
                    {selected && canEditAccess && (
                      <button
                        type="button"
                        onClick={() => setRoleSheetBranch(branch.id)}
                        className="shrink-0 h-10 px-3 rounded-[var(--radius-field)] text-11 font-semibold flex items-center gap-1 active:opacity-70"
                        style={{ background: "var(--tone-sunken)", color: "var(--text-primary)" }}
                      >
                        {branchRoleName ?? t("empDetail.noRole")}
                        <ChevronRight size={13} style={{ color: "var(--text-secondary)" }} />
                      </button>
                    )}
                    {selected && !canEditAccess && (
                      <span
                        className="text-11 font-semibold px-2 py-1 rounded-full shrink-0"
                        style={{ background: "var(--tone-sunken)", color: "var(--text-primary)" }}
                      >
                        {branchRoleName ?? t("empDetail.noRole")}
                      </span>
                    )}
                  </div>
                );
              })}
            </ListCard>
            {branchError && <p className="text-12 mt-2 px-1" style={{ color: "var(--error)" }}>{branchError}</p>}
            {canEditAccess && (
              <div className="flex flex-col gap-2 mt-4">
                <Button variant="cta" fullWidth loading={saving} onClick={() => void saveBranches()}>
                  {t("empAccess.saveBranches")}
                </Button>
              </div>
            )}
          </>
        )}
      </div>

      <SelectSheet
        open={roleSheetBranch !== null}
        title={t("empDetail.rolePickerTitle")}
        options={roles.map((candidate) => ({ value: candidate.id, label: candidate.name }))}
        selected={roleSheetBranch ? editBranchRoles[roleSheetBranch] ?? roleId ?? undefined : undefined}
        onSelect={(value) => {
          if (!roleSheetBranch) return;
          setEditBranchRoles((current) => ({ ...current, [roleSheetBranch]: value }));
          setBranchRolesDirty(true);
        }}
        onClose={() => setRoleSheetBranch(null)}
      />
    </div>
  );
}
