import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ContactRound, Search } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import SearchBar from "@/components/ui/SearchBar";
import LogoTile from "@/components/ui/LogoTile";
import ListCard from "@/components/ui/ListCard";
import Input from "@/components/ui/Input";
import Button from "@/components/ui/Button";
import Skeleton from "@/components/ui/Skeleton";
import EmptyState from "@/components/ui/EmptyState";
import { useT } from "@/lib/i18n";
import { digitsOnlyPhone } from "@/lib/phoneInput";
import {
  ContactPickError,
  listContacts,
  type ContactEntry,
  type PickedContact,
} from "@/lib/contacts";
import { useThemeStore } from "@/stores/themeStore";

type ScreenState =
  | { phase: "loading" }
  | { phase: "ready"; rows: ContactEntry[] }
  | { phase: "unavailable"; reason: "blocked" | "unsupported" | "failed" };

/** A permission dialog the reader never answered must not leave the screen shimmering forever. */
const LOAD_TIMEOUT_MS = 12000;

/**
 * The phone's address book, as its own screen.
 *
 * WHY A SCREEN. The system picker returns one number and closes; it cannot show a searchable list,
 * cannot show which numbers a person has, and cannot select several people for a field that holds
 * several. This screen asks for access at the moment it opens, then lists every number the address
 * book holds. A single-value field takes the tapped row and returns; a multiple-value field keeps
 * the chosen rows and saves them together.
 *
 * The browser has no API to enumerate the address book (its Contact Picker API only opens the
 * system chooser), so that shell lands on the same screen with an honest explanation and a manual
 * name/number form. The installed app is the path that lists contacts.
 */
export default function ContactPickerScreen({
  open,
  multiple = false,
  onClose,
  onPick,
}: {
  open: boolean;
  multiple?: boolean;
  onClose: () => void;
  onPick: (contacts: PickedContact[]) => void;
}) {
  const t = useT();
  const isUrdu = useThemeStore((s) => s.language) === "ur";
  const [state, setState] = useState<ScreenState>({ phase: "loading" });
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [manualName, setManualName] = useState("");
  const [manualPhone, setManualPhone] = useState("");
  const [manualError, setManualError] = useState("");
  // Bumped by "Try again": the load effect re-runs when the phone's permission has changed.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    setQuery("");
    setSelected(new Set());
    setManualName("");
    setManualPhone("");
    setManualError("");
    setState({ phase: "loading" });

    // The OS permission dialog is answered outside this app. If it is dismissed, blocked by a
    // policy, or never resolved, the promise would hang and the screen would show its skeleton
    // for ever — the "empty screen with a light shimmer" the owner saw. A timeout is the only
    // thing that can tell "still waiting" from "never coming".
    timer = setTimeout(() => {
      // Cleared as soon as the list settles, so reaching here means the read never answered.
      if (alive) setState({ phase: "unavailable", reason: "failed" });
    }, LOAD_TIMEOUT_MS);

    listContacts()
      .then((rows) => {
        if (alive) setState({ phase: "ready", rows });
      })
      .catch((error) => {
        if (!alive) return;
        const code = error instanceof ContactPickError ? error.code : "failed";
        setState({
          phase: "unavailable",
          reason: code === "blocked" ? "blocked" : code === "unsupported" ? "unsupported" : "failed",
        });
      })
      .finally(() => {
        if (timer) clearTimeout(timer);
      });

    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [open, attempt]);

  const filtered = useMemo(() => {
    if (state.phase !== "ready") return [];
    const q = query.trim().toLowerCase();
    if (!q) return state.rows;
    return state.rows.filter(
      (row) => row.name.toLowerCase().includes(q) || row.phone.toLowerCase().includes(q),
    );
  }, [query, state]);

  if (!open) return null;

  function choose(row: ContactEntry) {
    if (!multiple) {
      onPick([{ name: row.name, phone: row.phone }]);
      onClose();
      return;
    }
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(row.id)) next.delete(row.id);
      else next.add(row.id);
      return next;
    });
  }

  function saveMultiple() {
    if (state.phase !== "ready") return;
    const rows = state.rows.filter((row) => selected.has(row.id));
    if (rows.length === 0) return;
    onPick(rows.map((row) => ({ name: row.name, phone: row.phone })));
    onClose();
  }

  function useManual() {
    const phone = digitsOnlyPhone(manualPhone);
    if (!phone) {
      setManualError(t("contact.manualRequired"));
      return;
    }
    onPick([{ name: manualName.trim(), phone }]);
    onClose();
  }

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex flex-col"
      style={{ background: "var(--background)", direction: isUrdu ? "rtl" : "ltr" }}
      data-testid="contact-picker-screen"
    >
      <StatusBar />
      <NavHeader title={t("contact.allContacts")} onBack={onClose} backTo="#" />

      <div className="px-4 pb-3">
        <SearchBar
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onClear={() => setQuery("")}
          placeholder={t("contact.searchPlaceholder")}
        />
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-4">
        {state.phase === "loading" ? (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        ) : state.phase === "unavailable" ? (
          <ManualFallback
            reason={state.reason}
            name={manualName}
            phone={manualPhone}
            error={manualError}
            onName={setManualName}
            onPhone={(value) => {
              setManualPhone(digitsOnlyPhone(value));
              setManualError("");
            }}
            onUse={useManual}
            onRetry={() => setAttempt((value) => value + 1)}
          />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={query.trim() ? Search : ContactRound}
            title={query.trim() ? t("contact.noMatches") : t("contact.emptyBook")}
            subtitle={query.trim() ? t("contact.noMatchesHint") : t("contact.emptyBookHint")}
          />
        ) : (
          <div data-testid="contact-picker-list">
          <ListCard className="overflow-hidden">
            {filtered.map((row) => {
              const isSelected = selected.has(row.id);
              return (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => choose(row)}
                  className="w-full min-h-16 flex items-center gap-3 px-4 py-2.5 text-start active:opacity-65"
                  data-testid={`contact-picker-${row.id}`}
                  aria-pressed={multiple ? isSelected : undefined}
                >
                  <LogoTile name={row.name} size={42} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-14 font-semibold truncate" style={{ color: "var(--text-primary)" }}>
                      {row.name}
                    </span>
                    <span className="block text-12 tabular-nums truncate" style={{ color: "var(--text-secondary)" }}>
                      {row.phone}
                    </span>
                  </span>
                  {multiple ? (
                    <span
                      className="size-5 shrink-0 rounded-full grid place-items-center"
                      style={{
                        background: isSelected ? "var(--brand)" : "transparent",
                        border: `1.5px solid ${isSelected ? "var(--brand)" : "var(--field-border)"}`,
                        color: "#0a0a0a",
                      }}
                    >
                      {isSelected && <Check size={13} strokeWidth={3} />}
                    </span>
                  ) : (
                    <span className="text-11 font-semibold shrink-0" style={{ color: "var(--brand-dark)" }}>
                      {t("common.select")}
                    </span>
                  )}
                </button>
              );
            })}
          </ListCard>
          </div>
        )}
      </div>

      {multiple && state.phase === "ready" && selected.size > 0 && (
        <div
          className="shrink-0 px-4 pt-3"
          style={{ borderTop: "1px solid var(--hairline)", paddingBottom: "calc(12px + var(--safe-bottom))" }}
        >
          <Button fullWidth onClick={saveMultiple} testId="contact-picker-save">
            {t("contact.addSelected", { count: String(selected.size) })}
          </Button>
        </div>
      )}
    </div>,
    document.body,
  );
}

function ManualFallback({
  reason,
  name,
  phone,
  error,
  onName,
  onPhone,
  onUse,
  onRetry,
}: {
  reason: "blocked" | "unsupported" | "failed";
  name: string;
  phone: string;
  error: string;
  onName: (value: string) => void;
  onPhone: (value: string) => void;
  onUse: () => void;
  onRetry: () => void;
}) {
  const t = useT();
  return (
    <div className="flex flex-col gap-5 pt-4">
      <div className="flex flex-col items-center text-center gap-2">
        <span
          className="size-14 rounded-full grid place-items-center"
          style={{ background: "var(--tone-sunken)", color: "var(--text-secondary)" }}
        >
          <ContactRound size={24} strokeWidth={1.5} />
        </span>
        <p className="text-15 font-bold" style={{ color: "var(--text-primary)" }}>
          {t(`contact.unavailable.${reason}Title`)}
        </p>
        <p className="text-12 leading-relaxed" style={{ color: "var(--text-secondary)" }}>
          {t(`contact.unavailable.${reason}Body`)}
        </p>
      </div>

      {reason !== "unsupported" && (
        <Button fullWidth onClick={onRetry} testId="contact-picker-retry">
          {t("contact.tryAgain")}
        </Button>
      )}

      <div className="ds-card p-4 flex flex-col gap-3">
        <p className="ds-section-label" style={{ color: "var(--text-secondary)" }}>
          {t("contact.manualTitle")}
        </p>
        <input
          value={name}
          onChange={(event) => onName(event.target.value)}
          placeholder={t("contact.manualName")}
          className="w-full h-11 rounded-[var(--radius-input)] px-4 text-13 outline-none"
          style={{ background: "var(--field-bg)", color: "var(--text-primary)", border: "1px solid var(--field-border)" }}
        />
        <Input
          type="tel"
          value={phone}
          onChange={(event) => onPhone(event.target.value)}
          placeholder="03001234567"
        />
        {error && <p className="text-11" style={{ color: "var(--error)" }}>{error}</p>}
        <Button fullWidth onClick={onUse} testId="contact-picker-manual-use">
          {t("contact.useNumber")}
        </Button>
      </div>
    </div>
  );
}
