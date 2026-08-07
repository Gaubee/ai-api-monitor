import { describe, it, expect } from "vite-plus/test";
import {
  bucketizeAt,
  failRatioSeverity,
  windowMsFor,
  MAX_SAMPLES,
  BUCKET_COUNT,
} from "../history.ts";
import type { Sample } from "../types.ts";

describe("windowMsFor", () => {
  it("returns correct ms for each preset", () => {
    expect(windowMsFor("1h", 0, 0)).toBe(3_600_000);
    expect(windowMsFor("3h", 0, 0)).toBe(10_800_000);
    expect(windowMsFor("12h", 0, 0)).toBe(43_200_000);
    expect(windowMsFor("1d", 0, 0)).toBe(86_400_000);
    expect(windowMsFor("3d", 0, 0)).toBe(259_200_000);
    expect(windowMsFor("7d", 0, 0)).toBe(604_800_000);
  });

  it("folds custom days + hours", () => {
    expect(windowMsFor("custom", 1, 0)).toBe(86_400_000);
    expect(windowMsFor("custom", 0, 6)).toBe(21_600_000);
    expect(windowMsFor("custom", 1, 6)).toBe(108_000_000);
  });

  it("truncates fractional inputs", () => {
    // Math.trunc(1.9)=1 day, Math.trunc(2.9)=2 hours → 26h
    expect(windowMsFor("custom", 1.9, 2.9)).toBe(93_600_000);
  });
});

describe("failRatioSeverity", () => {
  it("returns 1 for zero failures", () => {
    expect(failRatioSeverity(0, 10)).toBe(1);
    expect(failRatioSeverity(0, 1)).toBe(1);
  });

  it("returns 5 for all failures", () => {
    expect(failRatioSeverity(10, 10)).toBe(5);
    expect(failRatioSeverity(1, 1)).toBe(5);
  });

  it("returns 2 for ≤25% failures", () => {
    expect(failRatioSeverity(1, 4)).toBe(2);
    expect(failRatioSeverity(2, 8)).toBe(2);
  });

  it("returns 3 for ≤50% failures", () => {
    expect(failRatioSeverity(2, 4)).toBe(3);
    expect(failRatioSeverity(3, 6)).toBe(3);
  });

  it("returns 4 for ≤75% failures", () => {
    expect(failRatioSeverity(3, 4)).toBe(4);
    expect(failRatioSeverity(5, 8)).toBe(4);
  });
});

describe("bucketizeAt", () => {
  const now = 1_000_000_000_000; // fixed timestamp
  const winMs = windowMsFor("1h", 0, 0);
  const bucketMs = Math.floor(winMs / BUCKET_COUNT);

  it("returns exactly BUCKET_COUNT buckets", () => {
    const result = bucketizeAt([], winMs, now);
    expect(result).toHaveLength(BUCKET_COUNT);
  });

  it("all buckets are severity 0 for empty samples", () => {
    const result = bucketizeAt([], winMs, now);
    expect(result.every((b) => b.severity === 0 && b.total === 0)).toBe(true);
  });

  it("places an ok sample in the correct bucket", () => {
    const sample: Sample = { t: now - 1000, ok: true, latencyMs: 200 };
    const result = bucketizeAt([sample], winMs, now);
    const nonEmpty = result.filter((b) => b.total > 0);
    expect(nonEmpty).toHaveLength(1);
    expect(nonEmpty[0].severity).toBe(1);
    expect(nonEmpty[0].okCount).toBe(1);
    expect(nonEmpty[0].failCount).toBe(0);
  });

  it("places a fail sample with severity 5", () => {
    const sample: Sample = { t: now - 1000, ok: false, latencyMs: 500 };
    const result = bucketizeAt([sample], winMs, now);
    const nonEmpty = result.filter((b) => b.total > 0);
    expect(nonEmpty).toHaveLength(1);
    expect(nonEmpty[0].severity).toBe(5);
    expect(nonEmpty[0].failCount).toBe(1);
  });

  it("ignores samples outside the window", () => {
    const oldSample: Sample = { t: now - winMs - 1000, ok: true, latencyMs: 100 };
    const futureSample: Sample = { t: now + 1000, ok: true, latencyMs: 100 };
    const result = bucketizeAt([oldSample, futureSample], winMs, now);
    expect(result.every((b) => b.total === 0)).toBe(true);
  });

  it("clamps sample exactly at `now` to the last bucket", () => {
    const sample: Sample = { t: now, ok: true, latencyMs: 100 };
    const result = bucketizeAt([sample], winMs, now);
    const lastBucket = result[BUCKET_COUNT - 1];
    expect(lastBucket.total).toBe(1);
  });

  it("computes average latency across multiple samples in one bucket", () => {
    const baseT = now - bucketMs; // near last bucket
    const samples: Sample[] = [
      { t: baseT, ok: true, latencyMs: 300 },
      { t: baseT, ok: true, latencyMs: 500 },
    ];
    const result = bucketizeAt(samples, winMs, now);
    const nonEmpty = result.filter((b) => b.total > 0);
    expect(nonEmpty).toHaveLength(1);
    // avgMs starts at -1, so sum = -1+300+500=799, avg = floor(799/2)=399
    expect(nonEmpty[0].avgMs).toBe(399);
  });

  it("handles multiple buckets with mixed ok/fail", () => {
    const samples: Sample[] = [];
    // Put 3 ok + 1 fail in one bucket, 2 ok in another
    const t1 = now - bucketMs * 5;
    const t2 = now - bucketMs * 10;
    samples.push(
      { t: t1, ok: true, latencyMs: 100 },
      { t: t1, ok: true, latencyMs: 110 },
      { t: t1, ok: true, latencyMs: 120 },
      { t: t1, ok: false, latencyMs: 200 },
      { t: t2, ok: true, latencyMs: 90 },
      { t: t2, ok: true, latencyMs: 110 },
    );
    const result = bucketizeAt(samples, winMs, now);
    const nonEmpty = result.filter((b) => b.total > 0);
    expect(nonEmpty).toHaveLength(2);
    // Bucket with 3ok+1fail → severity 2 (≤25%)
    const mixed = nonEmpty.find((b) => b.failCount === 1);
    expect(mixed?.severity).toBe(2);
    // Bucket with 2ok → severity 1
    const allOk = nonEmpty.find((b) => b.failCount === 0);
    expect(allOk?.severity).toBe(1);
  });
});
