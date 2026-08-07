/*
 * Qoder adapter — reads ~/.qoder/.config.json + ~/.qoder/.auth/models.
 *
 * Qoder stores endpoint in .config.json.region_config.preferredInferenceNode.endpoint,
 * and model catalog in .auth/models (array of model entries with `url` + `key`).
 * API keys are in secure storage — we only read the base endpoint + model list.
 */

import * as path from "node:path";
import * as os from "node:os";
import type { AgentProvider } from "@api-monitor/shared";
import { readJson, type AgentAdapter } from "./types.ts";

interface QoderModel {
  key?: string;
  display_name?: string;
  url?: string;
  model_provider?: string;
  format?: string;
}

interface QoderConfig {
  region_config?: {
    preferredInferenceNode?: { endpoint?: string };
  };
}

export const qoderAdapter: AgentAdapter = {
  id: "qoder",
  name: "Qoder",
  load(): AgentProvider[] {
    const home = os.homedir();
    const cfg = readJson<QoderConfig>(path.join(home, ".qoder", ".config.json"));
    const modelsFile = readJson<QoderModel[]>(path.join(home, ".qoder", ".auth", "models"));

    const baseUrl = cfg?.region_config?.preferredInferenceNode?.endpoint;
    if (!baseUrl && !modelsFile) return [];

    // If we have a base endpoint, return one provider with all models.
    if (baseUrl) {
      const models = (modelsFile ?? []).map((m) => m.key).filter((k): k is string => !!k);
      return [
        {
          agentId: "qoder",
          agentName: "Qoder",
          name: "qoder",
          baseUrl,
          apiKey: "", // Keys in secure storage, not readable from files
          models,
        },
      ];
    }

    // Fall back: group models by their `url` field (BYO-key models).
    if (modelsFile) {
      const byUrl = new Map<string, string[]>();
      for (const m of modelsFile) {
        if (!m.url || !m.key) continue;
        const arr = byUrl.get(m.url) ?? [];
        arr.push(m.key);
        byUrl.set(m.url, arr);
      }
      return [...byUrl.entries()].map(([url, modelIds], i) => ({
        agentId: "qoder",
        agentName: "Qoder",
        name: `qoder-${i + 1}`,
        baseUrl: url,
        apiKey: "",
        models: modelIds,
      }));
    }

    return [];
  },
};
