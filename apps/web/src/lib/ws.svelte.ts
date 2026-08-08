// WebSocket 投影消费者（2026-08-08 重构）。
//
// 连接后发 subscribe("wall")，后端推送全量投影快照（仅在变更时）。
// 客户端直接把投影写入响应式 store，不再自己累加 probeCount / 检测 transition。
// recoveries/failures 事件流从投影的 targets 变化派生（供 toast 通知）。
//
// 30s ping 心跳检测静默断连（proxy idle timeout），断开后 2s 重连 + 自动重订阅。

import { writable, type Writable } from "svelte/store";
import type {
  Sample,
  AgentProvider,
  AppPrefs,
  TargetStatus,
  TransitionEvent,
  ServerMsg,
} from "@api-monitor/shared";

// ── 响应式 store（投影写入）──
export const statuses: Writable<TargetStatus[]> = writable([]);
export const histories: Writable<Record<string, Sample[]>> = writable({});
export const agentProviders: Writable<AgentProvider[]> = writable([]);
export const prefs: Writable<AppPrefs> = writable({
  notifyEnabled: true,
  webhook: { enabled: false, url: "", onFailure: true, onRecovery: false },
});
export const connected: Writable<boolean> = writable(false);

// notifyEnabled 从投影 prefs 派生（单一真相源：后端权威）。
export const notifyEnabled: Writable<boolean> = writable(true);
prefs.subscribe((p) => notifyEnabled.set(p.notifyEnabled));

/// 转换事件流（从投影 targets 变化派生，供 toast 通知消费）。
export const recoveries: Writable<TransitionEvent | null> = writable(null);
export const failures: Writable<TransitionEvent | null> = writable(null);

/// 最近一次 probe 结果（供 probe 按钮的脉冲动画 + waitForResult）。
export const latest: Writable<
  Record<string, { ok: boolean; latencyMs: number; reason: string; at: number }>
> = writable({});

// ── transition 检测：对比上一帧 statuses 的 lastOk ──
let prevOkMap = new Map<string, boolean>();

let ws: WebSocket | null = null;
let pingTimer: ReturnType<typeof setInterval> | null = null;
let lastPong: number = 0;

const PING_INTERVAL_MS = 30_000;
const PONG_TIMEOUT_MS = 75_000;

export function connect(): void {
  if (typeof window === "undefined") return;
  if (ws !== null) return;
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  ws = new WebSocket(`${proto}//${location.host}/ws`);
  lastPong = Date.now();

  ws.onopen = () => {
    connected.set(true);
    // 订阅 wall 投影：后端立即推送全量快照，之后变更时推送。
    // 重连时自动重订阅 → 全量对账，消除断连期间的漂移。
    ws?.send(JSON.stringify({ type: "subscribe", projection: "wall" }));
    startPing();
  };
  ws.onclose = () => {
    connected.set(false);
    cleanup();
    setTimeout(() => connect(), 2000);
  };
  ws.onerror = () => {
    ws?.close();
  };
  ws.onmessage = (ev) => {
    lastPong = Date.now();
    if (ev.data === "pong" || ev.data === "ping") return;
    try {
      const msg = JSON.parse(ev.data as string) as ServerMsg;
      handle(msg);
    } catch {
      /* ignore malformed */
    }
  };
}

/// 更新全局偏好（上行 set-prefs，后端广播给所有端）。
export function setNotifyEnabled(enabled: boolean): void {
  if (ws?.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "set-prefs", prefs: { notifyEnabled: enabled } }));
  }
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

function handle(msg: ServerMsg): void {
  if (msg.type !== "state" || msg.projection !== "wall") return;

  const { targets, histories: h, agentProviders: ap, prefs: p } = msg;

  // transition 检测：对比上一帧的 lastOk，派生 recovery/failure 事件。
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
        if (ok) recoveries.set(ev);
        else failures.set(ev);
      }
    }
  }
  prevOkMap = currOkMap;

  // 投影直接写入 store（权威值，无需客户端累加）。
  statuses.set(targets);
  histories.set(h);
  agentProviders.set(ap);
  prefs.set(p);

  // latest：记录每个 target 最近一次 probe（供脉冲动画 + waitForResult）。
  const nextLatest: Record<string, { ok: boolean; latencyMs: number; reason: string; at: number }> =
    {};
  for (const t of targets) {
    if (t.probed && t.lastAtMs > 0) {
      const samples = h[t.target.id];
      const last = samples?.[samples.length - 1];
      if (last) {
        nextLatest[t.target.id] = {
          ok: t.lastOk,
          latencyMs: t.lastLatencyMs,
          reason: "",
          at: t.lastAtMs,
        };
      }
    }
  }
  latest.set(nextLatest);
}
