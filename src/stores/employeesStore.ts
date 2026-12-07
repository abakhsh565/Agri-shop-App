import { create } from "zustand";
import { captureDataContext, getCachedData, isDataContextCurrent, setCachedData } from "@/lib/localCache";
import { supabase } from "@/lib/supabase";
import type { User, UserRole, MembershipRole, MembershipStatus } from "@/types";
import { resolveImageUrl } from "@/lib/storage";

const CACHE_KEY = "employees";

// Employees ARE rows in the `users` table (the same table auth resolves login
// against). Admins manage them; RLS lets admins read/insert/update all users.

interface UserRow {
  id: string;
  name: string;
  phone: string;
  role: UserRole;
  is_original_owner: boolean;
  is_active: boolean;
  employee_number: string | null;
  job_title: string | null;
  photo_url: string | null;
  first_login_at: string | null;
  last_login_at: string | null;
  deactivated_at: string | null;
  deactivated_by: string | null;
  created_by: string | null;
  created_at: string;
  /** Present when the row came from get_shop_members(). */
  membership_status?: MembershipStatus;
  branch_scope?: string[] | null;
  role_id?: string | null;
  access_kind?: string | null;
}

// `membershipStatus` comes from the memberships table, not from `users` — that
// table has no status column, and memberships is what authorization reads. It is
// the authoritative invite/active state the owner sees.
function userFromRow(
  r: UserRow,
  membershipStatus?: MembershipStatus,
  branchScope?: string[] | null,
  roleName?: string | null
): User {
  return {
    id: r.id,
    name: r.name,
    phone: r.phone,
    role: r.role,
    isOriginalOwner: r.is_original_owner,
    isActive: r.is_active,
    membershipStatus,
    // Which branch(es) the membership is placed in. An invitation that has not been
    // accepted yet is placed in exactly the branches chosen when it was sent, and that
    // placement is the only thing that says which branch's team screen it belongs on.
    branchScope: branchScope ?? null,
    roleName: roleName ?? null,
    employeeNumber: r.employee_number ?? undefined,
    jobTitle: r.job_title ?? undefined,
    photoUrl: resolveImageUrl(r.photo_url),
    firstLoginAt: r.first_login_at,
    lastLoginAt: r.last_login_at,
    deactivatedAt: r.deactivated_at,
    deactivatedBy: r.deactivated_by,
    createdAt: r.created_at,
    createdBy: r.created_by,
  };
}

/** The branch a person with no explicit placement belongs to: the business's main branch. */
export function mainBranchIdOf(branches: Array<{ id: string; isMain: boolean }>): string | null {
  return branches.find((branch) => branch.isMain)?.id ?? branches[0]?.id ?? null;
}

/**
 * The people who work in one branch — the same population the branch card counts.
 *
 * A membership carries the branches it was placed in (`branch_scope`). A person with an explicit
 * placement belongs only to those branches. A person the roster places nowhere belongs to the
 * main branch, exactly as `get_my_branches()` counts them (0244): the main branch carries the
 * unplaced roster, and a sub-branch counts only the people actually assigned to it.
 *
 * This used to treat an empty scope as "belongs everywhere", which put Branch B's unplaced staff
 * (and every branch's) on Branch A's Team screen while the card above it counted differently.
 */
export function staffInBranch<T extends { branchScope?: string[] | null }>(
  people: T[],
  branchId: string | null,
  mainBranchId: string | null = null,
): T[] {
  if (!branchId) return people;
  const isMainBranch = mainBranchId != null && branchId === mainBranchId;
  return people.filter((person) => {
    const scope = person.branchScope;
    if (scope && scope.length > 0) return scope.includes(branchId);
    return isMainBranch;
  });
}

export interface EmployeeBranchRole {
  roleId: string | null;
  roleName: string | null;
}

/** One row of an employee's performance, for one branch or for the whole business. */
export interface EmployeePerformanceLine {
  branchId: string | null;
  branchName: string | null;
  roleId: string | null;
  roleName: string | null;
  salesCount: number;
  revenue: number;
  itemsSold: number;
  customers: number;
  todaySales: number;
  todayRevenue: number;
}

/** What the owner's employee sheet reads: one person, every branch, and the recent sales. */
export interface EmployeePerformance {
  totals: Omit<EmployeePerformanceLine, "branchId" | "branchName" | "roleId" | "roleName">;
  branches: EmployeePerformanceLine[];
  recent: Array<{
    id: string;
    customerName: string;
    totalAmount: number;
    paymentType: string;
    createdAt: string;
    branchId: string | null;
    branchName: string | null;
    itemCount: number;
  }>;
}

interface EmployeesState {
  employees: User[];
  loading: boolean;
  ready: boolean;
  error: string | null;
  load: () => Promise<void>;
  /**
   * The people who actually work in one branch.
   *
   * A membership carries the branches it was placed in (`branch_scope`). A person with no scope
   * is the business's own owner/admin and belongs to every branch; everyone else belongs only to
   * the ones they were given. Reading the whole shop's roster on a branch screen is what showed
   * the main branch's staff under every other branch.
   */
  employeesInBranch: (branchId: string | null, mainBranchId?: string | null) => User[];
  subscribe: () => () => void;
  createEmployee: (input: {
    name: string;
    phone: string;
    role: Exclude<UserRole, "admin">;
    roleId?: string;
    jobTitle?: string;
    photoUrl?: string;
    /** This employee's exceptions to the role's defaults (code → granted). */
    overrides?: Record<string, boolean>;
    branchScope?: string[] | null;
    /** { branchId: roleId }. A branch without an entry uses the default role. */
    branchRoles?: Record<string, string>;
    createdBy?: string | null;
  }) => Promise<User>;
  /**
   * The editable part of an employee's identity.
   *
   * Phone is deliberately absent: it is the sign-in identity, and changing it here would desync
   * the auth account from the roster. A different number is a new invitation, not a profile edit.
   */
  updateEmployeeDetails: (id: string, input: {
    name: string;
    jobTitle?: string | null;
    employeeNumber?: string | null;
  }) => Promise<void>;
  setActive: (id: string, active: boolean, byUserId?: string | null) => Promise<void>;
  /**
   * Remove an employee from this business for good.
   *
   * The membership and its access rows are deleted by `remove_employee_v1`, so the person leaves
   * the directory and the count with it. `accountErased` is false when the database kept the
   * account row because sales or stock history still names them — the account is closed in that
   * case, which is a different outcome the caller reports rather than a failure.
   */
  removePermanently: (id: string) => Promise<{ accountErased: boolean }>;
  updateAccess: (employeeId: string, input: {
    roleId?: string | null;
    permissions?: string[];
    overrides?: Record<string, boolean>;
    resetOverrides?: boolean;
    branchScope?: string[] | null;
  }) => Promise<void>;
  /** { branchId: roleId }. Its keys become the member's branch scope. */
  setBranchRoles: (employeeId: string, branchRoles: Record<string, string>) => Promise<void>;
  loadEmployeePermissions: (employeeId: string) => Promise<string[]>;
  getEmployeeAccess: (employeeId: string) => Promise<{
    roleId: string | null;
    membershipRole: MembershipRole;
    branchScope: string[] | null;
    defaults: string[];
    overrides: Record<string, boolean>;
    effective: string[];
    branchRoles: Record<string, EmployeeBranchRole>;
  }>;
  /** One employee's sales, grouped by branch plus a total. Owner/admin only, enforced by the RPC. */
  getEmployeePerformance: (employeeId: string) => Promise<EmployeePerformance>;
  /** Drop every row: the app is about to read a different shop. */
  reset: () => void;
}

let channel: ReturnType<typeof supabase.channel> | null = null;

export const useEmployeesStore = create<EmployeesState>((set, get) => ({
  // The directory paints from cache, then the membership read below refreshes it.
  employees: getCachedData<User[]>(CACHE_KEY) ?? [],
  loading: false,
  ready: false,
  error: null,

  // The active shop changed: the previous shop's staff list must not be shown as this one's.
  reset: () => set({ employees: [], loading: false, ready: false, error: null }),

  employeesInBranch: (branchId, mainBranchId) =>
    staffInBranch(get().employees, branchId, mainBranchId ?? null),

  load: async () => {
    const context = captureDataContext();
    if (!isDataContextCurrent(context)) return;
    const cached = getCachedData<User[]>(CACHE_KEY);
    if (cached) set({ employees: cached, ready: true });
    set({ loading: true, error: null });
    // Authorization, not RLS row visibility, decides this directory. A person whose home shop
    // is another shop still has a membership here, and get_shop_members() returns exactly this
    // shop's memberships so their invitation is visible to the inviter.
    const { data, error } = await supabase.rpc("get_shop_members");
    if (!isDataContextCurrent(context)) return;
    if (error) {
      set({ loading: false, ready: true, error: error.message });
      return;
    }
    const rows = (data ?? []) as UserRow[];
    const roleIdByUser = new Map<string, string>();
    for (const row of rows) {
      if (row.role_id) roleIdByUser.set(row.id, row.role_id);
    }

    // The name behind each default role, in ONE read. The alternative — asking
    // `get_employee_access` once per row — is an RPC per employee just to print a directory, and
    // it fails for a viewer who may see the team but not inspect each person's access. A failed
    // read leaves the name null, and the screen falls back to the job title rather than inventing
    // one.
    const roleNameById = new Map<string, string>();
    const roleIds = [...new Set(roleIdByUser.values())];
    if (roleIds.length > 0) {
      const { data: roleRows } = await supabase.from("roles").select("id, name").in("id", roleIds);
      if (!isDataContextCurrent(context)) return;
      for (const role of (roleRows ?? []) as Array<{ id: string; name: string }>) {
        roleNameById.set(role.id, role.name);
      }
    }

    set({
      // The original owner has a dedicated owner workspace. Co-Owners have their own
      // delegation screens. Neither is an employee row, even though both have a
      // membership in the same business.
      employees: rows
        .filter((r) => !r.is_original_owner && r.access_kind !== "co_owner")
        .map((r) =>
        userFromRow(
          r,
          r.membership_status,
          r.branch_scope ?? null,
          roleIdByUser.has(r.id) ? roleNameById.get(roleIdByUser.get(r.id) as string) ?? null : null
        )
      ),
      loading: false,
      ready: true,
    });
    setCachedData(CACHE_KEY, get().employees);
  },

  subscribe: () => {
    if (channel) return () => {};
    channel = supabase
      .channel("employees-feed")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "users" },
        async () => { await get().load(); }
      )
      .subscribe();
    return () => {
      if (channel) { supabase.removeChannel(channel); channel = null; }
    };
  },

  createEmployee: async (input) => {
    const { data, error } = await supabase.rpc("create_employee", {
      payload: {
        name: input.name,
        phone: input.phone,
        role: input.role,
        // No membership role is sent: it is an authorization input that the
        // database derives (migration 0131).
        roleId: input.roleId ?? null,
        jobTitle: input.jobTitle ?? null,
        photoUrl: input.photoUrl ?? null,
        overrides: input.overrides ?? null,
        branchScope: input.branchScope ?? null,
        // Only send this key when the caller actually selected per-branch roles. Sending
        // JSON null makes `payload->'branchRoles'` a JSON null value (not SQL NULL), which
        // create_employee_core correctly refuses because it is not an object.
        ...(input.branchRoles ? { branchRoles: input.branchRoles } : {}),
        createdBy: input.createdBy ?? null,
      },
    });
    if (error) throw new Error(error.message);
    await get().load();
    const created = get().employees.find((e) => e.id === data.id);
    return created!;
  },

  updateEmployeeDetails: async (id, input) => {
    const { error } = await supabase
      .from("users")
      .update({
        name: input.name.trim(),
        job_title: input.jobTitle?.trim() || null,
        employee_number: input.employeeNumber?.trim() || null,
      })
      .eq("id", id);
    if (error) throw new Error(error.message);
    await get().load();
  },

  updateAccess: async (employeeId, input) => {
    const { error } = await supabase.rpc("update_employee_access", {
      payload: {
        employeeId,
        roleId: input.roleId ?? undefined,
        permissions: input.permissions ?? undefined,
        overrides: input.overrides ?? undefined,
        resetOverrides: input.resetOverrides ?? undefined,
        branchScope: input.branchScope === undefined ? undefined : input.branchScope,
      },
    });
    if (error) throw new Error(error.message);
    await get().load();
  },

  setBranchRoles: async (employeeId, branchRoles) => {
    const { error } = await supabase.rpc("set_employee_branch_roles", {
      p_employee_id: employeeId,
      p_branch_roles: branchRoles,
    });
    if (error) throw new Error(error.message);
    await get().load();
  },

  getEmployeeAccess: async (employeeId) => {
    const { data, error } = await supabase.rpc("get_employee_access", { p_employee_id: employeeId });
    if (error) throw new Error(error.message);
    return {
      roleId: data?.roleId ?? null,
      membershipRole: (data?.membershipRole ?? "employee") as MembershipRole,
      branchScope: data?.branchScope ?? null,
      defaults: Array.isArray(data?.defaults) ? data.defaults : [],
      overrides: data?.overrides && typeof data.overrides === "object" ? data.overrides : {},
      effective: Array.isArray(data?.effective) ? data.effective : [],
      branchRoles: data?.branchRoles && typeof data.branchRoles === "object" ? data.branchRoles : {},
    };
  },

  getEmployeePerformance: async (employeeId) => {
    const { data, error } = await supabase.rpc("get_employee_performance", { p_employee_id: employeeId });
    if (error) throw new Error(error.message);
    const number = (v: unknown) => Number(v ?? 0);
    return {
      totals: {
        salesCount: number(data?.totals?.salesCount),
        revenue: number(data?.totals?.revenue),
        itemsSold: number(data?.totals?.itemsSold),
        customers: number(data?.totals?.customers),
        todaySales: number(data?.totals?.todaySales),
        todayRevenue: number(data?.totals?.todayRevenue),
      },
      branches: Array.isArray(data?.branches)
        ? data.branches.map((b: any) => ({
            branchId: b.branchId ?? null,
            branchName: b.branchName ?? null,
            roleId: b.roleId ?? null,
            roleName: b.roleName ?? null,
            salesCount: number(b.salesCount),
            revenue: number(b.revenue),
            itemsSold: number(b.itemsSold),
            customers: number(b.customers),
            todaySales: number(b.todaySales),
            todayRevenue: number(b.todayRevenue),
          }))
        : [],
      recent: Array.isArray(data?.recent)
        ? data.recent.map((s: any) => ({
            id: s.id,
            customerName: s.customerName ?? "",
            totalAmount: number(s.totalAmount),
            paymentType: s.paymentType ?? "full",
            createdAt: s.createdAt ?? "",
            branchId: s.branchId ?? null,
            branchName: s.branchName ?? null,
            itemCount: number(s.itemCount),
          }))
        : [],
    };
  },

  loadEmployeePermissions: async (employeeId) => {
    // For the current user, use get_my_permissions().
    // For other employees, query user_permissions directly.
    const currentUser = (await import("@/stores/authStore")).useAuthStore.getState().user;
    if (currentUser?.id === employeeId) {
      const { data } = await supabase.rpc("get_my_permissions");
      return Array.isArray(data) ? data : [];
    }
    // Query via direct table access (RLS allows admin to see same-tenant users)
    const { data } = await supabase
      .from("user_permissions")
      .select("permissions(code)")
      .eq("user_id", employeeId);
    if (!data) return [];
    return data.map((r: any) => r.permissions?.code).filter(Boolean);
  },

  removePermanently: async (id) => {
    const { data, error } = await supabase.rpc("remove_employee_v1", {
      payload: { employeeId: id },
    });
    if (error) throw new Error(error.message);
    await get().load();
    return { accountErased: data?.accountErased === true };
  },

  setActive: async (id, active, byUserId) => {
    // Use backend RPC instead of direct UPDATE.
    // RPC handles: admin auth, tenant isolation, membership sync, audit logging.
    const rpcName = active ? "activate_employee_v1" : "deactivate_employee_v1";
    const { data, error } = await supabase.rpc(rpcName, {
      payload: { employeeId: id },
    });
    if (error) throw new Error(error.message);
    // Reload to get fresh state from DB (membership status, timestamps, etc.)
    await get().load();
  },
}));
