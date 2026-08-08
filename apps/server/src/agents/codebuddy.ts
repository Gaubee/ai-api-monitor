/*
 * CodeBuddy adapter — reads ~/.codebuddy/settings.json + ~/.codebuddy/models.json.
 *
 * Ref: https://cloud.tencent.com/product/codebuddy (腾讯云)
 * settings.json 有 env 字段；apiKey 可能走 CODEBUDDY_API_KEY env 或企业登录。
 * models.json 控制模型列表。best-effort 读取明文配置。
 * Schema 近似: { providers: { <id>: { baseURL, apiKey, model } } }
 */

import { defineAdapter } from "./factory.ts";

export const codebuddyAdapter = defineAdapter({
  id: "codebuddy",
  name: "CodeBuddy",
  configPath: (home) => [`${home}/.codebuddy/settings.json`, `${home}/.codebuddy/models.json`],
  table: (cfg) => {
    const providers = (cfg as { providers?: Record<string, unknown> }).providers;
    if (providers && typeof providers === "object") {
      return Object.entries(providers) as [string, Record<string, unknown>][];
    }
    // models.json 可能是 { models: [{ id, baseUrl }] } 列表
    const list = (cfg as { models?: Record<string, unknown>[] }).models;
    if (Array.isArray(list)) {
      return list
        .filter((m) => typeof m === "object" && m !== null)
        .map((m) => [String((m as { id?: string }).id ?? "model"), m as Record<string, unknown>]);
    }
    return null;
  },
  baseUrl: (e) => (e as { baseURL?: string }).baseURL ?? (e as { baseUrl?: string }).baseUrl,
  apiKey: {
    from: "entry",
    pick: (e) => (e as { apiKey?: string }).apiKey,
    interp: "dollar",
  },
  kind: () => "openai",
  models: (e) => {
    const m = (e as { model?: string }).model ?? (e as { id?: string }).id;
    return m ? [m] : [];
  },
});
