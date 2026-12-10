import { useLocation, useNavigate, useParams } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { useT, type I18nKey } from "@/lib/i18n";
import { hubSectionFromPath } from "@/lib/settingsHub";
import { WebButton, WebEmpty, WebPage } from "@/web/ui";

/**
 * One part of the business, as a web hub.
 *
 * The rows come from `HUB_SECTIONS` — the same catalogue the settings menu reads — so a section
 * cannot list a job the app does not have. A laptop shows them as a grid of destinations with the
 * one line each of them answers, which is easier to scan than a list of identical rows.
 */
export default function WebSectionHubScreen() {
  const t = useT();
  const navigate = useNavigate();
  const { sectionId: paramId } = useParams<{ sectionId: string }>();
  const location = useLocation();
  /**
   * A section can have its own literal address (Finance does), so the parameter is missing there.
   * Read the section from the address in that case: without it the screen said "That section does
   * not exist" on a route that exists.
   */
  const section = hubSectionFromPath(location.pathname, paramId);

  if (!section) {
    return (
      <WebPage title={t("workspace.hub.title")}>
        <WebEmpty>{t("workspace.hub.missing")}</WebEmpty>
      </WebPage>
    );
  }

  return (
    <WebPage
      title={t(section.titleKey as I18nKey)}
      subtitle={t("workspace.hub.subtitle", { count: String(section.rows.length) })}
      actions={
        <WebButton onClick={() => navigate("/admin/settings")}>
          {t("workspace.hub.allSettings")}
        </WebButton>
      }
    >
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {section.rows.map((row) => (
          <button
            key={row.id}
            type="button"
            onClick={() => navigate(`/admin${row.to}`)}
            className="flex items-start gap-3 rounded-2xl border border-border bg-card p-4 text-start transition-colors hover:border-[var(--brand)]"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-13 font-semibold">{t(row.labelKey as I18nKey)}</span>
              {row.hintKey && (
                <span className="mt-1 block text-11 text-muted-foreground">
                  {t(row.hintKey as I18nKey)}
                </span>
              )}
              <span className="mt-1 block truncate text-10 text-muted-foreground">{row.to}</span>
            </span>
            <ChevronRight size={15} className="mt-0.5 shrink-0 text-muted-foreground rtl:rotate-180" />
          </button>
        ))}
      </div>
    </WebPage>
  );
}
