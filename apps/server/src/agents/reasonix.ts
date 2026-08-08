/*
 * ReasonIX adapter — reads ~/.reasonix/config.toml + ~/.reasonix/.env
 *
 * Ref: https://github.com/esengine/DeepSeek-Reasonix
 * Ref: https://reasonix.io
 * Schema:
 *   default_model = "..."
 *   [[providers]] name / kind / base_url / model / api_key_env  (数组表)
 * apiKey 只存环境变量名（api_key_env），真值在 ~/.reasonix/.env。
 */

import { defineAdapter } from "./factory.ts";

export const reasonixAdapter = defineAdapter({
  id: "reasonix",
  name: "ReasonIX",
  format: "toml",
  configPath: (home) => [`${home}/.reasonix/config.toml`, `${home}/.reasonix/.env`],
  table: (cfg) => {
    // config.toml 顶层 [[providers]] 数组；.env 文件不是 provider 来源
    const providers = (cfg as { providers?: Record<string, unknown>[] })?.providers;
    if (!Array.isArray(providers)) return null;
    // 转为 [name, entry] 对
    return providers
      .filter((p) => typeof p === "object" && p !== null)
      .map((p, i) => [String((p as { name?: string }).name ?? i), p as Record<string, unknown>]);
  },
  baseUrl: (e) => (e as { base_url?: string }).base_url,
  apiKey: {
    from: "env-file",
    varPick: (e) => (e as { api_key_env?: string }).api_key_env,
    envFilePath: (home) => `${home}/.reasonix/.env`,
  },
  kind: (e) => (e as { kind?: string }).kind,
  models: (e) => {
    const m = (e as { model?: string }).model;
    return m ? [m] : [];
  },
});
