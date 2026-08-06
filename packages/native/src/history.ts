// Intents (orthogonal, keep ≤5 per file):
//   [1] The Sample record (one probe outcome at a timestamp).
//   [2] Period → windowMs resolution (preset + custom N days/N hours).
//   [3] Bucketize: fold in-window samples into evenly-sized buckets and emit
//       the flat Bucket rows the markup binds (status bars + tooltips).
//
// This module is pure integer math over timestamps — no SDK types, no
// EndpointState. core.ts owns the sample buffer and calls bucketizeAt on
// render; the result is a fresh Bucket[] each call.

import { asciiBytes } from "@native-sdk/core";

/// Cap on retained samples per endpoint (ring buffer).
///
/// WHY THIS IS SMALL: the SDK's incremental-commit deep-copies every Model
/// field (bytes + arrays) on each dispatch. Samples live on EndpointState,
/// which lives on Model — so every probe commit copies the ENTIRE sample
/// buffer of EVERY endpoint. A large cap here multiplies straight into per-
/// dispatch heap pressure, and the 1 MiB default model heap overflows →
/// SIGABRT. 720 covers a 1h window at a 5s cadence (one sample per bucket on
/// average); longer windows simply bucket over a sparser set, which is fine
/// for a status chart. Raise --heap-cap if you need more history per endpoint.
export const MAX_SAMPLES = 720;

/// `PeriodKey`/`PERIOD_KEYS` are defined in core.ts (the entry). Imported back
/// here via `import type` so the field type resolves through the entry's
/// module graph (NS9001) — same pattern as Sample/Bucket below.
import type { PeriodKey } from "./core.ts";

/// Resolve a period choice to milliseconds. `customDays`/`customHours` are
/// used only when key === "custom" (caller guarantees ≥1 total).
export function windowMsFor(key: PeriodKey, customDays: number, customHours: number): number {
  const cd = Math.trunc(customDays);
  const ch = Math.trunc(customHours);
  const hours = key === "1h" ? 1 : key === "3h" ? 3 : key === "12h" ? 12 : key === "1d" ? 24 : key === "3d" ? 72 : key === "7d" ? 168 : cd * 24 + ch;
  return hours * 3600000;
}

/// The label bytes for the active period, for the selector's current state.
export function periodLabel(key: PeriodKey, customDays: number, customHours: number): Uint8Array {
  // asciiBytes folds string LITERALS only; map each preset to its literal.
  if (key === "1h") return asciiBytes("1h");
  if (key === "3h") return asciiBytes("3h");
  if (key === "12h") return asciiBytes("12h");
  if (key === "1d") return asciiBytes("1d");
  if (key === "3d") return asciiBytes("3d");
  if (key === "7d") return asciiBytes("7d");
  // "Nd Nh" form (days omitted when 0).
  const parts: Uint8Array[] = [];
  const cd = Math.trunc(customDays);
  const ch = Math.trunc(customHours);
  if (cd > 0) {
    parts.push(uintToBytes(cd));
    parts.push(asciiBytes("d"));
  }
  if (ch > 0 || cd === 0) {
    parts.push(uintToBytes(ch));
    parts.push(asciiBytes("h"));
  }
  return concatBytes(parts);
}

function uintToBytes(n: number): Uint8Array {
  if (!Number.isFinite(n) || n <= 0) return asciiBytes("0");
  const digits: number[] = [];
  let v = Math.trunc(n);
  while (v > 0) {
    digits.push(0x30 + (v % 10));
    v = wholeDiv(v, 10);
  }
  const out = new Uint8Array(digits.length);
  for (let i = 0; i < digits.length; i++) out[i] = digits[digits.length - 1 - i];
  return out;
}

/// The rendered status window. Resolved from a chosen Period by the caller
/// (core.ts) against `nowMs`. `start` is inclusive, `end` (= now) exclusive.
export interface Window {
  readonly start: number;
  readonly end: number;
}

/// `Sample` and `Bucket` are defined in core.ts (the entry module) — history.ts
/// imports them back via `import type` (cycle-safe, erased) so the v1 emitter
/// resolves them through the entry's graph (NS9001).
import type { Sample, Bucket } from "./core.ts";

/// The fixed number of bars the wall renders per endpoint. Tuned for visual
/// density (status.openai-style bars are ~90 wide; ~60 bars fits a 760px card).
export const BUCKET_COUNT = 60;

/// Resolve the window for a period of `windowMs` ending at `nowMs`. Periods are
/// passed pre-converted to ms by the caller (the chosen Period key + custom
/// N-days/N-hours).
export function windowFor(windowMs: number, nowMs: number): Window {
  return { start: nowMs - windowMs, end: nowMs };
}

/// Fold in-window samples into BUCKET_COUNT even buckets. Samples outside
/// [start, end) are ignored. Buckets with no samples get severity 0 (grey).
/// `nowMs` clamps the last bucket's right edge so "now" is the rightmost bar.
///
/// All mutation of the `buckets` array happens inside this function — the
/// array is created here and never escapes as a mutable parameter, so the
/// immutability checker (NS1001) treats element writes as self-owned scratch.
export function bucketizeAt(
  samples: readonly Sample[],
  windowMs: number,
  nowMs: number,
): readonly Bucket[] {
  const start = nowMs - windowMs;
  const bucketMs = wholeDiv(windowMs, BUCKET_COUNT); // integer-only (NS1016)
  // Pre-fill BUCKET_COUNT empty buckets. avgMs doubles as the running latency
  // SUM until the finalize pass converts it to the integer average.
  const buckets: Bucket[] = [];
  for (let i = 0; i < BUCKET_COUNT; i++) {
    buckets.push({ severity: 0, avgMs: -1, okCount: 0, failCount: 0, total: 0, label: emptyLabel });
  }
  // Walk samples once; place each in-window sample into its bucket.
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const t = Math.trunc(s.t);
    if (t < start || t > nowMs) continue;
    const rawIdx = bucketMs <= 0 ? 0 : wholeDiv(t - start, bucketMs);
    // A sample exactly at `now` lands at idx == BUCKET_COUNT (the boundary);
    // clamp it into the last bucket so "now" is never dropped. Negative idx
    // (sample before the window) is still skipped.
    if (rawIdx < 0) continue;
    const idx = rawIdx >= BUCKET_COUNT ? BUCKET_COUNT - 1 : rawIdx;
    const b = buckets[idx];
    const lat = Math.trunc(s.latencyMs);
    const nextOk = s.ok ? Math.trunc(b.okCount) + 1 : Math.trunc(b.okCount);
    const nextFail = s.ok ? Math.trunc(b.failCount) : Math.trunc(b.failCount) + 1;
    const nextSum = lat >= 0 ? Math.trunc(b.avgMs) + lat : Math.trunc(b.avgMs);
    buckets[idx] = {
      severity: 0,
      avgMs: nextSum,
      okCount: nextOk,
      failCount: nextFail,
      total: Math.trunc(b.total) + 1,
      label: emptyLabel,
    };
  }
  // Finalize: convert running sums to averages, assign severity, build labels.
  for (let i = 0; i < buckets.length; i++) {
    const b = buckets[i];
    const total = Math.trunc(b.total);
    if (total === 0) continue; // leave severity 0 (no data), avg -1
    const fail = Math.trunc(b.failCount);
    const avg = wholeDiv(Math.trunc(b.avgMs), total);
    // Severity is driven by the FAILURE RATIO (not latency): more failures →
    // redder. 5 discrete rungs because markup `background` must be a literal
    // token (continuous interpolation isn't expressible). The rungs approximate
    // a perceptually-uniform green→red sweep (the human eye reads hue shifts
    // near yellow as larger, so the middle rungs step finer).
    //   0 = no data, 1 = all ok (green), 2 = ≤25% fail (lime), 3 = ≤50% (amber),
    //   4 = ≤75% (orange), 5 = all fail (red).
    const severity = failRatioSeverity(fail, total);
    // Time-ago for this bucket's right edge: (BUCKET_COUNT - i) buckets from now.
    const bucketsAgo = BUCKET_COUNT - i;
    const agoMs = bucketsAgo * bucketMs;
    buckets[i] = {
      severity: severity,
      avgMs: avg,
      okCount: Math.trunc(b.okCount),
      failCount: fail,
      total: total,
      label: buildLabel(Math.trunc(b.okCount), fail, avg, agoMs),
    };
  }
  return buckets;
}

/// Map a failure ratio to a 1..5 severity rung (0 reserved for no-data).
/// Uses wholeDiv so the comparison stays integer (NS1016).
function failRatioSeverity(fail: number, total: number): number {
  if (fail <= 0) return 1; // all ok → green
  if (fail >= total) return 5; // all failed → red
  // fail/total thresholds at 25%/50%/75%.
  const q1 = wholeDiv(total, 4);
  const q2 = wholeDiv(total, 2);
  const q3 = q1 + q2; // 3/4
  if (fail <= q1) return 2;
  if (fail <= q2) return 3;
  if (fail <= q3) return 4;
  return 5;
}

/// Whole integer division `⌊a / b⌋` via subtraction (NS1016: the `/` operator
/// yields a fractional value the checker won't purify for indexing). Stays
/// integer end to end.
function wholeDiv(a: number, b: number): number {
  if (b <= 0) return 0;
  const aa = a < 0 ? -a : a;
  let q = 0;
  let r = aa;
  while (r >= b) {
    r -= b;
    q += 1;
  }
  return a < 0 ? -q : q;
}

/// "−Xm · N ok · M fail · avg Kms" — built byte by byte (no JS string runtime).
/// `agoMs` is the bucket's age from now (its right-edge offset); formatted as a
/// coarse relative ("now" / "Nm" / "Nh" / "Nd") for tooltip scanning.
function buildLabel(okCount: number, failCount: number, avgMs: number, agoMs: number): Uint8Array {
  const parts: Uint8Array[] = [];
  parts.push(agoLabel(agoMs));
  parts.push(sep);
  parts.push(numberToBytes(okCount));
  parts.push(okLabel);
  if (failCount > 0) {
    parts.push(sep);
    parts.push(numberToBytes(failCount));
    parts.push(failLabel);
  }
  if (avgMs >= 0) {
    parts.push(sep);
    parts.push(numberToBytes(avgMs));
    parts.push(msLabel);
  }
  return concatBytes(parts);
}

/// Relative-age bytes: "now" / "Nm" / "Nh" / "Nd". Integer-only math.
function agoLabel(agoMs: number): Uint8Array {
  const ms = Math.trunc(agoMs);
  if (ms < 60000) return asciiBytes("now");
  const minutes = wholeDiv(ms, 60000);
  if (minutes < 60) return concatBytes([numberToBytes(minutes), asciiBytes("m ago")]);
  const hours = wholeDiv(minutes, 60);
  if (hours < 24) return concatBytes([numberToBytes(hours), asciiBytes("h ago")]);
  const days = wholeDiv(hours, 24);
  return concatBytes([numberToBytes(days), asciiBytes("d ago")]);
}

function numberToBytes(n: number): Uint8Array {
  if (!Number.isFinite(n) || n <= 0) return zeroByte;
  const digits: number[] = [];
  let v = Math.trunc(n);
  while (v > 0) {
    digits.push(0x30 + (v % 10));
    v = wholeDiv(v, 10);
  }
  const out = new Uint8Array(digits.length);
  for (let i = 0; i < digits.length; i++) out[i] = digits[digits.length - 1 - i];
  return out;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let w = 0;
  for (const p of parts) {
    out.set(p, w);
    w += p.length;
  }
  return out;
}

// Compile-time byte literals for the label fragments.
const zeroByte = asciiBytes("0");
const okLabel = asciiBytes(" ok");
const failLabel = asciiBytes(" fail");
const msLabel = asciiBytes("ms");
const sep = asciiBytes(" · ");
const emptyLabel = asciiBytes("");
