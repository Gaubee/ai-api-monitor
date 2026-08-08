/*
 * 声明式 adapter 工厂（2026-08-08）。
 *
 * 目的：绝大多数 AI coding agent 的 provider 配置都是"读配置文件 →
 * 遍历 provider 表 → 提取 baseUrl/apiKey/model/kind"的同构结构，手写
 * 每个会产生大量重复样板。defineAdapter 把差异收敛为一组提取函数声明，
 * 让每个 adapter 退化成 10-25 行的配置对象。
 *
 * 下沉的共享能力：
 *   - readToml：TOML 解析（复用 @iarna/toml，与 readJson 对称）
 *   - env 插值：$VAR（pi 风格）、{env:VAR}（opencode 风格）、.env 文件
 *   - 多文件合并：configPath 返回数组时依次读取、后者覆盖前者
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as TOML from "@iarna/toml";
import type { AgentProvider } from "@api-monitor/shared";
import type { AgentAdapter } from "./types.ts";

/// 读取 TOML 文件，失败返回 null。与 readJson 对称。
export function readToml<T>(filePath: string): T | null {
  try {
    const text = fs.readFileSync(filePath, "utf8");
    return TOML.parse(text) as unknown as T;
  } catch {
    return null;
  }
}

// ── env 插值工具（各 agent 的 apiKey 支持不同语法）──

/// `$VAR` → process.env.VAR（pi / crush 风格）。非 $ 前缀原样返回。
export function interpDollarVar(value: string): string {
  return value.replace(/\$\{?([A-Z_][A-Z0-9_]*)\}?/g, (_, name) => process.env[name] ?? "");
}

/// `{env:VAR}` → process.env.VAR（opencode 风格）。
export function interpBraceEnv(value: string): string {
  return value.replace(/\{env:([^}]+)\}/g, (_, name) => process.env[name] ?? "");
}

/// 读取 .env 文件为 key→value 映射。文件不存在返回空对象。
export function readEnvFile(filePath: string): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    const text = fs.readFileSync(filePath, "utf8");
    for (const line of text.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq < 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      // 去引号
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      out[key] = val;
    }
  } catch {
    /* file missing — ignore */
  }
  return out;
}

// ── 声明式 adapter 规格 ──

/// provider 表中的一个条目（原始配置对象）。
type RawEntry = Record<string, unknown>;

/// apiKey 的来源与插值策略。
export type ApiKeySpec =
  | {
      readonly from: "entry";
      readonly pick?: (e: RawEntry) => string | undefined;
      readonly interp?: "dollar" | "brace";
    }
  | { readonly from: "env"; readonly varName: string }
  | {
      readonly from: "env-file";
      readonly varPick: (e: RawEntry) => string | undefined;
      readonly envFilePath: (home: string) => string;
    }
  | { readonly from: "none" }; // apiKey 不可读（secure storage），返回空字符串

/// defineAdapter 的声明规格。
export interface AdapterSpec {
  readonly id: string;
  readonly name: string;
  /// 配置文件路径（单或多，多文件后者覆盖前者）。
  readonly configPath: (home: string) => string | string[];
  /// 配置格式。
  readonly format?: "json" | "toml";
  /// 从根配置提取 provider 条目表 [key, entry][]。
  readonly table: (cfg: unknown) => [string, RawEntry][] | null;
  /// 从条目提取 baseUrl。返回 undefined 跳过该条目。
  readonly baseUrl: (e: RawEntry) => string | undefined;
  /// apiKey 来源规格。默认 none。
  readonly apiKey?: ApiKeySpec;
  /// 从条目提取 model 列表。默认空数组。
  readonly models?: (e: RawEntry) => string[];
  /// 从条目提取协议 kind（用于 inferStandard）。默认不设。
  readonly kind?: (e: RawEntry, key: string) => string | undefined;
  /// provider 显示名。默认用 key。
  readonly providerName?: (e: RawEntry, key: string) => string;
}

/// 解析单个配置文件为对象。
function readConfig(filePath: string, format: "json" | "toml"): unknown {
  if (format === "toml") return readToml<unknown>(filePath);
  // JSON 复用 types.ts 的 readJson，但避免循环依赖——内联轻量实现
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

/// 由声明规格生成 AgentAdapter。
export function defineAdapter(spec: AdapterSpec): AgentAdapter {
  const format = spec.format ?? "json";
  const apiKeySpec = spec.apiKey ?? ({ from: "none" } as ApiKeySpec);

  return {
    id: spec.id,
    name: spec.name,
    load(): AgentProvider[] {
      const home = process.env.HOME || os.homedir();
      const rawPath = spec.configPath(home);
      const paths = Array.isArray(rawPath) ? rawPath : [rawPath];

      // 读取并合并配置（多文件时后者覆盖前者的顶层字段）
      let cfg: unknown = null;
      if (paths.length === 1) {
        cfg = readConfig(paths[0], format);
      } else {
        const merged: Record<string, unknown> = {};
        for (const p of paths) {
          const c = readConfig(p, format);
          if (c && typeof c === "object") Object.assign(merged, c);
        }
        cfg = Object.keys(merged).length > 0 ? merged : null;
      }
      if (!cfg) return [];

      const entries = spec.table(cfg);
      if (!entries || entries.length === 0) return [];

      // 预读 .env 文件（若 apiKey 规格需要）
      const envFileVars =
        apiKeySpec.from === "env-file" ? readEnvFile(apiKeySpec.envFilePath(home)) : {};

      const providers: AgentProvider[] = [];
      for (const [key, entry] of entries) {
        const baseUrl = spec.baseUrl(entry);
        if (!baseUrl) continue;

        // 解析 apiKey
        let apiKey = "";
        if (apiKeySpec.from === "entry") {
          const raw = apiKeySpec.pick ? (apiKeySpec.pick(entry) ?? "") : "";
          apiKey =
            apiKeySpec.interp === "dollar"
              ? interpDollarVar(raw)
              : apiKeySpec.interp === "brace"
                ? interpBraceEnv(raw)
                : raw;
        } else if (apiKeySpec.from === "env") {
          apiKey = process.env[apiKeySpec.varName] ?? "";
        } else if (apiKeySpec.from === "env-file") {
          const varName = apiKeySpec.varPick(entry);
          if (varName) apiKey = envFileVars[varName] ?? process.env[varName] ?? "";
        }

        providers.push({
          agentId: spec.id,
          agentName: spec.name,
          name: spec.providerName ? spec.providerName(entry, key) : key,
          baseUrl,
          apiKey,
          kind: spec.kind ? spec.kind(entry, key) : undefined,
          models: spec.models ? spec.models(entry) : [],
        });
      }
      return providers;
    },
  };
}

/// 便捷：从 entry 的嵌套路径取值（如 e.options?.baseURL）。
export function pick<T = unknown>(entry: RawEntry, ...path: string[]): T | undefined {
  let cur: unknown = entry;
  for (const k of path) {
    if (cur && typeof cur === "object" && k in cur) {
      cur = (cur as Record<string, unknown>)[k];
    } else {
      return undefined;
    }
  }
  return cur as T | undefined;
}
