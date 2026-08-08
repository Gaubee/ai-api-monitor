import { describe, it, expect, beforeEach, afterAll } from "vite-plus/test";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import type { ProbeDetail } from "@api-monitor/shared";

// 隔离 HOME，避免污染真实配置
const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "inject-test-"));
process.env.HOME = TMP_HOME;

const { store } = require("../store.ts");
const { engine } = require("../engine.ts");

const TARGET_ID = "test::inject-target";

/// 创建一个测试 target 并放入 store。
function setupTarget(id = TARGET_ID): void {
  const states = (store as unknown as { states: Map<string, unknown> }).states;
  states.set(id, {
    target: {
      id,
      source: "manual",
      providerName: "test",
      baseUrl: "https://x",
      apiKey: "k",
      model: "m",
      standard: "openai-chat",
      onSuccessSec: 300,
      onFailSec: 30,
      enabled: true,
      paused: false,
      chartPeriod: "inherit",
    },
    samples: [],
    probed: false,
    lastOk: false,
    lastLatencyMs: -1,
    lastAtMs: 0,
    consecutiveFailures: 0,
    probeCount: 0,
    lastProbe: null,
  });
}

function getState(id = TARGET_ID) {
  return (
    store as unknown as {
      states: Map<
        string,
        {
          lastOk: boolean;
          lastProbe: ProbeDetail | null;
          probeCount: number;
          lastLatencyMs: number;
        }
      >;
    }
  ).states.get(id);
}

beforeEach(() => {
  // 清空 states + injectSessions
  const s = store as unknown as {
    states: Map<string, unknown>;
    injectSessions: Map<string, unknown>;
  };
  s.states.clear();
  s.injectSessions.clear();
  setupTarget();
});

afterAll(() => {
  process.env.HOME = os.homedir();
  fs.rmSync(TMP_HOME, { recursive: true, force: true });
});

// ── ingestRecord（一次性注入）──

describe("store.ingestRecord", () => {
  it("records a successful injection and updates state", () => {
    const detail: ProbeDetail = {
      at: 1000,
      url: "https://api.x.com/v1/chat",
      method: "POST",
      requestHeaders: {},
      requestBody: "{}",
      status: 200,
      responseBody: '{"choices":[]}',
      ok: true,
      latencyMs: 300,
      reason: "",
    };
    const prevOk = store.ingestRecord(TARGET_ID, detail);
    expect(prevOk).toBe(false); // 初始未探测

    const state = getState();
    expect(state?.lastOk).toBe(true);
    expect(state?.lastLatencyMs).toBe(300);
    expect(state?.probeCount).toBe(1);
    expect(state?.lastProbe?.url).toBe("https://api.x.com/v1/chat");
  });

  it("returns null for unknown target", () => {
    const detail: ProbeDetail = {
      at: 0,
      url: "",
      method: "",
      requestHeaders: {},
      requestBody: "",
      status: 0,
      responseBody: "",
      ok: false,
      latencyMs: 0,
      reason: "",
    };
    expect(store.ingestRecord("nonexistent", detail)).toBeNull();
  });
});

// ── 流式注入会话 ──

describe("store inject session lifecycle", () => {
  it("starts session and returns false for unknown target", () => {
    expect(
      store.startInjectSession("nonexistent", {
        url: "",
        method: "POST",
        headers: {},
        body: "",
        startedAt: 0,
      }),
    ).toBe(false);

    const startedAt = Date.now() - 500;
    expect(
      store.startInjectSession(TARGET_ID, {
        url: "https://x",
        method: "POST",
        headers: { authorization: "Bearer sk-abcdefgh1234" },
        body: "{}",
        startedAt,
      }),
    ).toBe(true);
    expect(store.hasInjectSession(TARGET_ID)).toBe(true);
  });

  it("appends chunks and detects first SSE data event", async () => {
    const startedAt = Date.now() - 500;
    store.startInjectSession(TARGET_ID, {
      url: "https://x",
      method: "POST",
      headers: {},
      body: "",
      startedAt,
    });

    // 第一个 chunk 不含 data event
    store.appendInjectChunk(TARGET_ID, ": comment\n\n");
    await new Promise((r) => setTimeout(r, 10));

    // 第二个 chunk 含首个 data event
    store.appendInjectChunk(TARGET_ID, 'data: {"content":"hello"}\n\n');
    await new Promise((r) => setTimeout(r, 10));

    const result = store.finishInjectSession(TARGET_ID, { status: 200, ok: true, reason: "" });
    expect(result).not.toBeNull();
    expect(result?.detail.ok).toBe(true);
    // latency = firstDataAt - startedAt，应 > 0
    expect(result?.detail.latencyMs).toBeGreaterThan(0);
    expect(result?.detail.responseBody).toContain("data:");
    expect(result?.detail.responseBody).toContain("comment");
  });

  it("detects error event as first response", () => {
    const startedAt = Date.now() - 200;
    store.startInjectSession(TARGET_ID, {
      url: "https://x",
      method: "POST",
      headers: {},
      body: "",
      startedAt,
    });
    store.appendInjectChunk(TARGET_ID, 'event: error\ndata: {"error":"rate limited"}\n\n');

    const result = store.finishInjectSession(TARGET_ID, {
      status: 429,
      ok: false,
      reason: "HTTP 429",
    });
    expect(result?.detail.ok).toBe(false);
    expect(result?.detail.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("ignores data: [DONE] for firstDataAt", () => {
    const startedAt = Date.now() - 100;
    store.startInjectSession(TARGET_ID, {
      url: "https://x",
      method: "POST",
      headers: {},
      body: "",
      startedAt,
    });
    // [DONE] 不应触发 firstDataAt
    store.appendInjectChunk(TARGET_ID, "data: [DONE]\n\n");

    const result = store.finishInjectSession(TARGET_ID, { status: 200, ok: true, reason: "" });
    // firstDataAt 为 null → pongAt = endAt → latency = endAt - startedAt
    expect(result?.detail.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("redacts authorization header in finished detail", () => {
    store.startInjectSession(TARGET_ID, {
      url: "https://x",
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer sk-abcdefghijklmnop" },
      body: "",
      startedAt: Date.now(),
    });
    store.appendInjectChunk(TARGET_ID, "data: {}\n\n");

    const result = store.finishInjectSession(TARGET_ID, { status: 200, ok: true, reason: "" });
    expect(result?.detail.requestHeaders.authorization).toBe("Bearer s…****");
    expect(result?.detail.requestHeaders["content-type"]).toBe("application/json");
  });

  it("returns null when finishing without a session", () => {
    expect(store.finishInjectSession("nope", { status: 0, ok: false, reason: "" })).toBeNull();
  });

  it("clears session after finish", () => {
    store.startInjectSession(TARGET_ID, {
      url: "",
      method: "POST",
      headers: {},
      body: "",
      startedAt: Date.now(),
    });
    store.finishInjectSession(TARGET_ID, { status: 200, ok: true, reason: "" });
    expect(store.hasInjectSession(TARGET_ID)).toBe(false);
  });
});

// ── engine pauseForInject / resumeFromInject 引用计数 ──

describe("engine pauseForInject / resumeFromInject", () => {
  it("pause stops timer, resume restarts when count reaches zero", () => {
    const timers = (engine as unknown as { timers: Map<string, unknown> }).timers;
    const pauseCount = (engine as unknown as { injectPauseCount: Map<string, number> })
      .injectPauseCount;

    engine.pauseForInject(TARGET_ID);
    expect(pauseCount.get(TARGET_ID)).toBe(1);
    expect(timers.has(TARGET_ID)).toBe(false); // timer 被 stop

    engine.resumeFromInject(TARGET_ID);
    expect(pauseCount.has(TARGET_ID)).toBe(false); // 计数归零，清理
  });

  it("parallel injects: count accumulates, last resume starts", () => {
    const pauseCount = (engine as unknown as { injectPauseCount: Map<string, number> })
      .injectPauseCount;

    engine.pauseForInject(TARGET_ID);
    engine.pauseForInject(TARGET_ID);
    expect(pauseCount.get(TARGET_ID)).toBe(2);

    engine.resumeFromInject(TARGET_ID);
    expect(pauseCount.get(TARGET_ID)).toBe(1); // 还剩 1

    engine.resumeFromInject(TARGET_ID);
    expect(pauseCount.has(TARGET_ID)).toBe(false); // 归零
  });
});
