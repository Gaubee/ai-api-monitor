/*
 * Pi adapter — reads ~/.pi/agent/models.json.
 *
 * Schema: { providers: { <id>: { baseUrl, api, apiKey, models: [{id}] } } }
 * Note: Pi uses `baseUrl` (lowercase 'rl'), not `baseURL`.
 */

import * as path from "node:path";
import * as os from "node:os";
import type { AgentProvider } from "@api-monitor/shared";
import { readJson, type AgentAdapter } from "./types.ts";

interface PiModel {
  id: string;
  name?: string;
}
interface PiProvider {
  baseUrl?: string;
  api?: string;
  apiKey?: string;
  models?: PiModel[];
}
interface PiConfig {
  providers?: Record<string, PiProvider>;
}

export const piAdapter: AgentAdapter = {
  id: "pi",
  name: "Pi",
  load(): AgentProvider[] {
    const cfg = readJson<PiConfig>(path.join(os.homedir(), ".pi", "agent", "models.json"));
    if (!cfg?.providers) return [];
    const providers: AgentProvider[] = [];
    for (const [id, p] of Object.entries(cfg.providers)) {
      if (!p.baseUrl) continue;
      // Pi apiKey supports $ENV and !cmd syntax — resolve env, skip cmd.
      let apiKey = p.apiKey ?? "";
      if (apiKey.startsWith("$")) apiKey = process.env[apiKey.slice(1)] ?? "";
      const models = (p.models ?? []).map((m) => m.id);
      providers.push({
        agentId: "pi",
        agentName: "Pi",
        name: id,
        baseUrl: p.baseUrl,
        apiKey,
        kind: p.api,
        models,
      });
    }
    return providers;
  },
};
