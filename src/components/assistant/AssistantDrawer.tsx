import { lazy, Suspense, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import BrandLogo from "@/components/brand/BrandLogo";
import { useT } from "@/lib/i18n";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useThemeStore } from "@/stores/themeStore";

/**
 * The assistant, as a floating panel over whatever the shopkeeper is doing.
 *
 * It IS the assistant screen — the same component, the same header, the same composer, the same
 * HisabPay mark — drawn inside a panel instead of a route, so there is one assistant in the app
 * and not a second chat beside it. The screen takes `onClose` and `embedded`: its close control
 * closes the panel, its phone status bar and viewport takeover are left out.
 *
 * THE BUTTON IS A FLOATING CONTROL ON THE RIGHT (owner, 2026-12-11). It is not a sidebar row and
 * not a destination: the shop's mark sits in the bottom-right corner over every screen, one press
 * opens the conversation, one press on the X closes it. Escape and a tap beside the panel close it
 * too.
 *
 * THE PANEL OPENS AT THE RIGHT, UNDER THE TOP CORNER. On a laptop it is a card with air on every
 * side (top-right), not a second sidebar: the screen behind it stays visible, because the question
 * is usually about the thing on that screen. A phone has no room for air and gets the full height.
 *
 * It is drawn above every sheet and dialog (z 120, above the app's z 50 layer).
 */
const AssistantPage = lazy(() => import("@/pages/assistant/AssistantPage"));

export default function AssistantDrawer() {
  const t = useT();
  const language = useThemeStore((s) => s.language);
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  /* The position lives on this wrapper, not on the button: `.ds-assistant-fab` is `position:
     relative` (it is the sphere's own layout), so a `fixed` utility on the button loses the
     cascade and the launcher falls into the page flow — which is how it ended up at the bottom
     LEFT on the web (owner, 2026-12-11). The wrapper is physical-right in both languages. */
  const launcher = (
    <div
      className="pointer-events-none fixed z-[119]"
      style={{ right: 16, bottom: isDesktop ? 24 : "calc(var(--tabbar-height) + 16px)" }}
    >
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t("nav.assistant")}
        aria-expanded={open}
        data-testid="assistant-fab"
        className="ds-assistant-fab pointer-events-auto ds-pressable"
      >
        <BrandLogo
          variant="mark"
          tone="mesh"
          size={50}
          animated={false}
          className="ds-assistant-fab-mark"
        />
      </button>
    </div>
  );

  const panel = open ? (
    <div
      className={
        isDesktop
          ? "fixed inset-0 z-[120] flex justify-end p-4"
          : "fixed inset-0 z-[120] flex justify-end"
      }
      /* The panel is on the RIGHT in both languages: it is a place on the screen, not a direction
         of reading. Its contents keep the reader's own direction. */
      dir="ltr"
      style={{ background: "var(--scrim)" }}
      onClick={() => setOpen(false)}
      role="presentation"
    >
      <aside
        className={
          isDesktop
            ? "flex h-full w-full max-w-[440px] flex-col overflow-hidden rounded-2xl shadow-2xl"
            : "flex h-[100dvh] w-full max-w-[480px] flex-col overflow-hidden shadow-2xl"
        }
        dir={language === "ur" ? "rtl" : "ltr"}
        style={{ background: "var(--tone-page)", border: "1px solid var(--border)" }}
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t("assistant.title")}
      >
        <Suspense
          fallback={
            <div className="flex flex-1 items-center justify-center">
              <div
                className="size-6 animate-spin rounded-full border-2 border-current border-t-transparent"
                style={{ color: "var(--text-secondary)" }}
              />
            </div>
          }
        >
          <AssistantPage embedded onClose={() => setOpen(false)} />
        </Suspense>
      </aside>
    </div>
  ) : null;

  // The floating control is on EVERY signed-in screen, phone and laptop alike (owner,
  // 2026-12-11): one assistant, one way in, wherever the question starts. The auth screens do
  // not mount this component, so sign-in and sign-up never carry it.
  return createPortal(
    <>
      {!open && launcher}
      {panel}
    </>,
    document.body,
  );
}
