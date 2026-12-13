import { useEffect, useState, type ReactNode } from "react";
import StatusBar from "@/components/ui/StatusBar";
import AuthLanguageSwitch from "@/components/auth/AuthLanguageSwitch";
import BackButtonHandler from "@/components/ui/BackButtonHandler";
import ToastContainer from "@/components/ui/Toast";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useT } from "@/lib/i18n";

interface AuthLayoutProps {
  children: ReactNode;
}

/** The six lines the web door moves through. One is read at a time, the rest wait in grey. */
const FEATURE_KEYS = [
  "auth.webFeature1",
  "auth.webFeature2",
  "auth.webFeature3",
  "auth.webFeature4",
  "auth.webFeature5",
  "auth.webFeature6",
] as const;

/** The preview card's bars, one set per line, so the card changes as the list moves. */
const BAR_SETS: number[][] = [
  [38, 62, 46, 78, 54, 88],
  [72, 44, 86, 58, 92, 66],
  [30, 74, 52, 90, 60, 46],
  [86, 58, 40, 72, 96, 62],
  [54, 80, 66, 38, 74, 92],
  [64, 36, 88, 52, 70, 44],
];

/**
 * The shell every signed-out screen shares.
 *
 * ON A LAPTOP IT IS A SIGN-IN PAGE, NOT A PHONE SCREEN.
 *
 * Two panes, one hairline between them. The form keeps the left pane and is read from its own
 * start edge, the way a web form is; the right pane answers "what is this for" with one large
 * line at a time — the active line in full ink, the others faded, a small product card floating
 * beside it, and one sentence under the list. The list advances on its own, and it stops
 * advancing for a reader who asked the system for less motion.
 *
 * WHY THE AUTOMATIC MOVE. A still list of six claims is read once and skipped. One line at a
 * time, changing every few seconds, is read by a person who is only waiting for a code, and it
 * says what the shop does without asking them to scroll or click before signing in.
 *
 * The phone layout below 1024px is the one it always was: the form in the same column, the same
 * gutters and the same bottom action. Every rule this file adds is a `lg:` rule, so nothing on a
 * phone moved.
 */
export default function AuthLayout({ children }: AuthLayoutProps) {
  const t = useT();
  const isLaptop = useMediaQuery("(min-width: 1024px)");
  const [active, setActive] = useState(0);
  const [calm, setCalm] = useState(false);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setCalm(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (!isLaptop || calm) return;
    const timer = window.setInterval(() => {
      setActive((index) => (index + 1) % FEATURE_KEYS.length);
    }, 2800);
    return () => window.clearInterval(timer);
  }, [isLaptop, calm]);

  const features = FEATURE_KEYS.map((key) => t(key));
  const bars = BAR_SETS[active] ?? BAR_SETS[0];
  // One row is 56px (h-14), and the list moves by whole rows only: the active line lands in the
  // middle of a three-row window, so the card beside it always sits next to the sentence it
  // illustrates.
  const ROW = 56;
  const shift = 72 - active * ROW;

  return (
    <div className="flex min-h-full w-full flex-col bg-background lg:fixed lg:inset-0 lg:z-30 lg:min-h-0">
      <StatusBar />
      <div
        dir="ltr"
        className="flex w-full justify-end ps-6 pe-5 pt-3 lg:items-center lg:justify-between lg:ps-10 lg:pe-10 lg:pt-6"
      >
        {/* The mark over the form, where a web page keeps it. A phone has the splash for this. */}
        <span className="hidden lg:flex items-center gap-2">
          {/* The app's own icon, the one on the home screen and the splash. */}
          <img src="/icon-192.png" alt="" width={32} height={32} className="h-8 w-8 rounded-[10px]" />
          <span className="text-14 font-semibold text-foreground">{t("workspace.brand")}</span>
        </span>
        <AuthLanguageSwitch />
      </div>

      <div className="flex min-h-0 w-full flex-1">
        {/* The form pane: its own start edge, a comfortable measure, centred in the height. */}
        <div className="flex min-h-0 w-full flex-col lg:max-w-[560px] lg:justify-center lg:ps-20 lg:pe-8">
          {children}
        </div>

        {/* The claim pane. Hidden below 1024px, where the phone layout has no room for it. */}
        <aside className="hidden min-h-0 flex-1 flex-col justify-center border-s border-border px-10 lg:flex">
          {/* Two columns where there is room for both, one where there is not: the card never
              lies on top of a sentence, because a hidden word is not a sentence. */}
          <div className="grid items-center gap-6 min-[1380px]:grid-cols-[430px_240px] min-[1380px]:justify-start">
            <div
              className="h-[200px] w-full max-w-[430px] overflow-hidden"
              style={{
                maskImage: "linear-gradient(to bottom, transparent, #000 26%, #000 74%, transparent)",
                WebkitMaskImage:
                  "linear-gradient(to bottom, transparent, #000 26%, #000 74%, transparent)",
              }}
            >
              <ul
                className={calm ? "" : "transition-transform duration-700 ease-out"}
                style={{ transform: "translateY(" + String(shift) + "px)" }}
              >
                {features.map((label, index) => (
                  <li
                    key={label}
                    /* One line per row, never two: the set moves by exactly one row height, so a
                       wrapped line would put two claims on top of each other. */
                    className={`flex h-14 shrink-0 items-center overflow-hidden whitespace-nowrap text-22 font-semibold leading-none ${
                      calm ? "" : "transition-all duration-500"
                    } ${
                      index === active
                        ? "text-foreground opacity-100"
                        : "text-[var(--text-tertiary)] opacity-45"
                    }`}
                  >
                    {label}
                  </li>
                ))}
              </ul>
            </div>

            {/* The small product card: shapes only, so it never claims a figure that is stale. */}
            <div
              key={active}
              className="pointer-events-none hidden w-[240px] rounded-2xl border border-border bg-card p-3 shadow-xl min-[1380px]:block"
              style={calm ? undefined : { animation: "fadeInUp 420ms cubic-bezier(.16,1,.3,1)" }}
              aria-hidden="true"
            >
              <div className="flex items-end justify-between gap-1 h-20">
                {bars.map((height, index) => (
                  <span
                    key={index}
                    className="w-full rounded-t-[3px] bg-[var(--brand)]"
                    style={{ height: `${height}%`, opacity: 0.35 + index * 0.1 }}
                  />
                ))}
              </div>
              <div className="mt-3 flex flex-col gap-1.5">
                {[0, 1, 2].map((row) => (
                  <div key={row} className="flex items-center gap-2">
                    <span className="h-4 w-4 shrink-0 rounded-full bg-[var(--tone-sunken)]" />
                    <span className="h-2 flex-1 rounded-full bg-[var(--tone-sunken)]" />
                    <span className="h-2 w-8 rounded-full bg-[var(--tone-sunken)]" />
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-10 max-w-[420px]">
            <p className="text-20 font-semibold leading-snug text-foreground">
              {t("auth.webHeadline")}
            </p>
            <p className="mt-2 text-13 leading-relaxed text-[var(--text-secondary)]">
              {t("auth.webBody")}
            </p>
          </div>
        </aside>
      </div>

      {/*
        The signed-out shell needs both of these as much as the signed-in ones do, and used
        to have neither: the back button closed the app on the first press (no listener), and
        the "press back again" notice had nowhere to appear (no toast host) — so the rule
        "two presses to leave" could not be shown on the one screen where a slipped thumb
        costs the most: mid-sign-in, with the phone number already typed.
      */}
      <BackButtonHandler />
      <ToastContainer />
    </div>
  );
}
