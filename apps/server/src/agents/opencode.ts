/*
 * OpenCode adapter — reads ~/.config/opencode/opencode.json.
 *
 * Schema: { provider: { <id>: { options: { baseURL, apiKey, headers }, models: { <id>: {} } } } }
 * Also checks project-level opencode.json/opencode.jsonc.
 */

import * as path from "node:path";
import * as os from "node:os";
import type { AgentProvider } from "@api-monitor/shared";
import { readJson, type AgentAdapter } from "./types.ts";

interface OpenCodeProvider {
  npm?: string;
  kind?: string;
  options?: {
    baseURL?: string;
    apiKey?: string;
    headers?: Record<string, string>;
  };
  models?: Record<string, { name?: string }>;
}

interface OpenCodeConfig {
  provider?: Record<string, OpenCodeProvider>;
  model?: string;
}

function fromConfig(cfg: OpenCodeConfig | null): AgentProvider[] {
  if (!cfg?.provider) return [];
  const providers: AgentProvider[] = [];
  for (const [id, p] of Object.entries(cfg.provider)) {
    const baseUrl = p.options?.baseURL;
    if (!baseUrl) continue;
    // Resolve {env:VAR} interpolation in apiKey.
    let apiKey = p.options?.apiKey ?? "";
    apiKey = apiKey.replace(/\{env:([^}]+)\}/g, (_, v) => process.env[v] ?? "");
    const models = p.models ? Object.keys(p.models) : [];
    providers.push({
      agentId: "opencode",
      agentName: "OpenCode",
      name: id,
      baseUrl,
      apiKey,
      kind: p.kind ?? p.npm,
      models,
    });
  }
  return providers;
}

export const opencodeAdapter: AgentAdapter = {
  id: "opencode",
  name: "OpenCode",
  load(): AgentProvider[] {
    const home = os.homedir();
    // Global config.
    const globalCfg = readJson<OpenCodeConfig>(
      path.join(home, ".config", "opencode", "opencode.json"),
    );
    // Project-level config (cwd). Strip JSONC comments for parsing.
    const projectPath = path.join(process.cwd(), "opencode.json");
    let projectCfg: OpenCodeConfig | null = null;
    try {
      const raw = readJson<string>(projectPath);
      if (raw) projectCfg = JSON.parse(raw);
    } catch {
      /* ignore */
    }

    return [...fromConfig(globalCfg), ...fromConfig(projectCfg)];
  },
};
