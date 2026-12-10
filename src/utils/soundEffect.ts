/**
 * Synthesizes a subtle, pleasant harmonic "ping" via the Web Audio API
 * when a waste scan completes and detection results are returned.
 * Fails silently in unsupported environments or when audio is muted.
 */

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
    try {
      sharedAudioCtx = new AudioCtx();
    } catch {
      return null;
    }
  }
  return sharedAudioCtx;
}

export function playScanSuccessPing(muted = false): boolean {
  if (muted) return false;
  const ctx = getAudioContext();
  if (!ctx) return false;

  try {
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;

    // Master envelope gain (subtle volume so it never startles the user)
    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.0001, now);
    masterGain.gain.exponentialRampToValueAtTime(0.11, now + 0.015);
    masterGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
    masterGain.connect(ctx.destination);

    // Primary pure bell tone (A5 = 880 Hz -> gentle upward shimmer to C#6 = 1108.7 Hz)
    const oscPrimary = ctx.createOscillator();
    oscPrimary.type = "sine";
    oscPrimary.frequency.setValueAtTime(880, now);
    oscPrimary.frequency.exponentialRampToValueAtTime(1108.73, now + 0.065);
    oscPrimary.connect(masterGain);

    // Soft harmonic overtone for crystalline clarity
    const harmonicGain = ctx.createGain();
    harmonicGain.gain.setValueAtTime(0.0001, now);
    harmonicGain.gain.exponentialRampToValueAtTime(0.04, now + 0.012);
    harmonicGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    harmonicGain.connect(ctx.destination);

    const oscHarmonic = ctx.createOscillator();
    oscHarmonic.type = "triangle";
    oscHarmonic.frequency.setValueAtTime(1760, now);
    oscHarmonic.connect(harmonicGain);

    oscPrimary.start(now);
    oscHarmonic.start(now);
    oscPrimary.stop(now + 0.36);
    oscHarmonic.stop(now + 0.24);

    return true;
  } catch {
    return false;
  }
}
