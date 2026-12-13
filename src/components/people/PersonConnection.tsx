import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, Check, Smartphone, UserRound } from "lucide-react";
import Sheet from "@/components/ui/Sheet";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import ListRow from "@/components/ui/ListRow";
import Skeleton from "@/components/ui/Skeleton";
import { tNow, useT } from "@/lib/i18n";
import { useUIStore } from "@/stores/uiStore";
import { useCustomersStore } from "@/stores/customersStore";
import { useShellBase } from "@/lib/useShellBase";
import {
  createCustomerFromFarmer,
  fetchCustomerFarmerLink,
  fetchDeliverySettings,
  fetchFarmerCustomerLink,
  linkCustomerFarmer,
  listLinkableFarmers,
  saveDeliverySetting,
  unlinkCustomerFarmer,
  type CustomerSummary,
  type DeliveryGroup,
  type FarmerSummary,
  type LinkState,
} from "@/lib/customerFarmer";

/** The four kinds of update a connected pair can send each other. */
const PREF_GROUPS: { group: DeliveryGroup; labelKey: string; hintKey: string }[] = [
  { group: "payment_reminder", labelKey: "pref.payments", hintKey: "pref.paymentsHint" },
  { group: "visit_update", labelKey: "pref.visits", hintKey: "pref.visitsHint" },
  { group: "farmer_message", labelKey: "pref.messages", hintKey: "pref.messagesHint" },
  { group: "customer_update", labelKey: "pref.offers", hintKey: "pref.offersHint" },
];

interface Candidate {
  id: string;
  name: string;
  phone: string;
  extra: string | null;
  samePhone: boolean;
  takenBy: string | null;
}

export interface PersonConnectionController {
  mode: "customer" | "farmer";
  state: LinkState | null;
  other: { id: string; name: string; phone: string; village?: string | null; balance?: number | null } | null;
  /** The partner record's own facts, for the sections that show the other half of the person. */
  farmer: FarmerSummary | null;
  customer: CustomerSummary | null;
  connected: boolean;
  /** A customer with this farmer's number already exists — one tap connects the two. */
  matched: boolean;
  /** A farmer with no record at all: the one-tap add is running. */
  addingCustomer: boolean;
  /** Add this farmer to the customer book, or connect the customer who already has his number. */
  addAsCustomer: () => Promise<void>;
  refresh: () => Promise<void>;
  customerId?: string;
  farmerId?: string;
  /**
   * Which sheet is open, as one value.
   *
   * These used to be `connectOpen` and `manageOpen`, so opening one while the other was open
   * left two sheets mounted and two backdrops in the DOM. A single union makes the choice
   * explicit: at most one top-level sheet exists, and the picker replaces the connect sheet
   * rather than stacking on it.
   */
  sheet: PersonSheet;
  openConnect: () => void;
  openManage: () => void;
  openPicker: () => void;
  closeSheet: () => void;
}

/** The one sheet the connection UI can show at a time. */
export type PersonSheet = "none" | "connect" | "manage" | "picker";

/**
 * The connection between a customer record and a farmer app profile, as one piece of screen.
 *
 * WHY IT IS ITS OWN MODULE. Before connecting, the connection is the question the page has to ask
 * ("we think this is the same person — review it"); after connecting it is a fact the page states
 * in one pill and one action ("Manage"). Those are two different pieces of UI for one piece of
 * state, and both routes need them, so the state, the pair of sheets and the match card live here
 * and the pages only decide where to place them.
 *
 * WHAT IT NEVER DOES. It never merges money. Linking writes one row; disconnecting stamps
 * `unlinked_at`. Purchases, payments, limits and Khata history stay on the customer record exactly
 * as they were.
 */
export function usePersonConnection(input: {
  mode: "customer" | "farmer";
  customerId?: string;
  farmerId?: string;
  self?: { name: string; phone: string };
}): PersonConnectionController {
  const { mode, customerId, farmerId, self } = input;
  const [state, setState] = useState<LinkState | null>(null);
  const [other, setOther] = useState<PersonConnectionController["other"]>(null);
  const [farmer, setFarmer] = useState<FarmerSummary | null>(null);
  const [customer, setCustomer] = useState<CustomerSummary | null>(null);
  const [sheet, setSheet] = useState<PersonSheet>("none");
  const [addingCustomer, setAddingCustomer] = useState(false);

  const refresh = useCallback(async () => {
    try {
      if (mode === "customer" && customerId) {
        const row = await fetchCustomerFarmerLink(customerId);
        setState(row.state);
        const found = row.farmer ?? row.match;
        setFarmer(found);
        setCustomer(null);
        setOther(found ? { id: found.id, name: found.name, phone: found.phone, village: found.village } : null);
      } else if (mode === "farmer" && farmerId) {
        const row = await fetchFarmerCustomerLink(farmerId);
        setState(row.state);
        const found = row.customer ?? row.match;
        setCustomer(found);
        setFarmer(null);
        setOther(
          found
            ? {
                id: found.id,
                name: found.name,
                phone: found.phone,
                balance: found.outstanding_balance ?? null,
              }
            : null,
        );
      }
    } catch {
      // Unreadable is not "not connected": keep the last answer instead of claiming a state.
    }
  }, [mode, customerId, farmerId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /**
   * The farmer's one-tap door into the customer book.
   *
   * WHY THERE IS NO SHEET. The old sheet asked the owner to choose between "create a customer"
   * and "link an existing customer" when the app already knew which one applied: the database
   * matches the farmer's normalised phone against the shop's customers, and
   * `create_customer_from_farmer` either connects that record or writes the missing one. Asking
   * the question twice is what produced the duplicate-key toast — the "create" path was picked
   * for a number that already existed. One tap now does the right thing, and the connected screen
   * is the customer record itself.
   */
  const addAsCustomer = useCallback(async () => {
    if (!farmerId || addingCustomer) return;
    setAddingCustomer(true);
    try {
      const result = await createCustomerFromFarmer(farmerId);
      useUIStore.getState().addToast(
        result.created ? tNow("link.customerAdded") : tNow("link.connectedToast"),
        "success",
      );
      await refresh();
      // A front-end store reads only active customers, and connecting may have revived an
      // archived record. Re-read it now so the customer screen that opens next is not missing.
      await useCustomersStore.getState().load().catch(() => undefined);
      // The thread's banner and the profile both listen: connecting on one has to clear the other
      // in the same breath, not after the next visit.
      window.dispatchEvent(new CustomEvent("person-connection-changed", { detail: { farmerId } }));
    } catch (e) {
      useUIStore.getState().addToast(e instanceof Error ? e.message : tNow("link.failed"), "error");
    } finally {
      setAddingCustomer(false);
    }
  }, [farmerId, addingCustomer, refresh]);

  return {
    mode,
    customerId,
    farmerId,
    state,
    other,
    farmer,
    customer,
    connected: state === "linked",
    matched: state === "matched",
    addingCustomer,
    addAsCustomer,
    refresh,
    sheet,
    openConnect: () => setSheet("connect"),
    openManage: () => setSheet("manage"),
    openPicker: () => setSheet("picker"),
    closeSheet: () => setSheet("none"),
  };
}

type Controller = ReturnType<typeof usePersonConnection>;

/**
 * The card that asks the question, before the connection exists.
 *
 * A phone match is evidence, not proof — so the card says what was found, says what is about to
 * happen, and hands the decision to the owner rather than linking on a guess.
 */
export function PersonConnectionCard({ conn }: { conn: Controller }) {
  const t = useT();

  if (conn.state === null) return <Skeleton className="h-[104px] w-full" />;
  if (conn.connected) return null;

  /**
   * A customer on this screen is already both things. There is nothing to connect until a real
   * Farmer App conversation exists on the same number — that is the only state that produces
   * `matched`. Showing "connect to a farmer" on every manually added customer asked the owner to
   * solve a problem that did not exist, and the picker allowed connecting an unrelated number.
   */
  if (conn.mode === "customer" && conn.state !== "matched") return null;

  const farmerSide = conn.mode === "customer";

  if (conn.state === "matched" && conn.other) {
    return (
      <div
        className="p-5 flex flex-col gap-3"
        style={{
          background: "var(--tone-card)",
          border: "1px solid var(--divider)",
          borderRadius: 22,
        }}
        data-testid="connection-match-card"
      >
        {/* Title and verdict on one line, the explanation below, the record it matched under it,
            and the action last: a decision card reads top-down to one button. */}
        <div className="flex items-start justify-between gap-3">
          <p className="text-16 font-bold min-w-0" style={{ color: "var(--text-primary)" }}>
            {farmerSide ? t("connect.foundTitle") : t("connect.customerFoundTitle")}
          </p>
          <span
            className="shrink-0 text-10 font-semibold px-2.5 py-1 rounded-full"
            style={{ background: "var(--brand-tint)", color: "var(--brand-dark)" }}
          >
            {t("connect.phoneMatch")}
          </span>
        </div>
        <p className="text-13 leading-relaxed" style={{ color: "var(--text-secondary)" }}>
          {farmerSide ? t("connect.foundBody") : t("connect.customerFoundBody")}
        </p>
        <div className="flex items-center gap-2 text-12" style={{ color: "var(--text-tertiary)" }}>
          <span
            className="flex size-5 shrink-0 items-center justify-center rounded-[6px]"
            style={{ border: "1px solid var(--divider)" }}
          >
            <Smartphone size={11} strokeWidth={1.6} />
          </span>
          <span className="truncate">
            {conn.other.name} · {conn.other.phone}
          </span>
        </div>
        <button
          type="button"
          onClick={conn.openConnect}
          data-testid="connection-review"
          className="h-11 rounded-full text-14 font-semibold flex items-center justify-center gap-1.5 ds-pressable"
          style={{ background: "var(--text-primary)", color: "var(--background)" }}
        >
          {t("connect.review")}
          <ArrowRight size={15} strokeWidth={2} className="rtl:rotate-180" />
        </button>
      </div>
    );
  }

  // Nothing to review: say what is missing, and offer the one action that fixes it.
  return (
    <div className="ds-card p-4 flex flex-col gap-3" data-testid="connection-empty-card">
      <div>
        <p className="text-15 font-bold" style={{ color: "var(--text-primary)" }}>
          {farmerSide ? t("connect.notFoundTitle") : t("connect.farmerNotFoundTitle")}
        </p>
        <p className="text-13 mt-1" style={{ color: "var(--text-secondary)" }}>
          {farmerSide ? t("connect.notFoundBody") : t("connect.farmerNotFoundBody")}
        </p>
      </div>
      <button
        type="button"
        onClick={() => (farmerSide ? conn.openConnect() : void conn.addAsCustomer())}
        disabled={!farmerSide && conn.addingCustomer}
        data-testid="connection-open-connect"
        className="h-11 rounded-full text-14 font-semibold ds-pressable disabled:opacity-60"
        style={{ background: "var(--surface-2)", color: "var(--text-primary)", border: "1px solid var(--divider)" }}
      >
        {farmerSide
          ? t("connect.connectFarmer")
          : conn.addingCustomer
            ? t("common.saving")
            : t("connect.addAsCustomerTitle")}
      </button>
    </div>
  );
}

/** One checkbox row: the reference's "Updates to receive", in this app's row grammar. */
function PrefRow({
  checked,
  label,
  hint,
  onToggle,
  testId,
}: {
  checked: boolean;
  label: string;
  hint: string;
  onToggle: () => void;
  testId: string;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      data-testid={testId}
      aria-pressed={checked}
      className="w-full flex items-start gap-3 py-3 text-start ds-pressable"
      style={{ borderTop: "1px solid var(--hairline)" }}
    >
      <span
        className="shrink-0 mt-0.5 flex size-[22px] items-center justify-center rounded-[7px]"
        style={{
          background: checked ? "var(--brand)" : "transparent",
          border: checked ? "none" : "1.5px solid var(--divider)",
          transition: "background 180ms var(--ease-out), border-color 180ms var(--ease-out)",
        }}
      >
        <Check
          size={14}
          strokeWidth={3}
          style={{ color: "#0a0a0a", opacity: checked ? 1 : 0, transition: "opacity 150ms var(--ease-out)" }}
        />
      </span>
      <span className="min-w-0">
        <span className="block text-14 font-medium" style={{ color: "var(--text-primary)" }}>
          {label}
        </span>
        <span className="block text-12 mt-0.5" style={{ color: "var(--text-secondary)" }}>
          {hint}
        </span>
      </span>
    </button>
  );
}

function UpdatePreferences({
  value,
  onChange,
}: {
  value: Record<string, boolean>;
  onChange: (group: DeliveryGroup, on: boolean) => void;
}) {
  const t = useT();
  return (
    <div className="flex flex-col">
      {PREF_GROUPS.map((row) => (
        <PrefRow
          key={row.group}
          testId={`pref-${row.group}`}
          checked={value[row.group] ?? true}
          label={t(row.labelKey)}
          hint={t(row.hintKey)}
          onToggle={() => onChange(row.group, !(value[row.group] ?? true))}
        />
      ))}
    </div>
  );
}

/** Both sheets, and the pickers behind them. Rendered once, by the page. */
export function PersonConnectionSheets({
  conn,
  self,
}: {
  conn: Controller;
  self: { name: string; phone: string };
}) {
  const t = useT();
  const base = useShellBase();
  const navigate = useNavigate();
  const addToast = useUIStore((s) => s.addToast);

  const { mode, customerId, farmerId, other } = conn;
  const sheets = conn;

  const [busy, setBusy] = useState(false);
  const [prefs, setPrefs] = useState<Record<string, boolean>>({});
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [search, setSearch] = useState("");
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [pendingDifferent, setPendingDifferent] = useState<Candidate | null>(null);

  const loadPrefs = useCallback(async () => {
    try {
      const rows = await fetchDeliverySettings();
      const next: Record<string, boolean> = {};
      for (const row of rows) {
        if (row.channel !== "farmer_app") continue;
        next[row.kind_group] = row.mode !== "off";
      }
      setPrefs(next);
    } catch {
      // Unreadable preferences fall back to "on", which is the default the database uses.
    }
  }, []);

  useEffect(() => {
    if (sheets.sheet === "connect" || sheets.sheet === "manage") void loadPrefs();
  }, [sheets.sheet, loadPrefs]);

  async function savePrefs(values: Record<string, boolean> = prefs) {
    try {
      for (const row of PREF_GROUPS) {
        const on = values[row.group] ?? true;
        await saveDeliverySetting(row.group, "farmer_app", on ? "auto" : "off");
      }
    } catch (e) {
      addToast(e instanceof Error ? e.message : t("connect.failed"), "error");
    }
  }

  /** A toggle is the save: there is no button to press afterwards. */
  async function togglePref(group: string, on: boolean) {
    const next = { ...prefs, [group]: on };
    setPrefs(next);
    await savePrefs(next);
  }

  async function connect(targetId: string) {
    const linkCustomerId = mode === "customer" ? customerId : targetId;
    const linkFarmerId = mode === "farmer" ? farmerId : targetId;
    if (busy || !linkCustomerId || !linkFarmerId) return;
    setBusy(true);
    try {
      await linkCustomerFarmer(linkCustomerId, linkFarmerId);
      await savePrefs();
      // Connecting an archived match revives the customer; the active-only store must see it.
      await useCustomersStore.getState().load().catch(() => undefined);
      sheets.closeSheet();
      setPendingDifferent(null);
      addToast(t("link.connectedToast"), "success");
      await conn.refresh();
      // The conversation behind the sheet must learn that this farmer is now a customer: its
      // header leads to the customer record, and the strip comes down, without a reload.
      window.dispatchEvent(
        new CustomEvent("person-connection-changed", {
          detail: { farmerId: mode === "customer" ? other?.id ?? null : farmerId ?? null },
        }),
      );
    } catch (e) {
      addToast(e instanceof Error ? e.message : t("link.failed"), "error");
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    const target = mode === "customer" ? customerId : other?.id;
    if (busy || !target) return;
    setBusy(true);
    try {
      await unlinkCustomerFarmer(target);
      setConfirmUnlink(false);
      sheets.closeSheet();
      addToast(t("link.disconnectedToast"), "success");
      await conn.refresh();
      // Pages showing this person's other half have to let go too: the farmer's short page comes
      // back, and the customer record asks to be left for it.
      window.dispatchEvent(
        new CustomEvent("person-connection-changed", {
          detail: { farmerId: mode === "customer" ? other?.id ?? null : farmerId ?? null },
        }),
      );
    } catch (e) {
      addToast(e instanceof Error ? e.message : t("link.failed"), "error");
    } finally {
      setBusy(false);
    }
  }

  async function openPicker() {
    sheets.openPicker();
    setSearch("");
    setCandidates([]);
    setLoadingCandidates(true);
    try {
      if (mode === "customer" && customerId) {
        const rows = await listLinkableFarmers(customerId, "");
        setCandidates(
          rows.map((row) => ({
            id: row.farmer_id,
            name: row.name,
            phone: row.phone,
            extra: row.village,
            samePhone: row.same_phone,
            takenBy: row.linked_customer_id ? (row.linked_customer_name ?? "") : null,
          })),
        );
      }
    } catch (e) {
      addToast(e instanceof Error ? e.message : t("link.failed"), "error");
    } finally {
      setLoadingCandidates(false);
    }
  }

  function choose(candidate: Candidate) {
    if (candidate.takenBy) return;
    if (candidate.samePhone) {
      void connect(candidate.id);
      return;
    }
    // The confirmation replaces the picker; the connect sheet is what sits behind it.
    sheets.openConnect();
    setPendingDifferent(candidate);
  }

  const visible = candidates.filter((row) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return row.name.toLowerCase().includes(q) || row.phone.includes(q) || (row.extra ?? "").toLowerCase().includes(q);
  });

  // No matched record means no sheet. A farmer with no customer has one action on the card: add
  // him. A customer with no Farmer App conversation has no action at all. The old picker could
  // link any number to any profile; connection is now only ever the same-phone match.
  if (!conn.other) return null;

  const primaryClass =
    "h-12 rounded-full text-14 font-semibold w-full ds-pressable disabled:opacity-60";
  const primaryStyle = { background: "var(--brand)", color: "#0a0a0a" } as const;
  const ghostStyle = {
    background: "transparent",
    color: "var(--text-primary)",
    border: "1px solid var(--divider)",
  } as const;

  return (
    <>
      {/* ── Connect ─────────────────────────────────────────────────────────────────────── */}
      <Sheet
        open={sheets.sheet === "connect"}
        title={t("connect.title")}
        onClose={sheets.closeSheet}
      >
        <div className="px-4 pb-6 flex flex-col">
          {mode === "customer" && !conn.other ? (
            <>
              <p className="text-13" style={{ color: "var(--text-secondary)" }}>
                {t("connect.pickFarmerBody")}
              </p>
              <div className="flex flex-col gap-2 mt-4">
                <button
                  type="button"
                  className={primaryClass}
                  style={primaryStyle}
                  onClick={() => void openPicker()}
                  data-testid="connect-connect-farmer"
                >
                  {t("connect.chooseFarmer")}
                </button>
              </div>
            </>
          ) : (
            <>
              {/* The match the shop is asked to confirm. */}
              <div
                className="rounded-[var(--radius-tile)] p-3 flex items-center gap-3"
                style={{ background: "var(--surface-2)" }}
              >
                <span
                  className="flex size-10 shrink-0 items-center justify-center rounded-full"
                  style={{ background: "var(--brand-light)", color: "var(--brand-dark)" }}
                >
                  <Smartphone size={17} strokeWidth={1.5} />
                </span>
                <div className="min-w-0">
                  <p className="text-14 font-semibold truncate" style={{ color: "var(--text-primary)" }}>
                    {other?.name ?? self.name}
                  </p>
                  <p className="text-12 truncate" style={{ color: "var(--text-secondary)" }}>
                    {t("connect.matchLine")} · {other?.phone ?? self.phone}
                  </p>
                </div>
                <span
                  className="shrink-0 text-10 font-semibold px-2 py-1 rounded-full"
                  style={{ background: "var(--brand-tint)", color: "var(--brand-dark)" }}
                >
                  {t("connect.phoneMatch")}
                </span>
              </div>

              <p className="text-15 font-bold mt-4" style={{ color: "var(--text-primary)" }}>
                {mode === "customer" ? t("connect.linkTitle") : t("connect.linkCustomerTitle")}
              </p>
              <ul className="mt-2 flex flex-col gap-1.5">
                {[t("connect.bulletRequests"), t("connect.bulletErp"), t("connect.bulletNoDuplicate")].map((line) => (
                  <li key={line} className="flex gap-2 text-13" style={{ color: "var(--text-secondary)" }}>
                    <span style={{ color: "var(--brand-dark)" }}>•</span>
                    <span>{line}</span>
                  </li>
                ))}
              </ul>

              <p className="text-15 font-bold mt-5" style={{ color: "var(--text-primary)" }}>
                {t("connect.preferences")}
              </p>
              <UpdatePreferences
                value={prefs}
                onChange={(group, on) => void togglePref(group, on)}
              />
            </>
          )}

          {conn.other && (
            <div className="flex gap-3 mt-5">
              <button
                type="button"
                className={primaryClass}
                style={ghostStyle}
                onClick={sheets.closeSheet}
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                className={primaryClass}
                style={primaryStyle}
                onClick={() => conn.other && void connect(conn.other.id)}
                disabled={busy || !conn.other}
                data-testid="connect-confirm"
              >
                {busy ? t("common.saving") : t("connect.confirm")}
              </button>
            </div>
          )}
          {mode === "customer" && conn.other && (
            <p className="text-11 mt-3 text-center" style={{ color: "var(--text-tertiary)" }}>
              {t("connect.footnote")}
            </p>
          )}
        </div>
      </Sheet>

      {/* ── Manage ──────────────────────────────────────────────────────────────────────── */}
      <Sheet
        open={sheets.sheet === "manage"}
        title={t("connect.manageTitle")}
        onClose={sheets.closeSheet}
        centered
      >
        <div className="px-5 pb-6 flex flex-col items-center text-center">
          <div className="flex items-center justify-center gap-2 flex-wrap">
            <span
              className="text-10 font-semibold px-2 py-1 rounded-full inline-flex items-center gap-1"
              style={{ background: "var(--brand-light)", color: "var(--brand-dark)" }}
            >
              <Check size={11} strokeWidth={3} />
              {t("link.connected")}
            </span>
            <span className="text-12 truncate" style={{ color: "var(--text-secondary)" }}>
              {(mode === "customer" ? t("link.farmerApp") : t("link.customerRecord"))} · {other?.phone}
            </span>
          </div>

          <div className="mt-5 pt-4 w-full" style={{ borderTop: "1px solid var(--hairline)" }}>
            <p className="text-15 font-bold" style={{ color: "var(--text-primary)" }}>
              {t("connect.disconnectTitle")}
            </p>
            <p className="text-12 mt-1" style={{ color: "var(--text-secondary)" }}>
              {t("connect.disconnectBody")}
            </p>
            <button
              type="button"
              className={`${primaryClass} mt-3`}
              style={{ background: "transparent", color: "var(--error)", border: "1px solid var(--error)" }}
              onClick={() => setConfirmUnlink(true)}
              data-testid="connect-disconnect"
            >
              {t("connect.disconnect")}
            </button>
            <button
              type="button"
              className={`${primaryClass} mt-2`}
              style={ghostStyle}
              onClick={sheets.closeSheet}
              data-testid="connect-manage-cancel"
            >
              {t("common.cancel")}
            </button>
          </div>
        </div>
      </Sheet>

      {/* ── Pickers ─────────────────────────────────────────────────────────────────────── */}
      <Sheet
        open={sheets.sheet === "picker"}
        title={mode === "customer" ? t("connect.chooseFarmer") : t("connect.chooseCustomer")}
        onClose={sheets.openConnect}
      >
        <div className="px-4 pb-6 flex flex-col gap-3">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("connect.search")}
            className="w-full h-11 rounded-[var(--radius-input)] px-4 text-sm outline-none"
            style={{ background: "var(--field-bg)", color: "var(--text-primary)" }}
          />
          {loadingCandidates ? (
            <Skeleton className="h-14 w-full" />
          ) : visible.length === 0 ? (
            <p className="text-13" style={{ color: "var(--text-secondary)" }}>
              {t("connect.noMatches")}
            </p>
          ) : (
            visible.map((row) => (
              <ListRow
                key={row.id}
                title={row.name}
                meta={`${row.phone}${row.extra ? ` · ${row.extra}` : ""}`}
                value={row.takenBy ? t("connect.taken", { name: row.takenBy }) : row.samePhone ? t("link.samePhone") : undefined}
                icon={UserRound}
                disabled={Boolean(row.takenBy)}
                onClick={() => choose(row)}
                testId={`connect-candidate-${row.id}`}
              />
            ))
          )}
        </div>
      </Sheet>

      <ConfirmDialog
        open={pendingDifferent !== null}
        title={t("link.differentPhoneTitle")}
        message={t("link.differentPhoneBody", {
          name: pendingDifferent?.name ?? "",
          phone: pendingDifferent?.phone ?? "",
        })}
        confirmLabel={t("link.connectAnyway")}
        cancelLabel={t("common.cancel")}
        onConfirm={() => pendingDifferent && void connect(pendingDifferent.id)}
        onCancel={() => setPendingDifferent(null)}
        loading={busy}
      />

      <ConfirmDialog
        open={confirmUnlink}
        title={t("connect.disconnectTitle")}
        message={t("connect.disconnectBody")}
        confirmLabel={t("link.disconnect")}
        cancelLabel={t("common.cancel")}
        onConfirm={() => void disconnect()}
        onCancel={() => setConfirmUnlink(false)}
        destructive
        loading={busy}
      />
    </>
  );
}

