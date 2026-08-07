// WebSocket client + reactive state.
//
// Push model: server broadcasts probe-result over a single WebSocket. The
// client does NOT poll. A 30s ping heartbeat detects silently dropped
// connections (proxy idle timeouts) and forces reconnect.
//
// All reactive state uses svelte/store writables. Svelte 5 $state in .svelte.ts
// modules does not reliably propagate to component $effect/$derived across
// module boundaries, and Map-typed stores are not reliably tracked in $effect.

import { writable, type Writable } from "svelte/store";
import type { ProbeResult, Sample } from "@api-monitor/shared";
import type { WsMessage } from "@api-monitor/shared";
import type { TargetStatus } from "$lib/api";

export const statuses: Writable<TargetStatus[]> = writable([]);
export const latest: Writable<Map<string, ProbeResult>> = writable(new Map());
export const connected: Writable<boolean> = writable(false);

/// Status transition events for notifications.
/// `recoveries` fires on down→ok; `failures` fires on ok→down.
export interface TransitionEvent {
  targetId: string;
  providerName: string;
  model: string;
  at: number;
}
export const recoveries: Writable<TransitionEvent | null> = writable(null);
export const failures: Writable<TransitionEvent | null> = writable(null);

/// Whether recovery notifications (sound + toast) are enabled. Toggled by
/// the bell button in the header. Persisted to localStorage.
export const notifyEnabled: Writable<boolean> = writable(
  typeof localStorage !== "undefined" && localStorage.getItem("api-monitor:notify") === "1",
);
notifyEnabled.subscribe((v) => {
  if (typeof localStorage !== "undefined") {
    localStorage.setItem("api-monitor:notify", v ? "1" : "0");
  }
});

/// Live sample history per target, appended in real time by the WS handler.
/// Components seed initial history via `setHistory()` then read `$histories`.
export interface HistoryEntry {
  samples: Sample[];
  loaded: boolean;
}
export const histories: Writable<Record<string, HistoryEntry>> = writable({});

export function setHistory(id: string, entry: HistoryEntry): void {
  histories.update((h) => ({ ...h, [id]: entry }));
}

let ws: WebSocket | null = null;
let pingTimer: ReturnType<typeof setInterval> | null = null;
let lastPong: number = 0;

const PING_INTERVAL_MS = 30_000;
const PONG_TIMEOUT_MS = 75_000;
const MAX_HISTORY = 700;

export function connect(): void {
  if (typeof window === "undefined") return;
  if (ws !== null) return;
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  ws = new WebSocket(`${proto}//${location.host}/ws`);
  lastPong = Date.now();

  ws.onopen = () => {
    connected.set(true);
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
      const msg = JSON.parse(ev.data as string) as WsMessage;
      handle(msg);
    } catch {
      /* ignore malformed */
    }
  };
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

function handle(msg: WsMessage): void {
  if (msg.type === "probe-result") {
    const r = msg.result;
    // Update latest (Map of last result per target).
    latest.update((m) => {
      const next = new Map(m);
      next.set(r.targetId, r);
      return next;
    });
    // Update statuses summary + detect status transitions for notifications.
    statuses.update((arr) => {
      // Detect transition from the *previous* state before mutating.
      const prev = arr.find((s) => s.target.id === r.targetId);
      const transition =
        prev?.probed && r.ok && !prev.lastOk
          ? {
              providerName: prev.target.providerName,
              model: prev.target.model,
              type: "recovery" as const,
            }
          : prev?.probed && !r.ok && prev.lastOk
            ? {
                providerName: prev.target.providerName,
                model: prev.target.model,
                type: "failure" as const,
              }
            : null;

      const next = arr.map((s) =>
        s.target.id !== r.targetId
          ? s
          : {
              ...s,
              probed: true,
              lastOk: r.ok,
              lastLatencyMs: r.latencyMs,
              lastAtMs: r.at,
              consecutiveFailures: r.ok ? 0 : s.consecutiveFailures + 1,
              probeCount: s.probeCount + 1,
            },
      );
      if (transition?.type === "recovery") {
        recoveries.set({
          targetId: r.targetId,
          providerName: transition.providerName,
          model: transition.model,
          at: r.at,
        });
      } else if (transition?.type === "failure") {
        failures.set({
          targetId: r.targetId,
          providerName: transition.providerName,
          model: transition.model,
          at: r.at,
        });
      }
      return next;
    });
    // Append to live history (the source of truth for charts).
    histories.update((h) => {
      const entry = h[r.targetId];
      if (!entry || !entry.loaded) return h;
      if (entry.samples.length > 0 && entry.samples[entry.samples.length - 1].t >= r.at) return h;
      const samples =
        entry.samples.length >= MAX_HISTORY
          ? [
              ...entry.samples.slice(-(MAX_HISTORY - 1)),
              { t: r.at, ok: r.ok, latencyMs: r.latencyMs },
            ]
          : [...entry.samples, { t: r.at, ok: r.ok, latencyMs: r.latencyMs }];
      return { ...h, [r.targetId]: { samples, loaded: true } };
    });
  }
}
