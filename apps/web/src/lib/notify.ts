/*
 * notify — status transition sound notifications via Web Audio API.
 *
 * - Recovery (down→ok): ascending two-tone, optimistic.
 * - Failure (ok→down): descending two-tone, pessimistic.
 *
 * AudioContext is lazily created on first call (must be triggered by a user
 * gesture — the bell toggle satisfies this).
 */

let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === "undefined") return null;
  try {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
    }
    if (audioCtx.state === "suspended") void audioCtx.resume();
    return audioCtx;
  } catch {
    return null;
  }
}

/// Play a two-tone sequence. `ascending = true` sounds optimistic (recovery),
/// `ascending = false` sounds pessimistic (failure).
function playTonePair(freqA: number, freqB: number): void {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  for (const [freq, start] of [
    [freqA, 0],
    [freqB, 0.15],
  ] as const) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, now + start);
    gain.gain.linearRampToValueAtTime(0.15, now + start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + start + 0.22);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + start);
    osc.stop(now + start + 0.25);
  }
}

/// Recovery (down→ok): C5 → E5, ascending major third — bright, resolved.
export function playRecoveryChime(): void {
  playTonePair(523, 659);
}

/// Failure (ok→down): E5 → C5, descending minor third — darker, unresolved.
/// Slightly lower volume and a triangle wave for a heavier feel.
export function playFailureChime(): void {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  for (const [freq, start] of [
    [659, 0],
    [392, 0.18],
  ] as const) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, now + start);
    gain.gain.linearRampToValueAtTime(0.12, now + start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + start + 0.3);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + start);
    osc.stop(now + start + 0.35);
  }
}
