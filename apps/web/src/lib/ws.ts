// WebSocket 数据层。
//
// 框架无关的核心：管理 WS 连接、wall 投影订阅、transition 检测。
// React 适配：useSyncExternalStore 暴露响应式状态。
//
// 30s ping 心跳检测静默断连，断开后 2s 重连 + 自动重订阅。

import { useSyncExternalStore } from "react";
import type {
  Sample,
  ConfigChange,
  AgentProvider,
  AppPrefs,
  TargetStatus,
  TransitionEvent,
  ServerMsg,
} from "@api-monitor/shared";

// ── 响应式状态（外部 store 模式，配合 useSyncExternalStore）──

interface WallState {
  statuses: TargetStatus[];
  histories: Record<string, Sample[]>;
  configChanges: Record<string, ConfigChange[]>;
  agentProviders: AgentProvider[];
  prefs: AppPrefs;
  connected: boolean;
  latest: Record<string, { ok: boolean; latencyMs: number; reason: string; at: number }>;
  recovery: TransitionEvent | null;
  failure: TransitionEvent | null;
}

const initialState: WallState = {
  statuses: [],
  histories: {},
  configChanges: {},
  agentProviders: [],
  prefs: {
    notifyEnabled: true,
    webhook: { enabled: false, url: "", onFailure: true, onRecovery: false },
  },
  connected: false,
  latest: {},
  recovery: null,
  failure: null,
};

let state: WallState = initialState;
const listeners = new Set<() => void>();

function setState(patch: Partial<WallState>): void {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): WallState {
  return state;
}

/// React hook：获取 wall 投影状态。
export function useWall(): WallState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/// React hook：获取某个 target 的最近一次 probe 结果。
export function useLatest(targetId: string) {
  const wall = useWall();
  return wall.latest[targetId] ?? null;
}

// ── WS 连接管理 ──

let ws: WebSocket | null = null;
let pingTimer: ReturnType<typeof setInterval> | null = null;
let lastPong = 0;
let prevOkMap = new Map<string, boolean>();

const PING_INTERVAL_MS = 30_000;
const PONG_TIMEOUT_MS = 75_000;

export function connect(): void {
  if (typeof window === "undefined") return;
  if (ws !== null) return;
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  ws = new WebSocket(`${proto}//${location.host}/ws`);
  lastPong = Date.now();

  ws.onopen = () => {
    setState({ connected: true });
    ws?.send(JSON.stringify({ type: "subscribe", projection: "wall" }));
    startPing();
  };

  ws.onclose = () => {
    setState({ connected: false });
    cleanup();
    setTimeout(() => connect(), 2000);
  };

  ws.onerror = () => ws?.close();

  ws.onmessage = (ev) => {
    lastPong = Date.now();
    if (ev.data === "pong" || ev.data === "ping") return;
    try {
      const msg = JSON.parse(ev.data as string) as ServerMsg;
      handleMessage(msg);
    } catch {
      /* ignore malformed */
    }
  };
}

/// 更新全局偏好（上行 set-prefs）。
export function setNotifyEnabled(enabled: boolean): void {
  if (ws?.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "set-prefs", prefs: { notifyEnabled: enabled } }));
  }
}

export function setWebhook(prefs: Partial<AppPrefs["webhook"]>): void {
  if (ws?.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "set-prefs", prefs: { webhook: prefs } }));
  }
}

function handleMessage(msg: ServerMsg): void {
  if (msg.type !== "state" || msg.projection !== "wall") return;
  // configChanges 可能缺失（旧后端不发送此字段），用 ?? 兜底。
  const { targets, histories: h, agentProviders: ap, prefs: p } = msg;
  const cc = msg.configChanges ?? {};

  // transition 检测：对比上一帧 lastOk
  let recovery: TransitionEvent | null = null;
  let failure: TransitionEvent | null = null;
  const currOkMap = new Map(targets.map((t) => [t.target.id, t.probed && t.lastOk]));
  for (const [id, ok] of currOkMap) {
    const prev = prevOkMap.get(id);
    if (prev !== undefined && prev !== ok) {
      const t = targets.find((s) => s.target.id === id);
      if (t) {
        const ev: TransitionEvent = {
          type: ok ? "recovery" : "failure",
          targetId: id,
          providerName: t.target.providerName,
          model: t.target.model,
          at: t.lastAtMs || Date.now(),
        };
        if (ok) recovery = ev;
        else failure = ev;
      }
    }
  }
  prevOkMap = currOkMap;

  // latest：每个 target 最近一次 probe
  const nextLatest: Record<string, { ok: boolean; latencyMs: number; reason: string; at: number }> =
    {};
  for (const t of targets) {
    if (t.probed && t.lastAtMs > 0) {
      nextLatest[t.target.id] = {
        ok: t.lastOk,
        latencyMs: t.lastLatencyMs,
        reason: "",
        at: t.lastAtMs,
      };
    }
  }

  setState({
    statuses: targets,
    histories: h,
    configChanges: cc,
    agentProviders: ap,
    prefs: p,
    latest: nextLatest,
    recovery,
    failure,
  });
}

function startPing(): void {
  stopPing();
  lastPong = Date.now();
  pingTimer = setInterval(() => {
    if (Date.now() - lastPong > PONG_TIMEOUT_MS) {
      ws?.close();
      return;
    }
    if (ws?.readyState === WebSocket.OPEN) ws.send("ping");
  }, PING_INTERVAL_MS);
}

function stopPing(): void {
  if (pingTimer !== null) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
}

function cleanup(): void {
  stopPing();
  ws = null;
}
