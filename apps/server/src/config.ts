// Global config persistence at ~/.ai-api-monitor/config.toml. Stores ProbeTargets
// with [[targets]] format. Codex targets only persist configurable fields
// (onSuccessSec/onFailSec/enabled/model); their baseUrl/apiKey are injected at
// runtime from ~/.codex/config.toml.

import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import * as TOML from "@iarna/toml";
import type { ProbeTarget } from "@api-monitor/shared";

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
  model: string;
  onSuccessSec: number;
  onFailSec: number;
  enabled: boolean;
  paused?: boolean;
  chartPeriod: string;
  baseUrl?: string;
  apiKey?: string;
}

interface StoredConfig {
  targets?: StoredTarget[];
}

export function loadConfig(): StoredTarget[] {
  try {
    const text = fs.readFileSync(getConfigFile(), "utf8");
    const parsed = TOML.parse(text) as StoredConfig;
    if (!parsed.targets || !Array.isArray(parsed.targets)) return [];
    return parsed.targets.filter((t) => t.id && t.source && t.providerName && t.model);
  } catch {
    return [];
  }
}

export function saveConfig(targets: readonly ProbeTarget[]): void {
  const dir = getConfigDir();
  fs.mkdirSync(dir, { recursive: true });
  const stored: StoredTarget[] = targets.map((t) => {
    const base: StoredTarget = {
      id: t.id,
      source: t.source,
      providerName: t.providerName,
      model: t.model,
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
  fs.writeFileSync(
    path.join(dir, "config.toml"),
    TOML.stringify({ targets: stored } as unknown as TOML.JsonMap),
    "utf8",
  );
}

export function clampInterval(sec: number): number {
  if (!Number.isFinite(sec) || sec < 5) return 5;
  if (sec > 3600) return 3600;
  return Math.floor(sec);
}
