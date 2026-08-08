/*
 * Crush adapter — reads ~/.config/crush/crush.json (Charmbracelet).
 *
 * Ref: https://github.com/charmbracelet/crush
 * Schema: { providers: { <id>: { id, name, base_url, type, api_key, models: [{id}] } } }
 * api_key 支持 $VAR / $(cmd) 展开；type 标识协议（openai/anthropic 等）。
 * Note: JSON 格式官方标记 deprecated（转向 crushrc），但仍可读。
 */

import { defineAdapter } from "./factory.ts";

export const crushAdapter = defineAdapter({
  id: "crush",
  name: "Crush",
  configPath: (home) => `${home}/.config/crush/crush.json`,
  table: (cfg) => {
    const providers = (cfg as { providers?: Record<string, unknown> })?.providers;
    if (!providers) return null;
    return Object.entries(providers) as [string, Record<string, unknown>][];
  },
  baseUrl: (e) => (e as { base_url?: string }).base_url,
  apiKey: {
    from: "entry",
    pick: (e) => (e as { api_key?: string }).api_key,
    interp: "dollar", // $VAR 展开
  },
  kind: (e) => (e as { type?: string }).type,
  models: (e) => {
    const models = (e as { models?: { id: string }[] }).models;
    return models ? models.map((m) => m.id) : [];
  },
  providerName: (e, key) => (e as { name?: string }).name ?? key,
});
