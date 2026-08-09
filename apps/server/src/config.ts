// Global config persistence at ~/.ai-api-monitor/config.toml. Stores ProbeTargets
// with [[targets]] format. Codex targets only persist configurable fields
// (onSuccessSec/onFailSec/enabled/model); their baseUrl/apiKey are injected at
// runtime from ~/.codex/config.toml.

import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import * as TOML from "@iarna/toml";
import type { ProbeTarget, AppPrefs } from "@api-monitor/shared";

// Resolve config paths lazily so tests can set HOME before first call.
// Prefer process.env.HOME (overridable) over os.homedir() (system-level).
function homeDir(): string {
  return process.env.HOME || os.homedir();
}
function getConfigDir(): string {
  return path.join(homeDir(), ".ai-api-monitor");
}
function getConfigFile(): string {
  return path.join(getConfigDir(), "config.toml");
}

interface StoredTarget {
  id: string;
  source: "manual" | "agent" | "codex"; // codex = legacy, migrated to agent
  providerName: string;
  agentId?: string; // 来源 agent 标识（旧 config 可能缺失）
  model: string;
  standard?: string; // 协议标准（openai-responses/openai-chat/anthropic/gemini）
  onSuccessSec: number;
  onFailSec: number;
  enabled: boolean;
  paused?: boolean;
  chartPeriod: string;
  baseUrl?: string;
  apiKey?: string;
}

interface StoredWebhook {
  enabled?: boolean;
  url?: string;
  onFailure?: boolean;
  onRecovery?: boolean;
}

interface StoredPrefs {
  notifyEnabled?: boolean;
  webhook?: StoredWebhook;
}

interface StoredConfig {
  targets?: StoredTarget[];
  prefs?: StoredPrefs;
}

export interface LoadedConfig {
  targets: StoredTarget[];
  prefs: AppPrefs;
}

const DEFAULT_PREFS: AppPrefs = {
  notifyEnabled: true,
  webhook: { enabled: false, url: "", onFailure: true, onRecovery: false },
};

export function loadConfig(): LoadedConfig {
  try {
    const text = fs.readFileSync(getConfigFile(), "utf8");
    const parsed = TOML.parse(text) as StoredConfig;
    const targets = Array.isArray(parsed.targets)
      ? parsed.targets.filter((t) => t.id && t.source && t.providerName && t.model)
      : [];
    const wh = parsed.prefs?.webhook;
    const prefs: AppPrefs = {
      notifyEnabled: parsed.prefs?.notifyEnabled ?? DEFAULT_PREFS.notifyEnabled,
      webhook: {
        enabled: wh?.enabled ?? false,
        url: wh?.url ?? "",
        onFailure: wh?.onFailure ?? true,
        onRecovery: wh?.onRecovery ?? false,
      },
    };
    return { targets, prefs };
  } catch {
    return { targets: [], prefs: { ...DEFAULT_PREFS } };
  }
}

export function saveConfig(targets: readonly ProbeTarget[], prefs: AppPrefs): void {
  const dir = getConfigDir();
  fs.mkdirSync(dir, { recursive: true });
  const stored: StoredTarget[] = targets.map((t) => {
    const base: StoredTarget = {
      id: t.id,
      source: t.source,
      providerName: t.providerName,
      agentId: t.agentId,
      model: t.model,
      standard: t.standard,
      onSuccessSec: t.onSuccessSec,
      onFailSec: t.onFailSec,
      enabled: t.enabled,
      paused: t.paused,
      chartPeriod: t.chartPeriod,
    };
    if (t.source === "manual") {
      base.baseUrl = t.baseUrl;
      base.apiKey = t.apiKey;
    }
    return base;
  });
  const root: TOML.JsonMap = {
    targets: stored as unknown as TOML.JsonMap[],
    prefs: {
      notifyEnabled: prefs.notifyEnabled,
      webhook: prefs.webhook as unknown as TOML.JsonMap,
    } as unknown as TOML.JsonMap,
  };
  fs.writeFileSync(path.join(dir, "config.toml"), TOML.stringify(root), "utf8");
}

export function clampInterval(sec: number): number {
  if (!Number.isFinite(sec) || sec < 5) return 5;
  if (sec > 3600) return 3600;
  return Math.floor(sec);
}
