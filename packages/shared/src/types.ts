// Core data shapes shared by server and web. Single source of truth: zod
// schemas produce the inferred TS types both ends consume.

import { z } from "zod/v4";
import { STANDARD_VALUES } from "./standards.ts";

/// A probe target = "probe provider X's model Y". One provider can have
/// multiple targets (different models). `source` distinguishes auto-discovered
/// agent targets (baseUrl/apiKey read-only, from agent configs) from manual ones.
export const ProbeTargetSchema = z.object({
  id: z.string(),
  source: z.enum(["manual", "agent"]),
  providerName: z.string(),
  /// 来源 agent 标识（如 "claude-code"、"zcode"）。
  /// 用户从 agent provider 选用时保留；纯手填 target 无此字段。
  agentId: z.string().optional(),
  baseUrl: z.string(),
  apiKey: z.string(),
  model: z.string(),
  /// 探测协议标准（决定 URL/请求体/鉴权头）。agent 发现时由 kind 推断。
  standard: z.enum(STANDARD_VALUES).default("openai-responses"),
  onSuccessSec: z.number().int().min(5).max(3600).default(300),
  onFailSec: z.number().int().min(5).max(3600).default(30),
  /// Whether the target appears on the wall panel. disabled = hidden from wall.
  enabled: z.boolean().default(true),
  /// Whether probing is suspended. paused = shown on wall but not probed.
  paused: z.boolean().default(false),
  /// Per-target chart window. "inherit" = use the global default.
  chartPeriod: z.enum(["inherit", "1h", "3h", "12h", "1d", "3d", "7d"]).default("inherit"),
});
export type ProbeTarget = z.infer<typeof ProbeTargetSchema>;

/// Input for creating/updating a target. baseUrl/apiKey only for manual.
export const ProbeTargetInputSchema = z.object({
  source: z.enum(["manual", "agent"]).default("manual"),
  providerName: z.string(),
  /// 来源 agent 标识（前端 form 提交时携带，create 保留到 target）。
  agentId: z.string().optional(),
  baseUrl: z.string().optional(),
  apiKey: z.string().optional(),
  model: z.string(),
  /// 协议标准（可选，缺失时后端按 kind/agentId 推断）。
  standard: z.enum(STANDARD_VALUES).optional(),
  onSuccessSec: z.number().int().min(5).max(3600).default(300),
  onFailSec: z.number().int().min(5).max(3600).default(30),
  enabled: z.boolean().default(true),
  paused: z.boolean().default(false),
  chartPeriod: z.enum(["inherit", "1h", "3h", "12h", "1d", "3d", "7d"]).default("inherit"),
});
export type ProbeTargetInput = z.infer<typeof ProbeTargetInputSchema>;

/// A codex provider entry (read from ~/.codex/config.toml, read-only).
export const CodexProviderSchema = z.object({
  name: z.string(),
  baseUrl: z.string(),
  apiKey: z.string(),
  wireApi: z.string().optional(),
});
export type CodexProvider = z.infer<typeof CodexProviderSchema>;

/// A provider discovered from an AI coding agent's config (Claude Code,
/// OpenCode, ZCode, Pi, etc.). Each agent stores providers in its own
/// format — adapters normalize them into this shape.
export const AgentProviderSchema = z.object({
  /// Agent identifier: "claude-code", "opencode", "zcode", "pi", etc.
  agentId: z.string(),
  /// Human-readable agent name for the UI.
  agentName: z.string(),
  /// Provider name within the agent's config.
  name: z.string(),
  baseUrl: z.string(),
  apiKey: z.string(),
  /// API protocol kind, if known (e.g. "anthropic", "openai", "openai-responses").
  kind: z.string().optional(),
  /// Model IDs available under this provider.
  models: z.array(z.string()).default([]),
});
export type AgentProvider = z.infer<typeof AgentProviderSchema>;

/// One probe outcome at a timestamp. `latencyMs < 0` = not measured.
export const SampleSchema = z.object({
  t: z.number(),
  ok: z.boolean(),
  latencyMs: z.number(),
});
export type Sample = z.infer<typeof SampleSchema>;

/// A credential configuration change event (baseUrl/apiKey synced from agent config).
/// `from`/`to` are masked for apiKey. Recorded in chart as a blue marker.
export const ConfigChangeSchema = z.object({
  t: z.number(),
  field: z.string(), // "baseUrl" | "apiKey"
  from: z.string(),
  to: z.string(),
});
export type ConfigChange = z.infer<typeof ConfigChangeSchema>;

/// A flat display row for ONE status bar.
export const BucketSchema = z.object({
  severity: z.number().int().min(0).max(5),
  avgMs: z.number(),
  okCount: z.number().int(),
  failCount: z.number().int(),
  total: z.number().int(),
  label: z.string(),
  /// Config change events falling within this bucket's time range.
  configChanges: z.array(ConfigChangeSchema).default([]),
});
export type Bucket = z.infer<typeof BucketSchema>;

/// A live probe result pushed over WebSocket.
export const ProbeResultSchema = z.object({
  targetId: z.string(),
  ok: z.boolean(),
  status: z.number().int(),
  latencyMs: z.number(),
  at: z.number(),
  reason: z.string(),
});
export type ProbeResult = z.infer<typeof ProbeResultSchema>;

/// Full detail of the most recent probe for a target — for debugging in the UI.
/// `redacted` headers strip secrets (authorization). `error` set when the fetch
/// threw (timeout / connect failure), in which case status=0 and responseBody="".
export const ProbeDetailSchema = z.object({
  at: z.number().int(),
  url: z.string(),
  method: z.string(),
  /// Request headers with secrets redacted (api key masked).
  requestHeaders: z.record(z.string(), z.string()),
  /// Raw request body (JSON string).
  requestBody: z.string(),
  /// HTTP status code (0 when the request never completed).
  status: z.number().int(),
  /// Full response body as text (no truncation).
  responseBody: z.string(),
  ok: z.boolean(),
  latencyMs: z.number().int(),
  /// Empty string on success; short reason code on failure (e.g. "HTTP 503",
  /// "timed_out", "connect_failed").
  reason: z.string(),
});
export type ProbeDetail = z.infer<typeof ProbeDetailSchema>;

/// The period presets shown in the window selector.
export const PeriodKeySchema = z.enum(["1h", "3h", "12h", "1d", "3d", "7d", "custom"]);
export type PeriodKey = z.infer<typeof PeriodKeySchema>;
