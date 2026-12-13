import type { ReactNode } from "react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import { useT } from "@/lib/i18n";
import { useThemeStore } from "@/stores/themeStore";
import PersonHero from "@/components/people/PersonHero";
import PersonQuickGrid, { type PersonQuickAction } from "@/components/people/PersonQuickGrid";

/**
 * THE profile screen. One template, rendered by both routes.
 *
 * WHY THIS SHAPE. A shopkeeper opens a person for three questions, in this order: who is this and
 * how do I reach him, what is open between us, and what do I know about him. So the screen is
 * exactly that — identity, the actions he uses on every visit, then titled sections. Nothing is a
 * special case: the connection between his two records is one ordinary section near the bottom,
 * because it is a detail about the record, not the point of the page.
 *
 * WHY BOTH ROUTES RENDER IT. `customers/:id` and `messages/:farmerId/profile` used to be two
 * screens with different headers, different summaries and different orders, so one person looked
 * like two people. Now the order is fixed here and both pages fill in the same sections.
 */
export default function PersonProfileScreen({
  hero,
  quick,
  children,
  right,
  backTo,
  historyBack,
}: {
  hero: React.ComponentProps<typeof PersonHero>;
  quick?: PersonQuickAction[];
  /** The person's sections, in the same order on both records. */
  children?: ReactNode;
  right?: ReactNode;
  backTo?: string;
  historyBack?: boolean;
}) {
  const t = useT();
  const { language } = useThemeStore();
  const isUrdu = language === "ur";

  return (
    <div
      className="flex flex-col w-full min-h-full"
      style={{ background: "var(--background)", direction: isUrdu ? "rtl" : "ltr" }}
    >
      <StatusBar />
      <NavHeader title={t("person.title")} backTo={backTo} historyBack={historyBack} right={right} />
      {/*
        One column, at every width (owner, 2026-12-12): who the person is and how to reach them,
        then their record, top to bottom. The side rail put two columns of facts beside each other
        and made the page read across as well as down.
      */}
      <div className="flex w-full flex-col gap-4 pt-3 pb-8 lg:px-0 lg:pt-4">
        <div className="flex flex-col gap-3.5 px-4 lg:gap-4 lg:px-0">
          <PersonHero {...hero} />
          {quick && quick.length > 0 && <PersonQuickGrid actions={quick} />}
        </div>
        {/* Every section of the record stays in the right column, in its own order: without this
            wrapper each section became its own grid item and the second one landed back under
            the identity card. */}
        <div className="flex flex-col gap-4 lg:min-w-0">{children}</div>
      </div>
    </div>
  );
}
