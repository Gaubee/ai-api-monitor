/*
 * ZCode adapter — reads ~/.zcode/v2/config.json.
 *
 * Schema: { provider: { <id>: { name, kind, options: { baseURL, apiKey }, models: { <id>: {} } } } }
 * Nearly identical to OpenCode's schema.
 */

import * as path from "node:path";
import * as os from "node:os";
import type { AgentProvider } from "@api-monitor/shared";
import { readJson, type AgentAdapter } from "./types.ts";

interface ZCodeProvider {
  name?: string;
  kind?: string;
  enabled?: boolean;
  options?: {
    baseURL?: string;
    apiKey?: string;
  };
  models?: Record<string, unknown>;
}

interface ZCodeConfig {
  provider?: Record<string, ZCodeProvider>;
}

export const zcodeAdapter: AgentAdapter = {
  id: "zcode",
  name: "ZCode",
  load(): AgentProvider[] {
    const cfg = readJson<ZCodeConfig>(path.join(os.homedir(), ".zcode", "v2", "config.json"));
    if (!cfg?.provider) return [];
    const providers: AgentProvider[] = [];
    for (const [id, p] of Object.entries(cfg.provider)) {
      const baseUrl = p.options?.baseURL;
      if (!baseUrl) continue;
      const models = p.models ? Object.keys(p.models) : [];
      providers.push({
        agentId: "zcode",
        agentName: "ZCode",
        name: p.name ?? id,
        baseUrl,
        apiKey: p.options?.apiKey ?? "",
        kind: p.kind,
        models,
      });
    }
    return providers;
  },
};
