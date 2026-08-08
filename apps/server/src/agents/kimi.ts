/*
 * KimiCode adapter — reads ~/.kimi/config.toml (Moonshot AI official CLI).
 *
 * Ref: https://platform.kimi.com/docs/guide/kimi-code-cli
 * Ref: https://github.com/MoonshotAI/kimi-code
 * Schema:
 *   [providers.<id>] type / base_url / api_key
 *   [models.<id>]    provider=<ref> / model=<name>
 *   default_model = "..."
 * providers 表直接提取；models 通过 provider 字段反向归属。
 */

import { defineAdapter } from "./factory.ts";

export const kimiAdapter = defineAdapter({
  id: "kimi",
  name: "Kimi Code",
  format: "toml",
  configPath: (home) => `${home}/.kimi/config.toml`,
  table: (cfg) => {
    const providers = (cfg as { providers?: Record<string, unknown> })?.providers;
    if (!providers) return null;
    return Object.entries(providers) as [string, Record<string, unknown>][];
  },
  baseUrl: (e) => (e as { base_url?: string }).base_url,
  apiKey: { from: "entry", pick: (e) => (e as { api_key?: string }).api_key },
  kind: (e) => {
    // type="kimi" 走 Moonshot 原生（OpenAI 兼容）；type="openai_legacy" 走 OpenAI 兼容
    const t = (e as { type?: string }).type;
    return t === "kimi" ? "openai" : t;
  },
  models: () => [], // models 在独立表，需跨表关联，这里留空（engine 用 default model 探测）
});
