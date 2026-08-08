/*
 * Junie adapter — reads ~/.junie/config.json + ~/.junie/models/*.json (JetBrains).
 *
 * Ref: https://github.com/JetBrains/junie (OpenSpec id: junie)
 * 每个自定义 model profile 是 ~/.junie/models/ 下的独立 JSON 文件。
 * 字段: baseUrl / apiKey (支持 ${ENV}) / apiType (如 OpenAICompletion) / id
 */

import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import type { AgentProvider } from "@api-monitor/shared";
import { readJson, type AgentAdapter } from "./types.ts";

interface JunieModelFile {
  id?: string;
  baseUrl?: string;
  apiKey?: string;
  apiType?: string;
  fasterModel?: { id?: string };
}

/// 解析 ${ENV} 风格的 apiKey。
function interpJunieEnv(value: string | undefined): string {
  if (!value) return "";
  return value.replace(/\$\{([A-Z_][A-Z0-9_]*)\}/g, (_, name) => process.env[name] ?? "");
}

export const junieAdapter: AgentAdapter = {
  id: "junie",
  name: "JetBrains Junie",
  load(): AgentProvider[] {
    const home = process.env.HOME || os.homedir();
    const modelsDir = path.join(home, ".junie", "models");
    let files: string[];
    try {
      files = fs.readdirSync(modelsDir).filter((f) => f.endsWith(".json"));
    } catch {
      return [];
    }
    const out: AgentProvider[] = [];
    for (const file of files) {
      const m = readJson<JunieModelFile>(path.join(modelsDir, file));
      if (!m?.baseUrl) continue;
      const id = m.id ?? file.replace(/\.json$/, "");
      out.push({
        agentId: "junie",
        agentName: "JetBrains Junie",
        name: id,
        baseUrl: m.baseUrl,
        apiKey: interpJunieEnv(m.apiKey),
        kind: m.apiType,
        models: m.fasterModel?.id ? [id, m.fasterModel.id] : [id],
      });
    }
    return out;
  },
};
