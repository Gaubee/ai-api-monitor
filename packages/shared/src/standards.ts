// 协议标准注册表（2026-08-08 重构）。
//
// 历史问题：探测请求曾硬编码为 OpenAI Responses 格式（probe.ts 的
// buildRequestBody/responsesUrl），即便 agent adapter 已采集 kind 字段
// （anthropic / google-generative-ai 等）也一律走 Responses 端点，导致
// 非 OpenAI 兼容端点探测失真。
//
// 本文件是探测协议的单一真相源：每个 Standard 封装自己的 URL 构造、
// 最小成本探测请求体、鉴权头、响应成功判定。engine.ts 按 ProbeTarget.standard
// 分支选取。各厂商的 base URL / 端点实情见 providers.ts（厂商端点参考表）。
//
// 成功判定（2026-08-08 追加）：不可只看 HTTP 2xx。很多代理网关（如 z.ai）
// 会把上游错误包装成 HTTP 200 + body {success:false,code:500,msg:"404..."}。
// 因此 interpretResponse 采用"正向证明"策略：响应体必须包含该协议的明确
// 成功标志，否则判失败，并尽量从 body 提取可读 reason。

/// 支持的协议标准枚举。
export type Standard = "openai-responses" | "openai-chat" | "anthropic" | "gemini";

export const STANDARD_VALUES: readonly Standard[] = [
  "openai-responses",
  "openai-chat",
  "anthropic",
  "gemini",
] as const;

/// interpretResponse 的输入：HTTP 状态码 + 响应体文本。
export interface ResponseInput {
  readonly status: number;
  readonly body: string;
}

/// interpretResponse 的输出：是否成功 + 失败时的可读原因。
export interface ResponseVerdict {
  readonly ok: boolean;
  /// 失败时的短原因（成功为空字符串）。
  readonly reason: string;
}

/// 一个协议标准的探测契约：URL、请求体、鉴权头、响应判定。
export interface ProbeStandard {
  readonly id: Standard;
  /// UI 展示名。
  readonly label: string;
  /// 由 baseUrl 构造探测请求的完整 URL。
  requestUrl(baseUrl: string): string;
  /// 构造最小成本探测请求体（JSON 字符串）。
  buildRequest(model: string): string;
  /// 构造鉴权头（不含 content-type 等公共头）。
  authHeaders(apiKey: string): Record<string, string>;
  /// 判定探测响应是否真正成功。采用正向证明：body 必须含协议成功标志。
  interpretResponse(res: ResponseInput): ResponseVerdict;
}

/// 规范化 baseUrl：去尾部斜杠，保证拼接一致。
function trimBase(baseUrl: string): string {
  return baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
}

/// 确保 baseUrl 带版本前缀（如 /v1）。
/// 各厂商 baseUrl 约定不一致：OpenAI/Gemini 通常含 /v1 或 /v1beta；
/// Anthropic 官方含 /v1，但第三方网关（z.ai/智谱）常不含（如 /api/anthropic）。
/// 这里在缺省时补全指定前缀，避免拼出 /messages 而非 /v1/messages。
function ensureVersion(baseUrl: string, prefix: string): string {
  const trimmed = trimBase(baseUrl);
  // 已以 /v1 /v1beta /v2 等版本段结尾则不补。
  if (/\/v\d+(?:[a-z]*)?$/.test(trimmed)) return trimmed;
  return `${trimmed}${prefix}`;
}

/// Bearer 鉴权头（OpenAI 系列通用）。空 key 返回空对象。
function bearerHeaders(apiKey: string): Record<string, string> {
  return apiKey.length > 0 ? { authorization: `Bearer ${apiKey}` } : {};
}

/// Anthropic 双鉴权头：x-api-key（官方端点）+ Authorization: Bearer（z.ai/智谱等网关）。
/// 双发实现最大兼容——官方端点认 x-api-key 忽略 Bearer，网关反之。
/// anthropic-version 固定 2023-06-01（官方当前推荐值，z.ai 上可选）。
function anthropicHeaders(apiKey: string): Record<string, string> {
  const headers: Record<string, string> = { "anthropic-version": "2023-06-01" };
  if (apiKey.length > 0) {
    headers["x-api-key"] = apiKey;
    headers.authorization = `Bearer ${apiKey}`;
  }
  return headers;
}

/// Gemini 鉴权头：x-goog-api-key（官方 API 总参考声明所有请求必须带此头）。
/// 优于 ?key= query param，避免 apiKey 暴露在 URL/日志。
function geminiHeaders(apiKey: string): Record<string, string> {
  return apiKey.length > 0 ? { "x-goog-api-key": apiKey } : {};
}

/// 安全解析 JSON body；非法 JSON 返回 null。
function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

/// 判断值是否为普通对象（非 null/数组）。
function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/// 从任意错误响应体尽量提取可读原因。覆盖各家协议与常见网关包装格式。
/// 不抛异常，提取失败回退到 HTTP 状态码描述。
function extractReason(status: number, body: string): string {
  const parsed = parseJson(body);
  if (isObject(parsed)) {
    // 常见网关包装：{ success:false, msg } / { code, message } / { code, msg }
    if ("msg" in parsed && typeof parsed.msg === "string") return parsed.msg;
    if ("message" in parsed && typeof parsed.message === "string") return parsed.message;
    // OpenAI / Anthropic 嵌套：{ error: { message } }
    const err = parsed.error;
    if (isObject(err)) {
      if ("message" in err && typeof err.message === "string") return err.message;
      if ("type" in err && typeof err.type === "string") return err.type;
    }
    // Gemini 嵌套：{ error: { message, status } }
    if (typeof parsed.error === "string") return parsed.error;
  }
  return `HTTP ${status}`;
}

/// OpenAI Responses 成功判定：body 必须含 output 数组（Responses 的完成标志）。
/// 代理网关常见的 {success:false}/{code:>=400} 不含 output → 判失败。
export function openaiResponsesVerdict(res: ResponseInput): ResponseVerdict {
  if (!HTTP_OK.has(res.status)) return { ok: false, reason: extractReason(res.status, res.body) };
  const parsed = parseJson(res.body);
  if (!isObject(parsed)) return { ok: false, reason: "no JSON body" };
  if (Array.isArray(parsed.output)) return { ok: true, reason: "" };
  return { ok: false, reason: extractReason(res.status, res.body) };
}

/// OpenAI Chat Completions 成功判定：body 必须含 choices 数组。
export function openaiChatVerdict(res: ResponseInput): ResponseVerdict {
  if (!HTTP_OK.has(res.status)) return { ok: false, reason: extractReason(res.status, res.body) };
  const parsed = parseJson(res.body);
  if (!isObject(parsed)) return { ok: false, reason: "no JSON body" };
  if (Array.isArray(parsed.choices)) return { ok: true, reason: "" };
  return { ok: false, reason: extractReason(res.status, res.body) };
}

/// Anthropic Messages 成功判定：body 必须含 type:"message"。
export function anthropicVerdict(res: ResponseInput): ResponseVerdict {
  if (!HTTP_OK.has(res.status)) return { ok: false, reason: extractReason(res.status, res.body) };
  const parsed = parseJson(res.body);
  if (!isObject(parsed)) return { ok: false, reason: "no JSON body" };
  if (parsed.type === "message") return { ok: true, reason: "" };
  return { ok: false, reason: extractReason(res.status, res.body) };
}

/// Gemini generateContent 成功判定：body 必须含 candidates 数组。
export function geminiVerdict(res: ResponseInput): ResponseVerdict {
  if (!HTTP_OK.has(res.status)) return { ok: false, reason: extractReason(res.status, res.body) };
  const parsed = parseJson(res.body);
  if (!isObject(parsed)) return { ok: false, reason: "no JSON body" };
  if (Array.isArray(parsed.candidates)) return { ok: true, reason: "" };
  return { ok: false, reason: extractReason(res.status, res.body) };
}

/// HTTP 2xx 集合（用于 interpretResponse 的状态码预判）。
const HTTP_OK = new Set([200, 201, 202, 204]);

export const STANDARDS: Record<Standard, ProbeStandard> = {
  /// OpenAI Responses API。
  /// Ref: https://developers.openai.com/api/reference/resources/responses/methods/create/
  /// 端点 POST {base}/responses，base 约定含 /v1（缺省自动补全）。
  /// 最小化：max_output_tokens:1 + reasoning.effort:minimal（仅 o-series/gpt-5 生效）。
  "openai-responses": {
    id: "openai-responses",
    label: "OpenAI Responses",
    requestUrl: (baseUrl) => `${ensureVersion(baseUrl, "/v1")}/responses`,
    buildRequest: (model) =>
      JSON.stringify({
        model,
        input: "ping",
        stream: false,
        max_output_tokens: 1,
        reasoning: { effort: "minimal" },
      }),
    authHeaders: bearerHeaders,
    interpretResponse: openaiResponsesVerdict,
  },

  /// OpenAI Chat Completions API。
  /// Ref: https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create/
  /// 端点 POST {base}/chat/completions，base 约定含 /v1（缺省自动补全）。
  /// 注意：max_tokens 已 deprecated（o-series 不兼容），改用 max_completion_tokens。
  "openai-chat": {
    id: "openai-chat",
    label: "OpenAI Chat",
    requestUrl: (baseUrl) => `${ensureVersion(baseUrl, "/v1")}/chat/completions`,
    buildRequest: (model) =>
      JSON.stringify({
        model,
        messages: [{ role: "user", content: "ping" }],
        max_completion_tokens: 1,
        stream: false,
      }),
    authHeaders: bearerHeaders,
    interpretResponse: openaiChatVerdict,
  },

  /// Anthropic Messages API。
  /// Ref: https://docs.claude.com/en/api/messages
  /// 端点 POST {base}/messages，base 约定含 /v1（如 https://api.anthropic.com/v1）。
  /// 第三方网关 baseUrl 常不含 /v1（如 z.ai 的 /api/anthropic），自动补全为 /v1/messages。
  /// 鉴权双发：x-api-key（官方）+ Authorization: Bearer（z.ai/智谱网关）。
  anthropic: {
    id: "anthropic",
    label: "Anthropic",
    requestUrl: (baseUrl) => `${ensureVersion(baseUrl, "/v1")}/messages`,
    buildRequest: (model) =>
      JSON.stringify({
        model,
        messages: [{ role: "user", content: "ping" }],
        max_tokens: 1,
        stream: false,
      }),
    authHeaders: anthropicHeaders,
    interpretResponse: anthropicVerdict,
  },

  /// Google Gemini generateContent API。
  /// Ref: https://ai.google.dev/api/generate-content
  /// Ref: https://ai.google.dev/api (x-goog-api-key 鉴权声明)
  /// 端点 POST {base}/models/{model}:generateContent（base 约定为 .../v1beta）。
  /// 鉴权：x-goog-api-key header（官方推荐，优于 ?key= query param）。
  gemini: {
    id: "gemini",
    label: "Gemini",
    requestUrl: (baseUrl) => `${ensureVersion(baseUrl, "/v1beta")}/models`,
    buildRequest: (_model) =>
      JSON.stringify({
        contents: [{ parts: [{ text: "ping" }] }],
        generationConfig: { maxOutputTokens: 1 },
      }),
    authHeaders: geminiHeaders,
    interpretResponse: geminiVerdict,
  },
};

/// Gemini 的 URL 需要把 model 嵌入 path（与其它协议不同），鉴权走 header 不再嵌 URL。
/// engine 调用此函数得到最终 URL。
export function geminiProbeUrl(baseUrl: string, model: string): string {
  return `${ensureVersion(baseUrl, "/v1beta")}/models/${encodeURIComponent(model)}:generateContent`;
}

/// UI 下拉用的标准列表（有序）。
export const STANDARD_LIST: { value: Standard; label: string }[] = STANDARD_VALUES.map((id) => ({
  value: id,
  label: STANDARDS[id].label,
}));

/// kind 字符串 → Standard 的归一化映射（大小写不敏感）。
const KIND_MAP: Record<string, Standard> = {
  // OpenAI Responses
  responses: "openai-responses",
  "openai-responses": "openai-responses",
  // OpenAI Chat
  chat: "openai-chat",
  "openai-chat": "openai-chat",
  openai: "openai-chat",
  "openai-completions": "openai-chat",
  // Anthropic
  anthropic: "anthropic",
  claude: "anthropic",
  // Gemini
  gemini: "gemini",
  google: "gemini",
  "google-generative-ai": "gemini",
  "generative-ai": "gemini",
};

/// agentId → 默认 Standard 的兜底映射（kind 缺失或无法识别时使用）。
/// 反映各 agent 的协议倾向：codex 默认 Responses；Claude/Gemini 走原生协议；
/// 通用网关型 agent（opencode/zcode/pi）多走 Chat 兼容层。
const AGENT_DEFAULT: Record<string, Standard> = {
  codex: "openai-responses",
  "claude-code": "anthropic",
  "gemini-cli": "gemini",
  opencode: "openai-chat",
  zcode: "openai-chat",
  pi: "openai-chat",
};

/// 全局兜底（无法识别的 agent / kind 均缺失）。
export const DEFAULT_STANDARD: Standard = "openai-responses";

/// 双重推断协议标准：优先 kind 字符串归一化，缺失或未识别时按 agentId 兜底。
export function inferStandard(kind?: string, agentId?: string): Standard {
  if (kind) {
    const normalized = KIND_MAP[kind.toLowerCase().trim()];
    if (normalized) return normalized;
  }
  if (agentId) {
    const fallback = AGENT_DEFAULT[agentId];
    if (fallback) return fallback;
  }
  return DEFAULT_STANDARD;
}

/// 安全取标准：未知值回退到默认。
export function resolveStandard(id: string): Standard {
  return (STANDARDS as Record<string, ProbeStandard>)[id] ? (id as Standard) : DEFAULT_STANDARD;
}
