/*
 * GitHub Copilot CLI adapter — 纯环境变量驱动（无配置文件）。
 *
 * Ref: https://docs.github.com/en/copilot
 * BYOK 环境变量：
 *   COPILOT_PROVIDER_BASE_URL (必填)
 *   COPILOT_PROVIDER_API_KEY
 *   COPILOT_PROVIDER_TYPE (openai|azure|anthropic)
 *   COPILOT_MODEL
 */

import type { AgentProvider } from "@api-monitor/shared";
import type { AgentAdapter } from "./types.ts";

export const githubCopilotAdapter: AgentAdapter = {
  id: "github-copilot",
  name: "GitHub Copilot",
  load(): AgentProvider[] {
    const baseUrl = process.env.COPILOT_PROVIDER_BASE_URL;
    if (!baseUrl) return [];
    const apiKey = process.env.COPILOT_PROVIDER_API_KEY ?? "";
    const model = process.env.COPILOT_MODEL ?? "gpt-4o-mini";
    return [
      {
        agentId: "github-copilot",
        agentName: "GitHub Copilot",
        name: "copilot-byok",
        baseUrl,
        apiKey,
        kind: process.env.COPILOT_PROVIDER_TYPE ?? "openai",
        models: [model],
      },
    ];
  },
};
