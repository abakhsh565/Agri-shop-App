import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import {
  Banknote,
  ChevronRight,
  History,
  Package,
  Receipt,
  ShieldLock,
  type LucideIcon,
} from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import Button from "@/components/ui/Button";
import EmptyState from "@/components/ui/EmptyState";
import { SkeletonList } from "@/components/ui/Skeleton";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { useEmployeesStore } from "@/stores/employeesStore";
import { useShopStore } from "@/stores/shopStore";
import { supabase } from "@/lib/supabase";
import { formatCurrencyExact, formatDate, formatSmartDateTime, formatTime } from "@/lib/formatters";
import { businessActionLabelKey } from "@/lib/auditActions";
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

type ActivityFilter = "all" | "sales" | "money" | "stock" | "access";

const PAGE = 50;

const FILTER_KEYS: Array<{ key: ActivityFilter; label: string }> = [
  { key: "all", label: "empActivity.all" },
  { key: "sales", label: "activity.sales" },
  { key: "money", label: "audit.filterMoney" },
  { key: "stock", label: "audit.filterStock" },
  { key: "access", label: "empActivity.access" },
];

function categoryOf(event: AuditEvent): Exclude<ActivityFilter, "all"> {
  const action = event.action.toLowerCase();
  const entity = event.entity_type.toLowerCase();
  if (/sale|return/.test(action) || /sale|return/.test(entity)) return "sales";
  if (/payment|purchase|credit|expense|money/.test(action) || /payment|purchase/.test(entity)) return "money";
  if (/stock|product|inventory|adjust/.test(action) || /product|stock/.test(entity)) return "stock";
  return "access";
}

const CATEGORY_ICON: Record<Exclude<ActivityFilter, "all">, LucideIcon> = {
  sales: Receipt,
  money: Banknote,
  stock: Package,
  access: ShieldLock,
};

function textValue(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(textValue).filter(Boolean).join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  return "";
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function eventItem(event: AuditEvent): string {
  const details = event.details ?? {};
  const after = asRecord(details.after);
  const before = asRecord(details.before);
  const preferred = [
    "saleNumber", "sale_number", "invoiceNumber", "invoice_number",
    "productName", "product_name", "customerName", "customer_name",
    "roleName", "role_name", "name",
  ];
  for (const source of [details, after, before]) {
    for (const key of preferred) {
      const value = textValue(source[key]);
      if (value) return value;
    }
  }
  const entity = event.entity_type ? event.entity_type.replace(/_/g, " ") : "";
  const title = entity ? entity.charAt(0).toUpperCase() + entity.slice(1) : "";
  const id = event.entity_id ? event.entity_id.slice(0, 8) : "";
  return [title, id ? `#${id}` : ""].filter(Boolean).join(" ");
}

function eventDetail(event: AuditEvent, t: (key: string, vars?: Record<string, string | number>) => string): string {
  const details = event.details ?? {};
  const after = asRecord(details.after);
  if (categoryOf(event) === "sales") {
    const total = Number(after.totalAmount ?? details.amount ?? 0);
    const due = Number(after.amountDue ?? 0);
    if (total > 0) {
      return [
        formatCurrencyExact(total),
        due > 0 ? t("sales.credit") : t("sales.paid"),
      ].join(" · ");
    }
  }
  const preferred = ["amount", "quantity", "reason", "note", "roleName", "role_name", "status"];
  const parts = preferred
    .map((key) => textValue(after[key] ?? details[key]))
    .filter(Boolean);
  return parts.join(" · ");
}

/**
 * One employee's business history, drawn as the reference's Activity screen.
 *
 * The filter is a view over the same branch-scoped audit read; it never changes what the person
 * is allowed to see. A row opens a detail view in-place (`?event=`), so Back returns to the
 * filtered list rather than to the whole app.
 */
export default function AdminEmployeeActivityDetailPage() {
  const t = useT();
  const base = useShellBase();
  const { employeeId } = useParams<{ employeeId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get("event");
  const employees = useEmployeesStore((s) => s.employees);
  const employeesReady = useEmployeesStore((s) => s.ready);
  const loadEmployees = useEmployeesStore((s) => s.load);
  const branchId = useShopStore((s) => s.activeBranchId);
  const employee = employees.find((row) => row.id === employeeId) ?? null;

  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [cursor, setCursor] = useState<AuditEvent | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [moreLoading, setMoreLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const busy = useRef(false);

  useEffect(() => {
    if (!employeesReady) void loadEmployees();
  }, [employeesReady, loadEmployees]);

  useEffect(() => {
    if (!branchId || !employeeId) {
      setEvents([]);
      setInitialLoading(false);
      return;
    }
    let cancelled = false;
    setEvents([]);
    setCursor(null);
    setHasMore(false);
    setFailed(false);
    setInitialLoading(true);
    void supabase
      .rpc("get_branch_activity", { p_limit: PAGE })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          setFailed(true);
          setInitialLoading(false);
          return;
        }
        const rows = (data ?? []) as AuditEvent[];
        setEvents(rows.filter(
          (row) => row.actor_id === employeeId && businessActionLabelKey(row.action) !== null,
        ));
        setCursor(rows.length > 0 ? rows[rows.length - 1] : null);
        setHasMore(rows.length === PAGE);
        setInitialLoading(false);
      });
    return () => { cancelled = true; };
  }, [branchId, employeeId, retry]);

  async function loadMore() {
    if (!cursor || busy.current) return;
    busy.current = true;
    setMoreLoading(true);
    setFailed(false);
    const { data, error } = await supabase.rpc("get_branch_activity", {
      p_before: cursor.created_at,
      p_before_id: cursor.id,
      p_limit: PAGE,
    });
    if (error) {
      setFailed(true);
      setMoreLoading(false);
      busy.current = false;
      return;
    }
    const rows = (data ?? []) as AuditEvent[];
    const mine = rows.filter(
      (row) => row.actor_id === employeeId && businessActionLabelKey(row.action) !== null,
    );
    setEvents((previous) => {
      const seen = new Set(previous.map((event) => event.id));
      return [...previous, ...mine.filter((event) => !seen.has(event.id))];
    });
    setCursor(rows.length > 0 ? rows[rows.length - 1] : cursor);
    setHasMore(rows.length === PAGE);
    setMoreLoading(false);
    busy.current = false;
  }

  const visible = useMemo(
    () => events.filter((event) => filter === "all" || categoryOf(event) === filter),
    [events, filter],
  );
  const groups = useMemo(() => {
    const byDate = new Map<string, AuditEvent[]>();
    for (const event of visible) {
      const day = pkDateFromISO(event.created_at);
      const list = byDate.get(day) ?? [];
      list.push(event);
      byDate.set(day, list);
    }
    return [...byDate.entries()].map(([day, rows]) => ({
      day,
      label: day === pkToday()
        ? t("audit.today")
        : day === pkYesterday()
          ? t("audit.yesterday")
          : formatDate(`${day}T00:00:00Z`),
      rows,
    }));
  }, [visible, t]);
  const selected = selectedId ? events.find((event) => event.id === selectedId) ?? null : null;

  if (!employee) {
    return (
      <div className="flex flex-col min-h-full" style={{ background: "var(--background)", color: "var(--text-primary)" }}>
        <StatusBar />
        <NavHeader title={t("empActivity.title")} backTo={`${base}/employees`} />
        {employeesReady ? (
          <p className="text-13 text-center py-16" style={{ color: "var(--text-secondary)" }}>{t("empDetail.notFound")}</p>
        ) : (
          <SkeletonList rows={4} />
        )}
      </div>
    );
  }

  if (selected) {
    return (
      <div
        className="flex flex-col w-full min-h-full"
        style={{ background: "var(--background)", color: "var(--text-primary)" }}
        data-testid="employee-activity-detail"
      >
        <StatusBar />
        <NavHeader
          title={t("empActivity.detailTitle")}
          backTo={`${base}/employees/${employee.id}`}
          onBack={() => {
            const next = new URLSearchParams(searchParams);
            next.delete("event");
            setSearchParams(next, { replace: true });
          }}
        />
        <div className="px-4 pt-1">
          <p className="text-16 leading-relaxed">
            <span className="font-semibold">{employee.name}</span>
            {` · ${t(businessActionLabelKey(selected.action) ?? "audit.otherAction")}`}
          </p>
          <div className="mt-3.5">
            <ListCard separated={false}>
              <DetailRow first label={t("audit.type")} value={t(`empActivity.${categoryOf(selected)}`)} />
              <DetailRow label={t("empActivity.when")} value={formatSmartDateTime(selected.created_at, new Date(), t)} />
              <DetailRow label={t("audit.branch")} value={selected.branch_name ?? t("audit.unknownBranch")} />
              <DetailRow label={t("empActivity.item")} value={eventItem(selected) || "—"} />
              <DetailRow label={t("empActivity.detail")} value={eventDetail(selected, t) || "—"} />
            </ListCard>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="flex flex-col w-full min-h-full"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid="employee-activity-page"
    >
      <StatusBar />
      <NavHeader title={t("empActivity.title")} backTo={`${base}/employees/${employee.id}`} />

      <div className="px-4 pt-1" style={{ paddingBottom: "calc(28px + var(--safe-bottom))" }}>
        <div className="flex gap-2 overflow-x-auto pb-3.5 -mx-4 px-4">
          {FILTER_KEYS.map((item) => {
            const active = filter === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setFilter(item.key)}
                className="shrink-0 min-h-9 px-3 rounded-[var(--radius-field)] text-13 whitespace-nowrap active:opacity-70"
                style={{
                  background: active ? "var(--text-primary)" : "var(--tone-card)",
                  color: active ? "var(--background)" : "var(--text-primary)",
                  border: active ? "1px solid var(--text-primary)" : "1px solid var(--border-control)",
                }}
              >
                {t(item.label)}
              </button>
            );
          })}
        </div>

        {initialLoading && <SkeletonList rows={5} />}

        {!initialLoading && failed && (
          <div className="rounded-[var(--radius-card)] p-4" style={{ background: "var(--tone-card)" }} role="alert">
            <p className="text-12" style={{ color: "var(--text-secondary)" }}>{t("audit.loadFailed")}</p>
            <Button variant="outline" size="sm" className="mt-2.5" onClick={() => setRetry((value) => value + 1)}>
              {t("common.tryAgain")}
            </Button>
          </div>
        )}

        {!initialLoading && !failed && visible.length === 0 && (
          <EmptyState
            icon={History}
            title={filter === "all"
              ? t("people.noBusinessActivity")
              : t("empActivity.noMatch", { filter: t(FILTER_KEYS.find((item) => item.key === filter)?.label ?? "empActivity.all") })}
          />
        )}

        {!failed && groups.map((group) => (
          <div key={group.day} className="mb-3.5">
            <p className="ds-section px-1 mb-2">{group.label}</p>
            <ListCard>
              {group.rows.map((event) => {
                const category = categoryOf(event);
                const Icon = CATEGORY_ICON[category];
                const labelKey = businessActionLabelKey(event.action);
                return (
                  <button
                    key={event.id}
                    type="button"
                    onClick={() => {
                      const next = new URLSearchParams(searchParams);
                      next.set("event", event.id);
                      setSearchParams(next);
                    }}
                    className="ds-row w-full text-start"
                    style={{ background: "transparent" }}
                    data-testid={`employee-activity-event-${event.id}`}
                  >
                    <span
                      className="size-8 rounded-[var(--radius-tile)] grid place-items-center shrink-0"
                      style={{ background: "var(--tone-sunken)", color: "var(--text-secondary)" }}
                    >
                      <Icon size={16} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-14 font-semibold truncate">
                        {labelKey ? t(labelKey) : t("audit.otherAction")}
                      </span>
                      <span className="block text-12 mt-0.5 truncate" style={{ color: "var(--text-secondary)" }}>
                        {[eventItem(event), event.branch_name, formatTime(event.created_at)].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <ChevronRight size={15} className="shrink-0" style={{ color: "var(--text-secondary)" }} />
                  </button>
                );
              })}
            </ListCard>
          </div>
        ))}

        {hasMore && !initialLoading && (
          <Button variant="outline" fullWidth disabled={moreLoading} onClick={() => void loadMore()}>
            {moreLoading ? t("common.loading") : t("people.loadMore")}
          </Button>
        )}
      </div>
    </div>
  );
}

function DetailRow({ label, value, first = false }: { label: string; value: string; first?: boolean }) {
  return (
    <div
      className="flex min-h-11 items-center gap-3 px-4"
      style={{ borderTop: first ? "none" : "1px solid var(--divider)" }}
    >
      <span className="flex-1 min-w-0 text-13 truncate" style={{ color: "var(--text-secondary)" }}>{label}</span>
      <span className="text-14 text-end min-w-0 max-w-[58%]" style={{ wordBreak: "break-word" }}>{value}</span>
    </div>
  );
}
