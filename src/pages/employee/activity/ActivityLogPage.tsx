import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ChevronRight, History } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import Button from "@/components/ui/Button";
import EmptyState from "@/components/ui/EmptyState";
import { SkeletonList } from "@/components/ui/Skeleton";
import { useT } from "@/lib/i18n";
import { useReturnTo } from "@/lib/useReturnTo";
import { useShellBase } from "@/lib/useShellBase";
import { AUDIT_ACTION_KEYS, auditCategory, type AuditCategory } from "@/lib/auditActions";
import { supabase } from "@/lib/supabase";
import { useShopStore } from "@/stores/shopStore";
import { useAuthStore } from "@/stores/authStore";
import { captureDataContext, isDataContextCurrent } from "@/lib/localCache";
import { pkDateFromISO, pkToday, pkYesterday } from "@/lib/pkDate";

interface AuditEvent {
  id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  actor_id: string;
  actor_name: string | null;
  actor_role: string | null;
  branch_id: string;
  branch_name: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

type Filter = "all" | AuditCategory;

function timeOnly(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-PK", { hour: "numeric", minute: "2-digit" });
}

function initials(name: string | null): string {
  if (!name) return "?";
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

/**
 * The business's activity and audit trail.
 *
 * One stream, one filter and one detail screen. A row names the person, what they did and when;
 * tapping it opens the recorded change with its real fields. Nothing is generated on the client:
 * the feed is `get_activity_feed`, and the categories only group the rows it returns.
 */
export default function ActivityLogPage() {
  const t = useT();
  const navigate = useNavigate();
  const base = useShellBase();
  const [params] = useSearchParams();
  const transactionsOnly = params.get("view") === "transactions";
  const returnTo = useReturnTo();
  const branchId = useShopStore((s) => s.activeBranchId);
  const branches = useShopStore((s) => s.branches);
  const switching = useShopStore((s) => s.switching);
  const userId = useAuthStore((s) => s.user?.id);
  const owner = useAuthStore((s) => s.user?.membershipRole === "owner");
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [branchFilter, setBranchFilter] = useState<string | "all">("all");
  const [filter, setFilter] = useState<Filter>("all");
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [more, setMore] = useState(false);
  const [retry, setRetry] = useState(0);
  const ready = !loading || events.length > 0;
  const busy = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setEvents([]);
    setMore(false);
    setFailed(false);
    if (!branchId || switching) return;
    const context = captureDataContext();
    setLoading(true);
    const selectedBranch = owner && branchFilter !== "all" ? branchFilter : null;
    Promise.resolve(
      supabase.rpc("get_activity_feed", {
        p_branch_id: selectedBranch,
        p_limit: 50,
      }),
    )
      .then(({ data, error }) => {
        if (cancelled || !isDataContextCurrent(context)) return;
        if (error) {
          setFailed(true);
          return;
        }
        const rows = (data ?? []) as AuditEvent[];
        setEvents(rows);
        setMore(rows.length === 50);
      })
      .catch(() => {
        if (!cancelled && isDataContextCurrent(context)) setFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [branchId, switching, userId, retry, owner, branchFilter]);

  async function loadMore() {
    if (busy.current || loading || !events.length) return;
    busy.current = true;
    setLoading(true);
    setFailed(false);
    const context = captureDataContext();
    const last = events[events.length - 1];
    try {
      const selectedBranch = owner && branchFilter !== "all" ? branchFilter : null;
      const { data, error } = await supabase.rpc("get_activity_feed", {
        p_branch_id: selectedBranch,
        p_before: last.created_at,
        p_before_id: last.id,
        p_limit: 50,
      });
      if (!isDataContextCurrent(context)) return;
      if (error) {
        setFailed(true);
        return;
      }
      const rows = (data ?? []) as AuditEvent[];
      setEvents((previous) => [
        ...previous,
        ...rows.filter((row) => !previous.some((item) => item.id === row.id)),
      ]);
      setMore(rows.length === 50);
    } catch {
      if (isDataContextCurrent(context)) setFailed(true);
    } finally {
      busy.current = false;
      if (isDataContextCurrent(context)) setLoading(false);
    }
  }

  const visibleEvents = useMemo(() => {
    const baseRows = transactionsOnly
      ? events.filter((event) =>
          /sale|payment|return|refund|void|purchase|finance|expense|income|drawing|salary/i.test(
            event.action,
          ),
        )
      : events;
    return filter === "all"
      ? baseRows
      : baseRows.filter((event) => auditCategory(event.action) === filter);
  }, [events, filter, transactionsOnly]);

  const groups = useMemo(() => {
    const today = pkToday();
    const yesterday = pkYesterday();
    const byDay = new Map<string, AuditEvent[]>();
    for (const event of visibleEvents) {
      const day = pkDateFromISO(event.created_at);
      const rows = byDay.get(day) ?? [];
      rows.push(event);
      byDay.set(day, rows);
    }
    return [...byDay.entries()].map(([day, rows]) => ({
      key: day,
      label:
        day === today
          ? t("audit.today")
          : day === yesterday
            ? t("audit.yesterday")
            : new Date(`${day}T00:00:00`).toLocaleDateString("en-PK", {
                day: "numeric",
                month: "short",
                year: "numeric",
              }),
      rows,
    }));
  }, [visibleEvents, t]);

  const filters: { key: Filter; label: string }[] = [
    { key: "all", label: t("activity.all") },
    { key: "money", label: t("audit.filterMoney") },
    { key: "stock", label: t("audit.filterStock") },
    { key: "team", label: t("audit.filterTeam") },
    { key: "settings", label: t("audit.filterSettings") },
  ];

  return (
    <div
      className="flex flex-col w-full min-h-full"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
    >
      <StatusBar />
      <NavHeader
        title={transactionsOnly ? t("activity.transactionHistory") : t("more.row.activity")}
        backTo={returnTo}
      />

      <div className="px-4 pt-1 pb-3">
        <div className="flex gap-1.5 overflow-x-auto pb-1" data-testid="activity-category-filter">
          {filters.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setFilter(item.key)}
              className="h-9 px-3.5 rounded-full text-12 font-medium shrink-0"
              style={{
                background: filter === item.key ? "var(--text-primary)" : "var(--tone-sunken)",
                color: filter === item.key ? "var(--background)" : "var(--text-secondary)",
                border: "1px solid transparent",
              }}
              data-testid={`activity-category-${item.key}`}
            >
              {item.label}
            </button>
          ))}
        </div>
        {owner && (
          <div className="flex gap-1.5 mt-2 overflow-x-auto" data-testid="activity-branch-filter">
            <button
              type="button"
              onClick={() => setBranchFilter("all")}
              className="h-9 px-3.5 rounded-full text-12 font-medium shrink-0"
              style={{
                background: branchFilter === "all" ? "var(--text-primary)" : "transparent",
                color: branchFilter === "all" ? "var(--background)" : "var(--text-secondary)",
                border: `1px solid ${branchFilter === "all" ? "transparent" : "var(--divider-strong, var(--divider))"}`,
              }}
            >
              {t("audit.allBranches")}
            </button>
            {branches.map((branch) => (
              <button
                key={branch.id}
                type="button"
                onClick={() => setBranchFilter(branch.id)}
                className="h-9 px-3.5 rounded-full text-12 font-medium shrink-0"
                style={{
                  background: branchFilter === branch.id ? "var(--text-primary)" : "transparent",
                  color: branchFilter === branch.id ? "var(--background)" : "var(--text-secondary)",
                  border: `1px solid ${branchFilter === branch.id ? "transparent" : "var(--divider-strong, var(--divider))"}`,
                }}
                data-testid={`activity-filter-${branch.id}`}
              >
                {branch.name}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="px-4 pb-10">
        {!ready && <SkeletonList rows={5} />}

        {failed && (
          <div className="mb-3" role="alert">
            <p className="text-12" style={{ color: "var(--text-secondary)" }}>
              {t("audit.loadFailed")}
            </p>
            <Button variant="outline" className="mt-2" onClick={() => setRetry((value) => value + 1)}>
              {t("common.tryAgain")}
            </Button>
          </div>
        )}

        {!loading && !failed && visibleEvents.length === 0 && (
          <EmptyState
            icon={History}
            title={transactionsOnly ? t("activity.noTransactions") : t("admin.noActivityYet")}
          />
        )}

        {groups.map((group) => (
          <div key={group.key} className="pb-4">
            <p className="ds-section-label mb-2">{group.label}</p>
            <ListCard>
              {group.rows.map((event) => {
                const actionLabel = t(AUDIT_ACTION_KEYS[event.action] ?? "audit.otherAction");
                return (
                  <ListRow
                    key={event.id}
                    tile={
                      <span
                        className="size-9 rounded-full flex items-center justify-center text-11 font-bold shrink-0"
                        style={{ background: "var(--tone-sunken)", color: "var(--text-secondary)" }}
                        aria-hidden
                      >
                        {initials(event.actor_name)}
                      </span>
                    }
                    title={event.actor_name ?? t("audit.unknownActor")}
                    description={`${actionLabel} · ${timeOnly(event.created_at)}`}
                    trailing={<ChevronRight size={15} style={{ color: "var(--text-secondary)" }} />}
                    onClick={() =>
                      navigate(`${base}/activity/event/${event.id}`, { state: { event } })
                    }
                    testId={`audit-event-${event.id}`}
                  />
                );
              })}
            </ListCard>
          </div>
        ))}

        {more && (
          <Button fullWidth loading={loading} onClick={() => void loadMore()}>
            {t("audit.loadMore")}
          </Button>
        )}
      </div>
    </div>
  );
}
