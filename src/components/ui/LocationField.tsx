import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { MapPin, LocateFixed, ChevronRight, X } from "lucide-react";
import Sheet from "@/components/ui/Sheet";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import Button from "@/components/ui/Button";
import { useT } from "@/lib/i18n";
import { useThemeStore } from "@/stores/themeStore";
import { usePickedLocation } from "@/lib/usePickedLocation";
import { requestLocation } from "@/lib/appPermissions";
import {
  GeoError,
  MIN_SEARCH_LENGTH,
  mapProvider,
  reverseInPakistan,
  type PickedPlace,
} from "@/lib/geo";

/**
 * Where something is — chosen on a map, never typed.
 *
 * THE RULE, IN ONE COMPONENT. A typed address is not a location: "near the bus stop, Chak 42"
 * cannot be routed to and two people write it two ways. So this field has NO text input for the
 * location itself. What it offers is a search (which asks a map service), a list of what that
 * service found, and a "use my current location" action — and what it hands back is a point plus
 * the address the SERVICE returned (`lib/geo.ts`), never a string assembled from a keyboard.
 *
 * TWO WAYS IN, ONE PICKER. By default the picker opens as the app's bottom sheet, which keeps a
 * form's state exactly where it was. With `pagePicker` the same search is a page of its own
 * (`/pick-location`), and the choice travels back through the router instead of a sheet that
 * stays mounted — the shape a screen with room for a result list wants.
 *
 * PAKISTAN, TWICE. The search asks for `countrycodes=pk` and every row that comes back is checked
 * against the service's own `country_code`; a coordinate from the phone is reverse-geocoded and
 * checked the same way. When nothing in Pakistan matches, the screen says exactly that instead of
 * showing a neighbouring country's result. The database refuses the same thing again (0172), so a
 * point outside the country cannot be stored even if this screen is wrong.
 */
interface LocationFieldProps {
  /** The picked place, or null when there is none yet. */
  value: PickedPlace | null;
  onChange: (place: PickedPlace | null) => void;
  /** The field's label. Defaults to the word for the thing being located. */
  label?: string;
  /** One line under the label, for the reason — optional, and never a second instruction. */
  hint?: string;
  disabled?: boolean;
  /**
   * Open the picker as a page rather than the bottom sheet. The card also carries the
   * Add/Edit control inside it in this mode, because the page is the whole process there.
   */
  pagePicker?: boolean;
  /**
   * A second control to carry beside Add/Update in `pagePicker` mode — the branch screen's
   * "Remove location", which has to live next to the thing it removes rather than three rows
   * below it, and must not become a bare cross in the address line.
   */
  extraAction?: ReactNode;
  /**
   * Where the picker should send the choice back to, when the screen that opened it is not
   * simply "this address".
   *
   * A sheet cannot be returned to by path alone: it is unmounted while the picker is on screen
   * and is reopened by what the address says, so the step it must reopen on travels in the query
   * (`?setupFlow=1`). Without this the picker would come back to the bare screen and the sheet
   * would be gone — the owner would lose the name they had already typed.
   */
  returnTo?: string;
  testId?: string;
}

/** Nominatim's usage policy asks for light use; one search per pause is what that means. */
const SEARCH_DEBOUNCE_MS = 500;
/** The same floor the provider applies, imported rather than restated so the two cannot drift. */
const MIN_QUERY = MIN_SEARCH_LENGTH;

export default function LocationField({ value, onChange, label, hint, disabled, pagePicker = false, extraAction, returnTo, testId }: LocationFieldProps) {
  const t = useT();
  const isUrdu = useThemeStore((s) => s.language) === "ur";
  const provider = mapProvider();
  const navigate = useNavigate();
  const routeLocation = useLocation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<PickedPlace[]>([]);
  /** `idle` is "nothing asked yet", which is not the same as a search that found nothing. */
  const [state, setState] = useState<"idle" | "searching" | "empty" | "unreachable" | "locating" | "outside" | "denied">("idle");
  const searchSeq = useRef(0);

  // A place the page picker handed back. The form this field belongs to applies it here, so the
  // page needs no knowledge of who opened it — see `lib/usePickedLocation`.
  usePickedLocation(onChange);

  // One search per pause in typing. The sequence number matters: a slow answer to an earlier
  // query must not overwrite the results of a later one.
  useEffect(() => {
    if (!open) return;
    const text = query.trim();
    if (text.length < MIN_QUERY) {
      setHits([]);
      setState("idle");
      return;
    }
    const seq = ++searchSeq.current;
    const timer = setTimeout(async () => {
      setState("searching");
      try {
        const found = await provider.search(text);
        if (seq !== searchSeq.current) return;
        setHits(found);
        setState(found.length ? "idle" : "empty");
      } catch (e) {
        if (seq !== searchSeq.current) return;
        setHits([]);
        // "Could not reach the map" and "the map found nothing" need different words, so they are
        // different states rather than one empty list.
        setState(e instanceof GeoError && e.kind === "unreachable" ? "unreachable" : "unreachable");
      }
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query, open, provider]);

  function close() {
    setOpen(false);
    setQuery("");
    setHits([]);
    setState("idle");
  }

  function pick(place: PickedPlace) {
    onChange(place);
    close();
  }

  async function useCurrentLocation() {
    if (!navigator.geolocation) {
      setState("unreachable");
      return;
    }
    setState("locating");
    // Ask through the registry first. A refused permission used to arrive at the same
    // "unreachable" line as a dead connection, sending the person to check their network for a
    // setting only Android can change. The registry asks once, remembers the answer, and the
    // state below says whose turn it is.
    const access = await requestLocation();
    if (access !== "granted") {
      setState("denied");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const point = { lat: position.coords.latitude, lng: position.coords.longitude };
        const check = await reverseInPakistan(point, provider);
        if (check.status === "outside") { setState("outside"); return; }
        if (check.status === "unreachable") { setState("unreachable"); return; }
        const label = check.address?.split(",")[0]?.trim() || t("location.myLocation");
        pick({
          ...point,
          label,
          address: check.address,
          source: provider.name,
          countryCode: check.countryCode,
        });
      },
      () => setState("unreachable"),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }

  /**
   * The page shape: the picker is its own screen, so it is opened as one.
   *
   * The return trip carries the WHOLE address, query included, and not just the path: the screen
   * that opened this may be one that reopens itself from a marker in the query, and handing back
   * a bare path would silently strip the very parameter that tells it to come back at all.
   */
  function openPickerPage() {
    navigate("/pick-location", { state: { from: returnTo ?? `${routeLocation.pathname}${routeLocation.search}`, value } });
  }

  /*
   * The card is the tap target only in sheet mode.
   *
   * With `pagePicker` the picker is a screen of its own, so the card becomes a plain box and ONE
   * control inside it — Update, or Add while nothing is pinned — is what opens it. A card that
   * opens a screen on any tap says the place itself is editable, and the address inside it then
   * reads like a field; it is not one, and the finger should go to the control that really
   * changes it. `disabled` is honoured by whichever control ends up carrying the tap.
   */
  const cardBody = (
    <>
        {/* A pin, not a picture of one. This tile used to be a 72px snapshot of the map, which
            was the fastest way to catch a pin in the wrong town at a glance — and the basemap it
            came from (OpenStreetMap raster) is no longer the one the picker draws on. Keeping it
            would mean two services and two visual languages behind one decision, so the picture
            went and the pin stayed: the place's own name leads, in the service's words, and the
            map is one tap away where the point can actually be checked. */}
        <span
          className="rounded-[var(--radius-tile)] shrink-0 flex items-center justify-center"
          style={{ width: 72, height: 72, background: "var(--surface)", border: "1px solid var(--divider)" }}
        >
          <MapPin size={22} style={{ color: value ? "var(--brand-dark)" : "var(--text-secondary)" }} />
        </span>

        <span className="min-w-0 flex-1">
          {/* The picked place's own words, so `dir="auto"` as on the result rows above. The two
              fallback sentences are the app's and are covered by the page's direction. */}
          <span
            className="block text-sm font-bold truncate"
            dir={value ? "auto" : undefined}
            style={{ color: value ? "var(--text-primary)" : "var(--text-secondary)" }}
          >
            {value ? value.label : t("location.chooseOnMap")}
          </span>
        {/* The address, when there is one. Empty in `pagePicker` mode there is nothing to say:
            the card says "Choose on the map" and the control below says Add, and the sentence
            about how locations are chosen was a third statement of the same thing on a screen
            where the picker is one tap away and explains itself. */}
        {value && (
          <span
            className="block text-11 mt-0.5 truncate"
            dir="auto"
            style={{ color: "var(--text-secondary)" }}
          >
            {value.address}
          </span>
        )}

        {/* The way to set or change the point, under the address rather than beside it: the
            address is the widest line in the card and it truncates, so a control sharing that row
            sat at a distance from the thing it acts on and moved with the text. Under the line it
            reads as part of the place, and it says Update rather than Edit because this screen
            already has an Edit of its own for something else. Anything the caller needs to say
            about this place — Remove, on the branch screen — travels on the same line. */}
        {pagePicker && (
          <div className="mt-1.5 flex items-center gap-4">
            <button
              type="button"
              disabled={disabled}
              onClick={openPickerPage}
              className="text-12 font-bold text-start ds-pressable disabled:opacity-50"
              style={{ color: "var(--brand-dark)" }}
              data-testid={testId ? `${testId}-open` : undefined}
            >
              {value ? t("location.update") : t("location.add")}
            </button>
            {extraAction}
          </div>
        )}
        </span>

        {/* The clear control belongs to the sheet mode only. With `pagePicker` the card carries
            Add/Edit INSIDE it and the whole card opens the picker, so a third control beside them
            says the same thing a third way and crowds the address line it sits next to — and on a
            shop's branch page a stray X beside the address reads as "delete this branch", which is
            the one thing on this screen that must not look accidental. */}
        {value && !pagePicker && (
          <span
            role="button"
            tabIndex={0}
            aria-label={t("location.clear")}
            onClick={(e) => { e.stopPropagation(); onChange(null); }}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.stopPropagation(); onChange(null); } }}
            className="shrink-0 w-8 h-8 rounded-full flex items-center justify-center"
            style={{ background: "var(--surface)", border: "1px solid var(--divider)" }}
            data-testid={testId ? `${testId}-clear` : undefined}
          >
            <X size={14} style={{ color: "var(--text-secondary)" }} />
          </span>
        )}
    </>
  );

  const cardStyle = { background: "var(--surface-2)", border: "1px solid var(--divider)" };

  return (
    <div data-testid={testId}>
      <p className="ds-section-label mb-2" style={{ color: "var(--text-secondary)" }}>
        {label ?? t("location.fieldLabel")}
      </p>

      {pagePicker ? (
        <div
          className="w-full rounded-[var(--radius-card)] p-3.5 flex items-center gap-4"
          style={cardStyle}
        >
          {cardBody}
        </div>
      ) : (
        <button
          type="button"
          disabled={disabled}
          onClick={() => setOpen(true)}
          className="w-full rounded-[var(--radius-card)] p-3 text-start flex items-center gap-3.5 ds-pressable disabled:opacity-50"
          style={cardStyle}
          data-testid={testId ? `${testId}-open` : undefined}
        >
          {cardBody}
        </button>
      )}
      {/*
       * The hint is only drawn once there is a place to replace it.
       *
       * Empty, the field's own second line IS the hint ("locations are picked on the map, not
       * typed") — showing it again underneath said the same sentence twice, in the state where a
       * person is looking hardest for what to do. With a place set, that line shows the address
       * instead, so the explanation is no longer on screen and the hint has a job again.
       */}
      {hint && value && <p className="text-11 mt-1" style={{ color: "var(--text-secondary)" }}>{hint}</p>}

      {!pagePicker && (
        <Sheet open={open} title={t("location.sheetTitle")} onClose={close} draggable={true}>
          <div className="flex flex-col gap-3 p-4">
            {/* A search box, not a location box: what is typed here is a QUESTION, and the answer
                is a row below that carries a point. Nothing in this field is ever stored. */}
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("location.searchPlaceholder")}
              className="w-full h-12 rounded-[var(--radius-input)] px-4 text-sm outline-none"
              style={{ background: "var(--field-bg)", color: "var(--text-primary)" }}
              data-testid="location-search"
            />

            <Button variant="outline" size="md" fullWidth onClick={useCurrentLocation} loading={state === "locating"}>
              <span className="inline-flex items-center gap-2">
                <LocateFixed size={16} />
                {t("location.useCurrent")}
              </span>
            </Button>

            {state === "searching" && (
              <p className="text-xs" style={{ color: "var(--text-secondary)" }}>{t("location.searching")}</p>
            )}
            {/* The one sentence the requirement asks for, said exactly as asked. */}
            {state === "empty" && (
              <p className="text-xs" style={{ color: "var(--text-secondary)" }} data-testid="location-empty">
                {t("location.nothingInPakistan")}
              </p>
            )}
            {state === "outside" && (
              <p className="text-xs" style={{ color: "var(--text-secondary)" }} data-testid="location-outside">
                {t("location.outsidePakistan")}
              </p>
            )}
            {state === "unreachable" && (
              <p className="text-xs" style={{ color: "var(--error)" }} data-testid="location-unreachable">
                {t("location.unreachable")}
              </p>
            )}
            {state === "denied" && (
              <p className="text-xs" style={{ color: "var(--error)" }} data-testid="location-denied">
                {t("location.permissionDenied")}
              </p>
            )}

            {hits.length > 0 && (
              <ListCard>
                {hits.map((hit, i) => (
                  <ListRow
                    key={`${hit.lat},${hit.lng},${hit.label}`}
                    onClick={() => pick(hit)}
                    testId={`location-hit-${i}`}
                    /* A chevron, not a tick: a tick on every row says "chosen" about rows that are
                       only being offered, and the one thing this list must not do is suggest a
                       location has been picked when it has not. */
                    trailing={
                      <ChevronRight size={16} className={isUrdu ? "rotate-180" : ""} style={{ color: "var(--text-secondary)" }} />
                    }
                  >
                    {/* `dir="auto"` because these two lines are the SERVICE's words, not the app's:
                        an address can be mostly English with one Urdu street name in it (or the
                        reverse), and read with the interface's direction the odd run lands at the
                        wrong end of the line. `auto` lets each string decide from its own first
                        strong character, which is the only thing that can be right for both. */}
                    <span className="min-w-0 block">
                      <span className="block text-sm font-semibold truncate" dir="auto" style={{ color: "var(--text-primary)" }}>
                        {hit.label}
                      </span>
                      {hit.address && (
                        <span className="block text-11 truncate" dir="auto" style={{ color: "var(--text-secondary)" }}>
                          {hit.address}
                        </span>
                      )}
                    </span>
                  </ListRow>
                ))}
              </ListCard>
            )}

            {/* Required by the service whose data this is, and shown wherever its data appears.
                `bdi dir="ltr"` and not a bare string: the attribution is a fixed English credit with
                a © in front of it, and in an RTL interface the neutral © attaches to the right-hand
                end, so the line rendered as "OpenStreetMap contributors ©" — the credit reordered by
                the language of the screen it is credited on. The <bdi> isolates the run so it reads
                the same in both languages, while the paragraph keeps the page's own alignment. */}
            <p className="text-10" style={{ color: "var(--text-secondary)" }} data-testid="location-attribution">
              <bdi dir="ltr">{provider.attribution}</bdi>
            </p>
          </div>
        </Sheet>
      )}
    </div>
  );
}
