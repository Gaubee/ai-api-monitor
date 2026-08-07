/*
 * Claude Code adapter — reads ~/.claude/settings.json.
 *
 * Claude Code stores provider config in the `env` object as ANTHROPIC_*
 * environment variables. Users may also stash alternate provider presets as
 * custom top-level objects (e.g. "kimienv", "xenv") with the same keys.
 */

import * as path from "node:path";
import * as os from "node:os";
import type { AgentProvider } from "@api-monitor/shared";
import { readJson, type AgentAdapter } from "./types.ts";

interface ClaudeSettings {
  env?: Record<string, string>;
  model?: string;
  /// Custom provider presets (user-defined top-level objects with ANTHROPIC_* keys).
  [key: string]: unknown;
}

interface ProviderPreset {
  ANTHROPIC_BASE_URL?: string;
  ANTHROPIC_API_KEY?: string;
  ANTHROPIC_AUTH_TOKEN?: string;
  ANTHROPIC_DEFAULT_SONNET_MODEL?: string;
  ANTHROPIC_DEFAULT_OPUS_MODEL?: string;
  ANTHROPIC_DEFAULT_HAIKU_MODEL?: string;
}

function extractProvider(name: string, preset: ProviderPreset): AgentProvider | null {
  const baseUrl = preset.ANTHROPIC_BASE_URL;
  if (!baseUrl) return null;
  const apiKey = preset.ANTHROPIC_API_KEY ?? preset.ANTHROPIC_AUTH_TOKEN ?? "";
  const models = [
    preset.ANTHROPIC_DEFAULT_SONNET_MODEL,
    preset.ANTHROPIC_DEFAULT_OPUS_MODEL,
    preset.ANTHROPIC_DEFAULT_HAIKU_MODEL,
  ].filter((m): m is string => !!m);
  return {
    agentId: "claude-code",
    agentName: "Claude Code",
    name,
    baseUrl,
    apiKey,
    kind: "anthropic",
    models,
  };
}

export const claudeCodeAdapter: AgentAdapter = {
  id: "claude-code",
  name: "Claude Code",
  load(): AgentProvider[] {
    const settings = readJson<ClaudeSettings>(path.join(os.homedir(), ".claude", "settings.json"));
    if (!settings) return [];
    const providers: AgentProvider[] = [];

    // Primary config: the `env` object.
    if (settings.env) {
      const p = extractProvider("default", settings.env as unknown as ProviderPreset);
      if (p) providers.push(p);
    }

    // Custom presets: any top-level object that has ANTHROPIC_BASE_URL.
    for (const [key, val] of Object.entries(settings)) {
      if (key === "env" || key === "model") continue;
      if (val && typeof val === "object" && "ANTHROPIC_BASE_URL" in val) {
        const p = extractProvider(key, val as ProviderPreset);
        if (p) providers.push(p);
      }
    }

    return providers;
  },
};
