// AgentBadge — 卡片标题行里的 Agent 来源文字标识。
// 仅在「有 agentId 但无 logo」时渲染文字 Tag（logo 已融入 StatusIcon）。
// 无 agentId（真手填 target）不渲染。
//
// 正交意图：单一职责——无 logo agent 的文字兜底。

import { getAgentMeta } from "../lib/agents.ts";

interface AgentBadgeProps {
  agentId?: string;
}

export function AgentBadge({ agentId }: AgentBadgeProps) {
  const meta = getAgentMeta(agentId);
  // 无 agentId、未知 agent、或已有 logo（由 StatusIcon 负责）→ 不渲染
  if (!meta || meta.logo) return null;

  return <span className="agent-badge">{meta.name}</span>;
}
