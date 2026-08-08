import { describe, it, expect, beforeEach, afterAll } from "vite-plus/test";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import * as TOML from "@iarna/toml";
import type { ProbeTarget, ProbeTargetInput } from "@api-monitor/shared";

// Set HOME once — config.ts and store.ts resolve paths from os.homedir() at
// module load time.
const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "store-test-"));
process.env.HOME = TMP_HOME;
const CONFIG_DIR = path.join(TMP_HOME, ".ai-api-monitor");
const CONFIG_FILE = path.join(CONFIG_DIR, "config.toml");

const { store } = require("../store.ts");

function makeManualInput(overrides: Partial<ProbeTargetInput> = {}): ProbeTargetInput {
  return {
    source: "manual",
    providerName: "TestEndpoint",
    baseUrl: "https://api.example.com/v1",
    apiKey: "sk-test",
    model: "gpt-4o",
    onSuccessSec: 300,
    onFailSec: 30,
    enabled: true,
    paused: false,
    chartPeriod: "inherit",
    ...overrides,
  };
}

function readConfigTargets(): any[] {
  try {
    return (TOML.parse(fs.readFileSync(CONFIG_FILE, "utf8")) as any).targets ?? [];
  } catch {
    return [];
  }
}

beforeEach(() => {
  // Remove all targets from store + clean config file.
  const ids = store.list().map((t: ProbeTarget) => t.id);
  for (const id of ids) {
    const t = store.get(id);
    if (t?.target.source === "manual") store.remove(id);
  }
  store.reload();
  fs.rmSync(CONFIG_DIR, { recursive: true, force: true });
});

afterAll(() => {
  process.env.HOME = os.homedir();
  fs.rmSync(TMP_HOME, { recursive: true, force: true });
});

describe("Store: create() persistence", () => {
  it("create() persists manual target to config.toml", () => {
    const target = store.create(makeManualInput());
    const stored = readConfigTargets();
    expect(stored).toHaveLength(1);
    expect(stored[0].id).toBe(target.id);
    expect(stored[0].source).toBe("manual");
    expect(stored[0].baseUrl).toBe("https://api.example.com/v1");
    expect(stored[0].apiKey).toBe("sk-test");
  });

  it("create() persists standard field", () => {
    const target = store.create(makeManualInput({ standard: "anthropic" }));
    expect(target.standard).toBe("anthropic");
    expect(readConfigTargets()[0].standard).toBe("anthropic");
  });

  it("create() defaults standard to openai-responses when unspecified", () => {
    const target = store.create(makeManualInput({ standard: undefined }));
    expect(target.standard).toBe("openai-responses");
  });

  it("create() with agent source persists as manual", () => {
    const target = store.create(
      makeManualInput({
        source: "agent" as never,
        providerName: "Codex/proxy",
      }),
    );
    expect(target.source).toBe("manual");
    const stored = readConfigTargets();
    expect(stored).toHaveLength(1);
    expect(stored[0].source).toBe("manual");
  });
});

describe("Store: reload() from config.toml", () => {
  it("loads manual targets from config.toml", () => {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.writeFileSync(
      CONFIG_FILE,
      TOML.stringify({
        targets: [
          {
            id: "manual::pre::model::999",
            source: "manual",
            providerName: "pre",
            model: "model",
            standard: "anthropic",
            onSuccessSec: 60,
            onFailSec: 15,
            enabled: true,
            chartPeriod: "inherit",
            baseUrl: "https://pre.example.com",
            apiKey: "sk-pre",
          },
        ],
      } as never),
      "utf8",
    );
    store.reload();
    const manual = store.list().filter((t: ProbeTarget) => t.source === "manual");
    expect(manual).toHaveLength(1);
    expect(manual[0].providerName).toBe("pre");
    expect(manual[0].standard).toBe("anthropic");
  });

  it("legacy config without standard defaults to openai-responses", () => {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.writeFileSync(
      CONFIG_FILE,
      TOML.stringify({
        targets: [
          {
            id: "manual::legacy",
            source: "manual",
            providerName: "legacy",
            model: "m",
            onSuccessSec: 60,
            onFailSec: 15,
            enabled: true,
            chartPeriod: "inherit",
            baseUrl: "https://legacy.example.com",
            apiKey: "sk-x",
          },
        ],
      } as never),
      "utf8",
    );
    store.reload();
    const t = store.list().find((x: ProbeTarget) => x.id === "manual::legacy");
    expect(t?.standard).toBe("openai-responses");
  });

  it("skips non-manual entries in config.toml", () => {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.writeFileSync(
      CONFIG_FILE,
      TOML.stringify({
        targets: [
          {
            id: "manual::ok",
            source: "manual",
            providerName: "keep",
            model: "m",
            onSuccessSec: 60,
            onFailSec: 15,
            enabled: true,
            chartPeriod: "inherit",
          },
          {
            id: "codex::skip",
            source: "codex",
            providerName: "skip",
            model: "m",
            onSuccessSec: 60,
            onFailSec: 15,
            enabled: true,
            chartPeriod: "inherit",
          },
          {
            id: "agent::skip",
            source: "agent",
            providerName: "skip2",
            model: "m",
            onSuccessSec: 60,
            onFailSec: 15,
            enabled: true,
            chartPeriod: "inherit",
          },
        ],
      } as never),
      "utf8",
    );
    store.reload();
    const manual = store.list().filter((t: ProbeTarget) => t.source === "manual");
    expect(manual).toHaveLength(1);
    expect(manual[0].id).toBe("manual::ok");
  });
});

describe("Store: agent targets never persist", () => {
  it("toggle() on agent does NOT write to config.toml", () => {
    store.create(makeManualInput());
    const before = readConfigTargets();
    const agent = store.list().find((t: ProbeTarget) => t.source === "agent");
    if (agent) {
      store.toggle(agent.id);
      expect(readConfigTargets()).toEqual(before);
    }
  });

  it("togglePause() on agent does NOT write to config.toml", () => {
    store.create(makeManualInput());
    const before = readConfigTargets();
    const agent = store.list().find((t: ProbeTarget) => t.source === "agent");
    if (agent) {
      store.togglePause(agent.id);
      expect(readConfigTargets()).toEqual(before);
    }
  });

  it("remove() on agent does NOT write to config.toml", () => {
    store.create(makeManualInput());
    const before = readConfigTargets();
    const agent = store.list().find((t: ProbeTarget) => t.source === "agent");
    if (agent) {
      store.remove(agent.id);
      expect(readConfigTargets()).toEqual(before);
    }
  });
});

describe("Store: manual target operations persist", () => {
  it("toggle() persists enabled change", () => {
    const target = store.create(makeManualInput({ enabled: true }));
    store.toggle(target.id);
    expect(readConfigTargets()[0].enabled).toBe(false);
  });

  it("togglePause() persists paused change", () => {
    const target = store.create(makeManualInput({ paused: false }));
    store.togglePause(target.id);
    expect(readConfigTargets()[0].paused).toBe(true);
  });

  it("remove() deletes from config.toml", () => {
    const target = store.create(makeManualInput());
    expect(readConfigTargets()).toHaveLength(1);
    store.remove(target.id);
    expect(readConfigTargets()).toHaveLength(0);
  });

  it("update() persists interval changes", () => {
    const target = store.create(makeManualInput({ onSuccessSec: 300 }));
    store.update(target.id, makeManualInput({ onSuccessSec: 120, onFailSec: 10 }));
    const stored = readConfigTargets();
    expect(stored[0].onSuccessSec).toBe(120);
    expect(stored[0].onFailSec).toBe(10);
  });
});

describe("Store: recordResult + nextIntervalMs", () => {
  it("records results and tracks state", () => {
    const target = store.create(makeManualInput());
    const r = store.recordResult(target.id, true, 200, 500, "");
    expect(r?.ok).toBe(true);
    expect(store.get(target.id)?.probeCount).toBe(1);
  });

  it("tracks consecutive failures and resets on ok", () => {
    const target = store.create(makeManualInput());
    store.recordResult(target.id, false, 503, 100, "");
    store.recordResult(target.id, false, 503, 120, "");
    expect(store.get(target.id)?.consecutiveFailures).toBe(2);
    store.recordResult(target.id, true, 200, 90, "");
    expect(store.get(target.id)?.consecutiveFailures).toBe(0);
  });

  it("nextIntervalMs uses onFailSec with failures", () => {
    const target = store.create(makeManualInput({ onSuccessSec: 300, onFailSec: 30 }));
    store.recordResult(target.id, false, 503, 100, "");
    store.recordResult(target.id, false, 503, 100, "");
    store.recordResult(target.id, false, 503, 100, "");
    expect(store.nextIntervalMs(target.id)).toBe(30_000);
  });

  it("nextIntervalMs uses onSuccessSec when last 3 ok", () => {
    const target = store.create(makeManualInput({ onSuccessSec: 300, onFailSec: 30 }));
    store.recordResult(target.id, true, 200, 100, "");
    store.recordResult(target.id, true, 200, 100, "");
    store.recordResult(target.id, true, 200, 100, "");
    expect(store.nextIntervalMs(target.id)).toBe(300_000);
  });
});

describe("Store: config.toml stays clean", () => {
  it("only manual targets after many agent toggles", () => {
    store.create(makeManualInput({ providerName: "M1" }));
    store.create(makeManualInput({ providerName: "M2" }));
    const agentIds = store
      .list()
      .filter((t: ProbeTarget) => t.source === "agent")
      .map((t: ProbeTarget) => t.id);
    for (const id of agentIds) {
      store.toggle(id);
      store.togglePause(id);
    }
    const stored = readConfigTargets();
    expect(stored).toHaveLength(2);
    expect(stored.every((t: any) => t.source === "manual")).toBe(true);
  });
});
