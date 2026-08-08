import { describe, it, expect, beforeEach, afterAll } from "vite-plus/test";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import * as TOML from "@iarna/toml";
import type { ProbeTarget } from "@api-monitor/shared";

// Set HOME once for the entire file. config.ts computes paths at module
// load from os.homedir(), which respects HOME.
const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "cfg-test-"));
process.env.HOME = TMP_HOME;
const CONFIG_DIR = path.join(TMP_HOME, ".ai-api-monitor");
const CONFIG_FILE = path.join(CONFIG_DIR, "config.toml");

// Import after HOME is set.
const { clampInterval, saveConfig, loadConfig } = require("../config.ts");

function makeTarget(overrides: Partial<ProbeTarget> = {}): ProbeTarget {
  return {
    id: "manual::test::model::123",
    source: "manual",
    providerName: "test",
    baseUrl: "https://example.com/v1",
    apiKey: "sk-test",
    model: "model",
    standard: "openai-responses",
    onSuccessSec: 300,
    onFailSec: 30,
    enabled: true,
    paused: false,
    chartPeriod: "inherit",
    ...overrides,
  };
}

const DEFAULT_PREFS = { notifyEnabled: true };

/// saveConfig 签名要求传 prefs，测试里统一用默认 prefs。
function save(targets: ProbeTarget[]): void {
  saveConfig(targets, DEFAULT_PREFS);
}

/// loadConfig 返回 { targets, prefs }，测试里通常只关心 targets。
function loadTargets(): any[] {
  return loadConfig().targets;
}

beforeEach(() => {
  fs.rmSync(CONFIG_DIR, { recursive: true, force: true });
});

afterAll(() => {
  process.env.HOME = os.homedir(); // restore real home
  fs.rmSync(TMP_HOME, { recursive: true, force: true });
});

describe("clampInterval", () => {
  it("clamps below 5 to 5", () => {
    expect(clampInterval(0)).toBe(5);
    expect(clampInterval(-10)).toBe(5);
    expect(clampInterval(4)).toBe(5);
  });

  it("clamps above 3600 to 3600", () => {
    expect(clampInterval(3601)).toBe(3600);
    expect(clampInterval(99999)).toBe(3600);
  });

  it("preserves values in range, floored", () => {
    expect(clampInterval(60)).toBe(60);
    expect(clampInterval(60.9)).toBe(60);
    expect(clampInterval(300)).toBe(300);
  });

  it("handles NaN (returns min)", () => {
    expect(clampInterval(NaN)).toBe(5);
  });
});

describe("config save/load round-trip", () => {
  it("saveConfig writes manual targets with baseUrl/apiKey", () => {
    save([makeTarget()]);
    expect(fs.existsSync(CONFIG_FILE)).toBe(true);
    const parsed = TOML.parse(fs.readFileSync(CONFIG_FILE, "utf8")) as { targets: any[] };
    expect(parsed.targets).toHaveLength(1);
    expect(parsed.targets[0].source).toBe("manual");
    expect(parsed.targets[0].baseUrl).toBe("https://example.com/v1");
    expect(parsed.targets[0].apiKey).toBe("sk-test");
  });

  it("saveConfig persists standard field", () => {
    save([makeTarget({ standard: "anthropic" })]);
    const parsed = TOML.parse(fs.readFileSync(CONFIG_FILE, "utf8")) as { targets: any[] };
    expect(parsed.targets[0].standard).toBe("anthropic");
  });

  it("saveConfig excludes agent target baseUrl/apiKey", () => {
    const manual = makeTarget();
    const agent = makeTarget({ id: "agent::x", source: "agent" as never });
    save([manual, agent]);
    const parsed = TOML.parse(fs.readFileSync(CONFIG_FILE, "utf8")) as { targets: any[] };
    const agentEntry = parsed.targets.find((t) => t.source === "agent");
    expect(agentEntry?.baseUrl).toBeUndefined();
    expect(agentEntry?.apiKey).toBeUndefined();
  });

  it("loadConfig reads back manual targets correctly", () => {
    save([makeTarget({ onSuccessSec: 120, chartPeriod: "1h", standard: "gemini" })]);
    const loaded = loadTargets();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].providerName).toBe("test");
    expect(loaded[0].onSuccessSec).toBe(120);
    expect(loaded[0].chartPeriod).toBe("1h");
    expect(loaded[0].standard).toBe("gemini");
    expect(loaded[0].baseUrl).toBe("https://example.com/v1");
  });

  it("loadConfig returns empty targets for missing file", () => {
    expect(loadTargets()).toEqual([]);
  });

  it("loadConfig returns empty targets for malformed TOML", () => {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.writeFileSync(CONFIG_FILE, "not valid toml {{{", "utf8");
    expect(loadTargets()).toEqual([]);
  });

  it("loadConfig filters out entries missing required fields", () => {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    const valid = {
      id: "x",
      source: "manual",
      providerName: "p",
      model: "m",
      onSuccessSec: 60,
      onFailSec: 10,
      enabled: true,
      chartPeriod: "inherit",
    };
    const missingId = { source: "manual", providerName: "p", model: "m" };
    fs.writeFileSync(CONFIG_FILE, TOML.stringify({ targets: [valid, missingId] } as never), "utf8");
    expect(loadTargets()).toHaveLength(1);
  });

  it("saveConfig overwrites existing file (no append)", () => {
    save([makeTarget({ id: "a" }), makeTarget({ id: "b" })]);
    expect(loadTargets()).toHaveLength(2);
    save([makeTarget({ id: "only" })]);
    const loaded = loadTargets();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].id).toBe("only");
  });
});

// ── webhook prefs 往返测试 ──

describe("webhook prefs round-trip", () => {
  it("saves and loads webhook config", () => {
    saveConfig([], {
      notifyEnabled: false,
      webhook: {
        enabled: true,
        url: "https://hook.example.com/cb",
        onFailure: false,
        onRecovery: true,
      },
    });
    const loaded = loadConfig();
    expect(loaded.prefs.webhook.enabled).toBe(true);
    expect(loaded.prefs.webhook.url).toBe("https://hook.example.com/cb");
    expect(loaded.prefs.webhook.onFailure).toBe(false);
    expect(loaded.prefs.webhook.onRecovery).toBe(true);
    expect(loaded.prefs.notifyEnabled).toBe(false);
  });

  it("defaults webhook when prefs section missing", () => {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.writeFileSync(
      CONFIG_FILE,
      TOML.stringify({ prefs: { notifyEnabled: true } } as never),
      "utf8",
    );
    const loaded = loadConfig();
    expect(loaded.prefs.webhook.enabled).toBe(false);
    expect(loaded.prefs.webhook.url).toBe("");
    expect(loaded.prefs.webhook.onFailure).toBe(true);
  });

  it("defaults webhook when config file missing", () => {
    fs.rmSync(CONFIG_DIR, { recursive: true, force: true });
    const loaded = loadConfig();
    expect(loaded.prefs.webhook.enabled).toBe(false);
  });
});
