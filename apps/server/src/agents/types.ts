/*
 * Agent adapter interface — each AI coding agent has one file that reads its
 * config and returns AgentProvider[]. All adapters share this contract.
 */

import * as fs from "node:fs";
import * as TOML from "@iarna/toml";
import type { AgentProvider } from "@api-monitor/shared";

export interface AgentAdapter {
  /// Unique agent identifier (e.g. "claude-code", "opencode").
  readonly id: string;
  /// Display name for the UI.
  readonly name: string;
  /// Read the agent's config files and return discovered providers.
  /// Returns [] if the agent is not installed or has no providers configured.
  load(): AgentProvider[];
}

/// Read a JSON file safely; returns null on any error (missing file, parse error).
export function readJson<T>(filePath: string): T | null {
  try {
    const text = fs.readFileSync(filePath, "utf8");
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/// Read a TOML file safely; returns null on any error. 与 readJson 对称。
export function readToml<T>(filePath: string): T | null {
  try {
    const text = fs.readFileSync(filePath, "utf8");
    return TOML.parse(text) as unknown as T;
  } catch {
    return null;
  }
}
