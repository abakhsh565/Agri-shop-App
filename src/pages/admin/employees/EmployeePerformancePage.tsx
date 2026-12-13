import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ChevronRight, ShoppingCart } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import Button from "@/components/ui/Button";
import { Skeleton, SkeletonList } from "@/components/ui/Skeleton";
import { useT } from "@/lib/i18n";
import { useThemeStore } from "@/stores/themeStore";
import { useEmployeesStore, type EmployeePerformance } from "@/stores/employeesStore";
import { useShopStore } from "@/stores/shopStore";
import { useShellBase } from "@/lib/useShellBase";
import { formatCurrency, formatSmartDateTime } from "@/lib/formatters";
import { useCurrentTime } from "@/lib/useCurrentTime";

/**
 * One employee's performance, drawn as the reference's Performance screen.
 *
 * The branch chips are a scope over the same read: `get_employee_performance` already returns
 * every branch's line and the recent sales, so filtering is local and instant. The failed read
 * is a state of its own — showing zeroes for a network error would be a claim about the person.
 */
export default function EmployeePerformancePage() {
  const { employeeId } = useParams<{ employeeId: string }>();
  const navigate = useNavigate();
  const base = useShellBase();
  const { language } = useThemeStore();
  const t = useT();
  const now = useCurrentTime();
  const employees = useEmployeesStore((s) => s.employees);
  const employeesReady = useEmployeesStore((s) => s.ready);
  const getEmployeePerformance = useEmployeesStore((s) => s.getEmployeePerformance);
  const getEmployeeAccess = useEmployeesStore((s) => s.getEmployeeAccess);
  const branches = useShopStore((s) => s.branches);
  const branchesLoaded = useShopStore((s) => s.branchesLoaded);
  const loadBranches = useShopStore((s) => s.loadBranches);
  const [performance, setPerformance] = useState<EmployeePerformance | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const [branchFilter, setBranchFilter] = useState<string>("all");
  const [period, setPeriod] = useState<"all" | "today">("all");
  const [branchScope, setBranchScope] = useState<string[] | null>(null);

  const emp = employees.find((employee) => employee.id === employeeId);
  const rtl = language === "ur";

  useEffect(() => {
    if (!branchesLoaded) void loadBranches();
  }, [branchesLoaded, loadBranches]);

  useEffect(() => {
    if (!employeeId) return;
    let cancelled = false;
    getEmployeeAccess(employeeId)
      .then((access) => { if (!cancelled) setBranchScope(access.branchScope); })
      .catch(() => { if (!cancelled) setBranchScope(null); });
    return () => { cancelled = true; };
  }, [employeeId, getEmployeeAccess]);

  useEffect(() => {
    if (!employeeId) return;
    let cancelled = false;
    setState("loading");
    setPerformance(null);
    getEmployeePerformance(employeeId)
      .then((next) => {
        if (!cancelled) {
          setPerformance(next);
          setState("ready");
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPerformance(null);
          setState("error");
        }
      });
    return () => { cancelled = true; };
  }, [employeeId, getEmployeePerformance, attempt]);

  const assignedBranches = useMemo(
    () => branchScope === null ? branches : branches.filter((branch) => branchScope.includes(branch.id)),
    [branchScope, branches],
  );
  const branchOptions = assignedBranches.length > 0 ? assignedBranches : branches;
  const selectedBranch = branchFilter === "all"
    ? null
    : performance?.branches.find((line) => line.branchId === branchFilter) ?? null;
  const line = selectedBranch ?? performance?.totals ?? null;
  const recent = (performance?.recent ?? []).filter((sale) => branchFilter === "all" || sale.branchId === branchFilter);
  const chartRows = useMemo(() => {
    if (!performance) return [];
    const source = branchFilter === "all"
      ? (assignedBranches.length > 0 ? assignedBranches : branches).map((branch) => {
          const match = performance.branches.find((candidate) => candidate.branchId === branch.id);
          return {
            id: branch.id,
            name: branch.name,
            value: period === "today" ? match?.todayRevenue ?? 0 : match?.revenue ?? 0,
          };
        })
      : performance.branches
          .filter((candidate) => candidate.branchId === branchFilter)
          .map((candidate) => ({
            id: candidate.branchId ?? "branch",
            name: candidate.branchName ?? "—",
            value: period === "today" ? candidate.todayRevenue : candidate.revenue,
          }));
    return source.sort((left, right) => right.value - left.value);
  }, [assignedBranches, branchFilter, branches, performance, period]);
  const hasChart = chartRows.some((row) => row.value > 0);
  const maxBranchValue = Math.max(1, ...chartRows.map((row) => row.value));
  const metrics = period === "today"
    ? [
        { label: t("empDetail.revenue"), value: formatCurrency(line?.todayRevenue ?? 0) },
        { label: t("empDetail.totalSales"), value: (line?.todaySales ?? 0).toLocaleString("en-PK") },
      ]
    : [
        { label: t("empDetail.revenue"), value: formatCurrency(line?.revenue ?? 0) },
        { label: t("empDetail.totalSales"), value: (line?.salesCount ?? 0).toLocaleString("en-PK") },
        { label: t("empPerformance.itemsSold"), value: (line?.itemsSold ?? 0).toLocaleString("en-PK") },
        { label: t("empDetail.customers"), value: (line?.customers ?? 0).toLocaleString("en-PK") },
      ];

  if (!emp) {
    return (
      <div style={{ background: "var(--background)", color: "var(--text-primary)" }} className="flex flex-col min-h-full">
        <StatusBar />
        <NavHeader title={t("empPerformance.title")} backTo={`${base}/employees`} />
        {employeesReady ? (
          <p className="text-13 text-center py-16" style={{ color: "var(--text-secondary)" }}>{t("empDetail.notFound")}</p>
        ) : (
          <SkeletonList rows={4} />
        )}
      </div>
    );
  }

  return (
    <div
      dir={rtl ? "rtl" : "ltr"}
      className="flex flex-col w-full min-h-full"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid="employee-performance-page"
    >
      <StatusBar />
      <NavHeader title={t("empPerformance.title")} backTo={`${base}/employees/${emp.id}`} />

      <div className="px-4 pt-1" style={{ paddingBottom: "calc(28px + var(--safe-bottom))" }}>
        <div className="flex gap-2 overflow-x-auto pb-3.5 -mx-4 px-4">
          {["all", ...branchOptions.map((branch) => branch.id)].map((key) => {
            const selected = branchFilter === key;
            const label = key === "all"
              ? t("empPerformance.allBranches")
              : branchOptions.find((branch) => branch.id === key)?.name ?? "—";
            return (
              <button
                key={key}
                type="button"
                onClick={() => setBranchFilter(key)}
                className="shrink-0 min-h-9 px-3 rounded-[var(--radius-field)] text-13 whitespace-nowrap active:opacity-70"
                style={{
                  background: selected ? "var(--text-primary)" : "var(--tone-card)",
                  color: selected ? "var(--background)" : "var(--text-primary)",
                  border: selected ? "1px solid var(--text-primary)" : "1px solid var(--border-control)",
                }}
              >
                {label}
              </button>
            );
          })}
        </div>

        <ListCard>
          <div className="p-3">
            <div className="grid grid-cols-2 gap-2.5 mb-3">
              {(["all", "today"] as const).map((key) => {
                const selected = period === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setPeriod(key)}
                    className="min-h-10 rounded-[var(--radius-field)] text-12 font-semibold active:opacity-70"
                    style={{
                      background: selected ? "var(--text-primary)" : "var(--tone-card)",
                      color: selected ? "var(--background)" : "var(--text-secondary)",
                      border: selected ? "1px solid var(--text-primary)" : "1px solid var(--border-control)",
                    }}
                  >
                    {key === "all" ? t("empDetail.allTime") : t("empDetail.today")}
                  </button>
                );
              })}
            </div>

            {state === "loading" ? (
              <div className="grid grid-cols-2 gap-2.5" aria-busy="true">
                {[0, 1, 2, 3].map((key) => (
                  <div key={key} className="rounded-[var(--radius-tile)] p-3" style={{ background: "var(--tone-sunken)" }}>
                    <Skeleton w="44%" h="12px" />
                    <Skeleton w="66%" h="20px" className="mt-2" />
                  </div>
                ))}
              </div>
            ) : state === "error" ? (
              <div className="rounded-[var(--radius-tile)] p-3" style={{ background: "var(--tone-sunken)" }} data-testid="employee-performance-error">
                <p className="text-14 font-medium">{t("empDetail.couldNotLoadPerformance")}</p>
                <p className="text-12 mt-1 leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                  {t("empDetail.performanceErrorHint")}
                </p>
                <Button variant="outline" size="sm" className="mt-2.5" onClick={() => setAttempt((value) => value + 1)}>
                  {t("empDetail.tryAgain")}
                </Button>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2.5">
                  {metrics.map((metric) => (
                    <div key={metric.label} className="rounded-[var(--radius-tile)] p-3" style={{ background: "var(--tone-sunken)" }}>
                      <p className="text-12" style={{ color: "var(--text-secondary)" }}>{metric.label}</p>
                      <p className="text-20 font-medium tabular-nums mt-0.5">{metric.value}</p>
                    </div>
                  ))}
                </div>
                <p className="ds-section px-1 mb-2 mt-3">{t("empDetail.byBranch")}</p>
                {!hasChart ? (
                  <p className="text-12 px-1" style={{ color: "var(--text-tertiary)" }}>{t("empDetail.branchPerformanceEmpty")}</p>
                ) : (
                  <div className="flex flex-col gap-2.5">
                    {chartRows.map((row) => (
                      <div key={row.id} className="px-1">
                        <div className="flex items-baseline justify-between gap-3 text-13">
                          <span className="truncate">{row.name}</span>
                          <span className="font-medium tabular-nums shrink-0">{formatCurrency(row.value)}</span>
                        </div>
                        <div className="mt-1 h-1.5 rounded-full overflow-hidden" style={{ background: "var(--tone-sunken)" }}>
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${row.value > 0 ? Math.max(4, Math.round((row.value / maxBranchValue) * 100)) : 0}%`,
                              background: "var(--brand)",
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </ListCard>

        {state !== "error" && (
          <>
            <p className="ds-section px-1 mb-2 mt-5">{t("empDetail.recentSales")}</p>
            {state === "loading" ? (
              <SkeletonList rows={3} />
            ) : recent.length === 0 ? (
              <div className="rounded-[var(--radius-card)] p-6 text-center" style={{ background: "var(--tone-card)" }}>
                <ShoppingCart size={20} className="mx-auto mb-2" style={{ color: "var(--text-secondary)" }} />
                <p className="text-12" style={{ color: "var(--text-secondary)" }}>{t("sales.noSales")}</p>
              </div>
            ) : (
              <ListCard>
                {recent.map((sale) => {
                  const paid = sale.paymentType === "full";
                  return (
                    <ListRow key={sale.id} onClick={() => navigate(`${base}/sales/${sale.id}`)}>
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="min-w-0 flex-1">
                          <p className="text-14 font-semibold truncate">{sale.customerName || t("empPerformance.walkIn")}</p>
                          <p className="text-12 mt-0.5 truncate" style={{ color: "var(--text-secondary)" }}>
                            {formatSmartDateTime(sale.createdAt, now, t)}
                            {branchFilter === "all" && sale.branchName ? ` · ${sale.branchName}` : ""}
                            {` · ${sale.itemCount} ${sale.itemCount === 1 ? t("empPerformance.item") : t("empPerformance.items")}`}
                          </p>
                        </div>
                        <div className="shrink-0 flex flex-col items-end gap-1">
                          <span className="text-14 font-medium tabular-nums">{formatCurrency(sale.totalAmount)}</span>
                          <span
                            className="text-9 font-medium px-1.5 py-0.5 rounded-full"
                            style={paid
                              ? { background: "var(--brand-light)", color: "var(--brand-dark)" }
                              : { background: "var(--warning-bg)", color: "var(--warning)" }}
                          >
                            {paid ? t("sales.paid") : t("sales.credit")}
                          </span>
                        </div>
                        <ChevronRight size={15} className="shrink-0" style={{ color: "var(--text-secondary)" }} />
                      </div>
                    </ListRow>
                  );
                })}
              </ListCard>
            )}

            <Button
              variant="outline"
              fullWidth
              className="mt-3.5"
              onClick={() => navigate(`${base}/sales`, { state: { employeeId: emp.id } })}
            >
              {t("empPerformance.openReport")}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
