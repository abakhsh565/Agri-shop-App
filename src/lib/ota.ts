/**
 * OTA on the device — the only file that talks to the updater.
 *
 * WHAT IT DOES, in order, and the order is the whole design:
 *
 *   1. `notifyAppReady()` — immediately, before any network call. The plugin keeps a freshly installed
 *      bundle on probation until the app says the JavaScript actually started; if this does not arrive
 *      within `appReadyTimeout` the shell restores the previous bundle by itself. That is the rollback
 *      that needs no dashboard, no operator and no connectivity: a bundle that cannot boot cannot
 *      survive its own first launch.
 *   2. Check the manifest a few seconds later, once the screens are up. Never before the app is usable,
 *      and never on the critical path.
 *   3. Download, verify the checksum, and schedule the bundle for the next launch. The user is never
 *      restarted out of what they were doing.
 *
 * WHAT IT DELIBERATELY DOES NOT DO. It does not throw, block, retry aggressively, or surface anything
 * to the user. An update check is housekeeping: if it fails the app runs exactly as it did before, and
 * the next launch will try again.
 *
 * CHANNEL. `VITE_OTA_CHANNEL` (set by the build) and `VITE_APP_ENV` must agree — `channelForEnvironment`
 * throws when they do not, so a mis-built APK is caught in the build, not on a shopkeeper's phone.
 */

import { Capacitor } from '@capacitor/core';
import {
  channelForEnvironment,
  compareVersions,
  decideOffer,
  type ManifestOffer,
  type OtaChannel,
} from './otaPolicy';

declare const __APP_VERSION__: string;

const MANIFEST_URL = String(import.meta.env.VITE_OTA_MANIFEST_URL ?? '').trim();
const CONFIGURED_CHANNEL = String(import.meta.env.VITE_OTA_CHANNEL ?? '').trim();
const APP_ENV = String(import.meta.env.VITE_APP_ENV ?? '').trim();
const SUPABASE_ANON_KEY = String(import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim();

/** How long after the first paint before the check runs. Long enough not to compete with sign-in. */
const CHECK_DELAY_MS = 4000;

type Updater = typeof import('@capgo/capacitor-updater').CapacitorUpdater;

let started = false;
let pendingVersion: string | null = null;

/**
 * The offer the prompt is showing: everything needed to fetch it when the person taps.
 *
 * The download deliberately happens at that moment, not before. Both `set()` and `next()` hand
 * control to the plugin, and on a real device the plugin reloaded the WebView a few seconds after
 * `next()` — measured 2026-11-29 on a Sparx Neo 7 Ultra — which would replace the screen while the
 * person was reading the notice. An offer with no download cannot race the UI.
 */
let pendingOffer: { version: string; url: string; checksum: string } | null = null;

/**
 * What the in-app update prompt shows.
 *
 * `ready` is the only state with a user action: the bundle is downloaded, its checksum was verified
 * by the plugin, it is set as the next bundle, and the person can reload onto it now. Every other
 * state exists so the prompt can stay silent for the right reason instead of guessing.
 */
export interface OtaUpdateState {
  status: 'idle' | 'checking' | 'ready' | 'failed';
  version: string | null;
  notes: string | null;
}

let updateState: OtaUpdateState = { status: 'idle', version: null, notes: null };
const updateListeners = new Set<(state: OtaUpdateState) => void>();

function setUpdateState(patch: Partial<OtaUpdateState>): void {
  updateState = { ...updateState, ...patch };
  for (const listener of updateListeners) listener(updateState);
}

/** The current state, for a screen that mounts after the check already finished. */
export function otaUpdateState(): OtaUpdateState {
  return updateState;
}

/** Subscribe to update state. Fires immediately, so a late mount is never uninformed. */
export function subscribeToOtaUpdates(listener: (state: OtaUpdateState) => void): () => void {
  updateListeners.add(listener);
  listener(updateState);
  return () => {
    updateListeners.delete(listener);
  };
}

/** The channel this build may update from, or null when OTA is not configured for it. */
export function otaChannel(): OtaChannel | null {
  try {
    return channelForEnvironment(APP_ENV, CONFIGURED_CHANNEL);
  } catch (error) {
    // A channel/environment disagreement is a build defect. It is reported, and then OTA stays off:
    // refusing to update is always safer than updating from the wrong channel.
    console.error((error as Error).message);
    return null;
  }
}

/**
 * The bundle version the WebView is actually running, for the screen that shows it.
 *
 * The footer used to print the version compiled into the shell, which never changes when an OTA
 * bundle arrives — so a phone can be running 1.1.48 while telling its owner 1.0.0, and "did the
 * update land?" becomes a question only logcat can answer. This answers it on the device.
 */
export async function runningBundleVersion(): Promise<string | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    const { CapacitorUpdater } = await import('@capgo/capacitor-updater');
    return await currentBundleVersion(CapacitorUpdater);
  } catch {
    return null;
  }
}

/** The version of the bundle that is running right now. */
export async function currentBundleVersion(updater: Updater): Promise<string> {
  try {
    const current = await updater.current();
    const version = current?.bundle?.version;
    if (typeof version === 'string' && version.trim()) return version.trim();
  } catch {
    // fall through to the compiled version
  }
  return typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0';
}

/** The installed shell's `versionCode`, which is what `required_native` is compared against. */
async function nativeVersionCode(): Promise<number> {
  try {
    const { App } = await import('@capacitor/app');
    const info = await App.getInfo();
    const code = Number.parseInt(String(info.build ?? ''), 10);
    if (Number.isFinite(code) && code > 0) return code;
  } catch {
    // plugin unavailable — treat the shell as its first build
  }
  return 1;
}

async function fetchOffer(channel: OtaChannel, nativeVersion: number, current: string): Promise<ManifestOffer | null> {
  const response = await fetch(MANIFEST_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(SUPABASE_ANON_KEY ? { apikey: SUPABASE_ANON_KEY } : {}),
    },
    body: JSON.stringify({ channel, nativeVersion, current, platform: Capacitor.getPlatform() }),
  });
  if (!response.ok) return null;
  return (await response.json()) as ManifestOffer;
}

/**
 * One check. Returns what it did, so a caller (a debug screen, a test) can report it; the normal boot
 * path ignores the result.
 */
export async function checkForUpdate(updater: Updater): Promise<string> {
  if (!MANIFEST_URL) return 'NO_MANIFEST_URL';

  const channel = otaChannel();
  if (!channel) return 'NO_CHANNEL';

  setUpdateState({ status: 'checking' });

  const [nativeVersion, currentVersion] = await Promise.all([nativeVersionCode(), currentBundleVersion(updater)]);

  let offer: ManifestOffer | null;
  try {
    offer = await fetchOffer(channel, nativeVersion, currentVersion);
  } catch {
    setUpdateState({ status: 'failed' });
    throw new Error('OTA_MANIFEST_UNREACHABLE');
  }
  if (!offer) {
    setUpdateState({ status: 'failed' });
    return 'NO_ANSWER';
  }

  const decision = decideOffer(offer, { channel, nativeVersion, currentVersion });
  if (!decision.apply) {
    setUpdateState({ status: 'idle', version: null, notes: null });
    return decision.reason;
  }

  // ANNOUNCED, NOT INSTALLED. Nothing is downloaded until the person taps Update Now: a bundle
  // that installs itself is an update they cannot decline, and a prompt they never get to read.
  pendingOffer = { version: decision.version, url: decision.url, checksum: decision.checksum };
  pendingVersion = decision.version;
  setUpdateState({ status: 'ready', version: decision.version, notes: decision.notes });
  return `AVAILABLE:${decision.version}`;
}

/**
 * Download the offered bundle and restart onto it.
 *
 * This is the only path that installs anything, and it runs only because a person tapped Update Now.
 * `set()` swaps the WebView to the new bundle and reloads it; the reloaded app calls
 * `notifyAppReady` on boot (see `bootstrapOta`), and the plugin restores the previous bundle if that
 * call does not arrive — an update that cannot start rolls itself back without a person.
 */
export async function applyOtaUpdate(): Promise<boolean> {
  if (!Capacitor.isNativePlatform() || !pendingOffer) return false;
  const offer = pendingOffer;
  try {
    const { CapacitorUpdater } = await import('@capgo/capacitor-updater');
    const bundle = await CapacitorUpdater.download(offer);
    await CapacitorUpdater.set({ id: bundle.id });
    return true;
  } catch {
    setUpdateState({ status: 'failed' });
    return false;
  }
}

/** A check the owner asks for from Settings. Shares every rule with the launch check. */
export async function checkForUpdateNow(): Promise<string> {
  if (!Capacitor.isNativePlatform()) return 'NOT_NATIVE';
  try {
    const { CapacitorUpdater } = await import('@capgo/capacitor-updater');
    const result = await checkForUpdate(CapacitorUpdater);
    console.info(`[OTA] manual check: ${result}`);
    return result;
  } catch {
    setUpdateState({ status: 'failed' });
    return 'FAILED';
  }
}

/** The version downloaded and waiting for the next launch, when there is one. */
export function pendingUpdateVersion(): string | null {
  return pendingVersion;
}

/**
 * Boot hook. Safe on web (does nothing) and safe to call twice.
 *
 * The `notifyAppReady` call comes first and does not wait for anything: it is the difference between a
 * bad bundle being rolled back automatically and a phone being stuck on it.
 */
export async function bootstrapOta(): Promise<void> {
  if (started) return;
  started = true;

  if (!Capacitor.isNativePlatform()) return;

  let updater: Updater;
  try {
    ({ CapacitorUpdater: updater } = await import('@capgo/capacitor-updater'));
  } catch {
    return; // plugin absent from this shell — an APK built before OTA existed
  }

  try {
    await updater.notifyAppReady();
  } catch {
    // Nothing to do: the plugin's own timeout is the safety net.
  }

  if (!MANIFEST_URL || !otaChannel()) return;

  const run = () => {
    void checkForUpdate(updater)
      .then((result) => {
        // One line per launch, so a support call can tell "up to date" apart from "never checked".
        // `checkForUpdate` names every refusal (NO_ANSWER, NATIVE_TOO_OLD, NOT_NEWER, …).
        console.info(`[OTA] ${result}`);
        if (!result.startsWith('AVAILABLE:')) setUpdateState({ status: 'idle' });
      })
      .catch(() => {
        // Housekeeping only. The next launch retries, and no prompt is shown.
        setUpdateState({ status: 'failed' });
      });
  };

  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    (window as unknown as { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => void })
      .requestIdleCallback(run, { timeout: CHECK_DELAY_MS });
  } else {
    setTimeout(run, CHECK_DELAY_MS);
  }
}

/** Re-exported so a screen can show which version is running without importing the plugin. */
export { compareVersions };
