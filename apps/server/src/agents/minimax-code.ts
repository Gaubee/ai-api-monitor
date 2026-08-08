/*
 * MiniMax Code adapter — reads ~/.minimax/config.json.
 *
 * Ref: https://platform.minimaxi.com/docs/api-reference/text-openai-api
 * OpenAI 兼容端点。config 结构近似 { providers/modelProviders }。
 * 注意：MiniMax 官方 CLI 可能走 OAuth Device Flow，此 adapter 仅读明文 BYOK 配置。
 */

import { defineAdapter } from "./factory.ts";

export const minimaxCodeAdapter = defineAdapter({
  id: "minimax-code",
  name: "MiniMax Code",
  configPath: (home) => `${home}/.minimax/config.json`,
  table: (cfg) => {
    const providers = (cfg as { providers?: Record<string, unknown> })?.providers;
    if (providers && typeof providers === "object") {
      return Object.entries(providers) as [string, Record<string, unknown>][];
    }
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
