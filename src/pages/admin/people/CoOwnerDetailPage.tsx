import { useEffect, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { Mail, ShieldAlert } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import CoOwnerAvatar from "@/components/people/CoOwnerAvatar";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { navigateBack } from "@/lib/navContext";
import { isCurrentUserOwner } from "@/lib/tenantContext";
import { coOwnerEnabled, coOwnerErrorCode } from "@/lib/experience";
import { formatDate, formatSmartDateTime } from "@/lib/formatters";
import { useUIStore } from "@/stores/uiStore";
import { useCoOwnersStore, type CoOwnerDetail } from "@/stores/coOwnersStore";

export default function CoOwnerDetailPage() {
  const t = useT();
  const base = useShellBase();
  const navigate = useNavigate();
  const location = useLocation();
  const { grantId } = useParams<{ grantId: string }>();
  const owner = isCurrentUserOwner();
  const enabled = coOwnerEnabled();
  const { addToast } = useUIStore();
  const { get, revoke, reactivate, restore, suspend } = useCoOwnersStore();

  const [grant, setGrant] = useState<CoOwnerDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reason, setReason] = useState("");
  const [revoking, setRevoking] = useState(false);

  async function load() {
    if (!grantId) return;
    try {
      setGrant(await get(grantId));
    } catch (e) {
      setError(coOwnerErrorCode(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (owner && enabled) void load();
    else setLoading(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grantId, owner, enabled]);

  async function act(action: "revoke" | "reactivate" | "restore" | "suspend") {
    if (!grantId || busy) return;
    setBusy(true);
    setError("");
    try {
      if (action === "revoke") {
        await revoke(grantId, reason.trim() || t("coOwners.revokeDefaultReason"));
        setRevoking(false);
        setReason("");
        await load();
        addToast(t("coOwners.revokedToast"), "success");
      } else if (action === "reactivate") {
        await reactivate(grantId);
        await load();
        addToast(t("coOwners.reactivatedToast"), "success");
      } else if (action === "restore") {
        await restore(grantId);
        await load();
        addToast(t("coOwners.sent"), "success");
      } else {
        await suspend(grantId, reason);
        await load();
        addToast(t("coOwners.suspendedToast"), "success");
      }
    } catch (e) {
      setError(coOwnerErrorCode(e));
    } finally {
      setBusy(false);
    }
  }

  if (!owner) {
    return (
      <div className="flex flex-col min-h-full" style={{ background: "var(--background)" }}>
        <StatusBar />
        <NavHeader align="start" title={t("coOwners.detailTitle")} backTo={`${base}/settings/hub/people/co-owners`} />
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
        <NavHeader align="start" title={t("coOwners.title")} backTo={`${base}/settings/hub/people`} />
        <p className="px-4 pt-6 text-13" style={{ color: "var(--text-secondary)" }}>
          {t("coOwners.featureOff")}
        </p>
      </div>
    );
  }

  const displayName = grant
    ? grant.status === "invited"
      ? grant.phone
      : grant.name || grant.phone
    : "";
  const isDelegate = grant?.scope?.branches_mode === "selected";
  const role = isDelegate ? t("coOwners.roleDelegate") : t("coOwners.roleCoOwner");
  const branches = grant
    ? grant.scope?.branches_mode === "all"
      ? t("coOwners.branchModeAll")
      : grant.branches.length > 0
        ? grant.branches.map((branch) => branch.name).join(" · ")
        : t("coOwners.branchModeNone")
    : "";
  const lastActive = grant?.lastLoginAt
    ? formatSmartDateTime(grant.lastLoginAt, undefined, t)
    : t("coOwners.neverActive");
  const accessEnded = grant?.status === "suspended" || grant?.status === "revoked";

  const badge =
    grant?.status === "invited"
      ? { label: t("coOwners.pendingBadge"), bg: "var(--warning-bg)", fg: "var(--warning)" }
      : grant?.status === "suspended"
        ? { label: t("coOwners.statusSuspended"), bg: "var(--tone-sunken)", fg: "var(--text-secondary)" }
        : grant?.status === "revoked"
          ? { label: t("coOwners.archived"), bg: "var(--tone-sunken)", fg: "var(--text-secondary)" }
          : { label: role, bg: "var(--info-bg)", fg: "var(--info-fg)" };

  const actionClass = "w-full h-12 rounded-[10px] text-14 font-medium ds-pressable";
  const actionStyle = {
    background: "transparent",
    border: "1px solid var(--border-control)",
    color: "var(--text-primary)",
  } as const;

  return (
    <div
      className="flex flex-col w-full min-h-full pb-10 co-owner-access"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid="co-owner-detail"
    >
      <StatusBar />
      <NavHeader
        align="start"
        title={displayName || t("coOwners.detailTitle")}
        backTo={`${base}/settings/hub/people/co-owners`}
        onBack={() => navigateBack(location, navigate, `${base}/settings/hub/people/co-owners`)}
      />

      {loading ? (
        <p className="text-12 py-10 text-center" style={{ color: "var(--text-secondary)" }}>
          {t("common.loading")}
        </p>
      ) : !grant ? (
        <div className="px-4 pt-6">
          <p className="text-15 font-semibold">{t("coOwners.failed")}</p>
          {error && (
            <p className="text-13 mt-1" style={{ color: "var(--text-secondary)" }}>
              {error}
            </p>
          )}
        </div>
      ) : (
        <>
          <div className="px-4 pt-3 flex items-center gap-3">
            {grant.status === "invited" ? (
              <span
                className="size-9 rounded-[8px] flex items-center justify-center shrink-0"
                style={{ background: "var(--tone-sunken)", color: "var(--text-secondary)" }}
                aria-hidden="true"
              >
                <Mail size={15} />
              </span>
            ) : (
              <CoOwnerAvatar name={grant.name || grant.phone} />
            )}
            <span
              className="text-11 font-medium px-2.5 py-1 rounded-full"
              style={{ background: badge.bg, color: badge.fg }}
            >
              {badge.label}
            </span>
          </div>

          <div className="px-4 pt-4">
            <ListCard>
              <ListRow title={t("coOwners.access")} value={role} />
              <ListRow title={t("coOwners.branches")} value={branches} />
              {grant.expiresAt && (
                <ListRow
                  title={t("coOwners.accessEnds")}
                  value={formatDate(grant.expiresAt)}
                  testId="co-owner-access-ended"
                />
              )}
              {accessEnded && !grant.expiresAt && (
                <ListRow
                  title={t("coOwners.accessEnds")}
                  value={t("coOwner.accessEndedTitle")}
                  testId="co-owner-access-ended"
                />
              )}
              <ListRow title={t("coOwners.lastActive")} value={lastActive} />
            </ListCard>
          </div>

          <div className="px-4 pt-4 flex flex-col gap-2.5">
            {grant.status !== "revoked" && (
              <button
                type="button"
                className={actionClass}
                style={actionStyle}
                onClick={() => navigate(`${base}/settings/hub/people/co-owners/${grant.id}/edit`)}
                data-testid="co-owner-edit"
              >
                {t("coOwners.editAccess")}
              </button>
            )}

            {grant.status === "suspended" && (
              <button
                type="button"
                className={actionClass}
                style={actionStyle}
                disabled={busy}
                onClick={() => void act("reactivate")}
                data-testid="co-owner-reactivate"
              >
                {t("coOwners.reactivate")}
              </button>
            )}

            {grant.status === "revoked" ? (
              <button
                type="button"
                className={actionClass}
                style={actionStyle}
                disabled={busy}
                onClick={() => void act("restore")}
                data-testid="co-owner-restore"
              >
                {t("coOwners.restore")}
              </button>
            ) : (
              <button
                type="button"
                className={actionClass}
                style={actionStyle}
                disabled={busy}
                onClick={() => setRevoking(true)}
                data-testid="co-owner-revoke"
              >
                {grant.status === "invited" ? t("coOwners.cancelInvite") : t("coOwners.removeAccess")}
              </button>
            )}
          </div>

          {error && (
            <p
              className="px-4 pt-4 text-12 flex items-center gap-1.5"
              style={{ color: "var(--error)" }}
              role="alert"
            >
              <ShieldAlert size={13} />
              {error}
            </p>
          )}
        </>
      )}

      <ConfirmDialog
        open={revoking}
        title={t("coOwners.revoke")}
        message={t("coOwners.revokeConfirm")}
        confirmLabel={busy ? t("coOwners.saving") : t("coOwners.revoke")}
        destructive
        loading={busy}
        onConfirm={() => void act("revoke")}
        onCancel={() => {
          if (!busy) {
            setRevoking(false);
            setReason("");
          }
        }}
      >
        <label className="block text-11" style={{ color: "var(--text-secondary)" }}>
          {t("coOwners.revokeReason")}
          <textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={2}
            className="mt-1.5 w-full rounded-[var(--radius-input)] px-3 py-2 text-13 outline-none resize-none"
            style={{
              background: "var(--field-bg)",
              border: "1px solid var(--border-control)",
              color: "var(--text-primary)",
            }}
            data-testid="co-owner-revoke-reason"
          />
        </label>
      </ConfirmDialog>
    </div>
  );
}
