/*
 * iFlow adapter — reads ~/.iflow/settings.json (心流 AI, 阿里系).
 *
 * Ref: https://iflow.cn
 * 类 OpenCode 风格，支持 OpenAI 兼容 provider。
 * Schema 近似: { providers: { <id>: { baseURL, apiKey, models } } } 或 modelProviders 数组
 * best-effort 兼容两种结构。
 */

import { defineAdapter } from "./factory.ts";

export const iflowAdapter = defineAdapter({
  id: "iflow",
  name: "iFlow",
  configPath: (home) => `${home}/.iflow/settings.json`,
  table: (cfg) => {
    // 尝试 providers 对象表
    const providers = (cfg as { providers?: Record<string, unknown> })?.providers;
    if (providers && typeof providers === "object") {
      return Object.entries(providers) as [string, Record<string, unknown>][];
    }
    // 尝试 modelProviders 数组
    const list = (cfg as { modelProviders?: Record<string, unknown>[] })?.modelProviders;
    if (Array.isArray(list)) {
      return list
        .filter((p) => typeof p === "object" && p !== null)
        .map((p) => [
          String((p as { name?: string }).name ?? "default"),
          p as Record<string, unknown>,
        ]);
    }
    return null;
  },
  baseUrl: (e) => (e as { baseURL?: string }).baseURL ?? (e as { baseUrl?: string }).baseUrl,
  apiKey: { from: "entry", pick: (e) => (e as { apiKey?: string }).apiKey },
  kind: () => "openai",
  models: (e) => {
    const models = (e as { models?: Record<string, unknown> }).models;
    if (models && typeof models === "object") return Object.keys(models);
    if (Array.isArray(models)) return models as string[];
    return [];
  },
});
