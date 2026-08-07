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
    onSuccessSec: 300,
    onFailSec: 30,
    enabled: true,
    paused: false,
    chartPeriod: "inherit",
    ...overrides,
  };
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
    saveConfig([makeTarget()]);
    expect(fs.existsSync(CONFIG_FILE)).toBe(true);
    const parsed = TOML.parse(fs.readFileSync(CONFIG_FILE, "utf8")) as { targets: any[] };
    expect(parsed.targets).toHaveLength(1);
    expect(parsed.targets[0].source).toBe("manual");
    expect(parsed.targets[0].baseUrl).toBe("https://example.com/v1");
    expect(parsed.targets[0].apiKey).toBe("sk-test");
  });

  it("saveConfig excludes agent target baseUrl/apiKey", () => {
    const manual = makeTarget();
    const agent = makeTarget({ id: "agent::x", source: "agent" as never });
    saveConfig([manual, agent]);
    const parsed = TOML.parse(fs.readFileSync(CONFIG_FILE, "utf8")) as { targets: any[] };
    const agentEntry = parsed.targets.find((t) => t.source === "agent");
    expect(agentEntry?.baseUrl).toBeUndefined();
    expect(agentEntry?.apiKey).toBeUndefined();
  });

  it("loadConfig reads back manual targets correctly", () => {
    saveConfig([makeTarget({ onSuccessSec: 120, chartPeriod: "1h" })]);
    const loaded = loadConfig();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].providerName).toBe("test");
    expect(loaded[0].onSuccessSec).toBe(120);
    expect(loaded[0].chartPeriod).toBe("1h");
    expect(loaded[0].baseUrl).toBe("https://example.com/v1");
  });

  it("loadConfig returns [] for missing file", () => {
    expect(loadConfig()).toEqual([]);
  });

  it("loadConfig returns [] for malformed TOML", () => {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.writeFileSync(CONFIG_FILE, "not valid toml {{{", "utf8");
    expect(loadConfig()).toEqual([]);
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
    expect(loadConfig()).toHaveLength(1);
  });

  it("saveConfig overwrites existing file (no append)", () => {
    saveConfig([makeTarget({ id: "a" }), makeTarget({ id: "b" })]);
    expect(loadConfig()).toHaveLength(2);
    saveConfig([makeTarget({ id: "only" })]);
    const loaded = loadConfig();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].id).toBe("only");
  });
});
