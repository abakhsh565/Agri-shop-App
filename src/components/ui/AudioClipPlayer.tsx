import { useRef, useState, type MouseEvent } from "react";
import { Pause, Play } from "lucide-react";
import { useT } from "@/lib/i18n";

/**
 * A real voice clip, drawn as the chat's voice note — but playing an actual file.
 *
 * The farmer chat's recorder established the shape (play disc, a row of bars that light as the
 * playhead passes, elapsed/total clock). This is that player for a saved or draft URL, without the
 * demo recorder behind it: one <audio> element owns playback, `timeupdate` drives the paint, and a
 * tap on the bars seeks. The bars are derived from the clip id so the same note always looks the
 * same.
 */
const BAR_COUNT = 26;

function barsFor(seedText: string): number[] {
  let seed = 0;
  for (let i = 0; i < seedText.length; i += 1) seed = (seed * 31 + seedText.charCodeAt(i)) % 100003;
  const out: number[] = [];
  for (let i = 0; i < BAR_COUNT; i += 1) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    const envelope = 0.55 + 0.45 * Math.sin((i / BAR_COUNT) * Math.PI);
    out.push(0.3 + (seed / 2147483648) * 0.7 * envelope);
  }
  return out;
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export default function AudioClipPlayer({
  src,
  durationMs,
  seed,
  testId,
}: {
  src: string;
  durationMs: number | null;
  seed: string;
  testId?: string;
}) {
  const t = useT();
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [total, setTotal] = useState(durationMs ?? 0);

  const bars = useRef(barsFor(seed));

  const toggle = () => {
    const element = audio.current;
    if (!element) return;
    if (playing) {
      element.pause();
    } else {
      void element.play().catch(() => setPlaying(false));
    }
  };

  const seek = (event: MouseEvent<HTMLDivElement>) => {
    const element = audio.current;
    if (!element) return;
    const box = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    const length = Number.isFinite(element.duration) && element.duration > 0
      ? element.duration
      : total / 1000;
    if (length > 0) element.currentTime = ratio * length;
    setProgress(ratio);
  };

  const ratio = Math.min(1, Math.max(0, progress));

  return (
    <div className="flex items-center gap-2.5 min-w-0" data-testid={testId}>
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? t("messages.voicePause") : t("messages.voicePlay")}
        data-testid={testId ? `${testId}-toggle` : undefined}
        className="flex size-9 shrink-0 items-center justify-center rounded-full active:opacity-70"
        style={{ background: "var(--brand-tint)", color: "var(--brand-dark)" }}
      >
        {playing ? (
          <Pause size={15} strokeWidth={2} fill="currentColor" />
        ) : (
          <Play size={15} strokeWidth={2} fill="currentColor" style={{ marginInlineStart: 2 }} />
        )}
      </button>

      <div className="flex flex-1 min-w-0 flex-col gap-1">
        <div
          onClick={seek}
          role="slider"
          tabIndex={0}
          aria-label={t("messages.voicePlay")}
          aria-valuemin={0}
          aria-valuemax={Math.round(total / 1000)}
          aria-valuenow={Math.round(ratio * (total / 1000))}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") void toggle();
          }}
          className="flex h-6 cursor-pointer items-center gap-[2px] touch-none"
        >
          {bars.current.map((height, index) => {
            const played = index / BAR_COUNT <= ratio;
            return (
              <span
                key={index}
                className="w-[2px] shrink-0 rounded-full"
                style={{
                  height: Math.round(height * 22),
                  background: played ? "var(--brand-dark)" : "var(--divider)",
                  transition: "background-color 120ms linear",
                }}
              />
            );
          })}
        </div>
        <span className="text-10 tabular-nums" style={{ color: "var(--text-secondary)" }}>
          {clock(playing || ratio > 0 ? ratio * total : total)}
        </span>
      </div>

      <audio
        ref={audio}
        preload="metadata"
        src={src}
        onLoadedMetadata={(event) => {
          const seconds = event.currentTarget.duration;
          if (Number.isFinite(seconds) && seconds > 0) setTotal(seconds * 1000);
        }}
        onTimeUpdate={(event) => {
          const element = event.currentTarget;
          if (element.duration > 0) setProgress(element.currentTime / element.duration);
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setProgress(0);
        }}
        className="hidden"
      />
    </div>
  );
}
