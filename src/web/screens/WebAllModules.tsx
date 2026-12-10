import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Search } from "lucide-react";
import { useT } from "@/lib/i18n";
import { hasPermission } from "@/lib/tenantContext";
import { GROUPS, SHOP_ACTIONS, featuredRank } from "@/components/dashboard/MoreWithHisabPay";
import { WebEmpty, WebPage } from "@/web/ui";

/**
 * All modules, as a web page.
 *
 * The phone hides its catalogue behind a paged grid and a sheet; a web page can show the whole
 * thing at once, grouped by the job it belongs to, with the search field in the page rather than
 * in a modal. It reads the phone's own catalogue (`SHOP_ACTIONS`) and its own group names, so
 * this page cannot offer a module the app does not have or miss one it does.
 */
export default function WebAllModules() {
  const t = useT();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");

  const actions = useMemo(
    () =>
      [...SHOP_ACTIONS]
        .filter((action) => !action.permission || hasPermission(action.permission))
        .sort((a, b) => featuredRank(a.id) - featuredRank(b.id)),
    [],
  );

  const needle = query.trim().toLowerCase();
  const matches = useMemo(
    () =>
      needle
        ? actions.filter((action) =>
            [
              t(action.labelKey),
              t(GROUPS.find((group) => group.id === action.group)!.labelKey),
              ...action.keywords,
            ]
              .join(" ")
              .toLowerCase()
              .includes(needle),
          )
        : actions,
    [actions, needle, t],
  );

  return (
    <WebPage
      title={t("workspace.modules.title")}
      subtitle={t("workspace.modules.subtitle")}
      actions={
        <label className="relative w-72">
          <Search
            size={14}
            className="pointer-events-none absolute inset-y-0 start-3 my-auto text-muted-foreground"
          />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("workspace.modules.search")}
            aria-label={t("workspace.modules.search")}
            className="h-9 w-full rounded-lg border border-border bg-card ps-9 pe-3 text-12 outline-none focus:border-[var(--brand)]"
          />
        </label>
      }
    >
      {matches.length === 0 && <WebEmpty>{t("workspace.modules.empty")}</WebEmpty>}

      {GROUPS.map((group) => {
        const rows = matches.filter((action) => action.group === group.id);
        if (rows.length === 0) return null;
        return (
          <section key={group.id}>
            <h2 className="mb-2 text-13 font-semibold">{t(group.labelKey)}</h2>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-4">
              {rows.map((action) => {
                const Icon = action.icon;
                return (
                  <button
                    key={action.id}
                    type="button"
                    onClick={() => navigate(action.to)}
                    className="flex items-center gap-2.5 rounded-2xl border border-border bg-card p-3 text-start text-12 font-medium hover:border-[var(--brand)]"
                  >
                    <Icon size={16} className="shrink-0 text-muted-foreground" />
                    <span className="truncate">{t(action.labelKey)}</span>
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
    </WebPage>
  );
}
