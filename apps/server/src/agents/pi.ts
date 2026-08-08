/*
 * Pi adapter — reads ~/.pi/agent/models.json.
 *
 * Schema: { providers: { <id>: { baseUrl, api, apiKey, models: [{id}] } } }
 * Note: Pi uses `baseUrl` (lowercase 'rl'), not `baseURL`.
 * apiKey supports $ENV and !cmd syntax — we resolve env, skip cmd.
 * Refactored to declarative defineAdapter.
 */

import { defineAdapter } from "./factory.ts";

export const piAdapter = defineAdapter({
  id: "pi",
  name: "Pi",
  configPath: (home) => `${home}/.pi/agent/models.json`,
  table: (cfg) => {
    const providers = (cfg as { providers?: Record<string, unknown> })?.providers;
    if (!providers) return null;
    return Object.entries(providers) as [string, Record<string, unknown>][];
  },
  baseUrl: (e) => (e as { baseUrl?: string }).baseUrl,
  // Pi apiKey 支持 $ENV 和 !cmd —— interp dollar 解析 $ENV，!cmd 会被当普通字符串返回空
  apiKey: {
    from: "entry",
    pick: (e) => {
      const raw = (e as { apiKey?: string }).apiKey ?? "";
      // !cmd 语法无法在探测场景执行，跳过
      return raw.startsWith("!") ? "" : raw;
    },
    interp: "dollar",
  },
  kind: (e) => (e as { api?: string }).api,
  models: (e) => {
    const models = (e as { models?: { id: string }[] }).models;
    return models ? models.map((m) => m.id) : [];
  },
});
