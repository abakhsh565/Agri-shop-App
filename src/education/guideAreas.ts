import { Building2, Package, ShoppingBag, Users, Wallet, type LucideIcon } from "lucide-react";
import type { I18nKey } from "@/lib/i18n";
import {
  FAQS,
  FEATURES,
  TUTORIALS,
  WORKFLOWS,
  featureById,
  type FaqItem,
  type Feature,
  type Tutorial,
  type Workflow,
} from "@/education/model";

/**
 * The areas the App guide is browsed by.
 *
 * WHY THESE FIVE. The reference guide organises itself the way the app's own menu does — a
 * short list of parts of the business, each a screen of its own — rather than by the guide's
 * internal kinds (a capability, a video, a flow). The labels are the menu's own headings, so
 * a reader who has seen More already knows what each row contains before opening it.
 *
 * NOTHING IS INVENTED HERE. Every area names ids that already exist in `education/model`, and
 * every article an area lists is one of those existing entries. An id that stops existing is
 * simply absent from the screen (the helpers filter), so the taxonomy can never point at a
 * capability the app no longer has.
 */
export interface GuideArea {
  id: string;
  /** The menu heading this area answers to — one string, in both languages. */
  titleKey: I18nKey;
  icon: LucideIcon;
  featureIds: string[];
}

export const GUIDE_AREAS: GuideArea[] = [
  { id: "sales", titleKey: "more.group.sales", icon: ShoppingBag, featureIds: ["sales", "customers"] },
  { id: "stock", titleKey: "more.group.stock", icon: Package, featureIds: ["stock", "purchases"] },
  { id: "money", titleKey: "more.group.money", icon: Wallet, featureIds: ["finance", "reports", "alerts"] },
  { id: "team", titleKey: "more.group.team", icon: Users, featureIds: ["staff"] },
  { id: "business", titleKey: "more.group.business", icon: Building2, featureIds: ["branches", "assistant"] },
];

export function areaById(id: string | undefined): GuideArea | undefined {
  return id ? GUIDE_AREAS.find((area) => area.id === id) : undefined;
}

export function featuresIn(area: GuideArea): Feature[] {
  return area.featureIds.map(featureById).filter((f): f is Feature => Boolean(f));
}

export function workflowsIn(area: GuideArea): Workflow[] {
  return WORKFLOWS.filter((workflow) => area.featureIds.includes(workflow.featureId));
}

export function tutorialsIn(area: GuideArea): Tutorial[] {
  const ids = new Set(workflowsIn(area).map((workflow) => workflow.id));
  return TUTORIALS.filter((tutorial) => tutorial.workflowId && ids.has(tutorial.workflowId));
}

export function faqsIn(area: GuideArea): FaqItem[] {
  return FAQS.filter((faq) =>
    // A question can be about the whole app rather than one capability ("why can I not open
    // something?"). It still belongs on an area screen instead of disappearing with the hub's
    // old questions block: Team is the area that explains access.
    faq.featureId ? area.featureIds.includes(faq.featureId) : area.id === "team",
  );
}

/** Everything on an area's screen: capabilities, flows and recordings. */
export function articleCount(area: GuideArea): number {
  return featuresIn(area).length + workflowsIn(area).length + tutorialsIn(area).length;
}

/**
 * The five things a new shop sets up, in the order the work happens.
 *
 * They are capability ids, not a second list of copy: the checklist's label is the feature's
 * own title, and its destination is that feature's guide page, so the tick and the article
 * can never describe different jobs.
 */
export const SETUP_FEATURE_IDS = ["sales", "stock", "customers", "finance", "staff"] as const;

export function setupFeatures(): Feature[] {
  return SETUP_FEATURE_IDS.map(featureById).filter((f): f is Feature => Boolean(f));
}

/** What a first-time owner most often opens. */
export const MOST_READ_FEATURE_IDS = ["sales", "customers", "finance", "reports"] as const;

export function mostReadFeatures(): Feature[] {
  return MOST_READ_FEATURE_IDS.map(featureById).filter((f): f is Feature => Boolean(f));
}
