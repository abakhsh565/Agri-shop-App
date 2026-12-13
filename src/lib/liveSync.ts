import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";

/**
 * A channel that heals itself.
 *
 * WHY THIS EXISTS. `supabase.channel(...).subscribe()` is honest about the moment it connects and
 * silent about the moment it dies: an Android WebView kills the socket when the app goes to the
 * background, a rural connection drops it mid-message, and an access token that expires while the
 * screen is open closes it from the server side. The old code resolved on the first status and
 * never looked again, so the screen kept a dead channel and waited for its poll. A message that
 * arrived during the gap was invisible until the next poll tick — the "sometimes it works" the
 * owner kept seeing.
 *
 * WHAT THIS ADDS, in order of what it fixes:
 *   1. Reconnect with exponential backoff (1s → 30s, jittered), forever, until the screen closes.
 *   2. A resync callback on every (re)connect and on `online` / `visibilitychange`, so the caller
 *      reads what it missed instead of trusting the socket to have told it everything.
 *   3. A subscribe watchdog: a channel that never reaches SUBSCRIBED is torn down and retried
 *      rather than left hanging with no listeners.
 *
 * WHAT IT DOES NOT DO. It does not decide what a message is — the caller's `onEvent` does — and it
 * never throws to the screen: a dead socket is a slower path, never a broken one.
 */

export type LiveStatus = "connecting" | "live" | "retrying" | "closed";

export interface LiveChannelOptions {
  /** Resolved per attempt, so a rotated token is used on the next reconnect. */
  createClient: () => SupabaseClient;
  topic: string;
  config?: Record<string, unknown>;
  /** Events to listen for on the broadcast channel. */
  events: string[];
  /** Called for every broadcast, and once with "resync" after each (re)connect. */
  onEvent: (event: string, payload?: unknown) => void;
  onStatus?: (status: LiveStatus, attempt: number) => void;
  /** Give up only when the screen closes. This is the ceiling between attempts. */
  maxBackoffMs?: number;
}

const FIRST_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;
const SUBSCRIBE_TIMEOUT_MS = 12_000;

function jitter(ms: number): number {
  // ±20% so a hundred phones that lost the same tower do not reconnect in lockstep.
  const spread = ms * 0.2;
  return Math.max(FIRST_RETRY_MS, Math.round(ms - spread + Math.random() * spread * 2));
}

export interface LiveChannelHandle {
  /** Reconnect now, e.g. after the user taps "retry". */
  reconnect: () => void;
  /** Stop for good: clears timers and the socket. */
  close: () => Promise<void>;
  status: () => LiveStatus;
}

export function openLiveChannel(options: LiveChannelOptions): LiveChannelHandle {
  const maxBackoff = options.maxBackoffMs ?? MAX_RETRY_MS;
  let channel: RealtimeChannel | null = null;
  let retryTimer: number | null = null;
  let watchdog: number | null = null;
  let attempt = 0;
  let closed = false;
  let currentStatus: LiveStatus = "connecting";

  function emitStatus(status: LiveStatus) {
    currentStatus = status;
    options.onStatus?.(status, attempt);
  }

  function clearTimers() {
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (watchdog !== null) {
      window.clearTimeout(watchdog);
      watchdog = null;
    }
  }

  async function teardown() {
    clearTimers();
    const dying = channel;
    channel = null;
    if (dying) {
      try {
        await options.createClient().removeChannel(dying);
      } catch {
        // A socket that cannot be removed is already gone; the next attempt starts clean.
      }
    }
  }

  function scheduleRetry(reason: "error" | "closed" | "timeout") {
    if (closed) return;
    void teardown();
    attempt += 1;
    // The first failure after a live period is a fresh start, not a longer wait: a phone that
    // came back from the background should reconnect immediately.
    if (reason === "closed" && currentStatus === "live") attempt = 1;
    const wait = Math.min(maxBackoff, jitter(FIRST_RETRY_MS * 2 ** Math.min(attempt - 1, 5)));
    emitStatus("retrying");
    retryTimer = window.setTimeout(() => {
      retryTimer = null;
      connect();
    }, wait);
  }

  function connect() {
    if (closed) return;
    emitStatus("connecting");

    const client = options.createClient();
    const built = client.channel(options.topic, options.config as never);

    for (const event of options.events) {
      built.on("broadcast", { event }, (message: { payload?: unknown }) => {
        options.onEvent(event, message?.payload);
      });
    }

    channel = built;

    watchdog = window.setTimeout(() => {
      // No answer in 12s is a dead attempt, not a slow one: tear it down so the retry can run.
      if (channel === built && currentStatus !== "live") scheduleRetry("timeout");
    }, SUBSCRIBE_TIMEOUT_MS);

    built.subscribe((status: string) => {
      if (closed || channel !== built) return;
      if (status === "SUBSCRIBED") {
        attempt = 0;
        clearTimers();
        const wasLive = currentStatus === "live";
        emitStatus("live");
        // Read what the socket could not have delivered while it was down. The caller reloads;
        // it does not need to know whether this was the first connect or the fifth.
        if (!wasLive) options.onEvent("resync");
        return;
      }
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        scheduleRetry("error");
        return;
      }
      if (status === "CLOSED") {
        scheduleRetry("closed");
      }
    });
  }

  // The OS tells us when the network came back and when the app returned to the foreground. Both
  // are cheaper and faster than waiting for the backoff timer.
  const onOnline = () => {
    if (closed) return;
    if (currentStatus !== "live") {
      clearTimers();
      attempt = 0;
      void teardown().then(connect);
    } else {
      options.onEvent("resync");
    }
  };
  const onVisible = () => {
    if (closed || document.visibilityState !== "visible") return;
    options.onEvent("resync");
    if (currentStatus !== "live") onOnline();
  };

  if (typeof window !== "undefined") {
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", () => emitStatus("retrying"));
    document.addEventListener("visibilitychange", onVisible);
  }

  connect();

  return {
    reconnect: () => {
      if (closed) return;
      clearTimers();
      attempt = 0;
      void teardown().then(connect);
    },
    status: () => currentStatus,
    close: async () => {
      closed = true;
      if (typeof window !== "undefined") {
        window.removeEventListener("online", onOnline);
        document.removeEventListener("visibilitychange", onVisible);
      }
      await teardown();
      emitStatus("closed");
    },
  };
}
