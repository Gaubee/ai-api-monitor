// Probe-loop tests: poll_tick scheduling, probe_ok → probe_done latency,
// probe_err finalize, and that samples accumulate into buckets. These are the
// hottest paths in the app — most regressions land here.

import { test, expect } from "bun:test";
import { boot, step, stepCmd, bytes, utf8 } from "./helpers.ts";
import type { Cmd } from "@native-sdk/core";

/// A minimal single-endpoint harness on a short interval so probes are due.
function oneEndpoint(): ReturnType<typeof boot> {
  return boot({
    configBytes: bytes(
      `[[endpoints]]
id = 1
name = "E"
baseUrl = "https://example.invalid/v1"
apiKey = ""
model = "m"
intervalSec = 5
`,
    ),
  });
}

/// Coerce a stepCmd result's Cmd to its op tag for assertion.
function cmdOp(cmd: Cmd<unknown>): string {
  return (cmd as { op: string }).op;
}

test("poll_tick with nothing due does nothing (nowMs advances only)", () => {
  const h = oneEndpoint();
  runOneOkProbe(h, 1_000, 200);
  const [, cmd] = stepCmd(h, { kind: "poll_tick", at: 1_500 }); // 500ms < 5s interval
  expect(cmdOp(cmd)).toBe("none");
  expect(h.model.probingId).toBe(0);
  expect(h.model.nowMs).toBe(1_500);
});

test("poll_tick starts a probe when an endpoint is due (issues Cmd.fetch)", () => {
  const h = oneEndpoint();
  const [, cmd] = stepCmd(h, { kind: "poll_tick", at: 1_000 });
  expect(cmdOp(cmd)).toBe("fetch");
  expect(h.model.probingId).toBe(1);
  expect(h.model.probeStartedAt).toBe(1_000);
});

test("probe_ok → probe_done records latency and marks the endpoint ok", () => {
  const h = oneEndpoint();
  step(h, { kind: "poll_tick", at: 1_000 }); // start probe at t=1000
  // probe_ok carries {status, body}; the core asks Cmd.now for the timestamp.
  const [, nowCmd] = stepCmd(h, { kind: "probe_ok", status: 200, body: bytes("{}") });
  expect(cmdOp(nowCmd)).toBe("now");
  // probe_done carries the post-probe timestamp; latency = at - startedAt.
  step(h, { kind: "probe_done", at: 1_250 });
  const s = h.model.states[0];
  expect(s.probed).toBe(true);
  expect(s.lastOk).toBe(true);
  expect(s.lastStatus).toBe(200);
  expect(s.lastLatencyMs).toBe(250);
  expect(s.probeCount).toBe(1);
  expect(h.model.probingId).toBe(0); // cleared after finalize
});

test("probe_err finalizes as failed with latency -1 and a reason", () => {
  const h = oneEndpoint();
  step(h, { kind: "poll_tick", at: 1_000 });
  step(h, { kind: "probe_err", reason: bytes("connect_failed") });
  const s = h.model.states[0];
  expect(s.probed).toBe(true);
  expect(s.lastOk).toBe(false);
  expect(s.lastLatencyMs).toBe(-1);
  expect(utf8(s.lastReason)).toBe("connect_failed");
  expect(s.consecutiveFailures).toBe(1);
});

test("a successful probe resets the failure streak", () => {
  const h = oneEndpoint();
  step(h, { kind: "poll_tick", at: 1_000 });
  step(h, { kind: "probe_err", reason: bytes("timed_out") });
  expect(h.model.states[0].consecutiveFailures).toBe(1);
  // Second probe succeeds — must be past the 5s interval to be due again.
  runOneOkProbe(h, 6_000, 100);
  expect(h.model.states[0].consecutiveFailures).toBe(0);
});

test("samples accumulate into the detail chart's buckets over the window", () => {
  const h = oneEndpoint();
  // Three ok probes, each past the 5s interval so they're due.
  runOneOkProbe(h, 1_000, 100);
  runOneOkProbe(h, 7_000, 200);
  runOneOkProbe(h, 13_000, 300);
  const s = h.model.states[0];
  expect(s.probeCount).toBe(3);
  expect(s.samples.length).toBe(3);
  // Open the detail route to materialize the buckets view at the model top level.
  step(h, { kind: "open_detail", id: 1 });
  expect(h.model.route).toBe("detail");
  // The default window is 1h; all three samples fall in the last few buckets.
  const withData = h.model.detailBars.filter((b) => b.total > 0);
  expect(withData.length).toBeGreaterThan(0);
  // All-ok samples → severity 1 (green).
  expect(withData.every((b) => b.severity === 1)).toBe(true);
});

test("a failed sample makes its detail-chart bucket severity > 1 (failure-ratio coloring)", () => {
  const h = oneEndpoint();
  runOneOkProbe(h, 1_000, 100);
  runOneFailedProbe(h, 7_000, "connect_failed");
  step(h, { kind: "open_detail", id: 1 });
  const withData = h.model.detailBars.filter((b) => b.total > 0);
  // At least one bucket is now non-green (mixed or all-fail).
  expect(withData.some((b) => b.severity > 1)).toBe(true);
});

test("probe_now manually fires a probe for an endpoint", () => {
  const h = oneEndpoint();
  const [, cmd] = stepCmd(h, { kind: "probe_now", id: 1 });
  expect(cmdOp(cmd)).toBe("fetch");
  expect(h.model.probingId).toBe(1);
});

/// Drive one full ok probe cycle ending at `doneAt` with the given latency.
function runOneOkProbe(h: ReturnType<typeof boot>, startAt: number, latencyMs: number): void {
  step(h, { kind: "poll_tick", at: startAt });
  step(h, { kind: "probe_ok", status: 200, body: bytes("{}") });
  step(h, { kind: "probe_done", at: startAt + latencyMs });
}

/// Drive one failed probe at `startAt`.
function runOneFailedProbe(h: ReturnType<typeof boot>, startAt: number, reason: string): void {
  step(h, { kind: "poll_tick", at: startAt });
  step(h, { kind: "probe_err", reason: bytes(reason) });
}
