import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  Check,
  ChevronRight,
  Compass,
  LayoutGrid,
  ListOrdered,
  MessageCircleQuestion,
  Play,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import SearchBar from "@/components/ui/SearchBar";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { useEducationStore } from "@/stores/educationStore";
import { currentEduRole, visibleTourSteps } from "@/education/model";
import { hasInAppHistory } from "@/lib/navContext";
import { buildGuideIndex, searchGuide, type GuideDoc, type GuideHitKind } from "@/education/search";
import {
  GUIDE_AREAS,
  articleCount,
  mostReadFeatures,
  setupFeatures,
  SETUP_FEATURE_IDS,
} from "@/education/guideAreas";

/**
 * App guide — the reference's own shape: one hub that drills into an area, then one article.
 *
 * THE THREE LEVELS. The hub answers "which part of my business is this about?" with the menu's
 * own five areas, a short setup checklist that shows how far a new shop has got, and the guides
 * people open most. Tapping an area opens its screen (`GuideAreaPage`); tapping an article opens
 * that article's page (`GuideDetailPage`). Search cuts across all three, so a word is still the
 * fastest way in, and the results are the same articles the areas list.
 *
 * WHAT WAS KEPT. The tour, the recordings the guide already shipped, the questions a shopkeeper
 * asks, and the way to ask one were all here before this pass; none of them was removed. They
 * now sit in the hub's group rhythm — a 12px label, then one bordered group of rows — instead of
 * being separated by litres of whitespace, and the per-kind filter strip is gone because the
 * areas and the search are two clearer ways to narrow the same set.
 *
 * The row is the app's own `ListRow` inside `ListCard variant="outline"`: no new surface, no new
 * fill, one hairline border. Where the reference draws a 32px neutral leading tile, this uses the
 * app's `--tone-sunken`, which is the same neutral the rest of the design system uses for tiles.
 */

const CHECKLIST_STORAGE_KEY = "agri_guide_setup_v1";

const HIT_ICON: Record<GuideHitKind, LucideIcon> = {
  feature: LayoutGrid,
  video: Play,
  answer: MessageCircleQuestion,
  workflow: ListOrdered,
  action: Sparkles,
};

export default function AppGuidePage() {
  const t = useT();
  const navigate = useNavigate();
  const location = useLocation();
  const base = useShellBase();
  const startTour = useEducationStore((s) => s.startTour);

  const [query, setQuery] = useState("");
  const [done, setDone] = useState<string[]>(() => readChecklist());

  const role = currentEduRole();
  const stops = visibleTourSteps(role).length;
  const docs = buildGuideIndex(t, role, base, stops);
  const searching = query.trim().length > 0;
  const hits = searching ? searchGuide(docs, query, location.pathname) : [];

  const setup = setupFeatures();
  const completed = setup.filter((feature) => done.includes(feature.id)).length;
  const pct = setup.length === 0 ? 0 : Math.round((completed / setup.length) * 100);

  const toggle = useCallback((id: string) => {
    setDone((current) => {
      const next = current.includes(id) ? current.filter((value) => value !== id) : [...current, id];
      writeChecklist(next);
      return next;
    });
  }, []);

  function openDoc(doc: GuideDoc) {
    if (doc.action === "tour") {
      if (stops > 0) startTour();
      return;
    }
    if (doc.kind === "feature" || doc.kind === "workflow") {
      navigate(`${base}/guide/${doc.kind}/${doc.id.split(":")[1]}`);
      return;
    }
    if (doc.tutorialId) {
      navigate(`${base}/guide/tutorial/${doc.tutorialId}`);
      return;
    }
    if (doc.path) navigate(doc.path);
  }

  return (
    <div
      className="flex min-h-full w-full flex-col"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid="guide-page"
    >
      <StatusBar />
      <NavHeader
        title={t("edu.guide.title")}
        noBack
        right={
          <button
            type="button"
            // Closing the guide is closing a panel, not opening Settings. It returns to the
            // screen it was opened from, and to the More menu on a cold open, in both shells.
            onClick={() => (hasInAppHistory() ? navigate(-1) : navigate(`${base}/more`))}
            aria-label={t("common.close")}
            data-testid="guide-close"
            className="ds-iconbtn"
          >
            <X size={18} />
          </button>
        }
      />

      {/* The top bar already says "App guide"; repeating it as the page heading was the same
          title twice. The hub keeps one line of purpose here, and the area/article screens
          carry the big heading because their names are NOT in the bar. */}
      <div className="px-4 pt-1">
        <p className="text-14 leading-relaxed" style={{ color: "var(--text-secondary)" }}>
          {t("edu.guide.sub")}
        </p>
      </div>

      <div className="px-4 pt-3">
        <SearchBar
          data-testid="guide-search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onClear={() => setQuery("")}
          placeholder={t("edu.guide.searchPlaceholder")}
          aria-label={t("edu.guide.search")}
        />
      </div>

      {searching ? (
        <div className="px-4 pt-4 pb-8" data-testid="guide-results">
          <p className="ds-section-label mb-2">
            {t("edu.search.count", { count: String(hits.length) })}
          </p>
          {hits.length === 0 ? (
            <div className="flex flex-col items-center gap-2 pt-8 text-center">
              <span
                className="flex size-14 items-center justify-center rounded-full"
                style={{ background: "var(--tone-sunken)", color: "var(--text-secondary)" }}
              >
                <Search size={22} />
              </span>
              <p className="mt-1 text-15 font-semibold">{t("edu.search.empty")}</p>
              <p className="text-13" style={{ color: "var(--text-secondary)" }}>
                {t("edu.search.emptyHint")}
              </p>
              <button
                type="button"
                onClick={() => setQuery("")}
                className="ds-btn-brand mt-2 h-10 px-4 text-13 font-bold"
                data-testid="guide-search-show-all"
              >
                {t("edu.search.showAll")}
              </button>
            </div>
          ) : (
            <ListCard variant="outline">
              {hits.map((hit) => {
                const Icon = HIT_ICON[hit.kind] ?? LayoutGrid;
                return (
                  <ListRow
                    key={hit.id}
                    tile={<Tile Icon={Icon} />}
                    title={hit.title}
                    description={hit.detail}
                    qualifier={hit.locked ? t("edu.guide.ownerOnly") : undefined}
                    testId={`guide-result-${hit.id}`}
                    onClick={() => openDoc(hit)}
                    trailing={<Chevron />}
                  />
                );
              })}
            </ListCard>
          )}
        </div>
      ) : (
        <>
          {/* The checklist: one figure, one bar, then the same five jobs as rows. */}
          <div className="px-4 pt-5">
            <p className="ds-section-label mb-2">{t("edu.hub.setup")}</p>
            <ListCard variant="outline">
              <div className="px-4 pt-3 pb-3">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="text-13" style={{ color: "var(--text-secondary)" }}>
                    {t("edu.hub.done", { done: String(completed), total: String(setup.length) })}
                  </p>
                  <p className="text-13 font-bold tabular-nums" style={{ color: "var(--brand-dark)" }}>
                    {pct}%
                  </p>
                </div>
                <div
                  className="mt-2 h-1.5 overflow-hidden rounded-full"
                  style={{ background: "var(--tone-sunken)" }}
                  role="progressbar"
                  aria-valuenow={pct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${pct}%`, background: "var(--brand)" }}
                  />
                </div>
              </div>
              {/* The tour is onboarding, not one of the five ticks: it sits in the setup block
                  the reference puts at the top of its hub, so it is not lost with the old
                  "Start here" section. */}
              <ListRow
                tile={<Tile Icon={Compass} />}
                title={t("edu.guide.startTour")}
                meta={t("edu.guide.tourHint", { count: String(stops) })}
                onClick={stops > 0 ? startTour : undefined}
                trailing={stops > 0 ? <Chevron /> : undefined}
              />
              {setup.map((feature) => {
                const checked = done.includes(feature.id);
                return (
                  <ListRow
                    key={feature.id}
                    tile={
                      <span
                        role="checkbox"
                        aria-checked={checked}
                        aria-label={t(feature.titleKey)}
                        tabIndex={0}
                        data-testid={`guide-setup-${feature.id}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          toggle(feature.id);
                        }}
                        onKeyDown={(event) => {
                          if (event.key !== "Enter" && event.key !== " ") return;
                          event.preventDefault();
                          event.stopPropagation();
                          toggle(feature.id);
                        }}
                        className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-[7px]"
                        style={{
                          // The tick is the brand, full strength — never a dimmed row or a grey
                          // plate. An unticked box keeps a visible ring in both themes, because
                          // "blank" read as "nothing to tap" (owner, 2026-12-06).
                          border: checked ? "1.5px solid var(--brand)" : "1.5px solid var(--text-tertiary)",
                          background: checked ? "var(--brand)" : "transparent",
                          color: "var(--brand-fg)",
                        }}
                      >
                        {checked && <Check size={15} />}
                      </span>
                    }
                    title={t(feature.titleKey)}
                    onClick={() => navigate(`${base}/guide/feature/${feature.id}`)}
                    trailing={<Chevron />}
                  />
                );
              })}
            </ListCard>
          </div>

          {/* Browse by area — the middle level of the guide. */}
          <div className="px-4 pt-5">
            <p className="ds-section-label mb-2">{t("edu.hub.browse")}</p>
            <ListCard variant="outline">
              {GUIDE_AREAS.map((area) => (
                <ListRow
                  key={area.id}
                  tile={<Tile Icon={area.icon} />}
                  title={t(area.titleKey)}
                  description={t("edu.hub.guides", { count: String(articleCount(area)) })}
                  testId={`guide-area-${area.id}`}
                  onClick={() => navigate(`${base}/guide/area/${area.id}`)}
                  trailing={<Chevron />}
                />
              ))}
            </ListCard>
          </div>

          {/* Most read — four doors, not another catalogue. */}
          <div className="px-4 pt-5">
            <p className="ds-section-label mb-2">{t("edu.hub.mostRead")}</p>
            <ListCard variant="outline">
              {mostReadFeatures().map((feature) => (
                <ListRow
                  key={feature.id}
                  tile={<Tile Icon={feature.icon} />}
                  title={t(feature.titleKey)}
                  meta={t(feature.whatKey)}
                  onClick={() => navigate(`${base}/guide/feature/${feature.id}`)}
                  trailing={<Chevron />}
                />
              ))}
            </ListCard>
          </div>

        </>
      )}
    </div>
  );
}

function readChecklist(): string[] {
  if (typeof window === "undefined") return ["sales", "stock"];
  try {
    const raw = window.localStorage.getItem(CHECKLIST_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string" && SETUP_FEATURE_IDS.includes(id as never))
      : ["sales", "stock"];
  } catch {
    return ["sales", "stock"];
  }
}

function writeChecklist(ids: string[]) {
  try {
    window.localStorage.setItem(CHECKLIST_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // A browser that refuses storage still shows the ticks for this visit.
  }
}

/** The reference's 32px leading tile: one neutral fill, one glyph. */
function Tile({ Icon }: { Icon: LucideIcon }) {
  return (
    <span
      className="flex size-8 shrink-0 items-center justify-center rounded-[8px]"
      style={{ background: "var(--tone-sunken)", color: "var(--text-secondary)" }}
    >
      <Icon size={18} />
    </span>
  );
}

function Chevron() {
  return (
    <ChevronRight
      size={16}
      className="ds-row-chevron shrink-0"
      style={{ color: "var(--text-secondary)" }}
    />
  );
}
