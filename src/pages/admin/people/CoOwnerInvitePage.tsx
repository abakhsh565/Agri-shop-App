import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import Input from "@/components/ui/Input";
import InlineSelect from "@/components/ui/InlineSelect";
import Sheet from "@/components/ui/Sheet";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import { supabase } from "@/lib/supabase";
import { getCurrentTenantId, isCurrentUserOwner } from "@/lib/tenantContext";
import { coOwnerEnabled, coOwnerErrorCode } from "@/lib/experience";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { digitsOnlyPhone, isValidPhone } from "@/lib/phoneInput";
import { useCoOwnersStore, type AuthorityMode } from "@/stores/coOwnersStore";

interface BranchRow {
  id: string;
  name: string;
  is_default: boolean;
}

interface AuthorityRow {
  code: string;
  label_en: string;
  module: string;
}

const AUTHORITY_LABEL: Record<AuthorityMode, Parameters<ReturnType<typeof useT>>[0]> = {
  allowed: "coOwners.authorityAllowed",
  approval_required: "coOwners.authorityApproval",
  restricted: "coOwners.authorityRestricted",
};

const OWNER_ONLY_AUTHORITIES = new Set([
  "ownership.transfer",
  "co_owners.manage",
  "business.delete",
  "owner.security",
]);

function isoAfterDays(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString();
}

export default function CoOwnerInvitePage() {
  const t = useT();
  const base = useShellBase();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const branchFromQuery = searchParams.get("branchId");
  const owner = isCurrentUserOwner();
  const enabled = coOwnerEnabled();
  const { invite, load } = useCoOwnersStore();

  const [branches, setBranches] = useState<BranchRow[]>([]);
  const [permissionCodes, setPermissionCodes] = useState<string[]>([]);
  const [dashboardKeys, setDashboardKeys] = useState<string[]>([]);
  const [roleIds, setRoleIds] = useState<string[]>([]);
  const [authorityRows, setAuthorityRows] = useState<AuthorityRow[]>([]);
  const [authorities, setAuthorities] = useState<Record<string, AuthorityMode>>({});
  const [permissionsOpen, setPermissionsOpen] = useState(false);
  const [phone, setPhone] = useState("");
  const [access, setAccess] = useState<"coowner" | "delegate">("coowner");
  const [branchIds, setBranchIds] = useState<string[]>([]);
  const [expiry, setExpiry] = useState<"30" | "90" | "none">("30");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useState("");
  const [successOpen, setSuccessOpen] = useState(false);

  useEffect(() => {
    if (!owner || !enabled) {
      setLoading(false);
      return;
    }
    let alive = true;
    (async () => {
      const tenantId = getCurrentTenantId();
      const [b, p, w, r, a] = await Promise.all([
        supabase
          .from("branches")
          .select("id,name,is_default")
          .eq("tenant_id", tenantId)
          .eq("is_active", true)
          .order("is_default", { ascending: false }),
        supabase.from("permissions").select("code").order("code"),
        supabase.from("dashboard_widgets").select("key").order("sort_order"),
        supabase.from("roles").select("id").eq("tenant_id", tenantId),
        supabase
          .from("co_owner_authority_catalog")
          .select("code,label_en,module")
          .order("sort_order"),
      ]);
      if (!alive) return;
      const branchRows = (b.data ?? []) as BranchRow[];
      setBranches(branchRows);
      setPermissionCodes(((p.data ?? []) as { code: string }[]).map((row) => row.code));
      setDashboardKeys(((w.data ?? []) as { key: string }[]).map((row) => row.key));
      setRoleIds(((r.data ?? []) as { id: string }[]).map((row) => row.id));
      const rows = (a.data ?? []) as AuthorityRow[];
      setAuthorityRows(rows);
      const defaults: Record<string, AuthorityMode> = {};
      rows.forEach((row) => {
        defaults[row.code] = OWNER_ONLY_AUTHORITIES.has(row.code) ? "restricted" : "allowed";
      });
      setAuthorities(defaults);
      if (branchFromQuery && branchRows.some((row) => row.id === branchFromQuery)) {
        setAccess("delegate");
        setBranchIds([branchFromQuery]);
      }
      setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, [owner, enabled, branchFromQuery]);

  if (!owner) {
    return (
      <div className="flex flex-col min-h-full" style={{ background: "var(--background)" }}>
        <StatusBar />
        <NavHeader align="start" title={t("coOwners.inviteTitle")} backTo={`${base}/settings/hub/people/co-owners`} />
        <p className="px-4 pt-6 text-13" style={{ color: "var(--text-secondary)" }}>
          {t("coOwners.notOwner")}
        </p>
      </div>
    );
  }

  if (!enabled) {
    return (
      <div className="flex flex-col min-h-full" style={{ background: "var(--background)" }}>
        <StatusBar />
        <NavHeader align="start" title={t("coOwners.inviteTitle")} backTo={`${base}/settings/hub/people`} />
        <p className="px-4 pt-6 text-13" style={{ color: "var(--text-secondary)" }}>
          {t("coOwners.featureOff")}
        </p>
      </div>
    );
  }

  const phoneOk = isValidPhone(phone);
  const branchOk = access === "coowner" || branchIds.length > 0;
  const canSave = phoneOk && branchOk && !saving && !loading;

  function toggleBranch(id: string) {
    setBranchIds((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );
  }

  function cycleAuthority(code: string) {
    const order: AuthorityMode[] = ["allowed", "approval_required", "restricted"];
    setAuthorities((current) => {
      const index = order.indexOf(current[code] ?? "allowed");
      return { ...current, [code]: order[(index + 1) % order.length] };
    });
  }

  const allowedCount = Object.values(authorities).filter((mode) => mode === "allowed").length;
  const approvalCount = Object.values(authorities).filter((mode) => mode === "approval_required").length;
  const restrictedCount = Object.values(authorities).filter((mode) => mode === "restricted").length;
  const authoritySummary = [
    `${allowedCount} ${t("coOwners.authorityAllowed")}`,
    ...(approvalCount > 0 ? [`${approvalCount} ${t("coOwners.authorityApproval")}`] : []),
    `${restrictedCount} ${t("coOwners.authorityRestricted")}`,
  ].join(" · ");

  async function sendInvite() {
    if (!canSave || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError("");
    try {
      const expiresAt =
        access === "delegate" && expiry !== "none"
          ? isoAfterDays(expiry === "30" ? 30 : 90)
          : null;
      await invite({
        phone: digitsOnlyPhone(phone),
        scopes: {
          branchesMode: access === "coowner" ? "all" : "selected",
          suppliersMode: "all",
          departmentsMode: "all",
          recordsMode: "all",
          branchIds: access === "delegate" ? branchIds : [],
          supplierIds: [],
          departmentIds: [],
          customerIds: [],
          recordSupplierIds: [],
        },
        permissions: permissionCodes,
        authorities,
        dashboards: dashboardKeys,
        assignableRoleIds: roleIds,
        canInviteEmployees: true,
        canDeactivateEmployees: true,
        canManageBranches: true,
        expiresAt,
      });
      await load();
      setSuccessOpen(true);
    } catch (e) {
      setError(coOwnerErrorCode(e));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <div
      className="flex flex-col w-full min-h-full pb-10"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid="co-owner-invite"
    >
      <StatusBar />
      <NavHeader
        align="start"
        title={t("coOwners.inviteTitle")}
        backTo={`${base}/settings/hub/people/co-owners`}
      />

      <div className="px-4 pt-2">
        <Input
          label={t("coOwners.phone")}
          type="tel"
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
          placeholder="0300 1234567"
          data-testid="co-owner-phone"
        />
      </div>

      <div className="px-4 pt-6">
        <p className="text-11 font-semibold tracking-wide" style={{ color: "var(--text-secondary)" }}>
          {t("coOwners.access")}
        </p>
        <div
          className="mt-1.5 grid grid-cols-2 h-11 rounded-[6px] overflow-hidden"
          style={{ border: "1px solid var(--border-control)" }}
        >
          {(["coowner", "delegate"] as const).map((value, index) => {
            const on = access === value;
            return (
              <button
                key={value}
                type="button"
                onClick={() => setAccess(value)}
                className="text-13 font-medium"
                style={{
                  background: on ? "var(--text-primary)" : "transparent",
                  color: on ? "var(--background)" : "var(--text-secondary)",
                  borderInlineStart: index > 0 ? "1px solid var(--border-control)" : undefined,
                }}
                data-testid={`co-owner-access-${value}`}
              >
                {value === "coowner" ? t("coOwners.roleCoOwner") : t("coOwners.roleDelegate")}
              </button>
            );
          })}
        </div>
        <p className="text-12 mt-2" style={{ color: "var(--text-secondary)" }}>
          {access === "coowner" ? t("coOwners.accessCoOwnerHint") : t("coOwners.accessDelegateHint")}
        </p>
      </div>

      {access === "delegate" && (
        <>
          <div className="px-4 pt-5">
            <p className="text-11 font-semibold tracking-wide" style={{ color: "var(--text-secondary)" }}>
              {t("coOwners.branches")}
            </p>
            <div className="flex flex-wrap gap-2 mt-2">
              {branches.map((branch) => {
                const on = branchIds.includes(branch.id);
                return (
                  <button
                    key={branch.id}
                    type="button"
                    onClick={() => toggleBranch(branch.id)}
                    className="h-9 px-3.5 rounded-full text-12 font-medium"
                    style={{
                      background: on ? "var(--text-primary)" : "transparent",
                      color: on ? "var(--background)" : "var(--text-secondary)",
                      border: `1px solid ${on ? "transparent" : "var(--border-control)"}`,
                    }}
                    data-testid={`co-owner-branch-${branch.id}`}
                  >
                    {branch.name}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="px-4 pt-5">
            <p className="text-11 font-semibold tracking-wide" style={{ color: "var(--text-secondary)" }}>
              {t("coOwners.accessEnds")}
            </p>
            <div className="mt-1.5">
              <InlineSelect
                label={t("coOwners.accessEnds")}
                value={expiry}
                onChange={(value) => setExpiry(value as "30" | "90" | "none")}
                options={[
                  { value: "30", label: t("coOwners.expiry30") },
                  { value: "90", label: t("coOwners.expiry90") },
                  { value: "none", label: t("coOwners.expiryNone") },
                ]}
                testId="co-owner-expiry"
              />
            </div>
          </div>
        </>
      )}

      <div className="px-4 pt-5">
        <p className="text-11 font-semibold tracking-wide" style={{ color: "var(--text-secondary)" }}>
          {t("coOwners.permissionsLabel")}
        </p>
        <div className="mt-1.5">
          <ListCard className="co-owner-group">
            <ListRow
              title={t("coOwners.canAndCant")}
              description={authoritySummary}
              value={t("coOwners.modify")}
              onClick={() => setPermissionsOpen(true)}
              testId="co-owner-permissions"
            />
          </ListCard>
        </div>
      </div>

      {error && (
        <p className="px-4 pt-4 text-12" style={{ color: "var(--error)" }} role="alert">
          {error}
        </p>
      )}

      <div className="px-4 pt-6">
        <button
          type="button"
          onClick={() => void sendInvite()}
          disabled={!canSave}
          className="w-full h-12 rounded-[10px] text-15 font-medium ds-pressable disabled:opacity-40"
          style={{
            background: "transparent",
            border: "1px solid var(--border-control)",
            color: "var(--text-primary)",
          }}
          data-testid="co-owner-save"
        >
          {saving ? t("coOwners.saving") : t("coOwners.sendInvite")}
        </button>
      </div>

      <Sheet
        open={permissionsOpen}
        title={t("coOwners.canAndCant")}
        onClose={() => setPermissionsOpen(false)}
      >
        <div className="px-4 pb-6">
          <p className="text-12 pb-3" style={{ color: "var(--text-secondary)" }}>
            {t("coOwners.permissionsHint")}
          </p>
          <ListCard>
            {authorityRows.map((row) => (
              <ListRow
                key={row.code}
                title={row.label_en}
                value={t(AUTHORITY_LABEL[authorities[row.code] ?? "allowed"])}
                onClick={() => cycleAuthority(row.code)}
              />
            ))}
          </ListCard>
        </div>
      </Sheet>

      <ConfirmDialog
        open={successOpen}
        title={t("coOwners.inviteSentTitle")}
        message={t("coOwners.inviteSentBody", { name: phone, phone })}
        confirmLabel={t("coOwners.viewCoOwners")}
        cancelLabel={t("coOwners.inviteAnother")}
        onConfirm={() => {
          setSuccessOpen(false);
          navigate(
            branchFromQuery
              ? `${base}/settings/branches/${branchFromQuery}`
              : `${base}/settings/hub/people/co-owners`,
            { replace: true },
          );
        }}
        onCancel={() => {
          setSuccessOpen(false);
          setError("");
          setPhone("");
          setAccess("coowner");
          setBranchIds([]);
          setExpiry("30");
        }}
      />
    </div>
  );
}
