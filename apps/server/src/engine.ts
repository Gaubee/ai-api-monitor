// The probe engine: one self-scheduling timer per target, using setTimeout
// recursion. After each probe, the next interval is computed adaptively:
//   last 3 all ok → onSuccessSec
//   any failure  → onFailSec
// Not scheduled when: enabled=false (disabled, hidden from wall)
//                  or paused=true (suspended, still shown on wall).

import {
  STANDARDS,
  resolveStandard,
  geminiProbeUrl,
  PROBE_HEADERS,
  PROBE_TIMEOUT_MS,
  type ProbeTarget,
  type ProbeDetail,
} from "@api-monitor/shared";
import { store } from "./store.ts";
import { hub } from "./ws.ts";
import { maybeFireWebhook } from "./webhook.ts";

class Engine {
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  /// SDK 注入引用计数：begin +1（stop 定时器），end -1（归零时 start）。
  /// 支持并行注入——每个 begin 都 stop（幂等），最后一个 end 才 resume。
  private injectPauseCount = new Map<string, number>();

  /// A target should be probed only when enabled AND not paused.
  private shouldRun(t: ProbeTarget): boolean {
    return t.enabled && !t.paused;
  }

  /// Start the self-scheduling probe loop for one target.
  start(target: ProbeTarget): void {
    // 注入进行中（引用计数 > 0）时不恢复定时器，等注入结束。
    if ((this.injectPauseCount.get(target.id) ?? 0) > 0) return;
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

  /// SDK 注入开始：暂停内部定时器（引用计数 +1）。
  pauseForInject(id: string): void {
    const count = (this.injectPauseCount.get(id) ?? 0) + 1;
    this.injectPauseCount.set(id, count);
    this.stop(id);
  }

  /// SDK 注入结束：恢复内部定时器（引用计数 -1，归零时 start）。
  resumeFromInject(id: string): void {
    const count = (this.injectPauseCount.get(id) ?? 0) - 1;
    if (count <= 0) {
      this.injectPauseCount.delete(id);
      const state = store.get(id);
      if (state) this.start(state.target);
    } else {
      this.injectPauseCount.set(id, count);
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
    const prevOk = state.probed ? state.lastOk : state.lastOk; // transition 检测基准
    const t = state.target;
    const std = STANDARDS[resolveStandard(t.standard)];
    // Gemini 把 model 嵌入 URL path（/models/{model}:generateContent），与其它协议不同。
    const url =
      std.id === "gemini" ? geminiProbeUrl(t.baseUrl, t.model) : std.requestUrl(t.baseUrl);
    const headers = { ...PROBE_HEADERS, ...std.authHeaders(t.apiKey) };
    const body = std.buildRequest(t.model);
    const startedAt = Date.now();
    try {
      const res = await fetch(url, {
        method: "POST",
        headers,
        body,
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      const latencyMs = Date.now() - startedAt;
      const respText = await res.text().catch(() => "");
      // 成功必须正向证明：HTTP 2xx 不够，body 必须含协议成功标志。
      // 防止代理网关把上游错误包装成 HTTP 200（如 z.ai 的 {success:false,code:500}）。
      const { ok, reason } = std.interpretResponse({ status: res.status, body: respText });
      store.recordResult(id, ok, res.status, latencyMs, reason);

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
      hub.pushWall();
      hub.pushTray();
      void maybeFireWebhook(id, prevOk, ok, store.prefs);
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      const reason =
        err instanceof Error && err.name === "TimeoutError"
          ? "timed_out"
          : err instanceof Error
            ? "connect_failed"
            : "transport error";
      store.recordResult(id, false, 0, latencyMs, reason);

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
      hub.pushWall();
      hub.pushTray();
      void maybeFireWebhook(id, prevOk, false, store.prefs);
    }
  }
}

export const engine = new Engine();
