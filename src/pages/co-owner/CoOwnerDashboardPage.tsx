import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { useNavigate, useOutletContext } from "react-router-dom";
import { ArrowRight, Layers, Package, Receipt, TrendingUp, TriangleAlert, Users } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useT } from "@/lib/i18n";
import { coOwnerErrorCode } from "@/lib/experience";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import type { CoOwnerAccess } from "@/components/layout/CoOwnerLayout";

type Range = "today" | "week" | "month" | "all";

interface Dashboard {
  business?: string;
  branches?: Array<{ id: string; name: string; sales: number; count: number }>;
  widgets?: string[];
  kpis?: { sales: number; paid: number; due: number; profit: number; count: number };
  series?: Array<{ day: string; total: number }>;
  outstanding?: number;
  inventory?: { products: number; lowStock: number };
  team?: number;
  alerts?: Array<{ kind: string; name: string; amount: number }>;
  recentSales?: Array<{ id: string; sale_number: string; customer: string; total: number; status: string; created_at: string }>;
  empty?: string;
  allBranches?: boolean;
}

function money(value: number | undefined): string {
  if (value === undefined || value === null || Number.isNaN(Number(value))) return "—";
  return `Rs. ${new Intl.NumberFormat("en-PK", { maximumFractionDigits: 0 }).format(Number(value))}`;
}

function Tile({ children }: { children: ReactNode }) {
  return (
    <div
      className="rounded-[var(--radius-tile)] px-3.5 py-3"
      style={{ background: "var(--surface-2)" }}
    >
      {children}
    </div>
  );
}

function SectionHeading({ icon: Icon, label, action }: { icon: typeof TrendingUp; label: string; action?: ReactNode }) {
  return (
    <div className="flex items-center gap-2 px-1 mb-1.5">
      <Icon size={13} style={{ color: "var(--text-tertiary)" }} className="shrink-0" />
      <p className="ds-section-label flex-1 min-w-0" style={{ color: "var(--text-secondary)" }}>{label}</p>
      {action}
    </div>
  );
}

export default function CoOwnerDashboardPage() {
  const t = useT();
  const navigate = useNavigate();
  const { access } = useOutletContext<{ access: CoOwnerAccess }>();
  const [data, setData] = useState<Dashboard | null>(null);
  const [range, setRange] = useState<Range>("month");
  const [branchFilter, setBranchFilter] = useState<string | "all">("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    (async () => {
      const { data: result, error: rpcError } = await supabase.rpc("get_co_owner_dashboard", {
        p_branch_id: branchFilter === "all" ? null : branchFilter,
        p_range: range,
      });
      if (!alive) return;
      if (rpcError) {
        setError(coOwnerErrorCode(rpcError));
        setData(null);
      } else {
        setData((result ?? {}) as Dashboard);
      }
      setLoading(false);
    })();
    return () => { alive = false; };
  }, [range, branchFilter]);

  const maxSeries = useMemo(() => {
    const values = data?.series?.map((p) => Number(p.total)) ?? [];
    return Math.max(1, ...values);
  }, [data]);

  const ranges: Array<{ key: Range; label: string }> = [
    { key: "today", label: t("coOwner.today") },
    { key: "week", label: t("coOwner.week") },
    { key: "month", label: t("coOwner.month") },
    { key: "all", label: t("coOwner.all") },
  ];

  const pill = (active: boolean): CSSProperties => ({
    background: active ? "var(--text-primary)" : "var(--surface-2)",
    color: active ? "var(--background)" : "var(--text-secondary)",
  });

  return (
    <div className="px-4 pt-3 pb-6" data-testid="co-owner-dashboard">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-18 font-bold truncate" style={{ color: "var(--text-primary)" }}>{t("nav.dashboard")}</h1>
          <p className="text-11 mt-0.5 truncate" style={{ color: "var(--text-secondary)" }}>
            {access.businessName} · {t("coOwner.context")}
          </p>
        </div>
        <span className="size-9 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--surface-2)" }}>
          <TrendingUp size={16} style={{ color: "var(--brand-dark)" }} />
        </span>
      </div>

      <div className="flex gap-2 mt-4 overflow-x-auto no-scrollbar">
        {ranges.map((r) => (
          <button
            key={r.key}
            type="button"
            onClick={() => setRange(r.key)}
            className="h-8 px-4 rounded-full text-11 font-semibold shrink-0 transition-colors"
            style={pill(range === r.key)}
          >
            {r.label}
          </button>
        ))}
      </div>

      <div className="flex gap-2 mt-2 overflow-x-auto no-scrollbar">
        <button
          type="button"
          onClick={() => setBranchFilter("all")}
          className="h-8 px-4 rounded-full text-11 font-semibold shrink-0 flex items-center gap-1.5"
          style={pill(branchFilter === "all")}
          data-testid="co-owner-all-branches"
        >
          <Layers size={12} />
          {t("coOwner.allBranches")}
        </button>
        {access.branches.map((branch) => (
          <button
            key={branch.id}
            type="button"
            onClick={() => setBranchFilter(branch.id)}
            className="h-8 px-4 rounded-full text-11 font-semibold shrink-0"
            style={pill(branchFilter === branch.id)}
          >
            {branch.name}
          </button>
        ))}
      </div>

      {loading ? (
        <p className="text-12 py-12 text-center" style={{ color: "var(--text-secondary)" }}>{t("common.loading")}</p>
      ) : error ? (
        <div className="mt-4 rounded-[var(--radius-card)] p-4" style={{ background: "var(--surface-2)", border: "1px solid var(--divider)" }}>
          <p className="text-13 font-bold" style={{ color: "var(--text-primary)" }}>{t("coOwners.failed")}</p>
          <p className="text-11 mt-1" style={{ color: "var(--text-secondary)" }}>{error}</p>
        </div>
      ) : data?.empty === "no_branches" && access.branches.length === 0 ? (
        <div className="mt-4 rounded-[var(--radius-card)] p-4" style={{ background: "var(--surface-2)", border: "1px solid var(--divider)" }}>
          <p className="text-13 font-bold" style={{ color: "var(--text-primary)" }}>{t("coOwner.noBranches")}</p>
          <p className="text-11 mt-1" style={{ color: "var(--text-secondary)" }}>{t("coOwners.scopeHint")}</p>
        </div>
      ) : (
        <>
          {data?.kpis && (
            <div
              className="mt-3 rounded-[var(--radius-card)] p-5 animate-fade-in-up"
              style={{ background: "var(--brand-tint)" }}
              data-testid="co-owner-sales-card"
            >
              <p className="ds-section-label mb-1" style={{ color: "var(--brand-dark)" }}>{t("coOwner.sales")}</p>
              <p className="text-28 font-semibold leading-none tabular-nums" style={{ color: "var(--text-primary)" }}>
                {money(data.kpis.sales)}
              </p>
              <p className="text-11 mt-1.5" style={{ color: "var(--brand-dark)" }}>
                {t("coOwner.count")}: {data.kpis.count}
              </p>
              <div className="flex gap-6 mt-4">
                <div className="min-w-0">
                  <p className="ds-section-label" style={{ color: "var(--brand-dark)" }}>{t("coOwner.paid")}</p>
                  <p className="text-17 font-bold mt-0.5 tabular-nums" style={{ color: "var(--text-primary)" }}>{money(data.kpis.paid)}</p>
                </div>
                <div className="w-px" style={{ background: "var(--border-control)" }} />
                <div className="min-w-0">
                  <p className="ds-section-label" style={{ color: "var(--brand-dark)" }}>{t("coOwner.due")}</p>
                  <p className="text-17 font-bold mt-0.5 tabular-nums" style={{ color: "var(--text-primary)" }}>{money(data.kpis.due)}</p>
                </div>
                {access.permissions.includes("reports.view") && (
                  <>
                    <div className="w-px" style={{ background: "var(--border-control)" }} />
                    <div className="min-w-0">
                      <p className="ds-section-label" style={{ color: "var(--brand-dark)" }}>{t("coOwner.profit")}</p>
                      <p className="text-17 font-bold mt-0.5 tabular-nums" style={{ color: "var(--text-primary)" }}>{money(data.kpis.profit)}</p>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 mt-3">
            {data?.outstanding !== undefined && (
              <Tile>
                <p className="ds-section-label" style={{ color: "var(--text-secondary)" }}>{t("coOwner.outstanding")}</p>
                <p className="text-17 font-bold mt-0.5 tabular-nums" style={{ color: "var(--text-primary)" }}>{money(data.outstanding)}</p>
              </Tile>
            )}
            {data?.inventory && (
              <Tile>
                <p className="ds-section-label" style={{ color: "var(--text-secondary)" }}>{t("coOwner.products")}</p>
                <p className="text-17 font-bold mt-0.5 tabular-nums" style={{ color: "var(--text-primary)" }}>{data.inventory.products}</p>
                <p className="text-10 mt-0.5" style={{ color: "var(--text-tertiary)" }}>
                  {t("coOwner.lowStock")}: {data.inventory.lowStock}
                </p>
              </Tile>
            )}
            {data?.team !== undefined && (
              <Tile>
                <p className="ds-section-label" style={{ color: "var(--text-secondary)" }}>{t("coOwner.team")}</p>
                <p className="text-17 font-bold mt-0.5 tabular-nums" style={{ color: "var(--text-primary)" }}>{data.team}</p>
              </Tile>
            )}
          </div>

          {data?.series && data.series.length > 0 && (
            <div className="mt-4">
              <SectionHeading icon={TrendingUp} label={t("coOwner.sales")} />
              <div className="rounded-[var(--radius-card)] p-4" style={{ background: "var(--tone-card)", border: "1px solid var(--divider)" }}>
                <div className="flex items-end gap-1.5 h-24" dir="ltr">
                  {data.series.map((point) => {
                    const height = Math.max(3, (Number(point.total) / maxSeries) * 84);
                    return (
                      <div key={point.day} className="flex-1 flex flex-col items-center justify-end gap-1 min-w-0 h-full">
                        <div
                          className="w-full max-w-7 rounded-t-[4px]"
                          style={{
                            height,
                            background: Number(point.total) > 0 ? "var(--brand)" : "var(--divider)",
                          }}
                          title={`${money(point.total)} · ${point.day}`}
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="flex justify-between mt-2 text-9" style={{ color: "var(--text-tertiary)" }}>
                  <span>{new Date(data.series[0].day).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
                  <span>{new Date(data.series[data.series.length - 1].day).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
                </div>
              </div>
            </div>
          )}

          {data?.branches && data.branches.length > 0 && (
            <div className="mt-4">
              <SectionHeading icon={Layers} label={t("coOwners.branches")} />
              <ListCard>
                {data.branches.map((branch) => (
                  <ListRow
                    key={branch.id}
                    icon={Layers}
                    title={branch.name}
                    meta={`${branch.count} ${t("coOwner.count").toLowerCase()}`}
                    value={money(branch.sales)}
                  />
                ))}
              </ListCard>
            </div>
          )}

          {data?.recentSales && data.recentSales.length > 0 && (
            <div className="mt-4">
              <SectionHeading
                icon={Receipt}
                label={t("coOwner.recentSales")}
                action={
                  <button
                    type="button"
                    onClick={() => navigate("/co-owner/sales")}
                    className="flex items-center gap-0.5 text-11 font-semibold shrink-0 active:opacity-60"
                    style={{ color: "var(--brand-dark)" }}
                  >
                    {t("common.viewAll")}
                    <ArrowRight size={12} />
                  </button>
                }
              />
              <ListCard>
                {data.recentSales.map((sale) => (
                  <ListRow
                    key={sale.id}
                    icon={Receipt}
                    title={sale.customer || sale.sale_number}
                    meta={sale.sale_number}
                    value={money(sale.total)}
                    onClick={() => navigate(`/co-owner/sales/${sale.id}`)}
                  />
                ))}
              </ListCard>
            </div>
          )}

          {data?.alerts && data.alerts.length > 0 && (
            <div className="mt-4">
              <SectionHeading icon={TriangleAlert} label={t("coOwner.alerts")} />
              <ListCard>
                {data.alerts.map((alert, index) => (
                  <ListRow
                    key={`${alert.name}-${index}`}
                    icon={alert.kind === "inventory" ? Package : Users}
                    title={alert.name}
                    value={money(alert.amount)}
                  />
                ))}
              </ListCard>
            </div>
          )}

          <div className="mt-4">
            <p className="ds-section-label mb-2 px-1" style={{ color: "var(--text-secondary)" }}>{t("coOwner.quickActions")}</p>
            <div className="flex gap-2">
              {access.permissions.includes("sales.create") && (
                <button
                  type="button"
                  onClick={() => navigate("/co-owner/sales")}
                  className="flex-1 h-12 rounded-full text-13 font-bold flex items-center justify-center gap-2 transition-transform active:scale-[0.97]"
                  style={{ background: "var(--brand)", color: "#0a0a0a" }}
                >
                  {t("nav.sales")}
                  <ArrowRight size={14} strokeWidth={2.5} />
                </button>
              )}
              {access.permissions.includes("reports.view") && (
                <button
                  type="button"
                  onClick={() => navigate("/co-owner/reports")}
                  className="flex-1 h-12 rounded-full text-13 font-bold transition-transform active:scale-[0.97]"
                  style={{ background: "transparent", color: "var(--text-primary)", border: "1.5px solid var(--divider)" }}
                >
                  {t("coOwner.viewReports")}
                </button>
              )}
            </div>
          </div>

          {(!data?.kpis && !data?.series && data?.outstanding === undefined && !data?.inventory) && (
            <div className="mt-4 rounded-[var(--radius-card)] p-4" style={{ background: "var(--surface-2)" }}>
              <p className="text-12" style={{ color: "var(--text-secondary)" }}>{t("coOwner.noData")}</p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
