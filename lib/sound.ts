// lib/sound.ts
//
// Tiny Web Audio cues for agent-wallet actions. Kept asset-free (no files to
// ship or preload) and created lazily inside a user gesture, which is what
// browsers require before audio can play.

type Cue = "tick" | "success" | "error";

let audioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!audioContext) {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    audioContext = new Ctor();
  }
  if (audioContext.state === "suspended") {
    void audioContext.resume().catch(() => {});
  }
  return audioContext;
}

function tone(
  ctx: AudioContext,
  frequency: number,
  delay: number,
  duration: number,
  type: OscillatorType,
  volume: number
) {
  const start = ctx.currentTime + delay;
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();

  oscillator.type = type;
  oscillator.frequency.value = frequency;
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(volume, start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

  oscillator.connect(gain);
  gain.connect(ctx.destination);
  oscillator.start(start);
  oscillator.stop(start + duration + 0.02);
}

/** Best-effort, silent when audio is unavailable or blocked. */
export function playCue(cue: Cue) {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    switch (cue) {
      case "tick":
        tone(ctx, 520, 0, 0.06, "sine", 0.018);
        break;
      case "success":
        tone(ctx, 523.25, 0, 0.14, "triangle", 0.025);
        tone(ctx, 659.25, 0.09, 0.16, "triangle", 0.022);
        tone(ctx, 783.99, 0.18, 0.22, "triangle", 0.018);
        break;
      case "error":
        tone(ctx, 196, 0, 0.14, "sine", 0.02);
        tone(ctx, 155.56, 0.09, 0.18, "sine", 0.018);
        break;
    }
  } catch {
    // Audio is a nicety; never let it break the action.
  }
}
