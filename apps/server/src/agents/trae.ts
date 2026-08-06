/*
 * Trae adapter — reads ~/Library/Application Support/Trae/settings.json (macOS).
 *
 * Trae is primarily GUI-driven for custom model config. The settings.json is
 * VS Code-style. We attempt to read custom model configs if present in the
 * AI settings section, but this is best-effort.
 */

import * as path from "node:path";
import * as os from "node:os";
import type { AgentProvider } from "@api-monitor/shared";
import { readJson, type AgentAdapter } from "./types.ts";

interface TraeModelConfig {
  requestUrl?: string;
  apiKey?: string;
  modelId?: string;
  modelName?: string;
}

interface TraeSettings {
  // Trae may store custom model configs in various locations within settings.
  "trae.ai.customModels"?: TraeModelConfig[];
  "trae.chat.modelConfig"?: { customModels?: TraeModelConfig[] };
  [key: string]: unknown;
}

function extractModels(settings: TraeSettings): TraeModelConfig[] {
  // Check known locations for custom model configs.
  if (Array.isArray(settings["trae.ai.customModels"])) {
    return settings["trae.ai.customModels"];
  }
  const mc = settings["trae.chat.modelConfig"];
  if (mc?.customModels && Array.isArray(mc.customModels)) {
    return mc.customModels;
  }
  // Scan all top-level keys for arrays of objects with requestUrl.
  for (const val of Object.values(settings)) {
    if (Array.isArray(val)) {
      const candidates = val.filter(
        (v) => v && typeof v === "object" && typeof v.requestUrl === "string",
      );
      if (candidates.length > 0) return candidates as TraeModelConfig[];
    }
  }
  return [];
}

export const traeAdapter: AgentAdapter = {
  id: "trae",
  name: "Trae",
  load(): AgentProvider[] {
    const home = os.homedir();
    // macOS path (primary). Linux/Windows use different dirs.
    const settingsPath = path.join(home, "Library", "Application Support", "Trae", "settings.json");
    // Also check ~/.trae/ as fallback.
    const fallbackPath = path.join(home, ".trae", "settings.json");

    const settings = readJson<TraeSettings>(settingsPath) ?? readJson<TraeSettings>(fallbackPath);
    if (!settings) return [];

    const models = extractModels(settings);
    const providers: AgentProvider[] = [];
    for (const m of models) {
      if (!m.requestUrl) continue;
      providers.push({
        agentId: "trae",
        agentName: "Trae",
        name: m.modelName ?? m.modelId ?? "trae-model",
        baseUrl: m.requestUrl,
        apiKey: m.apiKey ?? "",
        models: m.modelId ? [m.modelId] : [],
      });
    }
    return providers;
  },
};
