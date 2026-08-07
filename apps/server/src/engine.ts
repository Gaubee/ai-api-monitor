// The probe engine: one self-scheduling timer per target, using setTimeout
// recursion. After each probe, the next interval is computed adaptively:
//   last 3 all ok → onSuccessSec
//   any failure  → onFailSec
// Not scheduled when: enabled=false (disabled, hidden from wall)
//                  or paused=true (suspended, still shown on wall).

import {
  buildRequestBody,
  responsesUrl,
  authHeader,
  PROBE_HEADERS,
  PROBE_TIMEOUT_MS,
  type ProbeTarget,
  type ProbeDetail,
} from "@api-monitor/shared";
import { store } from "./store.ts";
import { hub } from "./ws.ts";

class Engine {
  private timers = new Map<string, ReturnType<typeof setTimeout>>();

  /// A target should be probed only when enabled AND not paused.
  private shouldRun(t: ProbeTarget): boolean {
    return t.enabled && !t.paused;
  }

  /// Start the self-scheduling probe loop for one target.
  start(target: ProbeTarget): void {
    this.stop(target.id);
    if (!this.shouldRun(target)) return;
    // Fire immediately, then schedule the next based on result.
    void this.probeAndSchedule(target.id);
  }

  stop(id: string): void {
    const timer = this.timers.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.timers.delete(id);
    }
  }

  /// Restart all timers from the current target list.
  syncAll(targets: readonly ProbeTarget[]): void {
    const liveIds = new Set(targets.map((t) => t.id));
    for (const id of this.timers.keys()) {
      if (!liveIds.has(id)) this.stop(id);
    }
    for (const t of targets) {
      this.start(t);
    }
  }

  /// Probe once, then schedule the next tick at the adaptive interval.
  private async probeAndSchedule(id: string): Promise<void> {
    await this.probe(id);
    // Check if target still exists, is enabled and not paused.
    const state = store.get(id);
    if (!state || !this.shouldRun(state.target)) return;
    const delay = store.nextIntervalMs(id);
    const timer = setTimeout(() => {
      void this.probeAndSchedule(id);
    }, delay);
    this.timers.set(id, timer);
  }

  /// Redact sensitive headers for safe display. Masks the bearer token value.
  private redactHeaders(headers: Record<string, string>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === "authorization") {
        out[k] = v.length > 12 ? `${v.slice(0, 8)}…${"*".repeat(4)}` : "****";
      } else {
        out[k] = v;
      }
    }
    return out;
  }

  /// Fire one probe immediately.
  async probe(id: string): Promise<void> {
    const state = store.get(id);
    if (!state) return;
    const t = state.target;
    const url = responsesUrl(t.baseUrl);
    const headers = { ...PROBE_HEADERS, ...authHeader(t.apiKey) };
    const body = buildRequestBody(t.model);
    const startedAt = Date.now();
    try {
      const res = await fetch(url, {
        method: "POST",
        headers,
        body,
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      const latencyMs = Date.now() - startedAt;
      const ok = res.ok;
      const respText = await res.text().catch(() => "");
      const reason = ok ? "" : `HTTP ${res.status}`;
      const recorded = store.recordResult(id, ok, res.status, latencyMs, reason);
      if (recorded) hub.broadcastProbe(recorded);

      const detail: ProbeDetail = {
        at: Date.now(),
        url,
        method: "POST",
        requestHeaders: this.redactHeaders(headers),
        requestBody: body,
        status: res.status,
        responseBody: respText,
        ok,
        latencyMs,
        reason,
      };
      store.recordLastProbe(id, detail);
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      const reason =
        err instanceof Error && err.name === "TimeoutError"
          ? "timed_out"
          : err instanceof Error
            ? "connect_failed"
            : "transport error";
      const recorded = store.recordResult(id, false, 0, latencyMs, reason);
      if (recorded) hub.broadcastProbe(recorded);

      const detail: ProbeDetail = {
        at: Date.now(),
        url,
        method: "POST",
        requestHeaders: this.redactHeaders(headers),
        requestBody: body,
        status: 0,
        responseBody: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
        ok: false,
        latencyMs,
        reason,
      };
      store.recordLastProbe(id, detail);
    }
  }
}

export const engine = new Engine();
