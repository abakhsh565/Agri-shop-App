import { useLocation, useNavigate } from "react-router-dom";
import { ArrowUpRight, History } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import EmptyState from "@/components/ui/EmptyState";
import Button from "@/components/ui/Button";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { AUDIT_ACTION_KEYS, auditCategory } from "@/lib/auditActions";
import { formatDateTime } from "@/lib/formatters";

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

function shown(value: unknown): string {
  if (value == null) return "—";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** A recorded change, with the real fields the audit row carried. */
export default function AdminActivityEventDetailPage() {
  const t = useT();
  const base = useShellBase();
  const navigate = useNavigate();
  const location = useLocation();
  const event = (location.state as { event?: AuditEvent } | null)?.event ?? null;

  if (!event) {
    return (
      <div className="flex flex-col w-full min-h-full" style={{ background: "var(--background)" }}>
        <StatusBar />
        <NavHeader title={t("audit.detailTitle")} backTo={`${base}/activity`} />
        <div className="px-4 pt-5">
          <EmptyState icon={History} title={t("audit.noDetail")} />
          <Button variant="outline" fullWidth className="mt-3" onClick={() => navigate(`${base}/activity`)}>
            {t("activity.title")}
          </Button>
        </div>
      </div>
    );
  }

  const actionLabel = t(AUDIT_ACTION_KEYS[event.action] ?? "audit.otherAction");
  const category = auditCategory(event.action);
  const categoryLabel = t(
    category === "money"
      ? "audit.filterMoney"
      : category === "stock"
        ? "audit.filterStock"
        : category === "team"
          ? "audit.filterTeam"
          : "audit.filterSettings",
  );
  const before = event.details.before;
  const after = event.details.after;
  const detailRows = Object.entries(event.details).filter(
    ([key]) => key !== "before" && key !== "after",
  );

  function recordRoute(): string | null {
    if (!event || !event.entity_id) return null;
    switch (event.entity_type) {
      case "sale": return `${base}/sales/${event.entity_id}`;
      case "purchase": return `${base}/purchases/${event.entity_id}`;
      case "invoice": return `${base}/invoices/${event.entity_id}`;
      case "customer": return `${base}/customers/${event.entity_id}`;
      case "supplier":
      case "company": return `${base}/companies/${event.entity_id}`;
      case "product": return `${base}/inventory/${event.entity_id}`;
      case "user":
      case "employee": return `${base}/employees/${event.entity_id}`;
      default: return null;
    }
  }
  const route = recordRoute();

  return (
    <div
      className="flex flex-col w-full min-h-full pb-10"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid="audit-event-detail"
    >
      <StatusBar />
      <NavHeader title={t("audit.detailTitle")} backTo={`${base}/activity`} />

      <div className="px-4 pt-2 pb-4">
        <p className="text-16 leading-relaxed">
          <span className="font-semibold">{event.actor_name ?? t("audit.unknownActor")}</span>{" "}
          {actionLabel.toLowerCase()}
        </p>
      </div>

      <div className="px-4 pb-5">
        <ListCard>
          <ListRow title={t("audit.type")} value={categoryLabel} />
          <ListRow title={t("common.when")} value={formatDateTime(event.created_at)} />
          <ListRow title={t("audit.branch")} value={event.branch_name ?? t("audit.unknownBranch")} />
        </ListCard>
      </div>

      <div className="px-4 pb-3">
        <p className="ds-section-label">{t("audit.changed")}</p>
      </div>
      <div className="px-4">
        <ListCard>
          {before !== undefined && <ListRow title={t("audit.before")} value={shown(before)} />}
          {after !== undefined && <ListRow title={t("audit.after")} value={shown(after)} />}
          {detailRows.map(([key, value]) => (
            <ListRow key={key} title={key.replace(/_/g, " ")} value={shown(value)} />
          ))}
          {before === undefined && after === undefined && detailRows.length === 0 && (
            <ListRow title={t("audit.noDetail")} />
          )}
        </ListCard>
      </div>

      {route && (
        <div className="px-4 pt-4">
          <Button variant="outline" fullWidth onClick={() => navigate(route)}>
            <span className="inline-flex items-center gap-1.5">
              <ArrowUpRight size={14} /> {t("audit.openRecord")}
            </span>
          </Button>
        </div>
      )}
    </div>
  );
}
