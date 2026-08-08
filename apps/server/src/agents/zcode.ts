/*
 * ZCode adapter — reads ~/.zcode/v2/config.json.
 *
 * Schema: { provider: { <id>: { name, kind, options: { baseURL, apiKey }, models: { <id>: {} } } } }
 * Nearly identical to OpenCode's schema. Refactored to declarative defineAdapter.
 */

import { defineAdapter, pick } from "./factory.ts";

export const zcodeAdapter = defineAdapter({
  id: "zcode",
  name: "ZCode",
  configPath: (home) => `${home}/.zcode/v2/config.json`,
  table: (cfg) => {
    const provider = (cfg as { provider?: Record<string, unknown> })?.provider;
    if (!provider) return null;
    return Object.entries(provider) as [string, Record<string, unknown>][];
  },
  baseUrl: (e) => pick<string>(e, "options", "baseURL"),
  apiKey: {
    from: "entry",
    pick: (e) => pick<string>(e, "options", "apiKey"),
    interp: "brace",
  },
  kind: (e) => pick<string>(e, "kind"),
  models: (e) => {
    const models = (e as { models?: Record<string, unknown> }).models;
    return models ? Object.keys(models) : [];
  },
  providerName: (e, key) => (e as { name?: string }).name ?? key,
});
