// SDK 类型定义。从 @api-monitor/shared 复用类型（workspace 依赖，bundle 时内联）。

export interface ProbeDetail {
  at: number;
  url: string;
  method: string;
  requestHeaders: Record<string, string>;
  requestBody: string;
  status: number;
  responseBody: string;
  ok: boolean;
  latencyMs: number;
  reason: string;
}

export interface InjectRequest {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  startedAt: number;
}

export interface InjectEndOptions {
  status?: number;
  ok: boolean;
  reason?: string;
}

export interface TransitionEvent {
  targetId: string;
  event: "failure" | "recovery";
  ok: boolean;
  latencyMs: number;
  at: number;
}

export interface WebhookConfig {
  enabled: boolean;
  url: string;
  onFailure: boolean;
  onRecovery: boolean;
}

export type EventType = "transition" | "connect" | "disconnect";
export type EventListener<T> = (data: T) => void;
