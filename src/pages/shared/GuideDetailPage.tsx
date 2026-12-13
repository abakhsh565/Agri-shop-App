import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowUpRight, Check, ChevronRight, Lightbulb, Play } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import {
  FEATURES,
  TUTORIALS,
  WORKFLOWS,
  currentEduRole,
  featureById,
  featurePath,
  tutorialById,
} from "@/education/model";
import { GUIDE_AREAS, featuresIn } from "@/education/guideAreas";

/**
 * One guide article — the reference's article screen, in the app's own language.
 *
 * THE ORDER IS THE REFERENCE'S. The meta line says where this article sits and how far the
 * reader has got; the steps are numbered, tickable rows; a callout says why the job matters;
 * one full-width button goes to the real screen; then "Was this helpful?", then the other
 * guides in the same area. Everything on the page answers one question at a time, which is
 * what makes the reference readable at arm's length.
 *
 * THE TICKS ARE THE READER'S, NOT THE APP'S. A step ticked here records study, not work: it is
 * kept on this device (`agri_guide_steps_v1:<article>`), keyed by the article, and it never
 * writes to the database. The same is true of "Was this helpful?" — one local answer per
 * article, so the reader can change their mind without a form.
 *
 * WHY A PAGE AND NOT A SHEET. A row in the guide used to jump at the live screen, which skipped
 * the explanation a new owner needs. Every article is addressable, so a link, a search result
 * and a related row all land on the same page, with the one door to the real screen at the end.
 */
type DetailKind = "feature" | "tutorial" | "workflow" | "step";

export default function GuideDetailPage() {
  const t = useT();
  const navigate = useNavigate();
  const base = useShellBase();
  const role = currentEduRole();
  const params = useParams<{ kind?: string; id?: string; workflowId?: string; step?: string }>();
  const kind = (params.kind ?? "") as DetailKind;
  const id = params.id ?? "";

  const stepWorkflow = params.workflowId ? WORKFLOWS.find((w) => w.id === params.workflowId) : undefined;
  const stepIndex = stepWorkflow ? Number(params.step) - 1 : -1;
  const stepKey = stepWorkflow && stepIndex >= 0 ? stepWorkflow.stepKeys[stepIndex] : undefined;

  const feature = kind === "feature" ? FEATURES.find((f) => f.id === id) : undefined;
  const tutorial = kind === "tutorial" ? tutorialById(id) : undefined;
  const workflow = kind === "workflow" ? WORKFLOWS.find((w) => w.id === id) : undefined;

  const ownerOfTutorial = tutorial ? WORKFLOWS.find((w) => w.id === tutorial.workflowId) : undefined;
  const subject =
    feature ??
    (workflow ? featureById(workflow.featureId) : undefined) ??
    (ownerOfTutorial ? featureById(ownerOfTutorial.featureId) : undefined) ??
    (stepWorkflow ? featureById(stepWorkflow.featureId) : undefined);

  const title = feature
    ? t(feature.titleKey)
    : tutorial
      ? t(tutorial.titleKey)
      : workflow
        ? t(workflow.titleKey)
        : stepKey
          ? t(stepKey)
          : "";

  const path = subject ? featurePath(subject, role) : null;

  // A capability article has no flow of its own, so it borrows its first real workflow's
  // steps. Without them "Sales" was an article with no instruction — just a tip and a button
  // (owner, 2026-12-06: "why are not the more detail about this screen").
  const subjectWorkflow = subject ? WORKFLOWS.find((w) => w.featureId === subject.id) : undefined;
  const steps = tutorial?.stepKeys ?? workflow?.stepKeys ?? stepWorkflow?.stepKeys ?? subjectWorkflow?.stepKeys ?? [];

  // The recording that belongs to this context: the article's own, or the walkthrough of the
  // capability it is about ("how to make a sale" on the Sales screen). One video per article,
  // never the same file twice.
  const subjectTutorial =
    tutorial ??
    (subject
      ? TUTORIALS.find((entry) => {
          const owner = WORKFLOWS.find((w) => w.id === entry.workflowId);
          return owner?.featureId === subject.id;
        })
      : undefined);

  const area = subject ? GUIDE_AREAS.find((entry) => entry.featureIds.includes(subject.id)) : undefined;
  const related = area && subject ? featuresIn(area).filter((f) => f.id !== subject.id).slice(0, 2) : [];

  /** One key per article on this device; a step route is its flow's article. */
  const articleKey = `${kind}:${id || params.workflowId || ""}`;
  const [done, setDone] = useState<string[]>(() => readList(STEPS_STORAGE, articleKey));
  const [helpful, setHelpful] = useState<string | null>(() => readValue(HELPFUL_STORAGE, articleKey));

  useEffect(() => {
    setDone(readList(STEPS_STORAGE, articleKey));
    setHelpful(readValue(HELPFUL_STORAGE, articleKey));
  }, [articleKey]);

  function toggle(index: number) {
    const key = String(index);
    setDone((current) => {
      const next = current.includes(key) ? current.filter((value) => value !== key) : [...current, key];
      writeList(STEPS_STORAGE, articleKey, next);
      return next;
    });
  }

  function answer(value: "yes" | "no") {
    setHelpful(value);
    writeValue(HELPFUL_STORAGE, articleKey, value);
  }

  if (!title) {
    return (
      <div className="flex min-h-full w-full flex-col" style={{ background: "var(--background)" }} data-testid="guide-detail">
        <StatusBar />
        <NavHeader title={t("edu.guide.title")} backTo={`${base}/guide`} />
        <p className="px-5 py-8 text-14" style={{ color: "var(--text-secondary)" }} data-testid="guide-detail-missing">
          {t("edu.detail.missing")}
        </p>
      </div>
    );
  }

  const stepsDone = done.length;
  const progressPct =
    steps.length === 0 ? 0 : Math.round((Math.min(stepsDone, steps.length) / steps.length) * 100);

  return (
    <div
      className="flex min-h-full w-full flex-col"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid="guide-detail"
    >
      <StatusBar />
            <NavHeader
        title={t("edu.guide.title")}
        backTo={area ? `${base}/guide/area/${area.id}` : `${base}/guide`}
      />

      {/* ── The article header ───────────────────────────────────────────────────────
          The bar above names the module; this block names the article. Area first as a quiet
          eyebrow, then the title at page size, then one sentence of purpose, then the reader's
          own progress — four levels instead of the old paragraph that piled all of it into one
          12px line. */}
      <div className="px-4 pt-1">
        {area && (
          <p
            className="text-11 font-semibold uppercase tracking-[0.08em]"
            style={{ color: "var(--brand-dark)" }}
          >
            {t(area.titleKey)}
          </p>
        )}
        <h1 className="mt-1 text-22 font-bold leading-tight">{title}</h1>
        {subject && (
          <p className="mt-2 text-14 leading-relaxed" style={{ color: "var(--text-secondary)" }}>
            {t(subject.whatKey)}
          </p>
        )}
        {steps.length > 0 && (
          <div className="mt-3">
            {/* One statement of progress, not two: the count is the fact, the bar is its
                shape. The percent beside it repeated the same number (owner, 2026-12-06). */}
            <p className="text-11" style={{ color: "var(--text-secondary)" }}>
              {t("edu.detail.progress", {
                done: String(Math.min(stepsDone, steps.length)),
                total: String(steps.length),
              })}
            </p>
            <div
              className="mt-1.5 h-1.5 overflow-hidden rounded-full"
              style={{ background: "var(--tone-sunken)" }}
              role="progressbar"
              aria-valuenow={progressPct}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className="h-full rounded-full transition-[width] duration-300"
                style={{ width: `${progressPct}%`, background: "var(--brand)" }}
              />
            </div>
          </div>
        )}
      </div>


      {/* ── The steps: numbered, and tickable so the reader can follow along ───────── */}
      {steps.length > 0 && (
        <div className="px-4 pt-4">
          <p className="ds-section-label mb-2">{t("edu.detail.steps")}</p>
          <ListCard variant="outline">
            {steps.map((key, index) => {
              const checked = done.includes(String(index));
              return (
                <ListRow
                  key={key}
                  tile={
                    <span
                      className="flex size-6 shrink-0 items-center justify-center rounded-full text-11 font-bold"
                      style={{
                        background: checked ? "var(--brand)" : "var(--tone-sunken)",
                        color: checked ? "var(--brand-fg)" : "var(--text-secondary)",
                      }}
                    >
                      {checked ? <Check size={13} /> : index + 1}
                    </span>
                  }
                  onClick={() => toggle(index)}
                  testId={`guide-step-${index + 1}`}
                >
                  {/* The instruction wraps instead of ellipsizing: a step cut at "or s…" is
                      not an instruction. `children` gives the row its taller, top-aligned
                      shape while the primitive still owns padding and the separator. */}
                  <p
                    className="text-14"
                    style={{
                      color: checked ? "var(--text-secondary)" : "var(--text-primary)",
                      lineHeight: 1.45,
                    }}
                  >
                    {t(key)}
                  </p>
                </ListRow>
              );
            })}
          </ListCard>
        </div>
      )}

      {/* ── The recording: this answer's own, or its screen's walkthrough ────────────
          It sits BELOW the steps now. The written instruction is what the reader acts on; the
          recording is the demonstration of it, and the reference's area screen already lists
          the video as a row of its own. Constrained width keeps a portrait recording from
          becoming a full-screen wall between two paragraphs. */}
      {subjectTutorial && (
        <div className="px-4 pt-5">
          <p className="ds-section-label mb-2">{t("edu.tut.watch")}</p>
          <div className="ds-card p-3">
            {!tutorial && (
              <p className="text-14 font-semibold" style={{ color: "var(--text-primary)" }}>
                {t(subjectTutorial.titleKey)}
              </p>
            )}
            <video
              className="mx-auto mt-2 w-full max-w-[240px] rounded-[12px]"
              style={{ background: "var(--tone-sunken)", aspectRatio: "390 / 844" }}
              src={subjectTutorial.file}
              poster={subjectTutorial.poster}
              controls
              playsInline
              preload="metadata"
              data-testid={`tutorial-video-${subjectTutorial.id}`}
            />
            <p className="mt-2 text-11" style={{ color: "var(--text-tertiary)" }}>
              {t("edu.tut.urduNote")}
            </p>
          </div>
        </div>
      )}

      {/* ── Why this matters, the one thing worth reading twice ───────────────────── */}
      {subject && (
        <div
          className="mx-4 mt-4 flex items-start gap-3 rounded-[12px] p-3"
          style={{ background: "var(--tone-sunken)" }}
        >
          <Lightbulb size={18} className="mt-0.5 shrink-0" style={{ color: "var(--text-secondary)" }} />
          <p className="text-13" style={{ color: "var(--text-secondary)", lineHeight: 1.5 }}>
            {t(subject.whyKey)}
          </p>
        </div>
      )}

      {/* ── The one door to the real screen, only when it is this person's ────────── */}
      <div className="px-4 pt-5">
        {path ? (
          <button
            type="button"
            onClick={() => navigate(`${base}${path}`)}
            className="ds-btn-brand h-12 w-full text-14 font-bold"
            data-testid="guide-detail-open"
          >
            <span className="me-1.5">{t("edu.detail.open")}</span>
            <ArrowUpRight size={16} />
          </button>
        ) : (
          <p className="text-center text-12" style={{ color: "var(--text-secondary)" }} data-testid="guide-detail-locked">
            {t("edu.guide.ownerOnly")}
          </p>
        )}
      </div>

      {/* ── Was this helpful? ─────────────────────────────────────────────────────── */}
      <div className="px-4 pt-5">
        <p className="ds-section-label mb-2">{t("edu.detail.helpful")}</p>
        {helpful ? (
          <p className="text-13" style={{ color: "var(--text-secondary)" }} data-testid="guide-helpful-thanks">
            {helpful === "yes" ? t("edu.detail.thanksYes") : t("edu.detail.thanksNo")}
          </p>
        ) : (
          <div className="flex gap-2">
            {(["yes", "no"] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => answer(value)}
                aria-pressed={helpful === value}
                data-testid={`guide-helpful-${value}`}
                className="ds-chip"
              >
                {value === "yes" ? t("edu.detail.yes") : t("edu.detail.no")}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* ── The other guides in this area ─────────────────────────────────────────── */}
      {area && related.length > 0 && (
        <div className="px-4 pt-5 pb-8">
          <p className="ds-section-label mb-2">
            {t("edu.detail.more", { area: t(area.titleKey) })}
          </p>
          <ListCard variant="outline">
            {related.map((entry) => (
              <ListRow
                key={entry.id}
                icon={entry.icon}
                title={t(entry.titleKey)}
                meta={t(entry.whatKey)}
                onClick={() => navigate(`${base}/guide/feature/${entry.id}`)}
                trailing={
                  <ChevronRight
                    size={14}
                    className="ds-row-chevron shrink-0"
                    style={{ color: "var(--text-secondary)" }}
                  />
                }
              />
            ))}
          </ListCard>
        </div>
      )}

      {/* A recording without a capability link still offers its player above; nothing else on
          this page pretends to be a control. */}
      {tutorial && !subject && (
        <div className="px-4 pb-6">
          <ListRow icon={Play} title={t("edu.tut.covers")} meta={t("edu.tut.urduNote")} />
        </div>
      )}
    </div>
  );
}

const STEPS_STORAGE = "agri_guide_steps_v1";
const HELPFUL_STORAGE = "agri_guide_helpful_v1";

function readList(prefix: string, key: string): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(`${prefix}:${key}`);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === "string") : [];
  } catch {
    return [];
  }
}

function writeList(prefix: string, key: string, values: string[]) {
  try {
    window.localStorage.setItem(`${prefix}:${key}`, JSON.stringify(values));
  } catch {
    // Private mode still keeps the ticks for this visit.
  }
}

function readValue(prefix: string, key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(`${prefix}:${key}`);
  } catch {
    return null;
  }
}

function writeValue(prefix: string, key: string, value: string) {
  try {
    window.localStorage.setItem(`${prefix}:${key}`, value);
  } catch {
    // Same: the answer shows for this visit.
  }
}
