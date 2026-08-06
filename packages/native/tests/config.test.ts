// Config-management tests: window switching recomputes buckets, form editing,
// save/delete round-trips, and detail-route materialization.

import { test, expect } from "bun:test";
import { boot, step, stepCmd, bytes, utf8 } from "./helpers.ts";
import type { Cmd } from "@native-sdk/core";
import { encodeEndpoints } from "../src/config.ts";
import type { DecodedFields } from "../src/config.ts";
import { bucketizeAt, windowMsFor, BUCKET_COUNT } from "../src/history.ts";

function cmdOp(cmd: Cmd<unknown>): string {
  return (cmd as { op: string }).op;
}

function twoEndpoints() {
  return boot({
    configBytes: bytes(
      `[[endpoints]]
id = 1
name = "A"
baseUrl = "https://a.invalid/v1"
apiKey = ""
model = "m"
intervalSec = 5

[[endpoints]]
id = 2
name = "B"
baseUrl = "https://b.invalid/v1"
apiKey = ""
model = "m"
intervalSec = 5
`,
    ),
  });
}

/// Probe endpoint `id` once successfully at `startAt` with `latencyMs`.
function probeOk(h: ReturnType<typeof boot>, startAt: number, latencyMs: number): void {
  step(h, { kind: "poll_tick", at: startAt });
  step(h, { kind: "probe_ok", status: 200, body: bytes("{}") });
  step(h, { kind: "probe_done", at: startAt + latencyMs });
}

// ── window switching ─────────────────────────────────────────────────────

test("set_window_1h recomputes the detail chart's buckets", () => {
  const h = twoEndpoints();
  probeOk(h, 1_000, 100); // probes endpoint 1 (first due)
  step(h, { kind: "open_detail", id: 1 });
  const before = h.model.detailBars;
  const beforeLast = before[BUCKET_COUNT - 1];
  step(h, { kind: "set_window_1h" });
  // detailBars is a fresh bucketizeAt result (same window → same contents).
  const after = h.model.detailBars;
  expect(after.length).toBe(BUCKET_COUNT);
  expect(after[BUCKET_COUNT - 1].total).toBe(beforeLast.total);
});

test("switching windows recomputes the detail chart from the sample buffer", () => {
  // Single endpoint so both probes land on the same sample buffer.
  const h = boot({
    configBytes: bytes(
      `[[endpoints]]
id = 1
name = "Solo"
baseUrl = "https://x.invalid/v1"
apiKey = ""
model = "m"
intervalSec = 5
`,
    ),
  });
  probeOk(h, 1_000, 100);
  probeOk(h, 7_000, 200);
  expect(h.model.states[0].samples.length).toBe(2);
  step(h, { kind: "open_detail", id: 1 });
  const beforeTotals = h.model.detailBars.reduce((sum, b) => sum + b.total, 0);
  expect(beforeTotals).toBe(2);
  step(h, { kind: "set_window_3h" }); // wider window, still contains both samples
  expect(h.model.windowKey).toBe("3h");
  expect(h.model.detailBars.length).toBe(BUCKET_COUNT);
  // Sample buffer is untouched by a window switch; only the bucket view changes.
  expect(h.model.states[0].samples.length).toBe(2);
  const afterTotals = h.model.detailBars.reduce((sum, b) => sum + b.total, 0);
  expect(afterTotals).toBe(2); // same samples → same total counts
});

// ── detail route ──────────────────────────────────────────────────────────

test("open_detail materializes the endpoint's buckets + name at the model top level", () => {
  const h = twoEndpoints();
  probeOk(h, 1_000, 234);
  step(h, { kind: "open_detail", id: 1 });
  expect(h.model.route).toBe("detail");
  expect(h.model.detailEndpointId).toBe(1);
  expect(utf8(h.model.detailName)).toBe("A");
  expect(h.model.detailBars.length).toBe(BUCKET_COUNT);
  expect(h.model.detailLastLatencyMs).toBe(234);
});

test("open_detail for an unknown id falls back to wall", () => {
  const h = twoEndpoints();
  step(h, { kind: "open_detail", id: 999 });
  expect(h.model.route).toBe("wall");
  expect(h.model.detailEndpointId).toBe(0);
});

test("goto_wall closes detail", () => {
  const h = twoEndpoints();
  step(h, { kind: "open_detail", id: 1 });
  expect(h.model.route).toBe("detail");
  step(h, { kind: "goto_wall" });
  expect(h.model.route).toBe("wall");
});

// ── form add/edit/delete + persistence ────────────────────────────────────

test("start_add + save_form creates a new endpoint via writeFile", () => {
  const h = twoEndpoints();
  step(h, { kind: "start_add" });
  expect(h.model.route).toBe("form");
  expect(h.model.formEditingId).toBe(3); // nextEndpointId was 3
  step(h, { kind: "edit_name", edit: { kind: "insert_text", text: bytes("New") } });
  const [, cmd] = stepCmd(h, { kind: "save_form" });
  expect(cmdOp(cmd)).toBe("write_file");
  expect(h.model.route).toBe("config");
  expect(h.model.states.length).toBe(3);
  expect(utf8(h.model.states[2].endpoint.name)).toBe("New");
});

test("delete_endpoint removes the endpoint and writes the file", () => {
  const h = twoEndpoints();
  expect(h.model.states.length).toBe(2);
  const [, cmd] = stepCmd(h, { kind: "delete_endpoint", id: 1 });
  expect(cmdOp(cmd)).toBe("write_file");
  expect(h.model.states.length).toBe(1);
  expect(h.model.states[0].endpoint.id).toBe(2);
});

test("interval stepper clamps to [5, 3600]", () => {
  const h = twoEndpoints();
  step(h, { kind: "start_add" });
  // intervalSec starts at 30; step down past the floor.
  for (let i = 0; i < 10; i++) step(h, { kind: "interval_down" });
  expect(h.model.formIntervalSec).toBe(5); // clamped at floor
  // Step up past the ceiling (5-step increments; (3600-5)/5 ≈ 720 steps).
  for (let i = 0; i < 800; i++) step(h, { kind: "interval_up" });
  expect(h.model.formIntervalSec).toBe(3600); // clamped at ceiling
});

// ── TOML round-trip (config.ts) ───────────────────────────────────────────

test("encodeEndpoints emits valid TOML that decodeEndpoints reads back", () => {
  const rows: DecodedFields[] = [
    {
      idAscii: bytes("1"),
      name: bytes("OpenAI"),
      baseUrl: bytes("https://api.openai.com/v1"),
      apiKey: bytes("sk-x"),
      model: bytes("gpt-4o-mini"),
      intervalAscii: bytes("30"),
    },
    {
      idAscii: bytes("7"),
      name: bytes("Quote \" name"),
      baseUrl: bytes("http://x/v1"),
      apiKey: bytes(""),
      model: bytes("qwen"),
      intervalAscii: bytes("15"),
    },
  ];
  const encoded = encodeEndpoints(rows);
  const text = utf8(encoded);
  expect(text).toContain("[[endpoints]]");
  // Inner quote is escaped as \" per TOML basic strings.
  expect(text).toContain('name = "Quote \\" name"');
  // Round-trip back through decodeEndpoints (via a fresh boot).
  const h = boot({ configBytes: encoded });
  expect(h.model.states.length).toBe(2);
  expect(h.model.states[0].endpoint.id).toBe(1);
  expect(utf8(h.model.states[0].endpoint.name)).toBe("OpenAI");
  expect(h.model.states[1].endpoint.id).toBe(7);
  // After unescape, the inner quote is back.
  expect(utf8(h.model.states[1].endpoint.name)).toBe('Quote " name');
});

test("configPathBytes joins HOME into <home>/.ai-api-monitor/config.toml", async () => {
  const { configPathBytes } = await import("../src/config.ts");
  const path = configPathBytes(bytes("/Users/test"));
  expect(utf8(path)).toBe("/Users/test/.ai-api-monitor/config.toml");
  // Empty HOME → relative fallback (keeps the app bootable).
  expect(utf8(configPathBytes(bytes("")))).toBe(".ai-api-monitor/config.toml");
});

// ── bucketize unit (history.ts) ───────────────────────────────────────────

test("bucketizeAt produces exactly BUCKET_COUNT buckets", () => {
  const now = 10_000;
  const win = windowMsFor("1h", 0, 0);
  const buckets = bucketizeAt([], win, now);
  expect(buckets.length).toBe(BUCKET_COUNT);
  // No samples → all severity 0 (grey).
  expect(buckets.every((b) => b.severity === 0 && b.total === 0)).toBe(true);
});

test("bucketizeAt: a sample at exactly `now` lands in the last bucket (not dropped)", () => {
  const now = 10_000;
  const win = windowMsFor("1h", 0, 0);
  const buckets = bucketizeAt([{ t: now, ok: true, latencyMs: 100 }], win, now);
  const last = buckets[BUCKET_COUNT - 1];
  expect(last.total).toBe(1);
  expect(last.okCount).toBe(1);
  expect(last.severity).toBe(1);
});

test("bucketizeAt: all-fail bucket is severity 5 (red)", () => {
  const now = 10_000;
  const win = windowMsFor("1h", 0, 0);
  const buckets = bucketizeAt(
    [
      { t: now, ok: false, latencyMs: -1 },
      { t: now, ok: false, latencyMs: -1 },
    ],
    win,
    now,
  );
  const last = buckets[BUCKET_COUNT - 1];
  expect(last.failCount).toBe(2);
  expect(last.severity).toBe(5);
});

test("bucketizeAt: a sample before the window is ignored", () => {
  const now = 10_000;
  const win = windowMsFor("1h", 0, 0); // 3,600,000ms
  const buckets = bucketizeAt([{ t: now - win - 1, ok: true, latencyMs: 100 }], win, now);
  expect(buckets.every((b) => b.total === 0)).toBe(true);
});
