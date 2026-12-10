import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { useT, type I18nKey } from "@/lib/i18n";
import { supabase } from "@/lib/supabase";
import { useShopStore } from "@/stores/shopStore";
import { useAuthStore } from "@/stores/authStore";
import { AUDIT_ACTION_KEYS, auditCategory } from "@/lib/auditActions";
import { formatSmartDateTime } from "@/lib/formatters";
import { WebButton, WebEmpty, WebPage, WebPill, WebTable } from "@/web/ui";

interface AuditEvent {
  id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  actor_name: string | null;
  actor_role: string | null;
  branch_name: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

/**
 * The audit trail as a web log.
 *
 * The phone groups rows by day in cards; a laptop is used for reading a trail, so this is one
 * table you can scan, search and page through. The rows are the same `get_activity_feed` read the
 * phone makes, so the two cannot disagree about what happened.
 */
export default function WebActivityScreen() {
  const t = useT();
  const branchId = useShopStore((s) => s.activeBranchId);
  const switching = useShopStore((s) => s.switching);
  const owner = useAuthStore((s) => s.user?.membershipRole === "owner");

  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [more, setMore] = useState(false);
  const [query, setQuery] = useState("");

  async function load(before?: AuditEvent) {
    if (!branchId || switching) return;
    setLoading(true);
    setFailed(false);
    try {
      const { data, error } = await supabase.rpc("get_activity_feed", {
        p_branch_id: null,
        p_before: before?.created_at,
        p_before_id: before?.id,
        p_limit: 50,
      });
      if (error) {
        setFailed(true);
        return;
      }
      const rows = (data ?? []) as AuditEvent[];
      setEvents((previous) => (before ? [...previous, ...rows.filter((row) => !previous.some((p) => p.id === row.id))] : rows));
      setMore(rows.length === 50);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId, switching, owner]);

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return events;
    return events.filter((event) => {
      const label = actionLabel(event.action, t);
      return (
        (event.actor_name ?? "").toLowerCase().includes(term) ||
        event.entity_type.toLowerCase().includes(term) ||
        event.action.toLowerCase().includes(term) ||
        label.toLowerCase().includes(term)
      );
    });
  }, [events, query, t]);

  return (
    <WebPage
      title={t("workspace.item.activity")}
      subtitle={t("workspace.activity.subtitle", { count: String(visible.length) })}
      actions={
        <label className="relative w-72">
          <Search size={14} className="pointer-events-none absolute inset-y-0 start-3 my-auto text-muted-foreground" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("workspace.activity.search")}
            aria-label={t("workspace.activity.search")}
            className="h-9 w-full rounded-lg border border-border bg-card ps-9 pe-3 text-12 outline-none focus:border-[var(--brand)]"
          />
        </label>
      }
    >
      {failed && (
        <p className="rounded-2xl bg-[var(--error-soft)] px-3 py-2 text-12 text-[var(--error)]">
          {t("workspace.activity.failed")}
        </p>
      )}

      <WebTable
        head={[
          t("workspace.activity.when"),
          t("workspace.activity.who"),
          t("workspace.activity.action"),
          t("workspace.activity.entity"),
          t("workspace.activity.branch"),
          t("workspace.activity.category"),
        ]}
      >
        {visible.length === 0 && (
          <tr>
            <td colSpan={6}>
              <WebEmpty>{loading ? t("common.loading") : t("workspace.activity.emptyLog")}</WebEmpty>
            </td>
          </tr>
        )}
        {visible.map((event) => (
          <tr key={event.id} className="border-b border-border last:border-b-0 hover:bg-muted">
            <td className="whitespace-nowrap px-4 py-2.5 text-11 tabular-nums text-muted-foreground">
              {formatSmartDateTime(event.created_at)}
            </td>
            <td className="px-4 py-2.5 text-12">
              <span className="block truncate">{event.actor_name ?? "—"}</span>
              <span className="block truncate text-10 text-muted-foreground">
                {event.actor_role ?? ""}
              </span>
            </td>
            <td className="px-4 py-2.5 text-12">{actionLabel(event.action, t)}</td>
            <td className="px-4 py-2.5 text-11 text-muted-foreground">{event.entity_type}</td>
            <td className="px-4 py-2.5 text-11 text-muted-foreground">{event.branch_name ?? "—"}</td>
            <td className="px-4 py-2.5">
              <WebPill tone="muted">{auditCategory(event.action)}</WebPill>
            </td>
          </tr>
        ))}
      </WebTable>

      {more && (
        <div className="flex justify-center">
          <WebButton onClick={() => void load(events[events.length - 1])} disabled={loading}>
            {loading ? t("common.loading") : t("workspace.activity.loadMore")}
          </WebButton>
        </div>
      )}
    </WebPage>
  );
}

/** The dictionary's name for an action, or the recorded action when it has none. */
function actionLabel(action: string, t: (key: I18nKey) => string): string {
  const key = (AUDIT_ACTION_KEYS as Record<string, I18nKey>)[action];
  return key ? t(key) : action;
}
