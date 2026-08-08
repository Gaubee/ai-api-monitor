/*
 * Vibe adapter — reads ~/.vibe/config.toml (Mistral official CLI).
 *
 * Ref: https://github.com/mistralai/vibe
 * Schema: [[providers]] name / base_url / api_key / model (数组表) + default_model
 * 支持 profile 切换；apiKey 明文或 $VAR。
 */

import { defineAdapter } from "./factory.ts";

export const vibeAdapter = defineAdapter({
  id: "vibe",
  name: "Vibe (Mistral)",
  format: "toml",
  configPath: (home) => `${home}/.vibe/config.toml`,
  table: (cfg) => {
    const providers = (cfg as { providers?: Record<string, unknown>[] }).providers;
    if (!Array.isArray(providers)) return null;
    return providers
      .filter((p) => typeof p === "object" && p !== null)
      .map((p, i) => [String((p as { name?: string }).name ?? i), p as Record<string, unknown>]);
  },
  baseUrl: (e) => (e as { base_url?: string }).base_url,
  apiKey: {
    from: "entry",
    pick: (e) => (e as { api_key?: string }).api_key,
    interp: "dollar",
  },
  kind: () => "openai", // Mistral 走 OpenAI 兼容
  models: (e) => {
    const m = (e as { model?: string }).model;
    return m ? [m] : [];
  },
});
