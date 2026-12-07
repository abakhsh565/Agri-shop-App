import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { Users } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import SearchBar from "@/components/ui/SearchBar";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import LogoTile from "@/components/ui/LogoTile";
import Button from "@/components/ui/Button";
import Skeleton from "@/components/ui/Skeleton";
import EmptyState from "@/components/ui/EmptyState";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { useFarmerMessagesStore, type AssignableOfficer } from "@/stores/farmerMessagesStore";

/**
 * Who goes on the visit — a screen of its own, not a sheet on top of the request.
 *
 * WHY. The officer used to be picked from a nested bottom sheet: a sheet inside the visit sheet,
 * over the conversation, with a short list and no room for a role or a search. Choosing a person is
 * a read-down-the-roster job, and the owner asked for it to be its own screen: employees added to
 * this branch, one chosen, Save, and back on the request with the choice kept.
 *
 * WHAT TRAVELS ACROSS THE ROUND TRIP. The visit sheet's unsaved answers (officer, day, time, note)
 * are handed to this screen with `state.draft` and handed back the same way, so stepping out to
 * choose a person never loses a time or a note that was already typed. A cold open of this address
 * has no draft; it still saves the officer, and the request reads it from the visit's own record.
 *
 * The roster comes from `list_assignable_officers`, the same call the old picker used: it is
 * already scoped to the branch the owner is working in, so this screen cannot offer an employee
 * from somewhere else.
 */
interface OfficerDraft {
  officerId: string;
  day: string;
  clock: string;
  note: string;
  /** Kept while the customer visit form sends the owner here and back. */
  purpose?: string;
}

interface PickState {
  returnTo?: string;
  draft?: OfficerDraft;
}

export default function VisitOfficerPage() {
  const t = useT();
  const base = useShellBase();
  const navigate = useNavigate();
  const location = useLocation();
  const { farmerId = "", visitId = "" } = useParams();
  const routeState = (location.state as PickState | null) ?? null;

  const listOfficers = useFarmerMessagesStore((s) => s.listOfficers);

  const [officers, setOfficers] = useState<AssignableOfficer[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(routeState?.draft?.officerId ?? "");

  // Where the request lives once a person is chosen. Stated by the sheet that opened this screen,
  // so the way back lands on the visit request with its sheet open rather than on the chat at the
  // newest message, where the request has to be found again.
  const backTo =
    routeState?.returnTo ??
    (farmerId && visitId ? `${base}/messages/${farmerId}?ask=visit:${visitId}` : `${base}/customers`);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    void listOfficers()
      .then((rows) => {
        if (alive) setOfficers(rows);
      })
      .catch(() => {
        if (alive) setOfficers([]);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [listOfficers]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = q
      ? officers.filter(
          (o) => o.name.toLowerCase().includes(q) || (o.role ?? "").toLowerCase().includes(q),
        )
      : officers;
    return [...rows].sort((a, b) => a.name.localeCompare(b.name));
  }, [officers, query]);

  function save() {
    if (!selected) return;
    // The draft is only sent back when this screen was opened from the request. A cold open has
    // no fields to restore, and sending an empty draft would blank the request's own answers.
    const nextState = routeState?.draft
      ? { visitDraft: { ...routeState.draft, officerId: selected } }
      : undefined;
    navigate(backTo, { state: nextState });
  }

  return (
    <div className="flex flex-col w-full min-h-full flex-1" style={{ background: "var(--background)" }}>
      <StatusBar />
      <NavHeader title={t("messages.assignOfficer")} backTo={backTo} />

      <div className="px-4 pt-1 pb-3" data-testid="visit-officer-screen">
        <p className="text-11 mb-3" style={{ color: "var(--text-secondary)" }}>
          {t("messages.branchEmployees")}
        </p>
        <SearchBar
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onClear={() => setQuery("")}
          placeholder={t("messages.searchEmployees")}
        />
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-4">
        {loading ? (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState icon={Users} title={t("messages.noOfficers")} />
        ) : (
          <ListCard>
            {filtered.map((officer) => {
              const isSelected = officer.user_id === selected;
              return (
                <ListRow
                  key={officer.user_id}
                  tile={<LogoTile name={officer.name} size={36} />}
                  title={officer.name}
                  meta={officer.role}
                  selected={isSelected}
                  onClick={() => setSelected(officer.user_id)}
                  // One control, two states: a radio ring on every row, filled on the chosen one.
                  // A lone check beside empty circles asked the reader to compare two different
                  // marks and infer which one meant "selected".
                  trailing={
                    <span
                      className="size-4 shrink-0 rounded-full border flex items-center justify-center"
                      style={{ borderColor: isSelected ? "var(--brand-dark)" : "var(--field-border)" }}
                    >
                      {isSelected && (
                        <span className="size-2 rounded-full" style={{ background: "var(--brand-dark)" }} />
                      )}
                    </span>
                  }
                  testId={`visit-officer-${officer.user_id}`}
                />
              );
            })}
          </ListCard>
        )}
      </div>

      {/* One save, where the thumb rests. Saving a person is the whole outcome of this screen. */}
      <div
        className="shrink-0 mt-auto px-4 pt-3"
        style={{ borderTop: "1px solid var(--hairline)", paddingBottom: "calc(12px + var(--safe-bottom))" }}
      >
        <Button
          fullWidth
          disabled={!selected || loading}
          onClick={save}
          testId="visit-officer-save"
        >
          {t("common.save")}
        </Button>
      </div>
    </div>
  );
}
