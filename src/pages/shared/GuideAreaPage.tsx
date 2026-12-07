import { useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import { ChevronRight, ListOrdered, MessageCircleQuestion, Play } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import AskQuestionSheet from "@/components/education/AskQuestionSheet";
import {
  areaById,
  articleCount,
  faqsIn,
  featuresIn,
  tutorialsIn,
  workflowsIn,
} from "@/education/guideAreas";

/**
 * One area of the guide: every way into that part of the business, on one screen.
 *
 * WHY THIS SCREEN EXISTS. The guide used to be one long page, so "how do I take a payment?"
 * began with scrolling past everything the reader did not ask about. The reference guide
 * answers with three levels — the hub, the area, the article — and this is the middle one:
 * the capabilities, the flows and the recordings that belong to the area that was tapped,
 * and nothing else. An article still opens on its own page, so the reader never loses the
 * thread they were following.
 *
 * The rows use the same list grammar as the hub (leading tile, name, one line of context,
 * chevron), and the counts come from the model, so an area can never promise an article it
 * does not have.
 */
export default function GuideAreaPage() {
  const t = useT();
  const navigate = useNavigate();
  const base = useShellBase();
  const { areaId } = useParams<{ areaId: string }>();
  const [askOpen, setAskOpen] = useState(false);
  const area = areaById(areaId);

  if (!area) return <Navigate to={`${base}/guide`} replace />;

  const features = featuresIn(area);
  const workflows = workflowsIn(area);
  const tutorials = tutorialsIn(area);
  const faqs = faqsIn(area);

  return (
    <div
      className="flex min-h-full w-full flex-col"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid="guide-area"
    >
      <StatusBar />
      {/* Same hierarchy as an article: the module in the bar, the page's own name below it.
          The area title used to live in the bar, so this screen had no heading of its own. */}
      <NavHeader title={t("edu.guide.title")} backTo={`${base}/guide`} />

      <div className="px-4 pt-1">
        <h1 className="text-22 font-bold leading-tight">{t(area.titleKey)}</h1>
        <p className="mt-1.5 text-14 leading-relaxed" style={{ color: "var(--text-secondary)" }}>
          {t("edu.hub.guides", { count: String(articleCount(area)) })}
        </p>
      </div>

      {features.length > 0 && (
        <div className="px-4 pt-4">
          <p className="ds-section-label mb-2">{t("edu.guide.features")}</p>
          <ListCard variant="outline">
            {features.map((feature) => (
              <ListRow
                key={feature.id}
                tile={<Tile Icon={feature.icon} />}
                title={t(feature.titleKey)}
                description={t(feature.whatKey)}
                onClick={() => navigate(`${base}/guide/feature/${feature.id}`)}
                testId={`guide-area-feature-${feature.id}`}
                trailing={<Chevron />}
              />
            ))}
          </ListCard>
        </div>
      )}

      {workflows.length > 0 && (
        <div className="px-4 pt-5">
          <p className="ds-section-label mb-2">{t("edu.guide.workflows")}</p>
          <ListCard variant="outline">
            {workflows.map((workflow) => (
              <ListRow
                key={workflow.id}
                tile={<Tile Icon={ListOrdered} />}
                title={t(workflow.titleKey)}
                meta={t("edu.area.steps", { count: String(workflow.stepKeys.length) })}
                onClick={() => navigate(`${base}/guide/workflow/${workflow.id}`)}
                testId={`guide-area-flow-${workflow.id}`}
                trailing={<Chevron />}
              />
            ))}
          </ListCard>
        </div>
      )}

      {tutorials.length > 0 && (
        <div className="px-4 pt-5">
          <p className="ds-section-label mb-2">{t("edu.tut.watch")}</p>
          <ListCard variant="outline">
            {tutorials.map((tutorial) => (
              <ListRow
                key={tutorial.id}
                tile={<Tile Icon={Play} />}
                title={t(tutorial.titleKey)}
                meta={t("edu.tut.urduNote")}
                onClick={() => navigate(`${base}/guide/tutorial/${tutorial.id}`)}
                testId={`guide-area-video-${tutorial.id}`}
                trailing={<Chevron />}
              />
            ))}
          </ListCard>
        </div>
      )}

      {faqs.length > 0 && (
        <div className="px-4 pt-5 pb-8">
          <p className="ds-section-label mb-2">{t("edu.guide.faq")}</p>
          <ListCard variant="outline">
            {faqs.map((faq) => (
              <ListRow
                key={faq.id}
                title={t(faq.qKey)}
                description={t(faq.aKey)}
                testId={`guide-faq-${faq.id}`}
              />
            ))}
          </ListCard>
        </div>
      )}

      {/* The reference keeps its hub to three groups, so the way to ask is here — on the
          area a question is actually about — instead of a fourth block on the hub. */}
      <div className="px-4 pt-5 pb-8">
        <ListCard variant="outline">
          <ListRow
            icon={MessageCircleQuestion}
            title={t("edu.ask.title")}
            meta={t("edu.ask.hint")}
            onClick={() => setAskOpen(true)}
            testId="guide-ask"
            trailing={<Chevron />}
          />
        </ListCard>
      </div>

      {askOpen && <AskQuestionSheet onClose={() => setAskOpen(false)} />}
    </div>
  );
}

/** The reference's 32px leading tile: one neutral fill, one glyph, no border. */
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
