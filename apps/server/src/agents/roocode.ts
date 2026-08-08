/*
 * RooCode adapter — reads VS Code globalStorage for Roo Cline extension.
 *
 * Ref: https://github.com/RooCodeInc/Roo-Code
 * macOS: ~/Library/Application Support/Code/User/globalStorage/rooveterinaryinc.roo-cline/
 * provider 配置在 globalStorage JSON（API key 可能部分在 SecretStorage，尽力读取）。
 * Schema (settings.json): { apiProviders: [{ name, baseURL, apiKey, model } ] }
 */

import { defineAdapter } from "./factory.ts";

const CONFIG_PATHS: Record<string, string> = {
  darwin:
    "Library/Application Support/Code/User/globalStorage/rooveterinaryinc.roo-cline/settings.json",
  linux: ".config/Code/User/globalStorage/rooveterinaryinc.roo-cline/settings.json",
  win32: "AppData/Roaming/Code/User/globalStorage/rooveterinaryinc.roo-cline/settings.json",
};

export const rooCodeAdapter = defineAdapter({
  id: "roocode",
  name: "Roo Code",
  configPath: (home) => {
    const sub = CONFIG_PATHS[process.platform] ?? CONFIG_PATHS.linux;
    return `${home}/${sub}`;
  },
  table: (cfg) => {
    const list = (cfg as { apiProviders?: Record<string, unknown>[] }).apiProviders;
    if (!Array.isArray(list)) return null;
    return list
      .filter((p) => typeof p === "object" && p !== null)
      .map((p) => [
        String((p as { name?: string }).name ?? "provider"),
        p as Record<string, unknown>,
      ]);
  },
  baseUrl: (e) => (e as { baseURL?: string }).baseURL,
  // apiKey 可能在 SecretStorage，尽力读明文
  apiKey: { from: "entry", pick: (e) => (e as { apiKey?: string }).apiKey },
  kind: () => "openai",
  models: (e) => {
    const m = (e as { model?: string }).model;
    return m ? [m] : [];
  },
});
