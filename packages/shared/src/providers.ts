// 厂商端点参考注册表（2026-08-08，基于各家官方文档核实）。
//
// 本文件是"参考数据"而非"执行逻辑"——记录头部模型厂商的 API 端点实情，
// 供 agent adapter 扩展、用户手动配置 target、以及 inferStandard 决策时参考。
// 所有信息均附官方文档链接，便于后续核对更新。
//
// 核心结论：几乎所有主流厂商都提供 OpenAI Chat Completions 兼容端点 +
// Bearer 鉴权，差异仅在 base URL 路径前缀。少数厂商额外提供 Anthropic
// 兼容端点（智谱/DeepSeek/xAI/Fireworks）或原生自有协议（百度/腾讯/火山，
// 但都有 OpenAI 兼容替代路径）。

import type { Standard } from "./standards.ts";

/// 一个厂商的 API 端点描述。
export interface ProviderRef {
  /// 厂商标识（kebab-case）。
  readonly id: string;
  /// 厂商显示名。
  readonly name: string;
  /// 区域（国内/国际/全球）。
  readonly region: "cn" | "global";
  /// 该端点对应的协议标准。
  readonly standard: Standard;
  /// 完整 base URL（探测时拼接 /chat/completions 或 /messages 等）。
  readonly baseUrl: string;
  /// 官方 API 文档链接。
  readonly docs: string;
  /// 备注（鉴权差异、路径前缀特殊性等）。
  readonly note?: string;
}

/// 头部模型厂商端点参考表。
/// Ref 汇总见各条目 docs 字段。
export const PROVIDER_REFS: readonly ProviderRef[] = [
  // ── OpenAI（基准）──
  {
    id: "openai",
    name: "OpenAI",
    region: "global",
    standard: "openai-chat",
    baseUrl: "https://api.openai.com/v1",
    docs: "https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create/",
  },
  {
    id: "openai-responses",
    name: "OpenAI Responses",
    region: "global",
    standard: "openai-responses",
    baseUrl: "https://api.openai.com/v1",
    docs: "https://developers.openai.com/api/reference/resources/responses/methods/create/",
  },

  // ── Anthropic ──
  {
    id: "anthropic",
    name: "Anthropic",
    region: "global",
    standard: "anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    docs: "https://docs.claude.com/en/api/messages",
  },

  // ── Google Gemini ──
  {
    id: "google-gemini",
    name: "Google Gemini",
    region: "global",
    standard: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    docs: "https://ai.google.dev/api/generate-content",
    note: "鉴权用 x-goog-api-key header；模型名嵌入 URL path /models/{model}:generateContent",
  },

  // ── 智谱AI / z.ai（三套端点：OpenAI 兼容 + Anthropic 兼容）──
  {
    id: "zhipu-openai-cn",
    name: "智谱AI (OpenAI 兼容)",
    region: "cn",
    standard: "openai-chat",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    docs: "https://open.bigmodel.cn/dev/api",
    note: "路径前缀非标准 /v1，而是 /api/paas/v4",
  },
  {
    id: "zhipu-anthropic-cn",
    name: "智谱AI (Anthropic 兼容)",
    region: "cn",
    standard: "anthropic",
    baseUrl: "https://open.bigmodel.cn/api/anthropic",
    docs: "https://docs.bigmodel.cn/cn/guide/develop/claude/introduction",
    note: "Anthropic 兼容端点；鉴权可用 Authorization: Bearer（非 x-api-key）",
  },
  {
    id: "zai-openai",
    name: "z.ai (OpenAI 兼容)",
    region: "global",
    standard: "openai-chat",
    baseUrl: "https://api.z.ai/api/paas/v4",
    docs: "https://docs.z.ai/api-reference/introduction",
    note: "智谱国际版；路径前缀 /api/paas/v4",
  },
  {
    id: "zai-anthropic",
    name: "z.ai (Anthropic 兼容)",
    region: "global",
    standard: "anthropic",
    baseUrl: "https://api.z.ai/api/anthropic",
    docs: "https://docs.z.ai/scenario-example/develop-tools/claude",
  },

  // ── DeepSeek ──
  {
    id: "deepseek",
    name: "DeepSeek",
    region: "global",
    standard: "openai-chat",
    baseUrl: "https://api.deepseek.com",
    docs: "https://api-docs.deepseek.com/",
    note: "原生 OpenAI 兼容，base URL 无 /v1 后缀（也可加 /v1）；另有 /anthropic 端点",
  },

  // ── 阿里通义千问（DashScope / 百炼）──
  {
    id: "qwen-cn",
    name: "阿里通义千问",
    region: "cn",
    standard: "openai-chat",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    docs: "https://help.aliyun.com/zh/model-studio/compatibility-of-openai-with-dashscope",
    note: "兼容模式端点，路径前缀 /compatible-mode/v1",
  },
  {
    id: "qwen-intl",
    name: "Qwen (International)",
    region: "global",
    standard: "openai-chat",
    baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
    docs: "https://www.alibabacloud.com/help/en/model-studio/compatibility-of-openai-with-dashscope",
  },

  // ── 月之暗面（Moonshot / Kimi）──
  {
    id: "moonshot-cn",
    name: "Moonshot (Kimi)",
    region: "cn",
    standard: "openai-chat",
    baseUrl: "https://api.moonshot.cn/v1",
    docs: "https://platform.kimi.com/docs/api/overview",
    note: "国内国际 Key 不互通",
  },
  {
    id: "moonshot-intl",
    name: "Moonshot (International)",
    region: "global",
    standard: "openai-chat",
    baseUrl: "https://api.moonshot.ai/v1",
    docs: "https://platform.kimi.ai/docs/api/overview",
  },

  // ── 字节豆包（火山方舟）──
  {
    id: "doubao",
    name: "字节豆包 (火山方舟)",
    region: "cn",
    standard: "openai-chat",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    docs: "https://www.volcengine.com/docs/82379/1330626",
    note: "model 参数支持 Model ID 或 Endpoint ID",
  },

  // ── 百度文心（千帆 V2）──
  {
    id: "ernie",
    name: "百度文心 (千帆 V2)",
    region: "cn",
    standard: "openai-chat",
    baseUrl: "https://qianfan.baidubce.com/v2",
    docs: "https://ai.baidu.com/ai-doc/WENXINWORKSHOP/2m3fihw8s",
    note: "V2 用 Bearer API Key，V1 access_token 已废弃",
  },

  // ── 腾讯混元 ──
  {
    id: "hunyuan",
    name: "腾讯混元",
    region: "cn",
    standard: "openai-chat",
    baseUrl: "https://api.hunyuan.cloud.tencent.com/v1",
    docs: "https://cloud.tencent.com/document/product/1729/111007",
    note: "原生腾讯云 API 需 TC3 签名，此为 OpenAI 兼容端点",
  },

  // ── MiniMax ──
  {
    id: "minimax-cn",
    name: "MiniMax (国内)",
    region: "cn",
    standard: "openai-chat",
    baseUrl: "https://api.minimaxi.com/v1",
    docs: "https://platform.minimaxi.com/docs/api-reference/text-openai-api",
    note: "国内域名 minimaxi（多一个 i）",
  },
  {
    id: "minimax-intl",
    name: "MiniMax (International)",
    region: "global",
    standard: "openai-chat",
    baseUrl: "https://api.minimax.io/v1",
    docs: "https://platform.minimax.io/docs/api-reference/text-openai-api",
  },

  // ── 零一万物（01.AI / Yi）──
  {
    id: "lingyiwanwu",
    name: "零一万物 (Yi)",
    region: "cn",
    standard: "openai-chat",
    baseUrl: "https://api.lingyiwanwu.com/v1",
    docs: "https://platform.lingyiwanwu.com/docs",
  },

  // ── xAI (Grok) ──
  {
    id: "xai",
    name: "xAI (Grok)",
    region: "global",
    standard: "openai-chat",
    baseUrl: "https://api.x.ai/v1",
    docs: "https://docs.x.ai/developers/rest-api-reference",
    note: "同时支持 OpenAI 和 Anthropic 两套 SDK；支持 Responses API",
  },

  // ── Mistral AI ──
  {
    id: "mistral",
    name: "Mistral AI",
    region: "global",
    standard: "openai-chat",
    baseUrl: "https://api.mistral.ai/v1",
    docs: "https://docs.mistral.ai/api/endpoint/chat",
    note: "Codestral 有独立域名 codestral.mistral.ai，Key 不互通",
  },

  // ── Groq ──
  {
    id: "groq",
    name: "Groq",
    region: "global",
    standard: "openai-chat",
    baseUrl: "https://api.groq.com/openai/v1",
    docs: "https://console.groq.com/docs/openai",
    note: "mostly 兼容，不支持 logprobs/logit_bias/n>1；支持 Responses API",
  },

  // ── OpenRouter ──
  {
    id: "openrouter",
    name: "OpenRouter",
    region: "global",
    standard: "openai-chat",
    baseUrl: "https://openrouter.ai/api/v1",
    docs: "https://openrouter.ai/docs/api_reference/overview",
    note: "聚合网关，统一归一化各家模型到 OpenAI 格式；模型 ID 格式 vendor/model-name",
  },

  // ── Together AI ──
  {
    id: "together",
    name: "Together AI",
    region: "global",
    standard: "openai-chat",
    baseUrl: "https://api.together.ai/v1",
    docs: "https://docs.together.ai/docs/inference/openai-compatibility",
  },

  // ── Fireworks AI ──
  {
    id: "fireworks",
    name: "Fireworks AI",
    region: "global",
    standard: "openai-chat",
    baseUrl: "https://api.fireworks.ai/inference/v1",
    docs: "https://docs.fireworks.ai/tools-sdks/openai-compatibility",
    note: "同时提供 Anthropic 兼容端点 (base .../inference)",
  },

  // ── DeepInfra ──
  {
    id: "deepinfra",
    name: "DeepInfra",
    region: "global",
    standard: "openai-chat",
    baseUrl: "https://api.deepinfra.com/v1/openai",
    docs: "https://docs.deepinfra.com/quickstart",
  },
];

/// 按 id 查找厂商参考。
export function findProviderRef(id: string): ProviderRef | undefined {
  return PROVIDER_REFS.find((p) => p.id === id);
}
