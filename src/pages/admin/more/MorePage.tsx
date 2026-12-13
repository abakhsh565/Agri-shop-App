import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRightLeft,
  BarChart3,
  Building2,
  ChevronRight,
  ClipboardList,
  Compass,
  Crown,
  FileText,
  History,
  KeyRound,
  Landmark,
  LogOut,
  MessageSquare,
  Package,
  Pencil,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Store,
  Truck,
  UserCog,
  Users,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import Checkbox from "@/components/ui/Checkbox";
import Sheet from "@/components/ui/Sheet";
import SearchBar from "@/components/ui/SearchBar";
import BranchSwitchChip from "@/components/shop/BranchSwitchChip";
import { useT, type I18nKey } from "@/lib/i18n";
import { useAuthStore } from "@/stores/authStore";
import { useShopStore } from "@/stores/shopStore";
import { useCustomersStore } from "@/stores/customersStore";
import { useProductsStore } from "@/stores/productsStore";
import { useSalesStore } from "@/stores/salesStore";
import { useCompaniesStore } from "@/stores/companiesStore";
import { useFarmerMessagesStore } from "@/stores/farmerMessagesStore";
import { computeLiveSignals } from "@/lib/signalEngine";
import { generateReminders } from "@/lib/reminderEngine";
import { getCreditRequestsDB, type LocalCreditRequest } from "@/lib/localGroupRegistry";
import type { GeneratedReminder } from "@/types";
import { hasPermission, isCurrentUserOwner } from "@/lib/tenantContext";
import { coOwnerEnabled, isCoOwner } from "@/lib/experience";
import { useShellBase } from "@/lib/useShellBase";
import { useDir } from "@/lib/dirContext";

interface MoreRow {
  id: string;
  icon: LucideIcon;
  labelKey: I18nKey;
  descriptionKey: I18nKey;
  /** The short name a pinned tile uses, when the row's own label is a sentence. */
  shortLabelKey?: I18nKey;
  to: string;
  show: boolean;
  danger?: boolean;
  /** A live count shown at the row's trailing edge, before the chevron. */
  value?: string;
  state?: { from: string };
  onClick?: () => void;
}

/** The business areas that can appear in the pinned grid, in display order. */
const SHORTCUT_IDS = [
  "customers",
  "items",
  "purchases",
  "finance",
  "reports",
  "employees",
  "activity",
  "messages",
] as const;

function readShortcutIds(key: string): string[] | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : null;
  } catch {
    return null;
  }
}

/**
 * The More hub, as the owner's reference lays it out: the page name and the branch it is read in,
 * a menu search, one card for what needs attention, four pinned areas, then the business grouped
 * Sales · Stock · Money · Team · Business · Account.
 *
 * Every row opens the screen that already owns that area. The reference has section screens in
 * between; this page deliberately does not grow them — one tap reaches the record, and the mock's
 * intermediate list would be a second door to the same rooms.
 */
export default function AdminMorePage() {
  const t = useT();
  const navigate = useNavigate();
  const base = useShellBase();
  const { isRtl } = useDir();
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const activeBranchName = useShopStore((s) => s.activeBranchName);
  const openSwitcher = useShopStore((s) => s.openSwitcher);
  const customers = useCustomersStore((s) => s.customers);
  const products = useProductsStore((s) => s.products);
  const sales = useSalesStore((s) => s.sales);
  const companies = useCompaniesStore((s) => s.companies);
  const farmerThreads = useFarmerMessagesStore((s) => s.threads);
  const [creditRequests, setCreditRequests] = useState<LocalCreditRequest[]>([]);
  const [generatedReminders, setGeneratedReminders] = useState<GeneratedReminder[]>([]);

  // The attention row reads the same tables the Action Center and Home read: the signal engine's
  // own stores, pending credit requests, reminder occurrences, and the unread message count.
  useEffect(() => {
    void Promise.all([
      useCustomersStore.getState().load(),
      useProductsStore.getState().load(),
      useSalesStore.getState().load(),
      useCompaniesStore.getState().load(),
    ]).catch(() => undefined);
    void useFarmerMessagesStore.getState().loadThreads("").catch(() => undefined);
    void getCreditRequestsDB().then(setCreditRequests).catch(() => undefined);
  }, []);

  useEffect(() => {
    let live = true;
    generateReminders({ customers, sales })
      .then((reminders) => {
        if (live) setGeneratedReminders(reminders);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [customers, sales]);

  const shortcutStorageKey = `agri_more_shortcuts_${user?.id ?? "anon"}`;
  const [shortcutIds, setShortcutIds] = useState<string[] | null>(() => readShortcutIds(shortcutStorageKey));
  const [shortcutSheetOpen, setShortcutSheetOpen] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    setShortcutIds(readShortcutIds(shortcutStorageKey));
  }, [shortcutStorageKey]);

  const isOwner = isCurrentUserOwner();
  const canReceiveOwnershipTransfer = isCoOwner(user);
  const canManagePeople = hasPermission("employees.manage");
  const canSettings = hasPermission("settings.view");
  const canSeeCoOwners = isOwner && coOwnerEnabled();
  const unreadMessages = farmerThreads.reduce((sum, thread) => sum + (thread.unread_count ?? 0), 0);

  const chevron = (
    <ChevronRight
      size={16}
      className="ds-row-chevron shrink-0"
      style={{
        color: "var(--text-secondary)",
        transform: isRtl ? "rotate(180deg)" : undefined,
      }}
    />
  );

  function signOut() {
    logout();
    navigate("/login", { replace: true });
  }

  const groups: Array<{ id: string; headingKey: I18nKey; rows: MoreRow[] }> = [
    {
      id: "sales",
      headingKey: "more.group.sales",
      rows: [
        {
          id: "invoices",
          icon: FileText,
          labelKey: "nav.invoices",
          descriptionKey: "more.hint.invoices",
          shortLabelKey: "nav.invoices",
          to: `${base}/invoices`,
          show: hasPermission("sales.view"),
        },
        {
          id: "customers",
          icon: Users,
          labelKey: "more.row.customers",
          descriptionKey: "more.hint.customers",
          shortLabelKey: "more.pin.customers",
          // The row is "Customers and credit", and it opens the section's own screen: the
          // collection plate and the four jobs behind it (owner's correction, 2026-12-06).
          // It used to land on the customer list, which is one of those jobs, not the section.
          to: `${base}/settings/hub/customers`,
          show: hasPermission("customers.view"),
        },
        {
          // Messages belongs beside Customers: both are conversations with the people who
          // buy here, and a farmer's ask is answered from the same screen.
          id: "messages",
          icon: MessageSquare,
          labelKey: "admin.messages",
          descriptionKey: "more.hint.farmerMessages",
          shortLabelKey: "more.pin.messages",
          to: `${base}/messages`,
          value: unreadMessages > 0 ? String(unreadMessages) : undefined,
          show: true,
        },
        {
          id: "history",
          icon: History,
          labelKey: "history.title",
          descriptionKey: "history.hint",
          shortLabelKey: "history.title",
          to: `${base}/history`,
          show: true,
        },
      ],
    },
    {
      id: "stock",
      headingKey: "more.group.stock",
      rows: [
        {
          id: "items",
          icon: Package,
          labelKey: "more.row.products",
          descriptionKey: "more.hint.products",
          shortLabelKey: "more.pin.products",
          to: `${base}/settings/hub/inventory`,
          state: { from: `${base}/more` },
          show: hasPermission("products.view"),
        },
        {
          id: "purchases",
          icon: Truck,
          labelKey: "more.row.purchases",
          descriptionKey: "more.hint.purchases",
          shortLabelKey: "more.pin.purchases",
          to: `${base}/settings/hub/purchases`,
          show: hasPermission("purchases.view"),
        },
      ],
    },
    {
      id: "money",
      headingKey: "more.group.money",
      rows: [
        {
          id: "finance",
          icon: Landmark,
          labelKey: "settings.menu.finance",
          descriptionKey: "more.hint.finance",
          shortLabelKey: "more.pin.finance",
          to: `${base}/settings/hub/finance`,
          show: hasPermission("payments.view"),
        },
        {
          id: "reports",
          icon: BarChart3,
          labelKey: "admin.reports",
          descriptionKey: "more.hint.reports",
          to: `${base}/reports/directory`,
          state: { from: `${base}/more` },
          show: hasPermission("reports.view"),
        },
      ],
    },
    {
      id: "team",
      headingKey: "more.group.team",
      rows: [
        {
          id: "employees",
          icon: Users,
          labelKey: "hub.people.employees",
          descriptionKey: "more.hint.employees",
          to: `${base}/settings/hub/people/employees`,
          show: hasPermission("employees.view"),
        },
        {
          id: "roles",
          icon: ShieldCheck,
          labelKey: "more.row.roles",
          descriptionKey: "more.hint.roles",
          to: `${base}/settings/roles`,
          show: canManagePeople,
        },
        {
          id: "co-owners",
          icon: Crown,
          labelKey: "more.row.coOwners",
          descriptionKey: "more.hint.coOwners",
          to: `${base}/settings/hub/people/co-owners`,
          show: canSeeCoOwners,
        },
        {
          id: "activity",
          icon: ClipboardList,
          labelKey: "more.row.activity",
          descriptionKey: "more.hint.activity",
          to: `${base}/activity`,
          show: hasPermission("activity.view"),
        },
      ],
    },
    {
      id: "business",
      headingKey: "more.group.business",
      rows: [
        {
          id: "branches",
          icon: Building2,
          labelKey: "settings.menu.branches",
          descriptionKey: "more.hint.branches",
          to: `${base}/settings/hub/branches`,
          // Branch management belongs to the main Owner. Hiding the door matches the
          // grant's canManageBranches = false and the server trigger.
          show: canSettings && isOwner,
        },
        {
          id: "business-profile",
          icon: Store,
          labelKey: "more.row.businessProfile",
          descriptionKey: "more.hint.businessProfile",
          to: `${base}/settings/business`,
          show: canSettings,
        },
        {
          id: "business-settings",
          icon: Settings,
          labelKey: "admin.settings",
          descriptionKey: "more.hint.settings",
          to: `${base}/settings`,
          show: canSettings,
        },
      ],
    },
    {
      id: "account",
      headingKey: "more.group.account",
      rows: [
        {
          id: "profile",
          icon: UserCog,
          labelKey: "more.profile",
          descriptionKey: "more.hint.profile",
          to: `${base}/settings/profile`,
          show: canSettings,
        },
        {
          id: "security",
          icon: KeyRound,
          labelKey: "more.security",
          descriptionKey: "more.hint.security",
          to: `${base}/settings/security`,
          show: canSettings,
        },
        {
          id: "preferences",
          icon: SlidersHorizontal,
          labelKey: "more.preferences",
          descriptionKey: "more.hint.preferences",
          to: `${base}/settings/preferences`,
          show: canSettings,
        },
        {
          id: "guide",
          icon: Compass,
          labelKey: "more.guide",
          descriptionKey: "more.hint.guide",
          to: `${base}/guide`,
          show: true,
        },
        {
          id: "ownership-transfer",
          icon: ArrowRightLeft,
          labelKey: "coOwner.ownershipTransfer",
          descriptionKey: "more.hint.ownershipTransfer",
          to: `${base}/ownership-transfer`,
          show: canReceiveOwnershipTransfer,
        },
      ],
    },
  ];

  const signOutRow: MoreRow = {
    id: "logout",
    icon: LogOut,
    labelKey: "more.signOut",
    descriptionKey: "more.hint.signOut",
    to: "",
    show: true,
    danger: true,
    onClick: signOut,
  };

  const allRows = groups.flatMap((group) => group.rows);
  const shortcutCandidates = SHORTCUT_IDS
    .map((id) => allRows.find((row) => row.id === id && row.show))
    .filter((row): row is MoreRow => Boolean(row));
  const defaultShortcutIds = shortcutCandidates.slice(0, 4).map((row) => row.id);
  const activeShortcutIds = (shortcutIds ?? defaultShortcutIds).filter((id) =>
    shortcutCandidates.some((row) => row.id === id),
  );
  const activeShortcuts = shortcutCandidates.filter((row) => activeShortcutIds.includes(row.id)).slice(0, 4);

  const term = query.trim().toLowerCase();
  const matches = (row: MoreRow) =>
    !term || `${t(row.labelKey)} ${t(row.descriptionKey)}`.toLowerCase().includes(term);

  const visibleGroups = groups
    .map((group) => ({ ...group, rows: group.rows.filter((row) => row.show && matches(row)) }))
    .filter((group) => group.rows.length > 0);
  const nothingFound = Boolean(term) && visibleGroups.length === 0;

  const attention = useMemo(() => {
    const signals = computeLiveSignals({ customers, products, companies });
    const ofCategory = (category: string) => signals.filter((signal) => signal.category === category).length;
    // These categories already have their own words below. "Critical" is therefore the critical
    // work that would otherwise not be named at all: credit decisions, supplier overdue balances,
    // and the other severe signals outside stock and expiry.
    const represented = new Set(["overdue_credit", "out_of_stock", "low_stock", "expiry_approaching"]);
    const pendingCreditRequests = creditRequests.filter((request) => request.status === "pending").length;
    const dueFollowUps = generatedReminders.filter((reminder) => new Date(reminder.triggerDate) <= new Date()).length;
    const counts = {
      critical:
        signals.filter((signal) => signal.severity === "critical" && !represented.has(signal.category)).length +
        pendingCreditRequests,
      paymentsDue: ofCategory("overdue_credit"),
      outOfStock: ofCategory("out_of_stock"),
      lowStock: ofCategory("low_stock"),
      expiring: ofCategory("expiry_approaching"),
      followUps: dueFollowUps,
      messages: farmerThreads.reduce((sum, thread) => sum + (thread.unread_count ?? 0), 0),
    };
    const total =
      counts.critical +
      counts.paymentsDue +
      counts.outOfStock +
      counts.lowStock +
      counts.expiring +
      counts.followUps +
      counts.messages;
    const parts = [
      counts.critical > 0 && t("more.attention.critical", { count: counts.critical }),
      counts.paymentsDue > 0 &&
        t(counts.paymentsDue === 1 ? "more.attention.paymentDue" : "more.attention.paymentsDue", {
          count: counts.paymentsDue,
        }),
      counts.outOfStock > 0 && t("more.attention.outOfStock", { count: counts.outOfStock }),
      counts.lowStock > 0 && t("more.attention.lowStock", { count: counts.lowStock }),
      counts.expiring > 0 && t("more.attention.expiring", { count: counts.expiring }),
      counts.followUps > 0 &&
        t(counts.followUps === 1 ? "more.attention.followUp" : "more.attention.followUps", {
          count: counts.followUps,
        }),
      counts.messages > 0 &&
        t(counts.messages === 1 ? "more.attention.message" : "more.attention.messages", {
          count: counts.messages,
        }),
    ].filter((part): part is string => Boolean(part));

    return {
      total,
      title:
        total === 0
          ? t("more.attention.clearTitle")
          : total === 1
            ? t("more.attention.titleOne")
            : t("more.attention.title", { count: total }),
      body: parts.length > 0 ? parts.join(", ") : t("more.attention.clearBody"),
    };
  }, [customers, products, companies, creditRequests, generatedReminders, farmerThreads, t]);

  function toggleShortcut(id: string) {
    if (!activeShortcutIds.includes(id) && activeShortcutIds.length >= 4) return;
    const next = activeShortcutIds.includes(id)
      ? activeShortcutIds.filter((shortcutId) => shortcutId !== id)
      : [...activeShortcutIds, id];
    setShortcutIds(next);
    try {
      window.localStorage.setItem(shortcutStorageKey, JSON.stringify(next));
    } catch {
      // A private-mode or full-storage failure must not stop the shortcut from working now.
    }
  }

  function shortcutTile(row: MoreRow) {
    const Icon = row.icon;
    return (
      <button
        key={row.id}
        type="button"
        onClick={() => navigate(row.to, { state: row.state })}
        className="ds-pressable flex h-[76px] min-w-0 flex-col items-center justify-center gap-1.5 rounded-[var(--radius-tile)] px-1.5 text-center"
        style={{ background: "var(--surface-2)" }}
        data-testid={`more-shortcut-${row.id}`}
      >
        <Icon size={20} style={{ color: "var(--text-secondary)" }} />
        <span className="line-clamp-2 text-10 font-semibold leading-tight" style={{ color: "var(--text-primary)" }}>
          {t(row.shortLabelKey ?? row.labelKey)}
        </span>
      </button>
    );
  }

  function rowNode(row: MoreRow, testPrefix: string) {
    return (
      <ListRow
        key={row.id}
        icon={row.icon}
        title={t(row.labelKey)}
        description={t(row.descriptionKey)}
        value={row.value}
        danger={row.danger}
        testId={`${testPrefix}-${row.id}`}
        onClick={row.onClick ?? (() => navigate(row.to, { state: row.state }))}
        trailing={row.danger ? undefined : chevron}
      />
    );
  }

  return (
    <div
      className="flex flex-col w-full min-h-full"
      style={{ background: "var(--background)", color: "var(--text-primary)" }}
      data-testid="admin-more-page"
    >
      <StatusBar />

      {/* The page's own name, and the branch it is read in — the mock's two controls, nothing else. */}
      <div className="flex items-center justify-between gap-3 px-4 pt-2">
        <h1 className="text-22 font-bold">{t("admin.more")}</h1>
        <BranchSwitchChip
          branchName={activeBranchName ?? t("sales.thisBranch")}
          onClick={() => openSwitcher()}
          testId="more-branch-switch"
          maxWidth="max-w-[55%]"
        />
      </div>

      <div className="px-4 pt-3">
        <SearchBar
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onClear={() => setQuery("")}
          placeholder={t("more.searchMenu")}
          aria-label={t("more.searchMenu")}
          data-testid="more-search"
        />
      </div>

      {!term && (
        <>
          {/* One row above the menu, exactly as the owner's reference: the number that needs an
              answer, what it is made of, and a tap into the Action Center to answer it. */}
          <div className="mt-3 px-4" data-testid="more-attention">
            <button
              type="button"
              onClick={() => navigate(`${base}/alerts/reminders`)}
              className="ds-pressable flex w-full items-center gap-3 rounded-[var(--radius-card)] px-3 py-3 text-start"
              style={{ background: "var(--surface-2)", border: "1px solid var(--divider)" }}
              data-testid="more-attention-row"
            >
              <AlertTriangle
                size={20}
                strokeWidth={1.9}
                aria-hidden
                className="shrink-0"
                style={{ color: "var(--text-primary)" }}
              />
              <span className="min-w-0 flex-1">
                <span className="block text-14 font-semibold leading-snug">{attention.title}</span>
                <span className="mt-0.5 block text-12 font-semibold" style={{ color: "var(--text-secondary)" }}>
                  {attention.body}
                </span>
              </span>
              {chevron}
            </button>
          </div>

          <section className="mt-4 px-4" data-testid="admin-more-shortcuts">
            <div className="mb-2 flex items-center justify-between gap-3 px-1">
              <p className="ds-section-label">{t("more.shortcuts.label")}</p>
              <button
                type="button"
                onClick={() => setShortcutSheetOpen(true)}
                aria-haspopup="dialog"
                className="ds-pressable inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-11 font-semibold"
                style={{ background: "var(--surface-2)", color: "var(--text-secondary)" }}
                data-testid="more-shortcut-customize"
              >
                <Pencil size={11} strokeWidth={2} />
                {t("common.edit")}
              </button>
            </div>
            {activeShortcuts.length === 0 ? (
              <button
                type="button"
                onClick={() => setShortcutSheetOpen(true)}
                className="ds-pressable flex h-[76px] w-full items-center justify-center rounded-[var(--radius-tile)] px-3 text-center text-12 font-semibold"
                style={{ background: "var(--surface-2)", color: "var(--text-secondary)" }}
              >
                {t("more.shortcuts.empty")}
              </button>
            ) : (
              <div className="grid grid-cols-4 gap-2">
                {activeShortcuts.map((row) => shortcutTile(row))}
              </div>
            )}
          </section>
        </>
      )}

      {nothingFound ? (
        <p className="px-6 py-12 text-center text-13" style={{ color: "var(--text-secondary)" }} data-testid="more-no-match">
          {t("more.noMatch", { query })}
        </p>
      ) : (
        visibleGroups.map((group) => (
          <section key={group.id} className="more-menu mt-4 px-4" data-testid={`more-group-${group.id}`}>
            <p className="ds-section-label mb-2 px-1">{t(group.headingKey)}</p>
            <ListCard>{group.rows.map((row) => rowNode(row, "more-row"))}</ListCard>
          </section>
        ))
      )}

      {/* Sign out stays at the foot, apart from the sections, where the one destructive action
          has room to be deliberate. */}
      {!term && (
        <div className="more-menu mt-4 px-4" data-testid="more-signout">
          <ListCard>{rowNode(signOutRow, "more-row")}</ListCard>
        </div>
      )}

      <div className="h-8" />

      <Sheet
        open={shortcutSheetOpen}
        title={t("more.shortcuts.title")}
        onClose={() => setShortcutSheetOpen(false)}
      >
        <div className="px-4 pt-1" data-testid="more-shortcuts-sheet">
          <p className="px-1 pb-2 text-12" style={{ color: "var(--text-secondary)" }}>
            {t("more.shortcuts.hint")}
          </p>
          {shortcutCandidates.map((row) => {
            const Icon = row.icon;
            const selected = activeShortcutIds.includes(row.id);
            return (
              <ListRow
                key={row.id}
                icon={Icon}
                title={t(row.shortLabelKey ?? row.labelKey)}
                description={t(row.descriptionKey)}
                selected={selected}
                disabled={!selected && activeShortcutIds.length >= 4}
                testId={`more-shortcut-toggle-${row.id}`}
                onClick={() => toggleShortcut(row.id)}
                trailing={<Checkbox checked={selected} />}
              />
            );
          })}
          <button
            type="button"
            onClick={() => setShortcutSheetOpen(false)}
            className="ds-btn-primary mt-3 w-full"
            data-testid="more-shortcuts-done"
          >
            {t("settings.done")}
          </button>
        </div>
      </Sheet>
    </div>
  );
}
