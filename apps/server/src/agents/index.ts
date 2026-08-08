/*
 * Agent adapter registry — loads providers from all known AI coding agents.
 *
 * 每个 adapter 读取其 agent 配置并返回 AgentProvider[]。本模块聚合为单一列表，
 * store 将其与用户手动配置的 target 合并。
 *
 * 支持列表对齐 OpenSpec（Fission-AI/OpenSpec）的 supported-tools 清单。
 * C 档工具（OAuth/SecureStorage/SaaS，配置文件读不到 apiKey）不建 adapter，
 * 见 README.md 的说明。
 */

import type { AgentProvider } from "@api-monitor/shared";
import type { AgentAdapter } from "./types.ts";
// 原有 8 个
import { codexAdapter } from "./codex.ts";
import { claudeCodeAdapter } from "./claude-code.ts";
import { opencodeAdapter } from "./opencode.ts";
import { zcodeAdapter } from "./zcode.ts";
import { piAdapter } from "./pi.ts";
import { geminiAdapter } from "./gemini.ts";
import { qoderAdapter } from "./qoder.ts";
import { traeAdapter } from "./trae.ts";
// 新增 16 个（对齐 OpenSpec）
import { kimiAdapter } from "./kimi.ts";
import { reasonixAdapter } from "./reasonix.ts";
import { crushAdapter } from "./crush.ts";
import { qwenAdapter } from "./qwen.ts";
import { continueAdapter } from "./continue.ts";
import { factoryAdapter } from "./factory-agent.ts";
import { iflowAdapter } from "./iflow.ts";
import { forgecodeAdapter } from "./forgecode.ts";
import { costrictAdapter } from "./costrict.ts";
import { minimaxCodeAdapter } from "./minimax-code.ts";
import { rooCodeAdapter } from "./roocode.ts";
import { kiloCodeAdapter } from "./kilocode.ts";
import { codebuddyAdapter } from "./codebuddy.ts";
import { githubCopilotAdapter } from "./github-copilot.ts";
import { vibeAdapter } from "./vibe.ts";
import { junieAdapter } from "./junie.ts";

/// All registered adapters in display order (对齐 OpenSpec 支持顺序)。
export const adapters: AgentAdapter[] = [
  // OpenAI 系
  codexAdapter,
  // Anthropic 系
  claudeCodeAdapter,
  // 通用 CLI agent
  opencodeAdapter,
  zcodeAdapter,
  crushAdapter,
  continueAdapter,
  kimiAdapter,
  reasonixAdapter,
  qwenAdapter,
  vibeAdapter,
  forgecodeAdapter,
  junieAdapter,
  // 中国厂商 CLI
  piAdapter,
  qoderAdapter,
  traeAdapter,
  iflowAdapter,
  codebuddyAdapter,
  minimaxCodeAdapter,
  // VS Code 扩展系
  rooCodeAdapter,
  kiloCodeAdapter,
  costrictAdapter,
  // 平台/GitHub
  githubCopilotAdapter,
  factoryAdapter,
  // Google 系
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
