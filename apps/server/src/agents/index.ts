/*
 * Agent adapter registry — loads providers from all known AI coding agents.
 *
 * Each adapter reads its agent's config and returns AgentProvider[]. This
 * module aggregates them into a single list. The store merges these with
 * user-configured manual targets.
 */

import type { AgentProvider } from "@api-monitor/shared";
import type { AgentAdapter } from "./types.ts";
import { codexAdapter } from "./codex.ts";
import { claudeCodeAdapter } from "./claude-code.ts";
import { opencodeAdapter } from "./opencode.ts";
import { zcodeAdapter } from "./zcode.ts";
import { piAdapter } from "./pi.ts";
import { geminiAdapter } from "./gemini.ts";
import { qoderAdapter } from "./qoder.ts";
import { traeAdapter } from "./trae.ts";

/// All registered adapters in display order.
export const adapters: AgentAdapter[] = [
  codexAdapter,
  claudeCodeAdapter,
  opencodeAdapter,
  zcodeAdapter,
  piAdapter,
  qoderAdapter,
  traeAdapter,
  geminiAdapter,
];

/// Load providers from ALL adapters. Errors in one adapter don't affect others.
export function loadAllAgentProviders(): AgentProvider[] {
  const all: AgentProvider[] = [];
  for (const adapter of adapters) {
    try {
      const providers = adapter.load();
      all.push(...providers);
    } catch (e) {
      // Log but continue — one broken agent config shouldn't break the rest.
      console.error(
        `[agents] ${adapter.id}: failed to load (${e instanceof Error ? e.message : String(e)})`,
      );
    }
  }
  return all;
}

/// Return adapter metadata (id + name) for the UI, without loading providers.
export function listAgents(): { id: string; name: string }[] {
  return adapters.map((a) => ({ id: a.id, name: a.name }));
}
