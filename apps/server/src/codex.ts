// Reads ~/.codex/config.toml and extracts model_providers. Each provider has a
// name, base_url, and a bearer token. These are READ-ONLY: the monitor injects
// them into codex-sourced ProbeTargets but never persists or modifies them.

import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import * as TOML from "@iarna/toml";
import type { CodexProvider } from "@api-monitor/shared";

const CODEX_CONFIG = path.join(os.homedir(), ".codex", "config.toml");

interface CodexConfig {
  model?: string;
  model_provider?: string;
  model_providers?: Record<
    string,
    {
      name?: string;
      base_url?: string;
      wire_api?: string;
      experimental_bearer_token?: string;
    }
  >;
}

/// Load codex providers. Returns [] if config is absent or malformed.
export function loadCodexProviders(): CodexProvider[] {
  try {
    const text = fs.readFileSync(CODEX_CONFIG, "utf8");
    const parsed = TOML.parse(text) as CodexConfig;
    if (!parsed.model_providers) return [];
    return Object.entries(parsed.model_providers)
      .filter(([, v]) => v && v.base_url)
      .map(([key, v]) => ({
        name: v.name ?? key,
        baseUrl: v.base_url!,
        apiKey: v.experimental_bearer_token ?? "",
        wireApi: v.wire_api,
      }));
  } catch {
    return [];
  }
}

/// The default model from codex's top-level `model` field.
export function loadCodexDefaultModel(): string {
  try {
    const text = fs.readFileSync(CODEX_CONFIG, "utf8");
    const parsed = TOML.parse(text) as CodexConfig;
    return parsed.model ?? "gpt-4o-mini";
  } catch {
    return "gpt-4o-mini";
  }
}

/// The default provider name from codex's top-level `model_provider` field.
export function loadCodexDefaultProvider(): string {
  try {
    const text = fs.readFileSync(CODEX_CONFIG, "utf8");
    const parsed = TOML.parse(text) as CodexConfig;
    return parsed.model_provider ?? "";
  } catch {
    return "";
  }
}
