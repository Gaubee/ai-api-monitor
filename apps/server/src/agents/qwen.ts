/*
 * Qwen Code adapter — reads ~/.qwen/settings.json (Gemini CLI fork).
 *
 * Ref: https://github.com/QwenLM/qwen-code
 * Schema: { modelProviders: [{ name, baseUrl, apiKey, models: [] }] }
 * 明文 apiKey，OpenAI 兼容协议。
 */

import { defineAdapter } from "./factory.ts";

export const qwenAdapter = defineAdapter({
  id: "qwen",
  name: "Qwen Code",
  configPath: (home) => `${home}/.qwen/settings.json`,
  table: (cfg) => {
    const list = (cfg as { modelProviders?: Record<string, unknown>[] })?.modelProviders;
    if (!Array.isArray(list)) return null;
    return list
      .filter((p) => typeof p === "object" && p !== null)
      .map((p) => [
        String((p as { name?: string }).name ?? "default"),
        p as Record<string, unknown>,
      ]);
  },
  baseUrl: (e) => (e as { baseUrl?: string }).baseUrl,
  apiKey: { from: "entry", pick: (e) => (e as { apiKey?: string }).apiKey },
  kind: () => "openai", // Qwen Code 走 OpenAI 兼容
  models: (e) => {
    const models = (e as { models?: string[] }).models;
    return Array.isArray(models) ? models : [];
  },
});
