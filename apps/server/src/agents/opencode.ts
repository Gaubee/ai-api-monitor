/*
 * OpenCode adapter — reads ~/.config/opencode/opencode.json + project-level.
 *
 * Schema: { provider: { <id>: { options: { baseURL, apiKey }, models: { <id>: {} }, kind?, npm? } } }
 * Also checks project-level opencode.json/opencode.jsonc.
 * Refactored to declarative defineAdapter.
 */

import { defineAdapter, pick } from "./factory.ts";

export const opencodeAdapter = defineAdapter({
  id: "opencode",
  name: "OpenCode",
  configPath: (home) => [
    `${home}/.config/opencode/opencode.json`,
    // 项目级配置（cwd）
    `${process.cwd()}/opencode.json`,
  ],
  table: (cfg) => {
    const provider = (cfg as { provider?: Record<string, unknown> })?.provider;
    if (!provider) return null;
    return Object.entries(provider) as [string, Record<string, unknown>][];
  },
  baseUrl: (e) => pick<string>(e, "options", "baseURL"),
  apiKey: {
    from: "entry",
    pick: (e) => pick<string>(e, "options", "apiKey"),
    interp: "brace", // {env:VAR} 插值
  },
  kind: (e) => pick<string>(e, "kind") ?? pick<string>(e, "npm"),
  models: (e) => {
    const models = (e as { models?: Record<string, unknown> }).models;
    return models ? Object.keys(models) : [];
  },
});
