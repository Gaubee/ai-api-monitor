/*
 * ForgeCode adapter — reads ~/.forge/config.toml + project-level forge.toml.
 *
 * Ref: https://github.com/gamma0320/forge
 * Schema: [[providers]] name / base_url / model / api_key (数组表)
 * key 多走 .env，TOML 里也可能明文。
 */

import { defineAdapter } from "./factory.ts";

export const forgecodeAdapter = defineAdapter({
  id: "forgecode",
  name: "ForgeCode",
  format: "toml",
  configPath: (home) => [`${home}/.forge/config.toml`, `${process.cwd()}/forge.toml`],
  table: (cfg) => {
    const providers = (cfg as { providers?: Record<string, unknown>[] })?.providers;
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
  kind: () => "openai",
  models: (e) => {
    const m = (e as { model?: string }).model;
    return m ? [m] : [];
  },
});
