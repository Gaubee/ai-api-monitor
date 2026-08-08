/*
 * Kilo Code adapter — reads ~/.kilocode/settings.json.
 *
 * Ref: https://github.com/kilocode/kilo-code (OpenSpec id: kilocode)
 * VS Code 扩展风格，类 RooCode。provider 配置可能含明文 BYOK。
 * Schema (best-effort): { apiProviders: [{ name, baseURL, apiKey }] } 或 { providers: {} }
 */

import { defineAdapter } from "./factory.ts";

export const kiloCodeAdapter = defineAdapter({
  id: "kilocode",
  name: "Kilo Code",
  configPath: (home) => `${home}/.kilocode/settings.json`,
  table: (cfg) => {
    // 尝试 apiProviders 数组
    const list = (cfg as { apiProviders?: Record<string, unknown>[] }).apiProviders;
    if (Array.isArray(list)) {
      return list
        .filter((p) => typeof p === "object" && p !== null)
        .map((p) => [
          String((p as { name?: string }).name ?? "provider"),
          p as Record<string, unknown>,
        ]);
    }
    // 尝试 providers 对象表
    const providers = (cfg as { providers?: Record<string, unknown> }).providers;
    if (providers && typeof providers === "object") {
      return Object.entries(providers) as [string, Record<string, unknown>][];
    }
    return null;
  },
  baseUrl: (e) => (e as { baseURL?: string }).baseURL ?? (e as { baseUrl?: string }).baseUrl,
  apiKey: { from: "entry", pick: (e) => (e as { apiKey?: string }).apiKey },
  kind: () => "openai",
  models: (e) => {
    const m = (e as { model?: string }).model;
    return m ? [m] : [];
  },
});
