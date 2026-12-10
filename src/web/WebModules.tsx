import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useT } from "@/lib/i18n";
import { hasPermission } from "@/lib/tenantContext";
import {
  featuredRank,
  SHOP_ACTIONS,
  type ShopAction,
} from "@/components/dashboard/MoreWithHisabPay";

/**
 * Every module the app has, on the laptop home.
 *
 * The phone shows this grid below its quick alerts — "More with HisabPay" — because otherwise
 * most of the app is discoverable only by remembering it exists. A laptop has the room to show
 * the whole list without paging, and an owner should not have to pick up a phone to find a
 * module they already pay for. The catalogue is the phone's own (`SHOP_ACTIONS`), filtered by
 * the same permissions and ordered by the same featured sequence, so the two surfaces cannot
 * offer different things.
 */
export default function WebModules() {
  const t = useT();
  const navigate = useNavigate();

  const actions = useMemo(
    () =>
      [...SHOP_ACTIONS]
        .filter((action) => !action.permission || hasPermission(action.permission))
        .sort((a, b) => featuredRank(a.id) - featuredRank(b.id)),
    [],
  );

  if (actions.length === 0) return null;

  return (
    <section className="mb-5 rounded-2xl border border-border bg-card p-4">
      <div className="mb-3">
        <h2 className="text-15 font-semibold">{t("workspace.modules.title")}</h2>
        <p className="text-11 text-muted-foreground">{t("workspace.modules.subtitle")}</p>
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-4">
        {actions.map((action: ShopAction) => {
          const Icon = action.icon;
          return (
            <button
              key={action.id}
              type="button"
              onClick={() => navigate(action.to)}
              className="flex items-center gap-2.5 rounded-xl bg-muted p-3 text-start text-12 font-medium hover:text-[var(--brand-dark)]"
            >
              <Icon size={16} className="shrink-0" />
              <span className="truncate">{t(action.labelKey)}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
