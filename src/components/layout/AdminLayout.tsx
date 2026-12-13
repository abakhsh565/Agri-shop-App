import { Outlet, useNavigate, useLocation } from "react-router-dom";
import { LayoutDashboard, ShoppingBag, Package, ScanLine, Menu, X } from "lucide-react";
import { useT, tNow } from "@/lib/i18n";
import ToastContainer from "@/components/ui/Toast";
import NavTracker from "@/components/ui/NavTracker";
import FirstRunGate from "@/components/education/FirstRunGate";
import { useBootstrapData } from "@/stores/useBootstrapData";
import BootGate from "@/components/ui/BootGate";
import { isTopLevel } from "@/lib/navDepth";
import { Suspense, useState, useEffect, useLayoutEffect, useRef, type CSSProperties } from "react";
import useOverlayScrollLock from "@/hooks/useOverlayScrollLock";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useScrollMemory } from "@/hooks/useScrollMemory";
import ScanButton from "@/components/ui/ScanButton";
import { useProductsStore } from "@/stores/productsStore";
import { useUIStore } from "@/stores/uiStore";
import { useThemeStore } from "@/stores/themeStore";
import { clearNav } from "@/lib/navContext";
import BackButtonHandler from "@/components/ui/BackButtonHandler";
import AssistantDrawer from "@/components/assistant/AssistantDrawer";
import { useConnectivityToasts } from "@/hooks/useConnectivityToasts";
import { useAuthStore } from "@/stores/authStore";
import PINInput from "@/components/ui/PINInput";
import { verifyPinDetailed } from "@/lib/pinLock";
import { useShopStore } from "@/stores/shopStore";
import ShopSwitcherSheet from "@/components/shop/ShopSwitcherSheet";
import ShopAccessNotice, { useNoActiveShop } from "@/components/shop/ShopAccessNotice";
import { useNotificationStore } from "@/stores/notificationStore";
import { useFarmerMessagesStore } from "@/stores/farmerMessagesStore";
import { useSwipeNavigation } from "@/hooks/useSwipeNavigation";
import { stepActiveTabs } from "@/lib/swipeTabs";
import WebShell from "@/web/WebShell";

const LOCK_TIMEOUT_MS = 15 * 60 * 1000;

const TAB_DEFS = [
  { key: "admin.dashboard" as const, icon: LayoutDashboard, path: "/admin/dashboard" },
  { key: "admin.sales"     as const, icon: ShoppingBag,     path: "/admin/sales"     },
  { key: "scan"            as const, icon: ScanLine,        path: "__scan__"         },
  { key: "admin.inventory" as const, icon: Package,         path: "/admin/products"    },
  // The fifth slot is the business hub, not Settings. Settings is configuration and account
  // state; the work of the business belongs in More, where its groups are one tap from every
  // shell screen instead of four levels inside an account page. `/admin/more` is the canonical
  // address again, and Settings is reached from this hub.
  { key: "admin.more"      as const, icon: Menu,            path: "/admin/more",     labelKey: "nav.more" },
];

/** The four destinations in the floating pill. Scan is the separate circular action beside it. */
const NAV_TABS = TAB_DEFS.filter((tab) => tab.path !== "__scan__");

/** The order a sideways swipe walks the sections in — the same order the pill draws them. */
const SWIPE_SECTIONS = NAV_TABS.map((tab) => tab.path);

export default function AdminLayout() {
  const t = useT();
  const language = useThemeStore((s) => s.language);
  const navigate = useNavigate();
  const location = useLocation();
  useBootstrapData();
  // One place for every sheet, dialog and cropper: while one is open the list behind it holds still.
  useOverlayScrollLock();
  // Each screen remembers the offset the reader left it at, so Back returns to that option
  // instead of the top of the page.
  useScrollMemory();
  const noActiveShop = useNoActiveShop();
  const { user, isLocked, lock, unlock, logout } = useAuthStore();
  const refreshPermissions = useAuthStore((s) => s.refreshPermissions);
  const [pin, setPin] = useState("");
  const [pinError, setPinError] = useState(false);
  const [pinShake, setPinShake] = useState(false);
  const lockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const navRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [indicator, setIndicator] = useState({ left: 0, width: 0, ready: false });

  // Online/offline detection, auto-sync, and the toast that reports how many changes it sent.
  useConnectivityToasts();

  /**
   * The badge on the app's own icon.
   *
   * A closed app has no screen to show a dot on, so the number has to reach the launcher. The
   * Web App Badging API is the only route a WebView exposes without another native plugin; it is
   * absent on many builds, so every call is optional and a refusal is ignored. The count is the
   * same two numbers the Home screen shows: unread notifications plus unread farmer messages.
   */
  const unreadNotifications = useNotificationStore((s) => s.items.filter((n) => !n.read).length);
  const unreadMessages = useFarmerMessagesStore((s) => s.threads.reduce((sum, row) => sum + (row.unread_count ?? 0), 0));
  useEffect(() => {
    const badging = navigator as Navigator & {
      setAppBadge?: (count?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    const total = unreadNotifications + unreadMessages;
    try {
      if (total > 0) void badging.setAppBadge?.(total);
      else void badging.clearAppBadge?.();
    } catch {
      // No badging support on this WebView: the in-app badges still carry the number.
    }
  }, [unreadNotifications, unreadMessages]);

  // Session lock timer (same as employee side)
  function resetLockTimer() {
    if (lockTimer.current) clearTimeout(lockTimer.current);
    lockTimer.current = setTimeout(() => lock(), LOCK_TIMEOUT_MS);
  }

  useEffect(() => {
    resetLockTimer();
    const events = ["touchstart", "click", "keydown"];
    events.forEach((e) => window.addEventListener(e, resetLockTimer));
    return () => {
      if (lockTimer.current) clearTimeout(lockTimer.current);
      events.forEach((e) => window.removeEventListener(e, resetLockTimer));
    };
  }, []);

  useEffect(() => {
    if (pin.length === 4) handlePINSubmit(pin);
  }, [pin]);

  async function handlePINSubmit(p: string) {
    if (!user) return;
    const result = await verifyPinDetailed(user.id, p);
    if (result.status === "ok") {
      unlock();
      setPin("");
      setPinError(false);
    } else {
      setPinError(true);
      setPinShake(true);
      setTimeout(() => setPinShake(false), 500);
      setPin("");
      addToast(
        result.status === "locked" ? tNow("copy.pinLocked")
          : result.status === "error" ? tNow("copy.pinCheckFailed")
          : tNow("copy.pinWrong"),
        "error",
      );
    }
  }

  function activeTab() {
    const path = location.pathname;
    // Home first, and it has to be stated: the Dashboard tab opened the dashboard but nothing
    // lit it, because every branch below named a section and the landing screen named none.
    // A tab that is the current screen and does not say so reads as a tab that did not work.
    if (path.startsWith("/admin/dashboard")) return "/admin/dashboard";
    if (path.startsWith("/admin/sales"))     return "/admin/sales";
    if (path.startsWith("/admin/products") || path.startsWith("/admin/inventory")) return "/admin/products";
    // Every other business screen is one of More's doors, including Settings and the
    // `/settings/hub/*` sections. Keeping More lit is what makes it read as the menu that owns
    // the screen, rather than a fifth tab that goes dark whenever it is used.
    return "/admin/more";
  }

  const active = activeTab();
  // The assistant is a separate screen with its own conversation shell, not a fifth tab.
  const isAssistant = location.pathname === "/admin/assistant";
  // Home swaps to the laptop workspace at 1024px and up. That workspace carries its own
  // sidebar and command bar, so the phone's floating bar and assistant bubble would be a
  // second navigation drawn behind it — they are not mounted at that size. Every other
  // screen keeps the bar, and every phone keeps it on Home.
  // From 1024px the whole admin area is a web application: its own sidebar, command bar and
  // account menu, on every screen — not the phone shell stretched across a laptop. Below that
  // size nothing changes, and every phone still gets the floating tab bar.
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const showTabBar = isTopLevel(location.pathname) && !isAssistant && !isDesktop;

  /**
   * A sideways swipe walks the sections, and on Home it opens Settings.
   *
   * WHY HOME LEADS TO SETTINGS. The owner asked for it by name: from the landing screen, the
   * gesture towards the inline end is the way into configuration, not a jump to Sales — Home is
   * the one screen whose swipe is a shortcut rather than a step along the bar. Every other
   * screen keeps the bar's order, and the segmented and period controls keep the gesture for
   * themselves: a screen that is already showing tabs answers the swipe with its own next tab
   * instead of leaving for another section.
   */
  const onSettings = location.pathname === "/admin/settings";
  const swipe = useSwipeNavigation({
    // Settings is not a tab root, so it never draws the bar — but it is the one screen opened by
    // a sideways gesture, and the gesture that closed it would otherwise be dead there.
    enabled: showTabBar || onSettings,
    onSwipe: (direction) => {
      if (onSettings) {
        // The way out is the opposite gesture to the way in (owner, 2026-12-05): open by pulling
        // towards the start, close by pushing towards the end.
        if (direction === "next") {
          clearNav();
          if ((window.history.state?.idx ?? 0) > 0) navigate(-1);
          else navigate("/admin/dashboard", { replace: true });
        }
        return;
      }
      if (active === "/admin/dashboard" && direction === "previous") {
        clearNav();
        navigate("/admin/settings");
        return;
      }
      if (stepActiveTabs(direction)) return;
      const index = SWIPE_SECTIONS.indexOf(active);
      const target = index >= 0 ? SWIPE_SECTIONS[index + (direction === "next" ? 1 : -1)] : undefined;
      if (!target) return;
      clearNav();
      navigate(target);
    },
  });

  // The green pill is one element that travels between destinations instead of four
  // backgrounds switching at once. Measure the active button's box inside the pill so the
  // indicator lands on it in either language and after a resize.
  useLayoutEffect(() => {
    if (!showTabBar) return;
    const nav = navRef.current;
    if (!nav) return;
    const measure = () => {
      const tab = tabRefs.current[active];
      if (!tab) return;
      const navRect = nav.getBoundingClientRect();
      const tabRect = tab.getBoundingClientRect();
      setIndicator({
        left: tabRect.left - navRect.left,
        width: tabRect.width,
        ready: true,
      });
    };
    measure();
    const frame = requestAnimationFrame(measure);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", measure);
    };
  }, [active, showTabBar, language]);

  // Scan button in nav triggers camera scan → lookup product or open Add Product
  // Which shop this session is working in is asked of the database when the shell mounts —
  // that is the whole of "restore the right shop after a reload": the answer comes from the
  // server, not from the shop this device last wrote down. It also re-runs for a different
  // account signing in on the same device.
  const loadShops = useShopStore((s) => s.load);
  const userId = user?.id;
  useEffect(() => {
    if (userId) void loadShops();
  }, [loadShops, userId]);

  // Re-read what this account may see when the shell mounts. The permissions carried on
  // the stored user are a snapshot from sign-in; an owner editing a role — or unticking a
  // dashboard block — hours later has to reach the phone that is already open.
  useEffect(() => {
    if (userId) void refreshPermissions();
  }, [refreshPermissions, userId]);

  const resolveByCode = useProductsStore((s) => s.resolveByCode);
  const { addToast } = useUIStore();
  const [scanning, setScanning] = useState(false);
  const [showManualScan, setShowManualScan] = useState(false);
  const [manualBarcode, setManualBarcode] = useState("");

  async function handleNavScan() {
    setScanning(true);
    try {
      const { scanFromCamera } = await import("@/lib/barcode");
      const result = await scanFromCamera({
        hint: t("scan.pointAtBarcode"),
        cancel: t("common.cancel"),
      });
      if (result) {
        const product = await resolveByCode(result.barcode);
        if (product) {
          // Go to Variant Selection → Cart → Checkout (same as employee)
          navigate(`/admin/sale/products/${product.id}`);
        } else {
          addToast(tNow("copy.noProductForCode", { code: result.barcode }), "error");
        }
      } else {
        setShowManualScan(true);
      }
    } catch {
      setShowManualScan(true);
    } finally {
      setScanning(false);
    }
  }

  async function handleManualScanSubmit() {
    if (manualBarcode.trim().length >= 3) {
      const product = await resolveByCode(manualBarcode.trim());
      if (product) {
        // Go to Variant Selection → Cart → Checkout (same as employee)
        navigate(`/admin/sale/products/${product.id}`);
      } else {
        addToast(tNow("copy.noProductForCode", { code: manualBarcode }), "error");
      }
      setManualBarcode("");
      setShowManualScan(false);
    }
  }

  /**
   * The routed screen, shared by both frames.
   *
   * The phone's scrolling column and the laptop's web shell render this same element, so a
   * guard, a redirect or a missing shop behaves identically at both sizes: the size decides
   * the chrome around the screen, never what the screen may do.
   */
  const routed = (
    <Suspense fallback={<div className="flex items-center justify-center flex-1" style={{ color: "var(--text-secondary)" }}><div className="w-6 h-6 border-2 border-current border-t-transparent rounded-full animate-spin" /></div>}>
      {/* Screens cross-fade on navigation. Keyed on the path so the animation
          restarts per route, and opacity/transform only, so a route change
          never forces a layout pass mid-transition. */}
      <div
        key={location.pathname}
        className={`ds-anim-screen flex flex-col w-full flex-1${isAssistant ? " min-h-0" : ""}`}
      >
        {/* An account the database accepts nothing from is told so, instead of being shown
            the owner's screens with nothing in them. */}
        {noActiveShop ? <ShopAccessNotice /> : <BootGate><Outlet /></BootGate>}
      </div>
    </Suspense>
  );

  return (
    <div
      className={`flex flex-col w-full relative ${isAssistant ? "min-h-0 overflow-hidden" : "min-h-full"}`}
      style={{
        background: "var(--background)",
        // The assistant is a chat, not a document: it owns the visible viewport so the header
        // stays put and the transcript scrolls inside it while the Android keyboard is open.
        ...(isAssistant ? { height: "var(--assistant-viewport-height, 100dvh)" } : {}),
        // The tab bar's reserve comes OFF the screen's minimum height instead of being added on
        // top of it. `min-h-full` plus an 86px bottom reserve made every tab screen taller than
        // the phone by exactly the bar's height, so a screen whose content fitted still scrolled
        // to show blank space. A short screen is now 100% − reserve tall and its reserve fills
        // exactly the gap; a long one still scrolls and still ends clear of the bar.
        ...(!isAssistant && showTabBar ? { minHeight: "calc(100% - var(--tabbar-height))" } : {}),
        // The admin shell's floating pill is taller than the legacy bar. Keep the page reserve,
        // toasts and floating actions in step with it without changing the other shells.
        "--tabbar-height": "calc(86px + var(--safe-bottom))",
      } as CSSProperties}
    >
      <NavTracker />
      <BackButtonHandler />
      <ToastContainer />

      {/* ── Session lock overlay ── */}
      {isLocked && (
        <div
          // Fixed, not absolute: the shell's content is often taller than the phone, and an
          // absolutely-positioned lock screen centred itself in that whole page — the PIN card
          // sat below the fold and had to be scrolled to. A viewport overlay is centred on the
          // screen, and because it is a `.fixed.inset-0` the scroll-lock hook also freezes the
          // screen behind it, so nothing moves while the PIN is being typed.
          className="fixed inset-0 z-50 mx-auto flex w-full max-w-[480px] flex-col"
          style={{ background: "var(--background)" }}
        >
          <div className="safe-top" />
          <div className="flex flex-col flex-1 items-center justify-center px-6 gap-8">
            <div className="flex flex-col items-center gap-2 text-center animate-fade-in-up">
              <div
                className="w-14 h-14 rounded-full flex items-center justify-center mb-2 text-xl font-bold"
                style={{ background: "var(--muted)", color: "var(--text-primary)" }}
              >
                {user?.name?.charAt(0).toUpperCase()}
              </div>
              <p className="text-xl font-bold" style={{ color: "var(--text-primary)" }}>{user?.name}</p>
              <p className="text-sm" style={{ color: "var(--text-secondary)" }}>{t("auth.pinPrompt")}</p>
            </div>
            <PINInput value={pin} onChange={setPin} error={pinError} shake={pinShake} />
            <button
              onClick={() => { logout(); navigate("/login"); }}
              className="text-sm underline underline-offset-2"
              style={{ color: "var(--text-secondary)" }}
            >
              {t("auth.notYouSignOut")}
            </button>
          </div>
        </div>
      )}

      {/* ── Manual Scan Modal ── */}
      {showManualScan && (
        <div
          className="fixed inset-0 z-50 flex items-end"
          style={{ background: "var(--scrim)" }}
          onClick={() => setShowManualScan(false)}
        >
          <div
            className="w-full max-w-[480px] mx-auto rounded-t-[24px] p-6 flex flex-col gap-4"
            style={{ background: "var(--tone-sheet)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <p className="text-base font-bold" style={{ color: "var(--text-primary)" }}>{t("common.scanBarcode")}</p>
              <button onClick={() => setShowManualScan(false)} aria-label={t("common.close")} style={{ color: "var(--text-secondary)" }}><X size={16} /></button>
            </div>
            <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
              {t("scan.cameraUnavailable")}
            </p>
            <input
              autoFocus
              value={manualBarcode}
              onChange={(e) => setManualBarcode(e.target.value.toUpperCase())}
              onKeyDown={(e) => e.key === "Enter" && handleManualScanSubmit()}
              placeholder={t("common.barcodePlaceholder")}
              className="w-full h-12 rounded-full px-4 text-sm outline-none font-mono"
              style={{ background: "var(--field-bg)", color: "var(--text-primary)" }}
            />
            <button
              onClick={handleManualScanSubmit}
              disabled={manualBarcode.trim().length < 3}
              className="w-full h-12 rounded-full font-bold text-sm disabled:opacity-50"
              style={{ background: "var(--brand)", color: "#0a0a0a" }}
            >
              {t("scan.lookUpProduct")}
            </button>
          </div>
        </div>
      )}

      {/* ── Main content ── */}
      {isDesktop ? (
        <WebShell fullHeight={isAssistant}>{routed}</WebShell>
      ) : (
      <div
        data-app-scroll
        className={`flex flex-col flex-1 min-h-0 ${isAssistant ? "overflow-hidden" : "overflow-y-auto"}`}
        style={{ paddingBottom: showTabBar ? "var(--tabbar-height)" : "0px" }}
        {...swipe}
      >
        {routed}
      </div>
      )}

      {/* Education: the first-run welcome and the guided tour. Mounted here, inside the
          shell, so a tour step can move between the screens it teaches without the
          overlay ever having to exist outside a signed-in app. */}
      <FirstRunGate />

      {/* The assistant, as a panel: the app's own assistant screen and its own mark, one press
          open, one press closed, drawn above every sheet and dialog. */}
      <AssistantDrawer />

      {/* The shop selector, mounted once for the whole shell. Screens open it through
          `useShopStore.openSwitcher()` rather than each mounting their own copy — one
          selector, one mount, one place where switching is decided. */}
      <ShopSwitcherSheet />

      {/* ── Bottom navigation: four floating destinations + the scan action ── */}
      {showTabBar && (
        <div
          className="fixed bottom-0 start-0 end-0 z-30 mx-auto max-w-[480px]"
          style={{
            padding: "8px 16px calc(10px + var(--safe-bottom))",
            background: "linear-gradient(to top, var(--background) 55%, transparent)",
          }}
        >
          <div className="flex items-center gap-2">
            <div
              ref={navRef}
              className="relative flex min-w-0 flex-1 items-center justify-between gap-1 rounded-full p-1.5"
              style={{
                background: "var(--surface)",
                boxShadow: "0 10px 30px rgba(0, 0, 0, 0.16)",
              }}
            >
              {/* The travelling pill is a green TINT with brand-dark type, not a solid brand
                  block (owner, 2026-11-16): on the tab bar the tint marks the active destination
                  without competing with the solid-green New Sale and Scan actions, which are the
                  two things the screen wants pressed. */}
              {indicator.ready && (
                <span
                  aria-hidden
                  className="pointer-events-none absolute bottom-1.5 top-1.5 rounded-full transition-[left,width] duration-300 ease-out motion-reduce:transition-none"
                  style={{
                    left: indicator.left,
                    width: indicator.width,
                    background: "var(--brand-tint)",
                  }}
                />
              )}
              {NAV_TABS.map(({ key, icon: Icon, path, labelKey }) => {
                const isActive = active === path;
                return (
                  <button
                    key={path}
                    type="button"
                    onClick={() => { clearNav(); navigate(path); }}
                    data-tour={`tab:${key}`}
                    aria-current={isActive ? "page" : undefined}
                    aria-label={isActive ? undefined : t(labelKey ?? key)}
                    ref={(node) => { tabRefs.current[path] = node; }}
                    className={
                      isActive
                        ? "relative z-10 flex h-12 min-w-0 max-w-[170px] flex-1 items-center justify-center gap-1.5 rounded-full px-3 text-12 font-bold"
                        : "relative z-10 flex size-11 shrink-0 items-center justify-center rounded-full"
                    }
                    style={
                      isActive
                        ? { color: "var(--brand-dark)" }
                        : { color: "var(--text-secondary)" }
                    }
                  >
                    <Icon size={19} strokeWidth={isActive ? 2.5 : 1.5} className="shrink-0" />
                    {isActive && <span className="truncate">{t(labelKey ?? key)}</span>}
                  </button>
                );
              })}
            </div>
            {/* The scan action is a green TINT, not a solid brand circle (owner, 2026-11-16):
                the one solid green left in the shell is New Sale, and a second loud green beside
                the tab bar made the two compete. It still reads as the green action. */}
            <button
              type="button"
              onClick={handleNavScan}
              disabled={scanning}
              aria-label={t("scan")}
              aria-busy={scanning}
              data-tour="tab:scan"
              className="flex size-14 shrink-0 items-center justify-center rounded-full ds-pressable disabled:opacity-60"
              style={{ background: "var(--brand-tint)", boxShadow: "0 8px 24px rgba(0, 0, 0, 0.2)" }}
            >
              <ScanLine
                size={24}
                strokeWidth={2.5}
                color="var(--brand-dark)"
                className={scanning ? "animate-pulse" : undefined}
              />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
