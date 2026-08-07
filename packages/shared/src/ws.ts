// The WebSocket message protocol.
//
// 投影订阅模型（2026-08-08 重构）：
//   client → server：subscribe（声明投影）+ set-prefs（更新全局偏好）+ ping（心跳）
//   server → client：state（全量投影快照，仅在投影输出变化时推送）+ pong（心跳）
//
// 后端维护权威状态树，为不同消费者定制投影。客户端订阅投影后，
// 后端只在投影输出变化时推送全量快照，消除多端状态漂移。

import { z } from "zod/v4";
import { ProbeTargetSchema, AgentProviderSchema, SampleSchema } from "./types.ts";

// ── 公共数据结构 ──

/// 全局应用偏好（后端权威，持久化到 config 顶层）。
export const AppPrefsSchema = z.object({
  /// 通知开关（声音/toast），多端实时同步。默认 true。
  notifyEnabled: z.boolean().default(true),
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

export const ClientMsgSchema = z.discriminatedUnion("type", [
  SubscribeMsgSchema,
  SetPrefsMsgSchema,
]);
export type ClientMsg = z.infer<typeof ClientMsgSchema>;
