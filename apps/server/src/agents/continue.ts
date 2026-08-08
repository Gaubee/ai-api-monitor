/*
 * Continue adapter — reads ~/.continue/config.json (+ config.yaml fallback).
 *
 * Ref: https://docs.continue.dev/customize/deep-dives/config-reference
 * Schema: { models: [{ title, provider, model, apiKey, apiBase }] }
 * 明文 BYOK apiKey。
 */

import { defineAdapter } from "./factory.ts";

export const continueAdapter = defineAdapter({
  id: "continue",
  name: "Continue",
  configPath: (home) => `${home}/.continue/config.json`,
  table: (cfg) => {
    const models = (cfg as { models?: Record<string, unknown>[] })?.models;
    if (!Array.isArray(models)) return null;
    return models
      .filter((m) => typeof m === "object" && m !== null)
      .map((m) => [
        String((m as { title?: string }).title ?? (m as { provider?: string }).provider ?? "model"),
        m as Record<string, unknown>,
      ]);
  },
  baseUrl: (e) => (e as { apiBase?: string }).apiBase,
  apiKey: { from: "entry", pick: (e) => (e as { apiKey?: string }).apiKey },
  kind: (e) => (e as { provider?: string }).provider, // openai / anthropic / etc.
  models: (e) => {
    const m = (e as { model?: string }).model;
    return m ? [m] : [];
  },
});
