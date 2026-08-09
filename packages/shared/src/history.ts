// The bucketize engine, ported verbatim from the Native SDK version's
// history.ts. Only the byte ceremony (Uint8Array labels, wholeDiv) is dropped —
// the algorithm, thresholds, and the boundary-clamp fix are identical.

import type { Sample, Bucket, PeriodKey, ConfigChange } from "./types.ts";

/// Cap on retained samples per endpoint (ring buffer). 720 covers a 1h window
/// at a 5s cadence.
export const MAX_SAMPLES = 720;

/// Fixed number of bars the status chart renders per endpoint.
export const BUCKET_COUNT = 60;

/// Resolve a period choice to milliseconds. `custom` folds days + hours.
export function windowMsFor(key: PeriodKey, customDays: number, customHours: number): number {
  const cd = Math.trunc(customDays);
  const ch = Math.trunc(customHours);
  const hours =
    key === "1h"
      ? 1
      : key === "3h"
        ? 3
        : key === "12h"
          ? 12
          : key === "1d"
            ? 24
            : key === "3d"
              ? 72
              : key === "7d"
                ? 168
                : cd * 24 + ch;
  return hours * 3_600_000;
}

/// Fold in-window samples into BUCKET_COUNT even buckets. Samples outside
/// [now−window, now] are ignored; buckets with no samples get severity 0.
/// A sample exactly at `now` is clamped into the last bucket (never dropped —
/// the boundary-clamp fix). Config changes within the window are placed into
/// their corresponding bucket for chart marking.
export function bucketizeAt(
  samples: readonly Sample[],
  windowMs: number,
  nowMs: number,
  configChanges: readonly ConfigChange[] = [],
): Bucket[] {
  const start = nowMs - windowMs;
  const bucketMs = Math.floor(windowMs / BUCKET_COUNT);
  const buckets: Bucket[] = Array.from({ length: BUCKET_COUNT }, () => ({
    severity: 0,
    avgMs: -1,
    okCount: 0,
    failCount: 0,
    total: 0,
    label: "",
    configChanges: [],
  }));
  // Walk samples once; place each in-window sample into its bucket. avgMs
  // doubles as the running latency SUM until finalize.
  for (const s of samples) {
    const t = Math.trunc(s.t);
    if (t < start || t > nowMs) continue;
    const rawIdx = bucketMs <= 0 ? 0 : Math.floor((t - start) / bucketMs);
    if (rawIdx < 0) continue;
    const idx = rawIdx >= BUCKET_COUNT ? BUCKET_COUNT - 1 : rawIdx; // boundary clamp
    const b = buckets[idx];
    const lat = Math.trunc(s.latencyMs);
    b.okCount += s.ok ? 1 : 0;
    b.failCount += s.ok ? 0 : 1;
    b.avgMs += lat >= 0 ? lat : 0;
    b.total += 1;
  }
  // Place config changes into their corresponding bucket (same boundary logic).
  for (const c of configChanges) {
    const t = Math.trunc(c.t);
    if (t < start || t > nowMs) continue;
    const rawIdx = bucketMs <= 0 ? 0 : Math.floor((t - start) / bucketMs);
    if (rawIdx < 0) continue;
    const idx = rawIdx >= BUCKET_COUNT ? BUCKET_COUNT - 1 : rawIdx;
    buckets[idx].configChanges.push(c);
  }
  // Finalize: running sum → average, assign severity, build label.
  for (let i = 0; i < buckets.length; i++) {
    const b = buckets[i];
    const bucketsAgo = BUCKET_COUNT - i;
    const agoMs = bucketsAgo * bucketMs;
    if (b.total === 0) {
      // No probes, but may still have config changes — keep them.
      continue;
    }
    const avg = Math.floor(b.avgMs / b.total);
    const severity = failRatioSeverity(b.failCount, b.total);
    buckets[i] = {
      severity,
      avgMs: avg,
      okCount: b.okCount,
      failCount: b.failCount,
      total: b.total,
      label: buildLabel(b.okCount, b.failCount, avg, agoMs),
      configChanges: b.configChanges,
    };
  }
  return buckets;
}

/// Severity from the failure ratio (NOT latency). 5 rungs approximate a
/// perceptually-stepped green→red sweep.
export function failRatioSeverity(fail: number, total: number): number {
  if (fail <= 0) return 1; // all ok → green
  if (fail >= total) return 5; // all failed → red
  const q1 = Math.floor(total / 4);
  const q2 = Math.floor(total / 2);
  const q3 = q1 + q2;
  if (fail <= q1) return 2;
  if (fail <= q2) return 3;
  if (fail <= q3) return 4;
  return 5;
}

/// "<relative-age> · N ok · M fail · Kms"
function buildLabel(okCount: number, failCount: number, avgMs: number, agoMs: number): string {
  const parts: string[] = [agoLabel(agoMs), `${okCount} ok`];
  if (failCount > 0) parts.push(`${failCount} fail`);
  if (avgMs >= 0) parts.push(`${avgMs}ms`);
  return parts.join(" · ");
}

function agoLabel(agoMs: number): string {
  const ms = Math.trunc(agoMs);
  if (ms < 60_000) return "now";
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}
