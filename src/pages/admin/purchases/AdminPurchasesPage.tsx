import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import EmptyState from "@/components/ui/EmptyState";
import { SkeletonList } from "@/components/ui/Skeleton";
import { fetchPurchases } from "@/lib/db";
import type { Purchase } from "@/types";
import { formatCurrency, formatDate } from "@/lib/formatters";
import { useThemeStore } from "@/stores/themeStore";
import { useT } from "@/lib/i18n";
import { useReturnTo } from "@/lib/useReturnTo";
import { useShellBase } from "@/lib/useShellBase";
import { hasPermission } from "@/lib/tenantContext";
import { PackagePlus, Package } from "lucide-react";

export default function AdminPurchasesPage() {
  const navigate = useNavigate();
  const base = useShellBase();
  // Two-segment path, so the journey stack is cleared on arrival; the parent has to be named.
  // The owner's parent is the Purchases section; the employee and Co-Owner shells have no
  // Settings tree, so their parent is More.
  const backTo = useReturnTo(base === "/admin" ? `${base}/settings/hub/purchases` : `${base}/more`);
  const { language } = useThemeStore();
  const isUrdu = language === "ur";
  const t = useT();
  const canRecord = hasPermission("purchases.create");

  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchPurchases()
      .then((all) =>
        setPurchases(
          [...all].sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt)),
        ),
      )
      .finally(() => setLoading(false));
  }, []);

  return (
    <div
      className="flex flex-col w-full min-h-full"
      style={{ background: "var(--background)", direction: isUrdu ? "rtl" : "ltr" }}
    >
      <StatusBar />
      <NavHeader title={t("purchases.listTitle")} backTo={backTo} historyBack />

      {loading ? (
        <SkeletonList rows={4} tile />
      ) : purchases.length === 0 ? (
        <EmptyState icon={Package} title={t("purchases.noStockIns")} subtitle={t("purchases.noStockInsDesc")} />
      ) : (
        <div className="flex flex-col px-4 gap-3 pt-4 pb-24">
                    {/* Purchase history only. The payable summary, per-delivery status chips and inline
              "record payment" button that used to live here duplicated the Payments screen and
              the purchase detail; this screen's job (owner, 2026-11-29) is the list, and a tap
              opens that purchase with its own actions. */}
          {purchases.map((p) => (
            <Link
              key={p.id}
              to={`${base}/purchases/${p.id}`}
              className="rounded-[var(--radius-card)] p-4 flex items-center gap-3 active:opacity-70"
              style={{ background: "var(--tone-card)" }}
              data-testid={`purchase-card-${p.id}`}
            >
              <span
                className="size-9 rounded-[var(--radius-tile)] flex items-center justify-center shrink-0"
                style={{ background: "rgba(132,204,22,0.15)", color: "var(--brand-dark)" }}
              >
                <PackagePlus size={17} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-14 font-bold truncate" style={{ color: "var(--text-primary)" }}>
                  {p.companyName}
                </span>
                <span className="block text-11 mt-0.5 truncate" style={{ color: "var(--text-secondary)" }}>
                  {p.purchaseNumber} · {formatDate(p.createdAt)}
                </span>
              </span>
              <span className="text-13 font-bold tabular-nums shrink-0" style={{ color: "var(--text-primary)" }}>
                {formatCurrency(p.totalAmount)}
              </span>
            </Link>
          ))}
        </div>
      )}

      {/* Floating primary action */}
      {canRecord && <div
        className="fixed start-0 end-0 max-w-[480px] mx-auto pointer-events-none z-40"
        style={{ bottom: "calc(var(--tabbar-height) + 16px)" }}
      >
        <div className={`flex px-4 ${isUrdu ? "justify-start" : "justify-end"}`}>
          <button
            onClick={() => navigate(`${base}/purchases/new`)}
            className="pointer-events-auto ps-4 pe-5 rounded-full flex items-center gap-2 text-sm font-bold active:scale-95 transition-transform"
            style={{ background: "var(--brand)", color: "#0a0a0a", height: "52px", boxShadow: "0 6px 20px rgba(0,0,0,0.25)" }}
          >
            <PackagePlus size={20} strokeWidth={2.5} /> {t("purchase.record")}
          </button>
        </div>
      </div>}
    </div>
  );
}
