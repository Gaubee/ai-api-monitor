/*
 * CoStrict adapter — reads ~/.costrict/config.json + ~/.costrict/auth.json.
 *
 * Ref: https://github.com/costrict
 * config.json 配模型/provider；auth.json 存 apiKey（75+ AI SDK providers）。
 * Schema: { providers: { <id>: { name, baseUrl, authKey } } } + auth: { <authKey>: apiKey }
 */

import * as os from "node:os";
import type { AgentProvider } from "@api-monitor/shared";
import { readJson, type AgentAdapter } from "./types.ts";

interface CostrictProvider {
  name?: string;
  baseUrl?: string;
  authKey?: string;
  models?: string[];
}

export const costrictAdapter: AgentAdapter = {
  id: "costrict",
  name: "CoStrict",
  load(): AgentProvider[] {
    const home = process.env.HOME || os.homedir();
    const cfg = readJson<{ providers?: Record<string, CostrictProvider> }>(
      `${home}/.costrict/config.json`,
    );
    if (!cfg?.providers) return [];
    const auth = readJson<Record<string, string>>(`${home}/.costrict/auth.json`) ?? {};
    const out: AgentProvider[] = [];
    for (const [id, p] of Object.entries(cfg.providers)) {
      if (!p.baseUrl) continue;
      out.push({
        agentId: "costrict",
        agentName: "CoStrict",
        name: p.name ?? id,
        baseUrl: p.baseUrl,
        apiKey: p.authKey ? (auth[p.authKey] ?? "") : "",
        kind: "openai",
        models: p.models ?? [],
      });
    }
    return out;
  },
};
