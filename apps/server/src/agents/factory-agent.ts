/*
 * Factory Droid adapter — reads ~/.factory/settings.json (Factory.ai).
 *
 * Ref: https://docs.factory.ai
 * Schema: { customModels: [{ model, displayName, baseUrl, apiKey }] }
 * 明文 BYOK apiKey。
 */

import { defineAdapter } from "./factory.ts";

export const factoryAdapter = defineAdapter({
  id: "factory",
  name: "Factory Droid",
  configPath: (home) => `${home}/.factory/settings.json`,
  table: (cfg) => {
    const list = (cfg as { customModels?: Record<string, unknown>[] })?.customModels;
    if (!Array.isArray(list)) return null;
    return list
      .filter((m) => typeof m === "object" && m !== null)
      .map((m) => [
        String(
          (m as { displayName?: string }).displayName ?? (m as { model?: string }).model ?? "model",
        ),
        m as Record<string, unknown>,
      ]);
  },
  baseUrl: (e) => (e as { baseUrl?: string }).baseUrl,
  apiKey: { from: "entry", pick: (e) => (e as { apiKey?: string }).apiKey },
  kind: () => "openai",
  models: (e) => {
    const m = (e as { model?: string }).model;
    return m ? [m] : [];
  },
});
