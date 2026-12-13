import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Check, ShieldCheck } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useAuthStore } from "@/stores/authStore";
import { useCustomersStore } from "@/stores/customersStore";
import { useUIStore } from "@/stores/uiStore";
import { formatCurrency } from "@/lib/formatters";
import { getCreditRequestsDB, type LocalCreditRequest } from "@/lib/localGroupRegistry";
import { WebButton, WebEmpty, WebPage, WebPill, WebStat, WebTable } from "@/web/ui";

type Filter = "all" | LocalCreditRequest["status"];

/**
 * Credit limit requests, as a web screen.
 *
 * THE DECISION IS ON THE ROW. An owner working at a laptop should not have to open a request to
 * grant exactly what was asked: Approve here calls the same store method the phone's request
 * screen calls, which calls the same database function and then re-reads the customers — so a
 * granted limit is the customer's new limit everywhere, immediately, not a number that only
 * looked right on this screen.
 *
 * Review still opens the request's own screen, because granting a different figure than the
 * employee asked for is a decision that screen already supports and this table does not.
 */
export default function WebCreditRequestsScreen() {
  const t = useT();
  const navigate = useNavigate();

  const user = useAuthStore((s) => s.user);
  const approve = useCustomersStore((s) => s.approveCreditLimitRequest);
  const addToast = useUIStore((s) => s.addToast);

  const [requests, setRequests] = useState<LocalCreditRequest[] | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    const rows = await getCreditRequestsDB();
    setRequests(rows);
  }, []);

  useEffect(() => {
    let live = true;
    getCreditRequestsDB()
      .then((rows) => {
        if (live) setRequests(rows);
      })
      .catch(() => {
        if (live) setRequests([]);
      });
    return () => {
      live = false;
    };
  }, []);

  const sorted = useMemo(() => {
    return [...(requests ?? [])].sort((a, b) => {
      const pendingDelta = (b.status === "pending" ? 1 : 0) - (a.status === "pending" ? 1 : 0);
      if (pendingDelta !== 0) return pendingDelta;
      return Date.parse(b.createdAt) - Date.parse(a.createdAt);
    });
  }, [requests]);

  const rows = filter === "all" ? sorted : sorted.filter((r) => r.status === filter);
  const pending = sorted.filter((r) => r.status === "pending");
  const asked = pending.reduce(
    (sum, r) => sum + Math.max(0, r.requestedLimit - r.currentLimit),
    0,
  );

  async function handleApprove(request: LocalCreditRequest) {
    if (!user) return;
    setFailed(false);
    setBusyId(request.id);
    try {
      await approve(request.id, user.name || user.id);
      await load();
      addToast(t("workspace.attention.approved"), "success");
    } catch {
      setFailed(true);
    } finally {
      setBusyId(null);
    }
  }

  const filters: { key: Filter; label: string }[] = [
    { key: "all", label: t("workspace.web.all") },
    { key: "pending", label: t("receivable.pending") },
    { key: "approved", label: t("creditRequests.approved") },
    { key: "rejected", label: t("creditRequests.rejected") },
  ];

  const statusLabel = (status: LocalCreditRequest["status"]) =>
    status === "pending"
      ? t("receivable.pending")
      : status === "approved"
        ? t("creditRequests.approved")
        : t("creditRequests.rejected");

  return (
    <WebPage
      title={t("workspace.item.creditRequests")}
      subtitle={t("workspace.web.creditSubtitle")}
    >
      <div className="grid grid-cols-3 gap-3">
        <WebStat
          label={t("workspace.kpi.approvals")}
          value={String(pending.length)}
          note={t("workspace.kpi.approvalsNote")}
        />
        <WebStat label={t("workspace.web.askedTotal")} value={formatCurrency(asked)} />
        <WebStat
          label={t("workspace.web.decided")}
          value={String(sorted.length - pending.length)}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {filters.map((option) => (
          <button
            key={option.key}
            type="button"
            onClick={() => setFilter(option.key)}
            aria-pressed={filter === option.key}
            className={`h-9 shrink-0 rounded-full px-4 text-12 font-semibold transition-colors ${
              filter === option.key
                ? "bg-foreground text-background"
                : "bg-muted text-muted-foreground hover:text-foreground"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>

      {failed && (
        <p className="rounded-2xl bg-[var(--error-soft)] px-3 py-2 text-12 text-[var(--error)]">
          {t("workspace.attention.failed")}
        </p>
      )}

      <WebTable
        head={[
          t("workspace.web.customer"),
          t("workspace.web.requestedBy"),
          t("workspace.web.current"),
          t("workspace.web.requested"),
          t("workspace.web.increase"),
          t("workspace.web.status"),
          "",
        ]}
      >
        {rows.length === 0 && (
          <tr>
            <td colSpan={7}>
              <WebEmpty>
                {sorted.length === 0 ? t("creditRequests.empty") : t("creditRequests.emptyFilter")}
              </WebEmpty>
            </td>
          </tr>
        )}
        {rows.map((request) => {
          const increase = request.requestedLimit - request.currentLimit;
          return (
            <tr key={request.id} className="border-b border-border last:border-b-0 hover:bg-muted">
              <td className="px-4 py-2.5">
                <button
                  type="button"
                  onClick={() => navigate(`/admin/customers/${request.customerId}`)}
                  className="flex items-center gap-2 text-start text-12 font-semibold"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-11">
                    {request.customerName.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate">{request.customerName}</span>
                    {request.reason && (
                      <span className="block max-w-[22rem] truncate text-10 font-normal text-muted-foreground">
                        {request.reason}
                      </span>
                    )}
                  </span>
                </button>
              </td>
              <td className="px-4 py-2.5 text-12 text-muted-foreground">{request.requestedBy}</td>
              <td className="px-4 py-2.5 text-12 tabular-nums">
                {formatCurrency(request.currentLimit)}
              </td>
              <td className="px-4 py-2.5 text-12 font-semibold tabular-nums">
                {formatCurrency(request.requestedLimit)}
              </td>
              <td className="px-4 py-2.5 text-12 font-semibold tabular-nums text-[var(--brand-dark)]">
                {increase > 0 ? `+ ${formatCurrency(increase)}` : "—"}
              </td>
              <td className="px-4 py-2.5">
                <WebPill
                  tone={
                    request.status === "pending"
                      ? "warning"
                      : request.status === "approved"
                        ? "brand"
                        : "error"
                  }
                >
                  {statusLabel(request.status)}
                </WebPill>
              </td>
              <td className="px-4 py-2.5 text-end">
                <div className="flex items-center justify-end gap-1">
                  {request.status === "pending" ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleApprove(request)}
                        disabled={busyId === request.id}
                        className="inline-flex h-8 items-center gap-1 rounded-lg bg-[var(--brand)] px-2.5 text-11 font-semibold text-[var(--brand-fg)] disabled:opacity-60"
                      >
                        <Check size={13} />
                        {t("workspace.attention.approve")}
                      </button>
                      <WebButton onClick={() => navigate(`/admin/alerts/credit-requests/${request.id}`)}>
                        {t("workspace.attention.review")}
                      </WebButton>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => navigate(`/admin/alerts/credit-requests/${request.id}`)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-2.5 text-11 font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      <ShieldCheck size={13} />
                      {t("workspace.web.view")}
                    </button>
                  )}
                </div>
              </td>
            </tr>
          );
        })}
      </WebTable>
    </WebPage>
  );
}
