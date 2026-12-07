import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronRight, Mail } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import CoOwnerAvatar from "@/components/people/CoOwnerAvatar";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { isCurrentUserOwner } from "@/lib/tenantContext";
import { coOwnerEnabled } from "@/lib/experience";

import { useAuthStore } from "@/stores/authStore";
import { useCoOwnersStore, type CoOwnerSummary } from "@/stores/coOwnersStore";

function sentWhen(iso: string, t: ReturnType<typeof useT>): string {
  const days = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000));
  if (days === 0) return t("coOwners.sentToday");
  if (days === 1) return t("coOwners.sentYesterday");
  return t("coOwners.sentDaysAgo", { count: String(days) });
}

export default function CoOwnersPage() {
  const t = useT();
  const base = useShellBase();
  const navigate = useNavigate();
  const owner = isCurrentUserOwner();
  const enabled = coOwnerEnabled();
  const currentUser = useAuthStore((s) => s.user);
  const { grants, loading, ready, load } = useCoOwnersStore();
  const [showArchived, setShowArchived] = useState(false);

  useEffect(() => {
    if (owner && enabled) void load();
  }, [owner, enabled, load]);

  if (!owner) {
    return (
      <div className="flex flex-col min-h-full" style={{ background: "var(--background)" }}>
        <StatusBar />
        <NavHeader align="start" title={t("coOwners.title")} backTo={`${base}/settings/hub/people`} />
        <div className="px-4 pt-6" data-testid="co-owners-not-owner">
          <p className="text-16 font-bold">{t("coOwners.notOwner")}</p>
          <p className="text-13 mt-1" style={{ color: "var(--text-secondary)" }}>
            {t("coOwners.notOwnerBody")}
          </p>
        </div>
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

  const liveGrants = grants.filter((g) => g.status !== "revoked");
  const people = liveGrants.filter((g) => g.status !== "invited");
  const pending = liveGrants.filter((g) => g.status === "invited");
  const archived = grants.filter(
    (g) => g.status === "revoked" && g.revocationReason !== "ownership_transferred",
  );

  /** A co-owner spans the business; a delegate is limited to the branches chosen for them. */
  function roleOf(grant: CoOwnerSummary): string {
    return grant.scope?.branches_mode === "selected"
      ? t("coOwners.roleDelegate")
      : t("coOwners.roleCoOwner");
  }

  function branchLine(grant: CoOwnerSummary): string {
    if (grant.scope?.branches_mode === "all") return t("coOwners.branchModeAll");
    if (grant.branches.length > 0) return grant.branches.map((branch) => branch.name).join(" · ");
    return t("coOwners.branchModeNone");
  }

  function accessRow(grant: CoOwnerSummary) {
    return (
      <ListRow
        key={grant.id}
        tile={<CoOwnerAvatar name={grant.name || grant.phone} />}
        title={grant.name || grant.phone}
        badge={
          grant.userId === currentUser?.id ? (
            <span
              className="text-9 font-semibold px-2 py-0.5 rounded-full"
              style={{ background: "var(--tone-sunken)", color: "var(--text-secondary)" }}
            >
              {t("coOwners.you")}
            </span>
          ) : undefined
        }
        description={`${roleOf(grant)} · ${branchLine(grant)}`}
        trailing={<ChevronRight size={16} style={{ color: "var(--text-secondary)" }} />}
        onClick={() => navigate(`${base}/settings/hub/people/co-owners/${grant.id}`)}
        testId={`co-owner-${grant.id}`}
      />
    );
  }

  function pendingRow(grant: CoOwnerSummary) {
    return (
      <ListRow
        key={grant.id}
        tile={
          <span
            className="size-9 rounded-[8px] flex items-center justify-center shrink-0"
            style={{ background: "var(--tone-sunken)", color: "var(--text-secondary)" }}
            aria-hidden="true"
          >
            <Mail size={15} />
          </span>
        }
        title={grant.phone}
        description={`${roleOf(grant)} · ${sentWhen(grant.invitedAt, t)}`}
        trailing={
          <span className="flex items-center gap-2 shrink-0">
            <span
              className="text-10 font-semibold px-2 py-1 rounded-full"
              style={{ background: "var(--warning-bg)", color: "var(--warning)" }}
            >
              {t("coOwners.pendingBadge")}
            </span>
            <ChevronRight size={16} style={{ color: "var(--text-secondary)" }} />
          </span>
        }
        onClick={() => navigate(`${base}/settings/hub/people/co-owners/${grant.id}`)}
        testId={`co-owner-${grant.id}`}
      />
    );
  }

  function archivedRow(grant: CoOwnerSummary) {
    return (
      <ListRow
        key={grant.id}
        tile={<CoOwnerAvatar name={grant.name || grant.phone} />}
        title={grant.name || grant.phone}
        description={`${roleOf(grant)} · ${t("coOwners.archived")}`}
        trailing={<ChevronRight size={16} style={{ color: "var(--text-secondary)" }} />}
        onClick={() => navigate(`${base}/settings/hub/people/co-owners/${grant.id}`)}
        testId={`co-owner-${grant.id}`}
      />
    );
  }

  return (
    <div
      className="flex flex-col w-full min-h-full pb-10 co-owner-group"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid="co-owners-page"
    >
      <StatusBar />
      <NavHeader align="start" title={t("coOwners.title")} backTo={`${base}/settings/hub/people`} />

      <div className="px-4">
        <button
          type="button"
          onClick={() => navigate(`${base}/settings/hub/people/co-owners/new`)}
          className="w-full h-12 rounded-[10px] flex items-center justify-center text-15 font-medium ds-pressable"
          style={{
            background: "transparent",
            border: "1px solid var(--border-control)",
            color: "var(--text-primary)",
          }}
          data-testid="co-owners-add"
        >
          {t("coOwners.inviteCta")}
        </button>
      </div>

      {loading && !ready && (
        <p className="text-12 py-8 text-center" style={{ color: "var(--text-secondary)" }}>
          {t("common.loading")}
        </p>
      )}

      {ready && liveGrants.length === 0 && (
        <div className="px-4 pt-5" data-testid="co-owners-empty">
          <div
            className="rounded-[12px] p-5"
            style={{ background: "var(--background)", boxShadow: "inset 0 0 0 1px var(--divider)" }}
          >
            <p className="text-15 font-semibold">{t("coOwners.empty")}</p>
            <p className="text-12 mt-1" style={{ color: "var(--text-secondary)" }}>
              {t("coOwners.emptyHint")}
            </p>
          </div>
        </div>
      )}

      <div className="px-4 pt-5">
        <p className="ds-section-label mb-2">{t("coOwners.peopleWithAccess")}</p>
        <ListCard>
          <ListRow
            tile={<CoOwnerAvatar name={currentUser?.name || t("coOwners.roleOwner")} />}
            title={currentUser?.name || t("coOwners.roleOwner")}
            badge={
              <span
                className="text-9 font-semibold px-2 py-0.5 rounded-full"
                style={{ background: "var(--tone-sunken)", color: "var(--text-secondary)" }}
              >
                {t("coOwners.you")}
              </span>
            }
            description={`${t("coOwners.roleOwner")} · ${t("coOwners.branchModeAll")}`}
            trailing={<ChevronRight size={16} style={{ color: "var(--text-secondary)" }} />}
            onClick={() => navigate(`${base}/settings/profile`)}
            testId="co-owner-owner-row"
          />
          {people.map(accessRow)}
        </ListCard>
      </div>

      {pending.length > 0 && (
        <div className="px-4 pt-5">
          <p className="ds-section-label mb-2">{t("coOwners.pendingInvites")}</p>
          <ListCard>{pending.map(pendingRow)}</ListCard>
        </div>
      )}

      {archived.length > 0 && (
        <div className="px-4 pt-5">
          <button
            type="button"
            onClick={() => setShowArchived((value) => !value)}
            className="h-8 text-12 font-medium ds-pressable"
            style={{ color: "var(--text-secondary)" }}
            data-testid="co-owners-archived-toggle"
          >
            {t("coOwners.archived")} · {archived.length}
          </button>
          {showArchived && <ListCard>{archived.map(archivedRow)}</ListCard>}
        </div>
      )}
    </div>
  );
}
