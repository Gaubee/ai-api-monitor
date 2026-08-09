// The WebSocket message protocol.
//
// 投影订阅模型（2026-08-08 重构）：
//   client → server：subscribe（声明投影）+ set-prefs（更新全局偏好）+ ping（心跳）
//   server → client：state（全量投影快照，仅在投影输出变化时推送）+ pong（心跳）
//
// 后端维护权威状态树，为不同消费者定制投影。客户端订阅投影后，
// 后端只在投影输出变化时推送全量快照，消除多端状态漂移。

import { z } from "zod/v4";
import {
  ProbeTargetSchema,
  AgentProviderSchema,
  SampleSchema,
  ConfigChangeSchema,
} from "./types.ts";

// ── 公共数据结构 ──

/// Webhook 回调配置（探测状态 transition 时 POST 外部 URL）。
export const WebhookPrefsSchema = z.object({
  enabled: z.boolean().default(false),
  /// 回调 URL（POST targetId/event/at/ok/latencyMs JSON body）。
  url: z.string().default(""),
  /// ok→down 时触发。
  onFailure: z.boolean().default(true),
  /// down→ok 时触发。
  onRecovery: z.boolean().default(false),
});
export type WebhookPrefs = z.infer<typeof WebhookPrefsSchema>;

/// 全局应用偏好（后端权威，持久化到 config 顶层）。
export const AppPrefsSchema = z.object({
  /// 通知开关（声音/toast），多端实时同步。默认 true。
  notifyEnabled: z.boolean().default(true),
  /// Webhook 回调配置。SDK 也可通过 set-prefs 配置（比 webhook 更高效的是 SDK 进程内事件订阅）。
  webhook: WebhookPrefsSchema.default({
    enabled: false,
    url: "",
    onFailure: true,
    onRecovery: false,
  }),
});
export type AppPrefs = z.infer<typeof AppPrefsSchema>;

/// 状态转换事件（down→ok / ok→down）。
export const TransitionEventSchema = z.object({
  type: z.enum(["recovery", "failure"]),
  targetId: z.string(),
  providerName: z.string(),
  model: z.string(),
  at: z.number().int(),
});
export type TransitionEvent = z.infer<typeof TransitionEventSchema>;

/// wall 投影里每个 target 的状态摘要（同 HTTP /api/targets 的行结构）。
export const TargetStatusSchema = z.object({
  target: ProbeTargetSchema,
  probed: z.boolean(),
  lastOk: z.boolean(),
  lastLatencyMs: z.number().int(),
  lastAtMs: z.number().int(),
  consecutiveFailures: z.number().int(),
  probeCount: z.number().int(),
});
export type TargetStatus = z.infer<typeof TargetStatusSchema>;

/// tray 投影里每个 target 的精简状态。
export const TrayTargetSchema = z.object({
  id: z.string(),
  ok: z.boolean(),
});
export type TrayTarget = z.infer<typeof TrayTargetSchema>;

export const TrayProjectionSchema = z.object({
  targets: z.array(TrayTargetSchema),
  transition: TransitionEventSchema.nullable(),
  notifyEnabled: z.boolean(),
});
export type TrayProjection = z.infer<typeof TrayProjectionSchema>;

// ── server → client：投影消息 ──

/// wall 投影：Web/TUI 主视图 + 配置页面消费。
export const WallStateMsgSchema = z.object({
  type: z.literal("state"),
  projection: z.literal("wall"),
  targets: z.array(TargetStatusSchema),
  histories: z.record(z.string(), z.array(SampleSchema)),
  /// Per-target config change events（agent 凭证自动同步产生）。
  /// 可选字段（旧消费端可能不解析）。
  configChanges: z.record(z.string(), z.array(ConfigChangeSchema)).default({}),
  agentProviders: z.array(AgentProviderSchema),
  prefs: AppPrefsSchema,
});

/// tray 投影：daemon tray 消费。
export const TrayStateMsgSchema = z.object({
  type: z.literal("state"),
  projection: z.literal("tray"),
  tray: TrayProjectionSchema,
});

export const ServerMsgSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("pong") }),
  WallStateMsgSchema,
  TrayStateMsgSchema,
]);
export type ServerMsg = z.infer<typeof ServerMsgSchema>;

// ── client → server：订阅 / 偏好 / 心跳 ──

export const SubscribeMsgSchema = z.object({
  type: z.literal("subscribe"),
  projection: z.enum(["wall", "tray"]),
});

export const SetPrefsMsgSchema = z.object({
  type: z.literal("set-prefs"),
  prefs: AppPrefsSchema.partial(),
});

// ── SDK 流式注入消息（begin → chunk* → end）──

/// 注入会话的请求部分（复用于 HTTP /api/ingest 和 WS inject-begin）。
export const InjectRequestSchema = z.object({
  url: z.string(),
  method: z.string().default("POST"),
  headers: z.record(z.string(), z.string()).default({}),
  body: z.string().default(""),
  /// request 发起时间（SDK 本地 Date.now()）。
  startedAt: z.number().int(),
});
export type InjectRequest = z.infer<typeof InjectRequestSchema>;

/// inject-begin：申请注入，暂停内部定时器（引用计数 +1）。
export const InjectBeginMsgSchema = z.object({
  type: z.literal("inject-begin"),
  targetId: z.string(),
  request: InjectRequestSchema,
});

/// inject-chunk：流式响应片段（SSE text）。首个 data event 时间戳由 server 解析。
export const InjectChunkMsgSchema = z.object({
  type: z.literal("inject-chunk"),
  targetId: z.string(),
  chunk: z.string(),
});

/// inject-end：注入完成，恢复定时器（计数归零时），记录结果。
export const InjectEndMsgSchema = z.object({
  type: z.literal("inject-end"),
  targetId: z.string(),
  /// HTTP 状态码（网络层失败给 0）。
  status: z.number().int().default(0),
  /// 最终判定成功/失败。
  ok: z.boolean(),
  /// 失败原因（成功给空串）。
  reason: z.string().default(""),
});

export const ClientMsgSchema = z.discriminatedUnion("type", [
  SubscribeMsgSchema,
  SetPrefsMsgSchema,
  InjectBeginMsgSchema,
  InjectChunkMsgSchema,
  InjectEndMsgSchema,
]);
export type ClientMsg = z.infer<typeof ClientMsgSchema>;
