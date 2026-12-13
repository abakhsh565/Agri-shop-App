import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  ArrowUpRight,
  Bell,
  Check,
  ChevronDown,
  HelpCircle,
  Languages,
  LayoutGrid,
  LogOut,
  Search,
  Settings,
  ShieldCheck,
  Store,
  UserRound,
} from "lucide-react";
import { useT } from "@/lib/i18n";
import { useThemeStore } from "@/stores/themeStore";
import { hasPermission } from "@/lib/tenantContext";
import { APP_DESTINATIONS, destinationKeywords } from "@/lib/appSearchIndex";
import { matchesSearch } from "@/lib/searchText";
import { searchDocuments, type GlobalHit } from "@/lib/globalSearch";
import { useAuthStore } from "@/stores/authStore";
import { useShopStore } from "@/stores/shopStore";
import { useProductsStore } from "@/stores/productsStore";
import { useCustomersStore } from "@/stores/customersStore";
import { useSalesStore } from "@/stores/salesStore";
import { useNotificationStore, type AppNotification } from "@/stores/notificationStore";
import { notificationRoute } from "@/lib/notificationRoute";
import { notificationIcon } from "@/lib/notificationIcon";
import { translateNotification } from "@/lib/formatters";
import { activeWebPath, webNavGroups } from "@/web/webNav";
import { preloadWebRoute } from "@/web/routePreload";
import { useSetupProgress } from "@/lib/branchReports";

/**
 * The frame every admin screen wears on a laptop.
 *
 * A grouped sidebar, a command bar with search, notifications and the account menu — the
 * chrome of a web application, not a stretched phone shell. It is drawn only at 1024px and up;
 * below that the admin area keeps its own floating tab bar and each screen keeps its phone
 * layout untouched.
 *
 * The pages inside are the router's own children, so every permission guard, every redirect
 * and every piece of screen state behaves exactly as it does on the phone. The shell decides
 * only what sits around them.
 */
export default function WebShell({
  children,
  fullHeight = false,
}: {
  children: ReactNode;
  /** For a screen that owns its own scroll area (the assistant's transcript). */
  fullHeight?: boolean;
}) {
  const t = useT();
  const navigate = useNavigate();
  const location = useLocation();
  const path = location.pathname;

  const user = useAuthStore((s) => s.user);
  const products = useProductsStore((s) => s.products);
  const customers = useCustomersStore((s) => s.customers);
  const sales = useSalesStore((s) => s.sales);
  const logout = useAuthStore((s) => s.logout);
  const shopName = useShopStore((s) => s.activeShopName);
  const activeBranchId = useShopStore((s) => s.activeBranchId);
  const language = useThemeStore((s) => s.language);
  const setLanguage = useThemeStore((s) => s.setLanguage);

  const notifications = useNotificationStore((s) => s.items);
  const markAllRead = useNotificationStore((s) => s.markAllRead);
  const markOneRead = useNotificationStore((s) => s.markOneRead);
  const unread = useMemo(() => notifications.filter((n) => !n.read).length, [notifications]);

  const [query, setQuery] = useState("");
  const [notifOpen, setNotifOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const isAdmin = user?.role === "admin";
  const groups = useMemo(() => webNavGroups(isAdmin), [isAdmin]);
  const active = activeWebPath(path, groups);

  /**
   * Which sections are open.
   *
   * The sidebar lists every door the app has, and that list outgrew one column: eleven sections
   * and all their rows ran past the fold, so the last ones were reachable only by scrolling a
   * scroller. The sections are drawers now — the one you are standing in is open, the others
   * state their name, and each is one click away. Opening a screen opens its section too.
   */
  const [openGroups, setOpenGroups] = useState<string[]>(() => {
    const open = new Set<string>(["home"]);
    const owner = groups.find((group) => group.items.some((item) => item.to === active));
    if (owner) open.add(owner.id);
    return [...open];
  });

  useEffect(() => {
    if (!active) return;
    const owner = groups.find((group) => group.items.some((item) => item.to === active));
    if (!owner) return;
    setOpenGroups((prev) => (prev.includes(owner.id) ? prev : [...prev, owner.id]));
  }, [active, groups]);

  function toggleGroup(id: string) {
    setOpenGroups((prev) =>
      prev.includes(id) ? prev.filter((value) => value !== id) : [...prev, id],
    );
  }

  /**
   * Search that answers while you type.
   *
   * The old command bar only navigated to a results page, so typing a word appeared to do
   * nothing until the page loaded — and nothing at all if the word matched no product. A web
   * search field is expected to drop a panel under itself with what it found: the screens the
   * word names, then the records whose numbers, parties or notes contain it.
   */
  const [hits, setHits] = useState<GlobalHit[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [cursor, setCursor] = useState(0);

  const screens = useMemo(() => {
    const term = query.trim();
    if (term.length < 2) return [];
    return APP_DESTINATIONS.filter((entry) => {
      if (entry.employeeOnly) return false;
      if (entry.permission && !hasPermission(entry.permission)) return false;
      return matchesSearch(term, destinationKeywords(entry));
    }).slice(0, 5);
  }, [query]);

  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) {
      // Keep the same empty array: a new one every effect run is a state change, and a state
      // change re-runs the effect.
      setHits((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    let live = true;
    // Debounced: a fast typist should produce one read, not one per keystroke.
    const timer = setTimeout(() => {
      void searchDocuments(term, { base: "/admin", isAdmin, t })
        .then((rows) => {
          if (live) setHits(rows.slice(0, 6));
        })
        .catch(() => {
          if (live) setHits([]);
        });
    }, 220);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, isAdmin, t]);

  const results = useMemo(() => {
    const term = query.trim();
    const people =
      term.length < 2
        ? []
        : [
            ...products
              .filter((p) => matchesSearch(term, [p.name, p.company]))
              .slice(0, 4)
              .map((p) => ({
                key: `product:${p.id}`,
                title: p.name,
                subtitle: `${t("search.products")} · ${p.stockQty} ${t("common.units")}`,
                to: `/admin/products/${p.id}`,
              })),
            ...customers
              .filter((c) => matchesSearch(term, [c.name, c.phone]))
              .slice(0, 3)
              .map((c) => ({
                key: `customer:${c.id}`,
                title: c.name,
                subtitle: `${t("search.customers")} · ${c.phone}`,
                to: `/admin/customers/${c.id}`,
              })),
            ...sales
              .filter((s) => matchesSearch(term, [s.customerName, s.saleNumber, s.employeeName]))
              .slice(0, 3)
              .map((s) => ({
                key: `sale:${s.id}`,
                title: `${s.customerName} · ${s.saleNumber}`,
                subtitle: t("search.sales"),
                to: `/admin/sales/${s.id}`,
              })),
          ];
    return [
      ...screens.map((entry) => ({
        key: `screen:${entry.id}`,
        title: entry.en,
        subtitle: `${t("workspace.searchScreens")} · ${entry.path}`,
        to: `/admin${entry.path}`,
      })),
      ...people,
      ...hits.map((hit) => ({
        key: `hit:${hit.id}`,
        title: hit.title,
        subtitle: hit.subtitle,
        to: hit.path,
      })),
    ];
  }, [screens, hits, t, query, products, customers, sales]);

  const showPanel = searchOpen && query.trim().length >= 2;

  // A new page closes whatever the previous one left open over it.
  useEffect(() => {
    setNotifOpen(false);
    setAccountOpen(false);
  }, [path]);

  // ⌘K / Ctrl+K focuses the command bar, the shortcut a desktop workspace teaches.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchRef.current?.focus();
      }
      if (event.key === "Escape") {
        setNotifOpen(false);
        setAccountOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function openNotification(n: AppNotification) {
    if (!n.read) void markOneRead(n.id);
    const to = notificationRoute(n, "/admin");
    setNotifOpen(false);
    if (to) navigate(to);
  }

  function submitSearch(event: React.FormEvent) {
    event.preventDefault();
    const term = query.trim();
    if (!term) return;
    setSearchOpen(false);
    navigate(`/admin/search?q=${encodeURIComponent(term)}`);
  }

  /** Enter opens the row under the cursor; with no rows it opens the full results page. */
  function onSearchKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      setSearchOpen(false);
      return;
    }
    if (!showPanel || results.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setCursor((index) => (index + 1) % results.length);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setCursor((index) => (index - 1 + results.length) % results.length);
      return;
    }
    if (event.key === "Enter") {
      const row = results[Math.min(cursor, results.length - 1)];
      if (!row) return;
      event.preventDefault();
      setSearchOpen(false);
      setQuery("");
      navigate(row.to);
    }
  }

  function openResult(to: string) {
    setSearchOpen(false);
    setQuery("");
    navigate(to);
  }

  return (
    <div className="web-shell fixed inset-0 z-40 flex bg-background text-foreground">
      {/* ── Sidebar ─────────────────────────────────────────────────────────── */}
      <aside className="flex w-64 shrink-0 flex-col border-e border-border bg-card">
        <div className="flex h-16 items-center gap-2 border-b border-border px-4">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--brand)] text-[var(--brand-fg)]">
            <Store size={18} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-14 font-semibold">
              {shopName ?? t("workspace.brand")}
            </span>
            <span className="block truncate text-11 text-muted-foreground">{user?.name}</span>
          </span>
        </div>

        {/* Re-read on the branch too: these six counts are that branch's (0393). */}
        {isAdmin && <SetupSummary refreshKey={`${path}:${activeBranchId ?? ""}`} />}

        <nav className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {groups.map((group, index) => {
            const open = openGroups.includes(group.id);
            const holdsActive = group.items.some((item) => item.to === active);
            return (
              <div
                key={group.id}
                className={
                  index > 0
                    ? "mt-2 border-t border-border/70 pt-2"
                    : ""
                }
              >
                <button
                  type="button"
                  onClick={() => toggleGroup(group.id)}
                  aria-expanded={open}
                  aria-controls={`web-nav-${group.id}`}
                  className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-10 font-semibold uppercase tracking-wide text-muted-foreground hover:text-foreground"
                >
                  <span className={holdsActive ? "text-foreground" : ""}>{t(group.titleKey)}</span>
                  <ChevronDown
                    size={13}
                    className={
                      "shrink-0 transition-transform" +
                      (open ? "" : " -rotate-90 rtl:rotate-90")
                    }
                  />
                </button>
                {open && (
                  <ul id={`web-nav-${group.id}`} className="mt-0.5 space-y-0.5">
                    {group.items.map((item) => {
                      const selected = active === item.to;
                      const Icon = item.icon;
                      return (
                        <li key={item.to}>
                          <button
                            type="button"
                            // The row announces its destination before the click: hovering,
                            // focusing or pressing it starts the screen's import, so the click
                            // opens the screen instead of a spinner.
                            onPointerEnter={() => preloadWebRoute(item.to)}
                            onFocus={() => preloadWebRoute(item.to)}
                            onPointerDown={() => preloadWebRoute(item.to)}
                            onClick={() => navigate(item.to)}
                            aria-current={selected ? "page" : undefined}
                            className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-start text-13 transition-colors ${
                              selected
                                ? "bg-muted font-semibold text-foreground"
                                : "text-muted-foreground hover:bg-muted hover:text-foreground"
                            }`}
                          >
                            <Icon size={15} className="shrink-0" />
                            <span className="truncate">{t(item.labelKey)}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
        </nav>

      </aside>

      {/* ── Main column ─────────────────────────────────────────────────────── */}
      {/*
        `min-h-0` ON THE COLUMN, NOT ONLY ON THE SCROLLER.

        A flex item's default `min-height: auto` lets this column grow to the height of its
        content inside a fixed-height shell. The scroller below then has nothing to scroll —
        its own box is as tall as the page — and everything past the viewport is clipped by the
        fixed frame, which is exactly "I cannot reach the bottom of the data". Shrinking is what
        makes the inner scroll real.
      */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="relative flex h-16 shrink-0 items-center gap-3 border-b border-border bg-card px-6">
          <form onSubmit={submitSearch} className="relative w-full max-w-xl">
            <Search
              size={15}
              className="pointer-events-none absolute inset-y-0 start-3 my-auto text-muted-foreground"
            />
            <input
              ref={searchRef}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setCursor(0);
                setSearchOpen(true);
              }}
              onFocus={() => setSearchOpen(true)}
              onKeyDown={onSearchKeyDown}
              placeholder={t("workspace.search")}
              aria-label={t("workspace.searchShortcut")}
              role="combobox"
              aria-expanded={showPanel}
              aria-controls="web-search-results"
              className="h-10 w-full rounded-xl border border-border bg-muted ps-9 pe-16 text-13 outline-none focus:border-[var(--brand)]"
            />
            <kbd className="pointer-events-none absolute inset-y-0 end-3 my-auto flex h-5 items-center rounded border border-border px-1.5 text-10 text-muted-foreground">
              ⌘K
            </kbd>

            {showPanel && (
              <>
                <div
                  className="fixed inset-0 z-30 cursor-default"
                  onClick={() => setSearchOpen(false)}
                />
                <div
                  id="web-search-results"
                  role="listbox"
                  className="absolute inset-x-0 top-full z-40 mt-2 overflow-hidden rounded-2xl border border-border bg-card shadow-lg"
                >
                  {results.length === 0 && (
                    <p className="px-3 py-3 text-12 text-muted-foreground">
                      {t("workspace.searchNoResults", { query: query.trim() })}
                    </p>
                  )}
                  {results.map((row, index) => (
                    <button
                      key={row.key}
                      type="button"
                      role="option"
                      aria-selected={index === cursor}
                      onMouseEnter={() => setCursor(index)}
                      onClick={() => openResult(row.to)}
                      className={`flex w-full items-center gap-2 px-3 py-2 text-start ${
                        index === cursor ? "bg-muted" : ""
                      }`}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-13 font-medium">{row.title}</span>
                        <span className="block truncate text-10 text-muted-foreground">
                          {row.subtitle}
                        </span>
                      </span>
                      <ArrowUpRight size={13} className="shrink-0 text-muted-foreground" />
                    </button>
                  ))}
                </div>
              </>
            )}
          </form>

          <div className="ms-auto flex items-center gap-1">
            <button
              type="button"
              onClick={() => navigate("/admin/more")}
              aria-label={t("workspace.item.allModules")}
              title={t("workspace.item.allModules")}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
            >
              <LayoutGrid size={17} />
            </button>
            <button
              type="button"
              onClick={() => setLanguage(language === "en" ? "ur" : "en")}
              aria-label={t("preferencesDemo.language")}
              title={t("preferencesDemo.language")}
              className="flex h-9 items-center gap-1 rounded-lg px-2 text-12 font-semibold text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <Languages size={16} />
              <span>{language === "en" ? t("preferencesDemo.urdu") : t("preferencesDemo.english")}</span>
            </button>
            <button
              type="button"
              onClick={() => navigate("/admin/guide")}
              aria-label={t("workspace.help")}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
            >
              <HelpCircle size={17} />
            </button>
            <button
              type="button"
              onClick={() => {
                setNotifOpen((v) => !v);
                setAccountOpen(false);
              }}
              aria-label={t("workspace.notifications")}
              className="relative flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
            >
              <Bell size={17} />
              {unread > 0 && (
                <span className="absolute -end-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--error)] px-1 text-10 font-semibold text-white">
                  {unread > 9 ? "9+" : unread}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => navigate("/admin/settings")}
              aria-label={t("workspace.settings")}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
            >
              <Settings size={17} />
            </button>
            <button
              type="button"
              onClick={() => {
                setAccountOpen((v) => !v);
                setNotifOpen(false);
              }}
              aria-label={t("workspace.account")}
              className="ms-1 flex items-center gap-2 rounded-lg py-1 pe-2 ps-1 hover:bg-muted"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-muted text-12 font-semibold">
                {(user?.name ?? "?").slice(0, 1).toUpperCase()}
              </span>
              <ChevronDown size={14} className="text-muted-foreground" />
            </button>
          </div>

          {notifOpen && (
            <>
              <button
                type="button"
                aria-label={t("workspace.notifications")}
                onClick={() => setNotifOpen(false)}
                className="fixed inset-0 z-40 cursor-default"
              />
              <div className="absolute end-6 top-14 z-50 w-96 rounded-2xl border border-border bg-card shadow-lg">
                <div className="flex items-center justify-between border-b border-border px-4 py-3">
                  <span className="text-13 font-semibold">{t("workspace.notif.title")}</span>
                  <button
                    type="button"
                    onClick={() => void markAllRead()}
                    className="text-11 font-medium text-[var(--brand-dark)]"
                  >
                    {t("workspace.notif.markAll")}
                  </button>
                </div>
                <ul className="max-h-80 overflow-y-auto p-1">
                  {notifications.length === 0 && (
                    <li className="px-3 py-6 text-center text-12 text-muted-foreground">
                      {t("workspace.notif.empty")}
                    </li>
                  )}
                  {notifications.slice(0, 8).map((n) => {
                    const words = translateNotification(n.kind, n.title, n.body, t);
                    const Icon = notificationIcon(n.kind);
                    return (
                      <li key={n.id}>
                        <button
                          type="button"
                          onClick={() => openNotification(n)}
                          className="flex w-full items-start gap-2 rounded-lg px-3 py-2 text-start hover:bg-muted"
                        >
                          <Icon size={14} className="mt-0.5 shrink-0 text-muted-foreground" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-12 font-medium">{words.title}</span>
                            {words.body && (
                              <span className="block truncate text-11 text-muted-foreground">
                                {words.body}
                              </span>
                            )}
                          </span>
                          {!n.read && (
                            <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[var(--brand)]" />
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <button
                  type="button"
                  onClick={() => {
                    setNotifOpen(false);
                    navigate("/admin/notifications");
                  }}
                  className="flex w-full items-center justify-center gap-1 border-t border-border py-2.5 text-11 font-medium text-[var(--brand-dark)]"
                >
                  {t("workspace.notif.viewAll")}
                  <ArrowUpRight size={12} />
                </button>
              </div>
            </>
          )}

          {accountOpen && (
            <>
              <button
                type="button"
                aria-label={t("workspace.account")}
                onClick={() => setAccountOpen(false)}
                className="fixed inset-0 z-40 cursor-default"
              />
              <div className="absolute end-6 top-14 z-50 w-64 rounded-2xl border border-border bg-card p-1 shadow-lg">
                <div className="border-b border-border px-3 py-2.5">
                  <p className="truncate text-13 font-semibold">{user?.name}</p>
                  <p className="truncate text-11 text-muted-foreground">
                    {t("workspace.signedInAs")} · {user?.phone}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate("/admin/settings/profile")}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-start text-12 hover:bg-muted"
                >
                  <UserRound size={14} />
                  {t("workspace.profile")}
                </button>
                <button
                  type="button"
                  onClick={() => navigate("/admin/settings/roles")}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-start text-12 hover:bg-muted"
                >
                  <ShieldCheck size={14} />
                  {t("workspace.item.roles")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    logout();
                    navigate("/login");
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-start text-12 text-[var(--error)] hover:bg-muted"
                >
                  <LogOut size={14} />
                  {t("workspace.signOut")}
                </button>
              </div>
            </>
          )}
        </header>

        {/*
          ONE scrolling area, capped at the width the board reads well at.

          The cap is on the content column, not on the viewport: a wide monitor gets the same
          1240px page centred in it instead of a dashboard stretched across two feet of glass,
          and every legacy screen that has no web layout of its own lands in this same column
          rather than being widened into a phone layout. `min-h-0` is what lets a flex child
          actually shrink and therefore scroll.

          The column is a plain block, not a flex one. Legacy screens inside it are phone pages:
          their roots are `flex flex-col` with `min-h-full`, and one nested in a flex column can
          collapse its own inner scroll instead of letting this one own the scroll. A block
          wrapper gives every page its natural height, so the scroller always has the whole
          document to travel; `overflow-x-hidden` keeps one wide row from pushing past the cap.
        */}
        <main
          data-app-scroll
          className={`min-h-0 flex-1 bg-background ${
            fullHeight ? "overflow-hidden" : "overflow-y-auto overflow-x-hidden"
          }`}
        >
          {fullHeight ? (
            /* The assistant owns its own scroll area, but not its own width: it sits in the same
               1240px column as every other screen. Without this it ran the full window. */
            <div className="mx-auto flex h-full w-full min-h-0 max-w-[1240px] flex-col px-6 py-6">
              {children}
            </div>
          ) : (
            <div className="mx-auto w-full max-w-[1240px] px-6 py-6">{children}</div>
          )}
        </main>
      </div>
    </div>
  );
}

/**
 * "Complete your setup", kept in the sidebar.
 *
 * The same six checks the dashboard's checklist is ticked by (`get_setup_progress`, 0387), so the
 * two surfaces can never disagree about how ready the business is. The bar and the percentage say
 * where the owner stands at a glance; the drawers under it name the steps that remain, and each
 * one opens the screen that finishes it. A finished step is shown with its tick rather than
 * removed, because progress the reader cannot see is progress they will not trust.
 *
 * It renders nothing until the count lands: an empty business and an unread one both look like
 * zero, and a bar stuck at 0% would say the shop has done nothing when it may have done it all.
 */
function SetupSummary({ refreshKey }: { refreshKey: string }) {
  const t = useT();
  const navigate = useNavigate();
  // Re-read on every screen change: a step finished on another page must tick here too.
  const { progress } = useSetupProgress(refreshKey);
  const [open, setOpen] = useState(false);

  if (!progress) return null;

  const steps = [
    { key: "product", done: progress.products > 0, to: "/admin/inventory/new", titleKey: "workspace.setup.product.title" },
    { key: "customer", done: progress.customers > 0, to: "/admin/customers/new", titleKey: "workspace.setup.customer.title" },
    { key: "sale", done: progress.sales > 0, to: "/admin/sale", titleKey: "workspace.setup.sale.title" },
    { key: "employee", done: progress.team > 0, to: "/admin/settings/hub/people/employees", titleKey: "workspace.setup.employee.title" },
    { key: "credit", done: progress.creditLimits > 0, to: "/admin/customers", titleKey: "workspace.setup.credit.title" },
    { key: "branch", done: progress.branches > 1, to: "/admin/settings/hub/branches", titleKey: "workspace.setup.branch.title" },
  ];
  const done = steps.filter((step) => step.done).length;
  const pct = Math.round((done / steps.length) * 100);

  return (
    <section className="mx-2 mt-3 shrink-0 rounded-xl border border-border bg-muted/60">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls="web-setup-steps"
        className="w-full px-3 py-2.5 text-start"
      >
        <span className="flex items-center justify-between gap-2">
          <span className="text-12 font-semibold">{t("workspace.setup.progress")}</span>
          <span className="flex items-center gap-1 text-11 tabular-nums text-muted-foreground">
            {pct}%
            <ChevronDown
              size={13}
              className={"shrink-0 transition-transform" + (open ? " rotate-180" : "")}
            />
          </span>
        </span>
        <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-border">
          <span
            className="block h-full rounded-full bg-[var(--brand)] transition-[width]"
            style={{ width: `${pct}%` }}
          />
        </span>
        <span className="mt-1.5 block text-10 text-muted-foreground">
          {t("workspace.setup.count", { done: String(done), total: String(steps.length) })}
        </span>
      </button>
      {open && (
        <ul id="web-setup-steps" className="border-t border-border p-1.5">
          {steps.map((step) => (
            <li key={step.key}>
              <button
                type="button"
                onClick={() => navigate(step.to)}
                className="flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-start text-11 hover:bg-card"
              >
                <span
                  className={`flex size-4 shrink-0 items-center justify-center rounded-full border ${
                    step.done
                      ? "border-muted-foreground bg-muted-foreground text-card"
                      : "border-border"
                  }`}
                >
                  {step.done && <Check size={10} />}
                </span>
                <span
                  className={`truncate ${step.done ? "text-muted-foreground" : "text-foreground"}`}
                >
                  {t(step.titleKey)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
