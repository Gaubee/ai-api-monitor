/*
 * Gemini CLI adapter — reads ~/.gemini/settings.json + GEMINI_API_KEY env.
 *
 * Unlike other agents, Gemini CLI stores endpoints in env vars, not config.
 * The settings.json only holds `model.name` and UI prefs.
 */

import * as path from "node:path";
import * as os from "node:os";
import type { AgentProvider } from "@api-monitor/shared";
import { readJson, type AgentAdapter } from "./types.ts";

interface GeminiSettings {
  model?: { name?: string };
}

export const geminiAdapter: AgentAdapter = {
  id: "gemini-cli",
  name: "Gemini CLI",
  load(): AgentProvider[] {
    const settings = readJson<GeminiSettings>(path.join(os.homedir(), ".gemini", "settings.json"));
    const apiKey = process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY ?? "";
    if (!apiKey) return [];
    const model = settings?.model?.name ?? "gemini-2.0-flash";
    return [
      {
        agentId: "gemini-cli",
        agentName: "Gemini CLI",
        name: "google",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        apiKey,
        kind: "google-generative-ai",
        models: [model],
      },
    ];
  },
};
