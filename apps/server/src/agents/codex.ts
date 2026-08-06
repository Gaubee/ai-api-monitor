/*
 * Codex adapter — wraps the existing codex.ts loader into the AgentAdapter
 * interface. Codex is just another agent: it reads ~/.codex/config.toml.
 *
 * The default model comes from codex's top-level `model` field. Each provider
 * generates one AgentProvider with that default model in its models[] array.
 */

import type { AgentProvider } from "@api-monitor/shared";
import { loadCodexProviders, loadCodexDefaultModel } from "../codex.ts";
import type { AgentAdapter } from "./types.ts";

export const codexAdapter: AgentAdapter = {
  id: "codex",
  name: "Codex",
  load(): AgentProvider[] {
    const providers = loadCodexProviders();
    const defaultModel = loadCodexDefaultModel();
    return providers.map((p) => ({
      agentId: "codex",
      agentName: "Codex",
      name: p.name,
      baseUrl: p.baseUrl,
      apiKey: p.apiKey,
      kind: p.wireApi,
      models: [defaultModel],
    }));
  },
};
