/*
 * ws-client — WebSocket client + reactive state for the TUI.
 *
 * Intent (orthogonal): connect to the server, maintain statuses + per-target
 * sample histories, and notify the dashboard on every change via onChange.
 *
 * Push model: server broadcasts probe-result over WS (no polling). Initial
 * data comes from REST: GET /api/targets + GET /api/targets/:id/history.
 */

import { bucketizeAt, windowMsFor, type Sample, type ProbeResult } from "@api-monitor/shared";

/// Mirrors the web client's TargetStatus (defined in web/api.ts, not shared).
export interface TargetStatus {
  target: {
    id: string;
    source: "codex" | "manual";
    providerName: string;
    baseUrl: string;
    apiKey: string;
    model: string;
    onSuccessSec: number;
    onFailSec: number;
    enabled: boolean;
    paused: boolean;
    chartPeriod: string;
  };
  probed: boolean;
  lastOk: boolean;
  lastLatencyMs: number;
  lastAtMs: number;
  consecutiveFailures: number;
  probeCount: number;
}

export interface TuiState {
  statuses: TargetStatus[];
  histories: Map<string, Sample[]>;
  connected: boolean;
  /// Last status transition event (recovery or failure). Dashboard reads
  /// this to emit a terminal bell + header message.
  lastTransition: {
    type: "recovery" | "failure";
    providerName: string;
    model: string;
    at: number;
  } | null;
  notifyEnabled: boolean;
}

const MAX_HISTORY = 700;
const PING_MS = 30_000;
const PONG_TIMEOUT_MS = 75_000;

export function createWsClient(
  baseUrl: string,
  wsUrl: string,
): {
  state: TuiState;
  onChange: (cb: () => void) => void;
  connect: () => void;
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

  function emit() {
    listeners.forEach((cb) => cb());
  }

  async function fetchInitial() {
    try {
      const res = await fetch(`${baseUrl}/api/targets`);
      state.statuses = (await res.json()) as TargetStatus[];
      // Fetch history for each target in parallel.
      await Promise.all(
        state.statuses.map(async (s) => {
          try {
            const hRes = await fetch(
              `${baseUrl}/api/targets/${encodeURIComponent(s.target.id)}/history`,
            );
            const samples = (await hRes.json()) as Sample[];
            state.histories.set(s.target.id, samples);
          } catch {
            state.histories.set(s.target.id, []);
          }
        }),
      );
      emit();
    } catch {
      // Server not ready yet — will retry on next connect cycle.
    }
  }

  function connect() {
    if (ws !== null) return;
    ws = new WebSocket(wsUrl);
    lastPong = Date.now();

    ws.onopen = () => {
      state.connected = true;
      startPing();
      void fetchInitial();
      emit();
    };

    ws.onmessage = (ev) => {
      lastPong = Date.now();
      const data = ev.data as string;
      // Heartbeat: plain text, not JSON.
      if (data === "ping" || data === "pong") return;
      try {
        const msg = JSON.parse(data) as
          | { type: "probe-result"; result: ProbeResult }
          | { type: "targets-changed" };
        if (msg.type === "probe-result") {
          handleProbe(msg.result);
        } else if (msg.type === "targets-changed") {
          void fetchInitial();
        }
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

  function handleProbe(r: ProbeResult) {
    // Detect status transitions BEFORE updating (need previous lastOk).
    const prev = state.statuses.find((s) => s.target.id === r.targetId);
    let transition: {
      type: "recovery" | "failure";
      providerName: string;
      model: string;
      at: number;
    } | null = null;
    if (prev && prev.probed) {
      if (r.ok && !prev.lastOk) {
        transition = {
          type: "recovery",
          providerName: prev.target.providerName,
          model: prev.target.model,
          at: r.at,
        };
      } else if (!r.ok && prev.lastOk) {
        transition = {
          type: "failure",
          providerName: prev.target.providerName,
          model: prev.target.model,
          at: r.at,
        };
      }
    }

    // Update statuses row.
    state.statuses = state.statuses.map((s) =>
      s.target.id === r.targetId
        ? {
            ...s,
            probed: true,
            lastOk: r.ok,
            lastLatencyMs: r.latencyMs,
            lastAtMs: r.at,
            consecutiveFailures: r.ok ? 0 : s.consecutiveFailures + 1,
            probeCount: s.probeCount + 1,
          }
        : s,
    );

    // Emit transition event so the dashboard can alert (terminal bell).
    if (transition) {
      state.lastTransition = transition;
    }
    // Append to history ring buffer.
    const cur = state.histories.get(r.targetId);
    if (cur) {
      if (cur.length === 0 || cur[cur.length - 1].t < r.at) {
        const next =
          cur.length >= MAX_HISTORY
            ? [...cur.slice(-(MAX_HISTORY - 1)), { t: r.at, ok: r.ok, latencyMs: r.latencyMs }]
            : [...cur, { t: r.at, ok: r.ok, latencyMs: r.latencyMs }];
        state.histories.set(r.targetId, next);
      }
    }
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
