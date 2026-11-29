import { useEffect, useRef, useState } from "react";
import { Loader2, X } from "lucide-react";
import { applyOtaUpdate, subscribeToOtaUpdates, type OtaUpdateState } from "@/lib/ota";
import { useT } from "@/lib/i18n";

/**
 * "New update available. Please update your app."
 *
 * WHY IT EXISTS. A downloaded bundle used to be invisible: it was set for the next launch and the
 * person was never told, so a shop phone that stays open for days kept running old code and the only
 * way to know an update had arrived was the footer version or logcat. The prompt makes the update a
 * thing the owner can see and act on.
 *
 * WHAT IT DOES NOT DO. It does not download or restart anything by itself. Tapping "Update Now"
 * fetches the offered bundle, verifies its checksum in the plugin, swaps the WebView and reloads;
 * the bundle's own `notifyAppReady` call then confirms it booted, and the plugin rolls back
 * automatically if it did not. Dismissing installs nothing — the next launch offers the update
 * again, so it is never lost because a banner was closed.
 *
 * LAYOUT. The icon that used to sit at the leading edge is gone, and the action is a full-width
 * button under the sentence (owner, 2026-11-28): the notice reads top to bottom as text, then
 * action, instead of squeezing both into one row.
 */
export default function UpdatePrompt() {
  const t = useT();
  const [state, setState] = useState<OtaUpdateState>({ status: "idle", version: null, notes: null });
  const [applying, setApplying] = useState(false);
  /**
   * The guard is a ref, not `applying`: React batches, so two taps in one task both see `false`
   * and both reload. The ref is set before the await, which is the only shape that stops the second.
   */
  const applyingRef = useRef(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => subscribeToOtaUpdates(setState), []);

  if (state.status !== "ready" || dismissed) return null;

  async function handleUpdate() {
    if (applyingRef.current) return;
    applyingRef.current = true;
    setApplying(true);
    // On success the WebView reloads and this component is gone; the failure path is what needs the
    // guard cleared, so the button becomes usable again rather than spinning forever.
    const applied = await applyOtaUpdate();
    if (!applied) {
      applyingRef.current = false;
      setApplying(false);
    }
  }

  return (
    <div
      className="fixed inset-x-0 z-40 mx-auto w-[calc(100%-32px)] max-w-[448px]"
      style={{ bottom: "calc(var(--tabbar-height, 72px) + 16px)" }}
      data-testid="ota-update-prompt"
      role="status"
      aria-live="polite"
    >
      <div
        className="px-4 py-3"
        style={{
          background: "var(--brand)",
          color: "var(--brand-foreground, #ffffff)",
          borderRadius: "var(--radius-card)",
          boxShadow: "0 8px 24px rgba(0, 0, 0, 0.18)",
        }}
      >
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="ds-body font-semibold" style={{ color: "inherit" }}>
              {t("ota.updateAvailable")}
            </p>
            {state.version && (
              <p className="text-12 mt-0.5" style={{ color: "inherit", opacity: 0.85 }}>
                {t("ota.version", { version: state.version })}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setDismissed(true)}
            aria-label={t("common.close")}
            data-testid="ota-update-dismiss"
            className="shrink-0 mt-0.5 ds-pressable"
            style={{ color: "inherit" }}
          >
            <X size={16} />
          </button>
        </div>
        <button
          type="button"
          onClick={() => void handleUpdate()}
          disabled={applying}
          data-testid="ota-update-now"
          className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-full px-3 py-2 text-13 font-bold ds-pressable disabled:opacity-70"
          style={{ background: "var(--tone-page)", color: "var(--text-primary)" }}
        >
          {applying && <Loader2 size={14} className="animate-spin" aria-hidden />}
          {applying ? t("ota.updating") : t("ota.updateNow")}
        </button>
      </div>
    </div>
  );
}
