// Agent 元数据注册表：前端静态映射（agentId → 显示名 + logo）。
// 与后端 apps/server/src/agents/index.ts 的 adapter id 对齐。
// logo 用静态 import（Vite 处理），缺失时为 undefined → AgentBadge 文字兜底。

// ── logo imports（仅存在的 SVG 会被 Vite 打包）──
// 用 glob eager 收集 assets/agents/*.svg，避免逐个 import 且容错缺失文件。
const logoModules = import.meta.glob<{ default: string }>("../assets/agents/*.svg", {
  eager: true,
  query: "?url",
});

/// 从 glob 结果提取 agentId → logo URL 映射。
const LOGOS: Record<string, string> = {};
for (const [path, mod] of Object.entries(logoModules)) {
  // path 形如 "../assets/agents/claude-code.svg" → "claude-code"
  const match = path.match(/\/([^/]+)\.svg$/);
  if (match && mod.default) {
    LOGOS[match[1]] = mod.default;
  }
}

export interface AgentMeta {
  /// 与后端 agentId 对齐（"claude-code", "zcode", ...）。
  id: string;
  /// 显示名（取自后端 adapter.name）。
  name: string;
  /// logo URL（SVG），缺失则 undefined → 文字兜底。
  logo?: string;
}

/// 构建 agent 元数据表。name 来自后端 adapter 的显示名（硬编码同步）。
const AGENT_NAMES: Record<string, string> = {
  codex: "Codex",
  "claude-code": "Claude Code",
  opencode: "OpenCode",
  zcode: "ZCode",
  crush: "Crush",
  continue: "Continue",
  kimi: "Kimi Code",
  reasonix: "ReasonIX",
  qwen: "Qwen Code",
  vibe: "Vibe",
  forgecode: "ForgeCode",
  junie: "Junie",
  pi: "Pi",
  qoder: "Qoder",
  trae: "Trae",
  iflow: "iFlow",
  codebuddy: "CodeBuddy",
  "minimax-code": "MiniMax Code",
  roocode: "Roo Code",
  kilocode: "Kilo Code",
  costrict: "CoStrict",
  "github-copilot": "GitHub Copilot",
  factory: "Factory Droid",
  "gemini-cli": "Gemini CLI",
};

/// 完整的 agent 注册表（合并 name + logo）。
export const AGENTS: Record<string, AgentMeta> = Object.fromEntries(
  Object.entries(AGENT_NAMES).map(([id, name]) => [id, { id, name, logo: LOGOS[id] }]),
);

/// 按 agentId 获取元数据。未知 agentId 返回 undefined。
export function getAgentMeta(agentId?: string): AgentMeta | undefined {
  if (!agentId) return undefined;
  return AGENTS[agentId];
}
