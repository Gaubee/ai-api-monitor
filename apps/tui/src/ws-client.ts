/*
 * ws-client — WebSocket 投影消费者（TUI 端）。
 *
 * 连接后发 subscribe("wall")，后端推送全量投影快照（仅在变更时）。
 * 客户端直接把投影写入 TuiState，不再自己累加 probeCount / 检测 transition。
 * recoveries/failures transition 事件从投影的 targets 变化派生（供 bell 通知）。
 *
 * Intent (orthogonal): 连接 server，维护投影状态，变更时通知 dashboard。
 */

import {
  bucketizeAt,
  windowMsFor,
  type Sample,
  type TargetStatus,
  type TransitionEvent,
  type ServerMsg,
} from "@api-monitor/shared";

export type { TargetStatus };

export interface TuiState {
  statuses: TargetStatus[];
  histories: Map<string, Sample[]>;
  connected: boolean;
  /// Last status transition event (recovery or failure). Dashboard reads
  /// this to emit a terminal bell + header message.
  lastTransition: TransitionEvent | null;
  notifyEnabled: boolean;
}

const PING_MS = 30_000;
const PONG_TIMEOUT_MS = 75_000;

export function createWsClient(
  _baseUrl: string,
  wsUrl: string,
): {
  state: TuiState;
  onChange: (cb: () => void) => void;
  connect: () => void;
  setNotifyEnabled: (enabled: boolean) => void;
} {
  const state: TuiState = {
    statuses: [],
    histories: new Map(),
    connected: false,
    lastTransition: null,
    notifyEnabled: true,
  };
  let listeners: (() => void)[] = [];
  let ws: WebSocket | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let lastPong = 0;

  // transition 检测：对比上一帧 statuses 的 lastOk。
  let prevOkMap = new Map<string, boolean>();

  function emit() {
    listeners.forEach((cb) => cb());
  }

  function connect() {
    if (ws !== null) return;
    ws = new WebSocket(wsUrl);
    lastPong = Date.now();

    ws.onopen = () => {
      state.connected = true;
      // 订阅 wall 投影：立即推送全量快照，之后变更时推送。
      ws?.send(JSON.stringify({ type: "subscribe", projection: "wall" }));
      startPing();
      emit();
    };

    ws.onmessage = (ev) => {
      lastPong = Date.now();
      const data = ev.data as string;
      if (data === "ping" || data === "pong") return;
      try {
        const msg = JSON.parse(data) as ServerMsg;
        handle(msg);
      } catch {
        /* ignore malformed */
      }
    };

    ws.onclose = () => {
      state.connected = false;
      cleanup();
      emit();
      setTimeout(() => connect(), 2000);
    };

    ws.onerror = () => {
      ws?.close();
    };
  }

  /// 上行 set-prefs：切换通知开关（后端广播给所有端）。
  function setNotifyEnabled(enabled: boolean) {
    if (ws?.readyState === 1) {
      ws.send(JSON.stringify({ type: "set-prefs", prefs: { notifyEnabled: enabled } }));
    }
  }

  function handle(msg: ServerMsg) {
    if (msg.type !== "state" || msg.projection !== "wall") return;
    const { targets, histories: h, prefs: p } = msg;

    // transition 检测：对比上一帧的 lastOk。
    const currOkMap = new Map(targets.map((t) => [t.target.id, t.probed && t.lastOk]));
    for (const [id, ok] of currOkMap) {
      const prev = prevOkMap.get(id);
      if (prev !== undefined && prev !== ok) {
        const t = targets.find((s) => s.target.id === id);
        if (t) {
          state.lastTransition = {
            type: ok ? "recovery" : "failure",
            targetId: id,
            providerName: t.target.providerName,
            model: t.target.model,
            at: t.lastAtMs || Date.now(),
          };
        }
      }
    }
    prevOkMap = currOkMap;

    // 投影直接写入 state（权威值）。
    state.statuses = targets;
    state.histories = new Map(Object.entries(h));
    state.notifyEnabled = p.notifyEnabled;
    emit();
  }

  function startPing() {
    stopPing();
    lastPong = Date.now();
    pingTimer = setInterval(() => {
      if (Date.now() - lastPong > PONG_TIMEOUT_MS) {
        ws?.close();
        return;
      }
      if (ws?.readyState === 1) ws.send("ping");
    }, PING_MS);
  }

  function stopPing() {
    if (pingTimer !== null) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
  }

  function cleanup() {
    stopPing();
    ws = null;
  }

  return {
    state,
    onChange: (cb: () => void) => {
      listeners.push(cb);
    },
    connect,
    setNotifyEnabled,
  };
}

/// Convenience: compute the bucketized sparkline data for a target.
export function targetSparkline(
  state: TuiState,
  targetId: string,
  period: string,
): { severity: number; label: string }[] {
  const samples = state.histories.get(targetId) ?? [];
  const winMs = windowMsFor(period as never, 0, 0);
  const now = Math.max(Date.now(), ...samples.map((s) => s.t));
  const buckets = bucketizeAt(samples, winMs, now);
  return buckets.map((b) => ({ severity: b.severity, label: b.label }));
}
