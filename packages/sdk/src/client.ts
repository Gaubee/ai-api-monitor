// MonitorClient — SDK 核心类。
//
// 管理 WebSocket 长连接到 ai-api-monitor daemon，提供：
//   1. 一次性注入（HTTP POST /api/ingest）
//   2. 流式注入（WS inject-begin/chunk/end）
//   3. 进程内事件订阅（transition，比 webhook 更高效——直接 WS 通讯无 fetch）
//   4. webhook 配置（通过 WS set-prefs）

import type {
  ProbeDetail,
  InjectRequest,
  InjectEndOptions,
  TransitionEvent,
  WebhookConfig,
  EventListener,
} from "./types.ts";

export interface MonitorClientOptions {
  /// daemon server URL（如 http://localhost:3001）。
  serverUrl: string;
  /// 自动重连间隔（ms），默认 2000。
  reconnectInterval?: number;
}

interface TargetStatus {
  target: { id: string; providerName: string; model: string };
  probed: boolean;
  lastOk: boolean;
  lastLatencyMs: number;
  lastAtMs: number;
}

export class MonitorClient {
  private ws: WebSocket | null = null;
  private opts: Required<MonitorClientOptions>;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private prevOkMap = new Map<string, boolean>();
  private listeners = new Map<string, Set<EventListener<unknown>>>();

  constructor(opts: MonitorClientOptions) {
    this.opts = {
      serverUrl: opts.serverUrl,
      reconnectInterval: opts.reconnectInterval ?? 2000,
    };
  }

  // ── 连接管理 ──

  /// 连接到 daemon 并订阅 wall 投影（用于 transition 检测）。
  connect(): void {
    if (this.ws) return;
    const wsUrl = this.opts.serverUrl.replace("http", "ws") + "/ws";
    this.ws = new WebSocket(wsUrl);
    this.ws.onopen = () => {
      this.ws?.send(JSON.stringify({ type: "subscribe", projection: "wall" }));
      this.emit("connect", undefined);
    };
    this.ws.onclose = () => {
      this.ws = null;
      this.emit("disconnect", undefined);
      this.scheduleReconnect();
    };
    this.ws.onerror = () => this.ws?.close();
    this.ws.onmessage = (ev) => {
      if (ev.data === "pong" || ev.data === "ping") return;
      try {
        const msg = JSON.parse(ev.data as string);
        this.handleServerMsg(msg);
      } catch {
        /* ignore */
      }
    };
  }

  /// 断开连接。
  disconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.ws?.close();
    this.ws = null;
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, this.opts.reconnectInterval);
  }

  // ── WS 消息处理 + transition 检测 ──

  private handleServerMsg(msg: { type: string; targets?: TargetStatus[] }): void {
    if (msg.type !== "state" || !msg.targets) return;
    // 对比上一帧 lastOk，派生 transition 事件。
    for (const t of msg.targets) {
      if (!t.probed) continue;
      const currOk = t.lastOk;
      const prevOk = this.prevOkMap.get(t.target.id);
      if (prevOk !== undefined && prevOk !== currOk) {
        const event: TransitionEvent = {
          targetId: t.target.id,
          event: currOk ? "recovery" : "failure",
          ok: currOk,
          latencyMs: t.lastLatencyMs,
          at: t.lastAtMs || Date.now(),
        };
        this.emit("transition", event);
      }
      this.prevOkMap.set(t.target.id, currOk);
    }
  }

  // ── 事件订阅 ──

  on(event: "transition", listener: (data: TransitionEvent) => void): void;
  on(event: "connect" | "disconnect", listener: () => void): void;
  on(event: string, listener: ((data: unknown) => void) | (() => void)): void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener as EventListener<unknown>);
  }

  off(event: string, listener: EventListener<unknown>): void {
    this.listeners.get(event)?.delete(listener);
  }

  private emit(event: string, data: unknown): void {
    this.listeners.get(event)?.forEach((fn) => fn(data));
  }

  // ── 注入 API ──

  /// 一次性注入：POST 完整 request-response（HTTP，不暂停定时器）。
  async inject(targetId: string, detail: ProbeDetail): Promise<void> {
    const url = `${this.opts.serverUrl}/api/ingest`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetId, detail }),
    });
    if (!res.ok) throw new Error(`inject failed: HTTP ${res.status}`);
  }

  /// 流式注入：返回 session 对象，调用者通过 begin → onChunk → end 驱动。
  /// begin 时暂停内部定时器，end 时恢复。
  injectStream(targetId: string, request: InjectRequest): InjectSession {
    this.ensureConnected();
    // 发送 inject-begin
    this.send({
      type: "inject-begin",
      targetId,
      request: {
        url: request.url,
        method: request.method ?? "POST",
        headers: request.headers ?? {},
        body: request.body ?? "",
        startedAt: request.startedAt,
      },
    });
    return new InjectSession(this, targetId);
  }

  // ── webhook 配置（通过 WS set-prefs）──

  async setWebhook(config: WebhookConfig): Promise<void> {
    this.ensureConnected();
    this.send({ type: "set-prefs", prefs: { webhook: config } });
  }

  // ── 内部工具 ──

  private ensureConnected(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error("WebSocket not connected. Call connect() first.");
    }
  }

  private send(msg: unknown): void {
    this.ws?.send(JSON.stringify(msg));
  }
}

/// 流式注入会话。
/// 调用 onChunk 喂入 SSE 文本片段，end 提交完整记录。
export class InjectSession {
  private client: MonitorClient;
  private targetId: string;
  private ended = false;

  constructor(client: MonitorClient, targetId: string) {
    this.client = client;
    this.targetId = targetId;
  }

  /// 喂入 SSE 响应片段。server 会解析首个 data event 时间戳作为 pong。
  onChunk(chunk: string): void {
    if (this.ended) return;
    this.client["send"]({ type: "inject-chunk", targetId: this.targetId, chunk });
  }

  /// 结束注入，提交完整记录并恢复定时器。
  end(options: InjectEndOptions): void {
    if (this.ended) return;
    this.ended = true;
    this.client["send"]({
      type: "inject-end",
      targetId: this.targetId,
      status: options.status ?? 0,
      ok: options.ok,
      reason: options.reason ?? "",
    });
  }
}
