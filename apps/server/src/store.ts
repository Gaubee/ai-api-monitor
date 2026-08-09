// In-memory state: ProbeTargets + per-target sample ring buffers.
//
// Two sources, cleanly separated:
//   1. Manual targets — from ~/.ai-api-monitor/config.toml, fully persisted.
//      These are the ONLY targets written to config.toml.
//   2. Agent targets — auto-discovered from agent configs at runtime.
//      They live in memory only; enabled/paused/intervals are NOT persisted.
//      Restart resets them to defaults (enabled=false).

import type {
  ProbeTarget,
  Sample,
  ProbeTargetInput,
  ProbeResult,
  ProbeDetail,
  AgentProvider,
  AppPrefs,
  TargetStatus,
  ConfigChange,
} from "@api-monitor/shared";
import { MAX_SAMPLES, inferStandard, DEFAULT_STANDARD } from "@api-monitor/shared";
import { loadConfig, saveConfig, clampInterval } from "./config.ts";
import { loadAllAgentProviders } from "./agents/index.ts";
import { hub } from "./ws.ts";
import {
  loadHistory,
  appendSample,
  appendConfigChange,
  trimHistory,
  deleteHistory,
} from "./history-store.ts";

export interface TargetState {
  target: ProbeTarget;
  samples: Sample[];
  /// Credential config change events (from agent config auto-sync).
  configChanges: ConfigChange[];
  probed: boolean;
  lastOk: boolean;
  lastLatencyMs: number;
  lastAtMs: number;
  consecutiveFailures: number;
  probeCount: number;
  lastProbe: ProbeDetail | null;
}

/// SDK 流式注入会话（per-target）。
interface InjectSession {
  request: {
    url: string;
    method: string;
    headers: Record<string, string>;
    body: string;
    startedAt: number;
  };
  /// 累积的响应文本（SSE chunks 拼接）。
  responseChunks: string[];
  /// SSE 首个 data event 到达时间（作为 pong latency 基准）。
  firstDataAt: number | null;
}

class Store {
  private states = new Map<string, TargetState>();
  private agentProviders: AgentProvider[] = [];
  /// SDK 流式注入会话（targetId → session）。一次性注入不创建会话。
  private injectSessions = new Map<string, InjectSession>();
  /// 全局偏好（后端权威，持久化到 config.toml 顶层）。
  prefs: AppPrefs = {
    notifyEnabled: true,
    webhook: { enabled: false, url: "", onFailure: true, onRecovery: false },
  };

  constructor() {
    this.reload();
  }

  reload(): void {
    this.agentProviders = loadAllAgentProviders();
    const loaded = loadConfig();
    this.prefs = loaded.prefs;

    this.states.clear();

    // 1. Load manual targets from config.toml (the only persisted source).
    //    Also load persisted history (samples + configChanges) from jsonl.
    for (const s of loaded.targets) {
      if (s.source !== "manual") continue; // ignore legacy codex/agent entries
      const target = this.resolveManualStored(s);
      if (target) {
        const history = loadHistory(target.id);
        this.states.set(target.id, this.freshState(target, history));
      }
    }

    // 2. Auto-discover agent targets (memory only, not persisted).
    //    Agent targets also load persisted history (enables wall display after restart).
    for (const ap of this.agentProviders) {
      const models = ap.models.length > 0 ? ap.models : ["default"];
      const standard = inferStandard(ap.kind, ap.agentId);
      for (const model of models) {
        const targetId = `${ap.agentId}::${ap.name}::${model}`;
        if (this.states.has(targetId)) continue;
        const history = loadHistory(targetId);
        this.states.set(
          targetId,
          this.freshState(
            {
              id: targetId,
              source: "agent",
              providerName: `${ap.agentName}/${ap.name}`,
              agentId: ap.agentId,
              baseUrl: ap.baseUrl,
              apiKey: ap.apiKey,
              model,
              standard,
              onSuccessSec: 300,
              onFailSec: 30,
              enabled: false,
              paused: false,
              chartPeriod: "inherit",
            },
            history,
          ),
        );
      }
    }

    // 3. Sync agent credentials for manual targets with agentId.
    this.syncAgentCredentials();
  }

  /// 从 providerName 反查 agentId。
  /// 旧 config 的 target 无 agentId 字段，用此在 reload 时补全。
  /// 匹配策略：精确 `agentName/name` 失败时，用 `agentName/` 前缀匹配（容错
  /// providerName 带 baseUrl 后缀或自定义文本的情况）。
  private lookupAgentIdByProviderName(providerName: string): string | undefined {
    // 精确匹配
    const exact = this.agentProviders.find((p) => `${p.agentName}/${p.name}` === providerName);
    if (exact) return exact.agentId;
    // 前缀匹配：providerName 以 `agentName/` 开头
    const prefix = this.agentProviders.find((p) => providerName.startsWith(`${p.agentName}/`));
    return prefix?.agentId;
  }

  /// Sync baseUrl/apiKey for manual targets that have an agentId.
  /// When the agent's config file changes credentials, auto-update the target
  /// and record a ConfigChange event. This is the "auto-sync" behavior — no
  /// dirty flag, manual edits to baseUrl/apiKey are system-internal and sync
  /// immediately (they go through update() which persists to config.toml).
  syncAgentCredentials(): void {
    let changed = false;
    for (const state of this.states.values()) {
      const t = state.target;
      if (!t.agentId || t.source !== "manual") continue;
      // Find the matching agent provider by agentName/name (from providerName).
      const ap = this.agentProviders.find((p) => `${p.agentName}/${p.name}` === t.providerName);
      if (!ap) continue; // provider may have been removed from agent config
      const now = Date.now();
      if (ap.baseUrl && ap.baseUrl !== t.baseUrl) {
        state.configChanges.push({
          t: now,
          field: "baseUrl",
          from: t.baseUrl,
          to: ap.baseUrl,
        });
        appendConfigChange(t.id, { t: now, field: "baseUrl", from: t.baseUrl, to: ap.baseUrl });
        t.baseUrl = ap.baseUrl;
        changed = true;
      }
      if (ap.apiKey && ap.apiKey !== t.apiKey) {
        state.configChanges.push({
          t: now,
          field: "apiKey",
          from: maskKey(t.apiKey),
          to: maskKey(ap.apiKey),
        });
        appendConfigChange(t.id, {
          t: now,
          field: "apiKey",
          from: maskKey(t.apiKey),
          to: maskKey(ap.apiKey),
        });
        t.apiKey = ap.apiKey;
        changed = true;
      }
    }
    if (changed) {
      this.persist();
      hub.pushWall();
    }
  }

  private resolveManualStored(
    s: ReturnType<typeof loadConfig>["targets"][number],
  ): ProbeTarget | null {
    // 旧 config 无 agentId 时，从 providerName（格式 `agentName/name`）反推。
    const agentId = s.agentId ?? this.lookupAgentIdByProviderName(s.providerName);
    return {
      id: s.id,
      source: "manual",
      providerName: s.providerName,
      agentId,
      baseUrl: s.baseUrl ?? "",
      apiKey: s.apiKey ?? "",
      model: s.model,
      standard: (s.standard as ProbeTarget["standard"]) ?? DEFAULT_STANDARD,
      onSuccessSec: clampInterval(s.onSuccessSec ?? 300),
      onFailSec: clampInterval(s.onFailSec ?? 30),
      enabled: s.enabled ?? true,
      paused: s.paused ?? false,
      chartPeriod: (s.chartPeriod ?? "inherit") as ProbeTarget["chartPeriod"],
    };
  }

  /// 更新全局偏好（多端同步的权威入口）。
  setPrefs(patch: Partial<AppPrefs>): AppPrefs {
    this.prefs = { ...this.prefs, ...patch };
    this.persist();
    hub.pushWall();
    hub.pushTray();
    return this.prefs;
  }

  private freshState(
    target: ProbeTarget,
    history?: { samples: Sample[]; configChanges: ConfigChange[] },
  ): TargetState {
    return {
      target,
      samples: history?.samples ?? [],
      configChanges: history?.configChanges ?? [],
      probed: false,
      lastOk: false,
      lastLatencyMs: -1,
      lastAtMs: 0,
      consecutiveFailures: 0,
      probeCount: 0,
      lastProbe: null,
    };
  }

  list(): ProbeTarget[] {
    return [...this.states.values()].map((s) => s.target);
  }

  getAgentProviders(): AgentProvider[] {
    return this.agentProviders;
  }

  get(id: string): TargetState | undefined {
    return this.states.get(id);
  }

  history(id: string): Sample[] {
    return this.states.get(id)?.samples ?? [];
  }

  create(input: ProbeTargetInput): ProbeTarget {
    // User-created targets are always persisted — even if the provider was
    // discovered from an agent config. The user explicitly chose this
    // provider + model + intervals, so it's their config. baseUrl/apiKey
    // are resolved from the live agent provider at create time.
    let baseUrl = input.baseUrl ?? "";
    let apiKey = input.apiKey ?? "";
    let standard = input.standard;
    if (input.source === "agent") {
      // providerName 格式为 `agentName/name/baseUrl`（前端 combobox 消歧用）。
      // 同名 provider（如 z.ai 国内/国际镜像）靠 baseUrl 区分。
      const parts = input.providerName.split("/");
      const baseUrlPart = parts.length >= 3 ? parts.slice(2).join("/") : undefined;
      const ap = this.agentProviders.find(
        (p) =>
          `${p.agentName}/${p.name}` === parts.slice(0, 2).join("/") &&
          (!baseUrlPart || p.baseUrl === baseUrlPart),
      );
      baseUrl = ap?.baseUrl ?? baseUrl;
      apiKey = ap?.apiKey ?? apiKey;
      // 未显式指定 standard 时，从 agent provider 的 kind + agentId 推断。
      if (!standard && ap) standard = inferStandard(ap.kind, ap.agentId);
      // providerName 归一化为友好格式 `agentName/name`（去掉 baseUrl 消歧后缀）。
      if (ap) input.providerName = `${ap.agentName}/${ap.name}`;
      // 保留来源 agent 标识（前端展示 logo 用）。
      if (ap) input.agentId = ap.agentId;
    }
    // Use a unique id with timestamp to avoid clashing with auto-discovered targets.
    const id = `manual::${input.providerName}::${input.model}::${Date.now()}`;
    const target: ProbeTarget = {
      id,
      source: "manual", // User-created → always manual (persisted).
      providerName: input.providerName,
      agentId: input.agentId, // 保留来源 agent 标识（供前端显示 logo）
      baseUrl,
      apiKey,
      model: input.model,
      standard: standard ?? DEFAULT_STANDARD,
      onSuccessSec: clampInterval(input.onSuccessSec),
      onFailSec: clampInterval(input.onFailSec),
      enabled: input.enabled,
      paused: input.paused,
      chartPeriod: input.chartPeriod,
    };
    this.states.set(id, this.freshState(target));
    this.persist();
    hub.pushWall();
    return target;
  }

  update(id: string, input: ProbeTargetInput): ProbeTarget | null {
    const state = this.states.get(id);
    if (!state) return null;
    const t = state.target;
    if (t.source === "manual") {
      t.providerName = input.providerName;
      t.baseUrl = input.baseUrl ?? "";
      t.apiKey = input.apiKey ?? "";
    }
    t.model = input.model;
    if (input.standard) t.standard = input.standard;
    t.onSuccessSec = clampInterval(input.onSuccessSec);
    t.onFailSec = clampInterval(input.onFailSec);
    t.enabled = input.enabled;
    t.paused = input.paused;
    t.chartPeriod = input.chartPeriod;
    if (t.source === "manual") this.persist();
    hub.pushWall();
    return t;
  }

  toggle(id: string): ProbeTarget | null {
    const state = this.states.get(id);
    if (!state) return null;
    state.target.enabled = !state.target.enabled;
    if (state.target.source === "manual") this.persist();
    hub.pushWall();
    return state.target;
  }

  togglePause(id: string): ProbeTarget | null {
    const state = this.states.get(id);
    if (!state) return null;
    state.target.paused = !state.target.paused;
    if (state.target.source === "manual") this.persist();
    hub.pushWall();
    return state.target;
  }

  remove(id: string): boolean {
    const state = this.states.get(id);
    if (!state) return false;
    if (state.target.source === "agent") {
      // Agent targets can't be deleted — disable in memory only.
      state.target.enabled = false;
      hub.pushWall();
      return true;
    }
    const existed = this.states.delete(id);
    if (existed) {
      deleteHistory(id);
      this.persist();
      hub.pushWall();
    }
    return existed;
  }

  recordResult(
    id: string,
    ok: boolean,
    status: number,
    latencyMs: number,
    reason: string,
  ): ProbeResult | null {
    const state = this.states.get(id);
    if (!state) return null;
    const at = Date.now();
    const sample = { t: at, ok, latencyMs };
    state.samples.push(sample);
    if (state.samples.length > MAX_SAMPLES) {
      state.samples = state.samples.slice(state.samples.length - MAX_SAMPLES);
    }
    // Persist to jsonl (fire-and-forget, errors don't break probing).
    appendSample(id, sample);
    trimHistory(id);
    state.probed = true;
    state.lastOk = ok;
    state.lastLatencyMs = latencyMs;
    state.lastAtMs = at;
    state.consecutiveFailures = ok ? 0 : state.consecutiveFailures + 1;
    state.probeCount += 1;
    return { targetId: id, ok, status, latencyMs, at, reason };
  }

  recordLastProbe(id: string, detail: ProbeDetail): void {
    const state = this.states.get(id);
    if (state) state.lastProbe = detail;
  }

  getLastProbe(id: string): ProbeDetail | null {
    return this.states.get(id)?.lastProbe ?? null;
  }

  // ── SDK 注入：一次性 + 流式 ──

  /// 一次性注入：直接记录完整的 request-response（不暂停定时器）。
  /// 返回变化前的 ok 状态（供 webhook transition 检测）。
  ingestRecord(id: string, detail: ProbeDetail): boolean | null {
    const state = this.states.get(id);
    if (!state) return null;
    const prevOk = state.probed ? state.lastOk : state.lastOk;
    this.recordResult(id, detail.ok, detail.status, detail.latencyMs, detail.reason);
    this.recordLastProbe(id, detail);
    return prevOk;
  }

  /// 流式注入开始：创建会话。
  startInjectSession(
    id: string,
    request: {
      url: string;
      method: string;
      headers: Record<string, string>;
      body: string;
      startedAt: number;
    },
  ): boolean {
    if (!this.states.has(id)) return false;
    this.injectSessions.set(id, { request, responseChunks: [], firstDataAt: null });
    return true;
  }

  /// 流式注入 chunk：累积响应文本，解析 SSE 首个 data event 时间戳。
  appendInjectChunk(id: string, chunk: string): void {
    const session = this.injectSessions.get(id);
    if (!session) return;
    session.responseChunks.push(chunk);
    // 首个 data event 检测（data: 开头且非 [DONE]）
    if (session.firstDataAt === null) {
      for (const line of chunk.split("\n")) {
        const trimmed = line.trim();
        if (trimmed.startsWith("data:") && !trimmed.includes("[DONE]")) {
          session.firstDataAt = Date.now();
          break;
        }
        // error event 也算"首个响应"
        if (trimmed.startsWith("event: error") || trimmed.startsWith("error:")) {
          session.firstDataAt = Date.now();
          break;
        }
      }
    }
  }

  /// 流式注入结束：构造完整 ProbeDetail 并记录。返回 { prevOk, detail } 或 null。
  finishInjectSession(
    id: string,
    response: { status: number; ok: boolean; reason: string },
  ): { prevOk: boolean; detail: ProbeDetail } | null {
    const session = this.injectSessions.get(id);
    if (!session) return null;
    this.injectSessions.delete(id);

    const state = this.states.get(id);
    if (!state) return null;
    const prevOk = state.probed ? state.lastOk : state.lastOk;

    const endAt = Date.now();
    const responseBody = session.responseChunks.join("");
    // latency = 首个 data event 时间 - request 开始时间；无 data event 则用 end 时间。
    const pongAt = session.firstDataAt ?? endAt;
    const latencyMs = Math.max(0, pongAt - session.request.startedAt);

    // 脱敏请求头（复用 engine 的逻辑：authorization mask）
    const requestHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(session.request.headers)) {
      if (k.toLowerCase() === "authorization" || k.toLowerCase() === "x-api-key") {
        requestHeaders[k] = v.length > 12 ? `${v.slice(0, 8)}…****` : "****";
      } else {
        requestHeaders[k] = v;
      }
    }

    const detail: ProbeDetail = {
      at: endAt, // response-end 时间（前端"最新请求"基于此）
      url: session.request.url,
      method: session.request.method,
      requestHeaders,
      requestBody: session.request.body,
      status: response.status,
      responseBody,
      ok: response.ok,
      latencyMs,
      reason: response.reason,
    };

    this.recordResult(id, response.ok, response.status, latencyMs, response.reason);
    this.recordLastProbe(id, detail);
    return { prevOk, detail };
  }

  /// 注入会话是否存在。
  hasInjectSession(id: string): boolean {
    return this.injectSessions.has(id);
  }

  nextIntervalMs(id: string): number {
    const state = this.states.get(id);
    if (!state) return 60_000;
    const recent = state.samples.slice(-3);
    const allOk = recent.length === 3 && recent.every((s) => s.ok);
    return (allOk ? state.target.onSuccessSec : state.target.onFailSec) * 1000;
  }

  listStatus(): TargetStatus[] {
    return [...this.states.values()].map((s) => ({
      target: s.target,
      probed: s.probed,
      lastOk: s.lastOk,
      lastLatencyMs: s.lastLatencyMs,
      lastAtMs: s.lastAtMs,
      consecutiveFailures: s.consecutiveFailures,
      probeCount: s.probeCount,
    }));
  }

  // ── 定制投影计算 ──

  /// wall 投影：Web/TUI 主视图 + 配置页面消费。
  /// 全量快照（targets + histories + agentProviders + prefs），后端在变更时推送。
  computeWallProjection() {
    const statuses = this.listStatus();
    const histories: Record<string, Sample[]> = {};
    const configChanges: Record<string, ConfigChange[]> = {};
    for (const [id, s] of this.states) {
      histories[id] = s.samples;
      configChanges[id] = s.configChanges;
    }
    return {
      targets: statuses,
      histories,
      configChanges,
      agentProviders: this.agentProviders,
      prefs: this.prefs,
    };
  }

  /// tray 投影：daemon tray 消费。精简为 {id,ok} + transition + notifyEnabled。
  /// transition 由调用方（hub）维护上一帧状态做 diff 检测。
  computeTrayTargets(): { id: string; ok: boolean }[] {
    return [...this.states.values()]
      .filter((s) => s.target.enabled)
      .map((s) => ({ id: s.target.id, ok: s.probed && s.lastOk }));
  }

  /// Persist ONLY manual targets + prefs to config.toml.
  /// Agent targets are runtime-only — never written to disk.
  private persist(): void {
    saveConfig(
      this.list().filter((t) => t.source === "manual"),
      this.prefs,
    );
  }
}

/// Mask an API key for safe storage in configChange records.
function maskKey(key: string): string {
  if (!key || key.length <= 8) return "****";
  return `${key.slice(0, 4)}…${"*".repeat(4)}`;
}

export const store = new Store();

/// Periodically reload agent configs and sync credentials (every 60s).
setInterval(() => {
  store.reload();
}, 60_000);
