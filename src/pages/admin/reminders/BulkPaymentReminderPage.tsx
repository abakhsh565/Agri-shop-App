import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowDownLeft, ArrowUpRight, Building2, Check, Search, UserRound } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import SegmentedTabs from "@/components/ui/SegmentedTabs";
import SearchBar from "@/components/ui/SearchBar";
import Sheet from "@/components/ui/Sheet";
import Button from "@/components/ui/Button";
import DateField from "@/components/ui/DateField";
import InlineSelect from "@/components/ui/InlineSelect";
import { SkeletonList } from "@/components/ui/Skeleton";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { useReturnTo } from "@/lib/useReturnTo";
import { useUIStore } from "@/stores/uiStore";
import { useCustomersStore } from "@/stores/customersStore";
import { useCompaniesStore } from "@/stores/companiesStore";
import { pkToday } from "@/lib/pkDate";
import { formatCurrency } from "@/lib/formatters";
import { REPEAT_KEY, type RepeatUnit } from "@/lib/financeEntries";
import { savePaymentReminder } from "@/lib/paymentReminders";

/**
 * Remind several — one full screen, not a second sheet inside a sheet.
 *
 * WHY A SCREEN. The owner asked for multiple customers or suppliers in one reminder action. A
 * multi-select list inside the payment reminder sheet is a list the keyboard covers, and the sheet
 * was already three fields deep. Selecting people is a whole question, so it gets the whole screen:
 * pick a side, tick the parties (with search and select-all), then one settings sheet for the shared
 * facts — day, time and cadence — and the database receives one ordinary reminder per party through
 * the existing `save_payment_reminder` RPC. Nothing new is stored and each row remains editable in
 * the same book as a single reminder.
 */
export default function BulkPaymentReminderPage() {
  const t = useT();
  const base = useShellBase();
  const navigate = useNavigate();
  const returnTo = useReturnTo(`${base}/reminders/payment`);
  const { addToast } = useUIStore();

  const customers = useCustomersStore((s) => s.customers);
  const customersReady = useCustomersStore((s) => s.ready);
  const loadCustomers = useCustomersStore((s) => s.load);
  const companies = useCompaniesStore((s) => s.companies);
  const companiesReady = useCompaniesStore((s) => s.ready);
  const loadCompanies = useCompaniesStore((s) => s.load);

  const [side, setSide] = useState<"customer" | "supplier">("customer");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [sheetOpen, setSheetOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // A ref, not the state: the second tap in the same task would see `saving === false`.
  const submittingRef = useRef(false);

  const [dueOn, setDueOn] = useState(pkToday());
  const [dueTime, setDueTime] = useState("09:00");
  const [repeatUnit, setRepeatUnit] = useState<RepeatUnit>("none");
  const [repeatEvery, setRepeatEvery] = useState("1");

  useEffect(() => {
    if (!customersReady) void loadCustomers();
    if (!companiesReady) void loadCompanies();
  }, [customersReady, loadCustomers, companiesReady, loadCompanies]);

  // Changing side keeps only ids that belong to the side now shown, so a customer id can never be
  // saved as a supplier reminder.
  useEffect(() => {
    setSelected(new Set());
    setSearch("");
  }, [side]);

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (side === "customer") {
      return customers
        .filter((c) => c.outstandingBalance > 0)
        .filter((c) => !term || `${c.name} ${c.phone ?? ""}`.toLowerCase().includes(term))
        .sort((a, b) => b.outstandingBalance - a.outstandingBalance)
        .map((c) => ({ id: c.id, name: c.name, phone: c.phone, amount: c.outstandingBalance }));
    }
    return companies
      .filter((c) => c.outstandingPayable > 0)
      .filter((c) => !term || `${c.name} ${c.phone ?? ""}`.toLowerCase().includes(term))
      .sort((a, b) => b.outstandingPayable - a.outstandingPayable)
      .map((c) => ({ id: c.id, name: c.name, phone: c.phone, amount: c.outstandingPayable }));
  }, [side, customers, companies, search]);

  const ready = side === "customer" ? customersReady : companiesReady;

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectAll() {
    setSelected((current) => {
      const next = new Set(current);
      const all = rows.every((row) => next.has(row.id));
      for (const row of rows) {
        if (all) next.delete(row.id);
        else next.add(row.id);
      }
      return next;
    });
  }

  async function create() {
    if (submittingRef.current) return;
    submittingRef.current = true;
    if (selected.size === 0) {
      setError(t("paymentReminder.bulkNone"));
      submittingRef.current = false;
      return;
    }
    const chosen = rows.filter((row) => selected.has(row.id));
    setSaving(true);
    setError("");
    let created = 0;
    try {
      for (const row of chosen) {
        const title =
          side === "customer"
            ? t("paymentBook.titleFromCustomer", { name: row.name })
            : t("paymentBook.titleToSupplier", { name: row.name });
        await savePaymentReminder({
          title,
          kind: side,
          customerId: side === "customer" ? row.id : null,
          companyId: side === "supplier" ? row.id : null,
          amount: row.amount,
          dueOn,
          dueTime,
          repeatEvery: Math.min(60, Math.max(1, Number(repeatEvery) || 1)),
          repeatUnit,
          notes: null,
        });
        created += 1;
      }
      addToast(t("paymentReminder.bulkCreated", { n: created }), "success");
      navigate(returnTo ?? `${base}/reminders/payment`, { replace: true });
    } catch (e) {
      // Each save is its own row, so a failure after the first leaves the earlier reminders saved.
      // The message says how many were written rather than pretending nothing happened.
      setError(
        created > 0
          ? `${t("paymentReminder.bulkFailed")} (${created}/${chosen.length})`
          : e instanceof Error && e.message
            ? e.message
            : t("paymentReminder.bulkFailed"),
      );
    } finally {
      submittingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <div
      className="flex flex-col w-full min-h-full"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid="bulk-reminder-page"
    >
      <StatusBar />
      <NavHeader title={t("paymentReminder.bulkTitle")} backTo={returnTo} />

      <div className="px-4 pt-1 pb-3">
        <p className="text-13" style={{ color: "var(--text-secondary)" }}>
          {t("paymentReminder.bulkSubtitle")}
        </p>
      </div>

      <div className="px-4 pb-2">
        <SegmentedTabs
          value={side}
          items={[
            { key: "customer", label: t("paymentReminder.bulkCustomers") },
            { key: "supplier", label: t("paymentReminder.bulkSuppliers") },
          ]}
          onChange={(key) => setSide(key as typeof side)}
          testId="bulk-reminder-tabs"
        />
      </div>

      <div className="px-4 pb-2">
        <SearchBar
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          onClear={() => setSearch("")}
          placeholder={t("paymentReminder.bulkSearch")}
        />
      </div>

      <div className="px-4 pb-2 flex items-center justify-between gap-3">
        <p className="text-12 font-semibold" data-testid="bulk-reminder-count">
          {t("paymentReminder.bulkSelected", { n: selected.size })}
        </p>
        <button
          type="button"
          onClick={selectAll}
          disabled={rows.length === 0}
          data-testid="bulk-reminder-select-all"
          className="h-8 px-3 rounded-full text-11 font-semibold active:opacity-70 disabled:opacity-40"
          style={{ background: "var(--tone-sunken)", color: "var(--text-secondary)" }}
        >
          {rows.length > 0 && rows.every((row) => selected.has(row.id))
            ? t("paymentReminder.bulkClear")
            : t("paymentReminder.bulkSelectAll")}
        </button>
      </div>

      <div className="flex flex-col gap-2 px-4 pb-32">
        {!ready ? (
          <SkeletonList rows={5} tile />
        ) : rows.length === 0 ? (
          <div className="pt-10 flex flex-col items-center gap-2 text-center">
            <Search size={26} style={{ color: "var(--text-tertiary)" }} />
            <p className="text-14 font-semibold">{t("paymentReminder.bulkEmpty")}</p>
            <p className="text-12" style={{ color: "var(--text-secondary)" }}>
              {t("paymentReminder.bulkEmptyHint")}
            </p>
          </div>
        ) : (
          rows.map((row) => {
            const checked = selected.has(row.id);
            return (
              <button
                key={row.id}
                type="button"
                onClick={() => toggle(row.id)}
                aria-pressed={checked}
                data-testid={`bulk-reminder-row-${row.id}`}
                className="w-full rounded-[var(--radius-card)] p-3.5 flex items-center gap-3 text-start active:opacity-70"
                style={{
                  background: "var(--tone-card)",
                  border: checked ? "1.5px solid var(--brand)" : "1.5px solid transparent",
                }}
              >
                <span
                  className="size-5 rounded-[6px] flex items-center justify-center shrink-0"
                  style={{
                    background: checked ? "var(--brand)" : "transparent",
                    border: checked ? "none" : "1.5px solid var(--border-control)",
                  }}
                >
                  {checked && <Check size={13} strokeWidth={3} color="#0a0a0a" />}
                </span>
                <span
                  className="size-9 rounded-full flex items-center justify-center shrink-0"
                  style={{ background: "var(--tone-sunken)", color: "var(--text-secondary)" }}
                >
                  {side === "customer" ? <UserRound size={16} /> : <Building2 size={16} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-14 font-bold truncate">{row.name}</span>
                  {row.phone && (
                    <span className="block text-11 mt-0.5 truncate" style={{ color: "var(--text-secondary)" }}>
                      {row.phone}
                    </span>
                  )}
                </span>
                <span
                  className="text-13 font-bold tabular-nums shrink-0"
                  style={{ color: side === "customer" ? "var(--success)" : "var(--error)" }}
                >
                  {formatCurrency(row.amount)}
                </span>
                {side === "customer" ? (
                  <ArrowDownLeft size={14} className="shrink-0" style={{ color: "var(--success)" }} />
                ) : (
                  <ArrowUpRight size={14} className="shrink-0" style={{ color: "var(--error)" }} />
                )}
              </button>
            );
          })
        )}
      </div>

      {/* The one action, above the safe area, always reachable while the list scrolls. */}
      <div
        className="fixed bottom-0 inset-x-0 px-4 pb-4 pt-3"
        style={{ background: "var(--background)", borderTop: "1px solid var(--divider)" }}
      >
        <div className="max-w-[480px] mx-auto">
          <button
            type="button"
            onClick={() => {
              if (selected.size === 0) {
                addToast(t("paymentReminder.bulkNone"), "warning");
                return;
              }
              setError("");
              setSheetOpen(true);
            }}
            data-testid="bulk-reminder-continue"
            className="w-full h-12 rounded-[var(--radius-tile)] flex items-center justify-center gap-2 text-13 font-semibold active:opacity-80"
            style={{ background: "#2c2c2a", color: "var(--brand)" }}
          >
            {t("paymentReminder.bulkSettings")}
          </button>
        </div>
      </div>

      <Sheet
        open={sheetOpen}
        title={t("paymentReminder.bulkSettings")}
        onClose={() => {
          if (!saving) setSheetOpen(false);
        }}
      >
        <div className="px-5 flex flex-col gap-4" data-testid="bulk-reminder-sheet">
          <p className="text-12" style={{ color: "var(--text-secondary)" }}>
            {t("paymentReminder.bulkNameHint")} · {t("paymentReminder.bulkSelected", { n: selected.size })}
          </p>

          <div className="flex gap-3">
            <label className="flex-1 min-w-0 flex flex-col gap-2">
              <span className="text-12 font-semibold" style={{ color: "var(--text-secondary)" }}>
                {t("cashPosition.reminderDate")}
              </span>
              <DateField
                value={dueOn}
                onChange={setDueOn}
                ariaLabel={t("cashPosition.reminderDate")}
                testId="bulk-reminder-date"
              />
            </label>
            <label className="flex-1 min-w-0 flex flex-col gap-2">
              <span className="text-12 font-semibold" style={{ color: "var(--text-secondary)" }}>
                {t("cashPosition.reminderTime")}
              </span>
              <input
                type="time"
                value={dueTime}
                onChange={(event) => setDueTime(event.target.value)}
                aria-label={t("cashPosition.reminderTime")}
                data-testid="bulk-reminder-time"
                className="w-full text-13"
              />
            </label>
          </div>

          <div className="flex flex-col gap-2">
            <p className="text-12 font-semibold" style={{ color: "var(--text-secondary)" }}>
              {t("finance.repeat")}
            </p>
            <InlineSelect
              value={repeatUnit}
              options={(["none", "day", "week", "month"] as RepeatUnit[]).map((value) => ({
                value,
                label: t(REPEAT_KEY[value]),
              }))}
              onChange={(value) => setRepeatUnit(value as RepeatUnit)}
              label={t("finance.repeat")}
              testId="bulk-reminder-repeat"
            />
            {repeatUnit !== "none" && (
              <div className="ds-field mt-1" style={{ width: 96 }}>
                <input
                  value={repeatEvery}
                  onChange={(event) =>
                    setRepeatEvery(event.target.value.replace(/[^0-9]/g, "").slice(0, 2))
                  }
                  onBlur={() =>
                    setRepeatEvery(String(Math.min(60, Math.max(1, Number(repeatEvery) || 1))))
                  }
                  inputMode="numeric"
                  aria-label={t("finance.repeat.every")}
                  data-testid="bulk-reminder-repeat-every"
                  className="flex-1 min-w-0 h-full bg-transparent outline-none text-13 tabular-nums text-center"
                  style={{ color: "var(--text-primary)" }}
                />
              </div>
            )}
          </div>

          {error && (
            <p className="text-11" style={{ color: "var(--error)" }} data-testid="bulk-reminder-error">
              {error}
            </p>
          )}

          <Button
            fullWidth
            size="lg"
            onClick={() => void create()}
            loading={saving}
            disabled={selected.size === 0}
            testId="bulk-reminder-create"
          >
            {t("paymentReminder.bulkCreate", { n: selected.size })}
          </Button>
        </div>
      </Sheet>
    </div>
  );
}
