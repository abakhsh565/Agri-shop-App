/**
 * The tap a chat makes when a message leaves. Synthesised, not a file: a 120 ms blip needs no
 * asset, no network and no loading state. Browsers may refuse audio before the first gesture, so
 * every failure here is silent — the message itself already went.
 */
let context: AudioContext | null = null;

function audio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  context ??= new Ctor();
  if (context.state === "suspended") void context.resume();
  return context;
}

export function playChatSendSound() {
  const ctx = audio();
  if (!ctx) return;
  try {
    const at = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(620, at);
    osc.frequency.exponentialRampToValueAtTime(1240, at + 0.06);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.18, at + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.15);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 0.17);
  } catch {
    // A missing sound is not a failed send.
  }
}
