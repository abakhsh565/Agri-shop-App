import { useNavigate } from "react-router-dom";
import { FileQuestion } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import EmptyState from "@/components/ui/EmptyState";
import { useT } from "@/lib/i18n";

/**
 * A record's screen when the record is gone.
 *
 * A detail route can outlive its record: the row was deleted here or on another phone, or a
 * notification opened a link to something that has since been removed. The screens used to
 * return `null` in that case, which is a blank page with no way out — the exact dead end the
 * owner reported. This draws the header, says plainly that the record is no longer there, and
 * offers the list it belonged to.
 *
 * The caller's `backTo` is also the list route, so the button and the header arrow lead to the
 * same place; `replace` keeps the dead route out of the back stack.
 */
export default function MissingRecord({ title, backTo }: { title: string; backTo: string }) {
  const t = useT();
  const navigate = useNavigate();

  return (
    <div className="flex flex-col w-full min-h-full" style={{ background: "var(--background)" }}>
      <StatusBar />
      {/* The arrow always leaves a dead route. `navigateBack` can prefer a history step that no
          longer exists after a redirect, which is the "back does nothing" the owner reported. */}
      <NavHeader title={title} backTo={backTo} onBack={() => navigate(backTo, { replace: true })} />
      <EmptyState
        icon={FileQuestion}
        title={t("common.recordUnavailable")}
        subtitle={t("common.recordUnavailableHint")}
        action={{
          label: t("common.backToList"),
          onClick: () => navigate(backTo, { replace: true }),
        }}
      />
    </div>
  );
}
