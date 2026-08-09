// Per-target history persistence using JSONL files.
//
// Each target gets one file at ~/.ai-api-monitor/history/{targetId}.jsonl.
// Every line is a JSON object with a `type` discriminator:
//   {"type":"sample","t":...,"ok":true,"latencyMs":240}
//   {"type":"configChange","t":...,"field":"baseUrl","from":"...","to":"..."}
//
// Append-only writes (fast). Trimming rewrites the file keeping last N samples.
// Files are created with mode 0600 (owner read/write only) since they may
// contain masked API keys in configChange entries.

import * as fs from "node:fs";
import * as path from "node:path";
import type { Sample, ConfigChange } from "@api-monitor/shared";
import { MAX_SAMPLES } from "@api-monitor/shared";

function homeDir(): string {
  return process.env.HOME || require("node:os").homedir();
}

function getHistoryDir(): string {
  return path.join(homeDir(), ".ai-api-monitor", "history");
}

function getHistoryFile(targetId: string): string {
  // Sanitize targetId for filesystem (it contains :: separators).
  const safe = targetId.replace(/[^a-zA-Z0-9_:-]/g, "_");
  return path.join(getHistoryDir(), `${safe}.jsonl`);
}

interface LoadedHistory {
  samples: Sample[];
  configChanges: ConfigChange[];
}

/// Load all history entries for a target. Returns empty arrays if file missing.
export function loadHistory(targetId: string): LoadedHistory {
  const file = getHistoryFile(targetId);
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return { samples: [], configChanges: [] };
  }

  const samples: Sample[] = [];
  const configChanges: ConfigChange[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed) as { type: string; t: number } & Record<string, unknown>;
      if (obj.type === "sample") {
        samples.push({
          t: obj.t,
          ok: obj.ok as boolean,
          latencyMs: obj.latencyMs as number,
        });
      } else if (obj.type === "configChange") {
        configChanges.push({
          t: obj.t,
          field: obj.field as string,
          from: obj.from as string,
          to: obj.to as string,
        });
      }
    } catch {
      // Skip malformed lines (corruption resilience).
    }
  }
  return { samples, configChanges };
}

/// Append a sample line to the target's history file.
export function appendSample(targetId: string, sample: Sample): void {
  const line = JSON.stringify({ type: "sample", ...sample }) + "\n";
  appendLine(targetId, line);
}

/// Append a config change line to the target's history file.
export function appendConfigChange(targetId: string, change: ConfigChange): void {
  const line = JSON.stringify({ type: "configChange", ...change }) + "\n";
  appendLine(targetId, line);
}

function appendLine(targetId: string, line: string): void {
  const dir = getHistoryDir();
  const file = getHistoryFile(targetId);
  fs.mkdirSync(dir, { recursive: true });
  // Create with 0600 if not exists; append otherwise.
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, line, { encoding: "utf8", mode: 0o600 });
  } else {
    fs.appendFileSync(file, line, "utf8");
  }
}

/// Trim the history file to keep at most `maxSamples` samples (plus all configChanges).
/// Called periodically to prevent unbounded growth.
export function trimHistory(targetId: string, maxSamples: number = MAX_SAMPLES): void {
  const { samples, configChanges } = loadHistory(targetId);
  if (samples.length <= maxSamples) return;

  const kept = samples.slice(samples.length - maxSamples);
  const file = getHistoryFile(targetId);
  const lines: string[] = [];
  for (const s of kept) {
    lines.push(JSON.stringify({ type: "sample", ...s }));
  }
  for (const c of configChanges) {
    lines.push(JSON.stringify({ type: "configChange", ...c }));
  }
  fs.writeFileSync(file, lines.join("\n") + "\n", { encoding: "utf8", mode: 0o600 });
}

/// Delete the history file for a target (when target is removed).
export function deleteHistory(targetId: string): void {
  const file = getHistoryFile(targetId);
  try {
    fs.unlinkSync(file);
  } catch {
    // Already gone — fine.
  }
}
