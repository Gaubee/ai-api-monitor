import { describe, it, expect, beforeEach, afterAll } from "vite-plus/test";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import {
  defineAdapter,
  readToml,
  interpDollarVar,
  interpBraceEnv,
  readEnvFile,
} from "../agents/factory.ts";
import { kimiAdapter } from "../agents/kimi.ts";
import { reasonixAdapter } from "../agents/reasonix.ts";
import { crushAdapter } from "../agents/crush.ts";

// 临时 HOME 隔离测试
const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "factory-test-"));
process.env.HOME = TMP_HOME;

beforeEach(() => {
  // 每个测试前清空临时 HOME 下的配置
  fs.rmSync(TMP_HOME, { recursive: true, force: true });
  fs.mkdirSync(TMP_HOME, { recursive: true });
});

afterAll(() => {
  process.env.HOME = os.homedir();
  fs.rmSync(TMP_HOME, { recursive: true, force: true });
});

function writeConfig(relPath: string, content: string): void {
  const full = path.join(TMP_HOME, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, "utf8");
}

// ── 共享工具测试 ──

describe("readToml", () => {
  it("parses valid TOML", () => {
    writeConfig(".test/config.toml", 'key = "value"\n[num]\nx = 1\n');
    const result = readToml<{ key: string; num: { x: number } }>(
      path.join(TMP_HOME, ".test/config.toml"),
    );
    expect(result?.key).toBe("value");
    expect(result?.num.x).toBe(1);
  });

  it("returns null for missing file", () => {
    expect(readToml(path.join(TMP_HOME, "nonexistent.toml"))).toBeNull();
  });

  it("returns null for malformed TOML", () => {
    writeConfig(".test/bad.toml", "not valid = {{{");
    expect(readToml(path.join(TMP_HOME, ".test/bad.toml"))).toBeNull();
  });
});

describe("env interpolation", () => {
  it("interpDollarVar resolves $VAR and ${VAR}", () => {
    process.env.TEST_VAR_X = "resolved";
    expect(interpDollarVar("$TEST_VAR_X")).toBe("resolved");
    expect(interpDollarVar("${TEST_VAR_X}")).toBe("resolved");
    expect(interpDollarVar("plain")).toBe("plain");
    process.env.TEST_VAR_X = "";
  });

  it("interpBraceEnv resolves {env:VAR}", () => {
    process.env.TEST_VAR_Y = "envval";
    expect(interpBraceEnv("{env:TEST_VAR_Y}")).toBe("envval");
    expect(interpBraceEnv("prefix-{env:TEST_VAR_Y}-suffix")).toBe("prefix-envval-suffix");
    process.env.TEST_VAR_Y = "";
  });
});

describe("readEnvFile", () => {
  it("parses .env file with quotes and comments", () => {
    writeConfig(".test/.env", "# comment\nKEY1=val1\nKEY2=\"quoted\"\nKEY3='single'\n");
    const env = readEnvFile(path.join(TMP_HOME, ".test/.env"));
    expect(env.KEY1).toBe("val1");
    expect(env.KEY2).toBe("quoted");
    expect(env.KEY3).toBe("single");
  });

  it("returns empty object for missing file", () => {
    expect(readEnvFile(path.join(TMP_HOME, "no/.env"))).toEqual({});
  });
});

// ── defineAdapter 工厂测试 ──

describe("defineAdapter: JSON provider table", () => {
  it("extracts providers from object table", () => {
    writeConfig(
      ".demo/config.json",
      JSON.stringify({
        providers: {
          openai: {
            baseUrl: "https://api.openai.com/v1",
            apiKey: "sk-test",
            models: { "gpt-4o": {} },
          },
        },
      }),
    );

    const adapter = defineAdapter({
      id: "demo",
      name: "Demo",
      configPath: (h) => `${h}/.demo/config.json`,
      table: (cfg) => {
        const p = (cfg as { providers?: Record<string, unknown> })?.providers;
        if (!p) return null;
        return Object.entries(p) as [string, Record<string, unknown>][];
      },
      baseUrl: (e) => (e as { baseUrl?: string }).baseUrl,
      apiKey: { from: "entry", pick: (e) => (e as { apiKey?: string }).apiKey },
      models: (e) => Object.keys((e as { models?: Record<string, unknown> }).models ?? {}),
    });

    const providers = adapter.load();
    expect(providers).toHaveLength(1);
    expect(providers[0].name).toBe("openai");
    expect(providers[0].baseUrl).toBe("https://api.openai.com/v1");
    expect(providers[0].apiKey).toBe("sk-test");
    expect(providers[0].models).toEqual(["gpt-4o"]);
  });

  it("returns [] for missing config", () => {
    const adapter = defineAdapter({
      id: "missing",
      name: "Missing",
      configPath: (h) => `${h}/.nonexistent-xyz/config.json`,
      table: () => null,
      baseUrl: () => undefined,
    });
    expect(adapter.load()).toEqual([]);
  });

  it("skips entries without baseUrl", () => {
    writeConfig(
      ".demo2/config.json",
      JSON.stringify({ providers: { a: { baseUrl: "https://x" }, b: { apiKey: "k" } } }),
    );
    const adapter = defineAdapter({
      id: "demo2",
      name: "Demo2",
      configPath: (h) => `${h}/.demo2/config.json`,
      table: (cfg) => {
        const p = (cfg as { providers?: Record<string, unknown> }).providers;
        if (!p) return null;
        return Object.entries(p) as [string, Record<string, unknown>][];
      },
      baseUrl: (e) => (e as { baseUrl?: string }).baseUrl,
    });
    const providers = adapter.load();
    expect(providers).toHaveLength(1);
    expect(providers[0].name).toBe("a");
  });
});

describe("defineAdapter: env interpolation in apiKey", () => {
  it("resolves $VAR in apiKey", () => {
    process.env.DEMO_KEY = "env-resolved";
    writeConfig(
      ".demo3/config.json",
      JSON.stringify({ providers: { p: { baseUrl: "https://x", apiKey: "$DEMO_KEY" } } }),
    );
    const adapter = defineAdapter({
      id: "demo3",
      name: "Demo3",
      configPath: (h) => `${h}/.demo3/config.json`,
      table: (cfg) => {
        const p = (cfg as { providers?: Record<string, unknown> }).providers;
        if (!p) return null;
        return Object.entries(p) as [string, Record<string, unknown>][];
      },
      baseUrl: (e) => (e as { baseUrl?: string }).baseUrl,
      apiKey: { from: "entry", pick: (e) => (e as { apiKey?: string }).apiKey, interp: "dollar" },
    });
    expect(adapter.load()[0].apiKey).toBe("env-resolved");
    process.env.DEMO_KEY = "";
  });
});

describe("defineAdapter: env-file apiKey (reasonix pattern)", () => {
  it("resolves apiKey from .env file via api_key_env", () => {
    writeConfig(
      ".reasonix/config.toml",
      '[[providers]]\nname = "deepseek"\nbase_url = "https://api.deepseek.com"\nmodel = "deepseek-v4-flash"\napi_key_env = "DEEPSEEK_API_KEY"\n',
    );
    writeConfig(".reasonix/.env", "DEEPSEEK_API_KEY=sk-from-envfile\n");

    const providers = reasonixAdapter.load();
    expect(providers).toHaveLength(1);
    expect(providers[0].baseUrl).toBe("https://api.deepseek.com");
    expect(providers[0].apiKey).toBe("sk-from-envfile");
    expect(providers[0].models).toEqual(["deepseek-v4-flash"]);
  });
});

// ── 具体新 adapter 解析测试 ──

describe("kimiAdapter", () => {
  it("parses ~/.kimi/config.toml providers", () => {
    writeConfig(
      ".kimi/config.toml",
      '[providers.moonshot]\ntype = "kimi"\nbase_url = "https://api.moonshot.cn/v1"\napi_key = "sk-kimi"\n\ndefault_model = "kimi-k3"\n',
    );
    const providers = kimiAdapter.load();
    expect(providers).toHaveLength(1);
    expect(providers[0].baseUrl).toBe("https://api.moonshot.cn/v1");
    expect(providers[0].apiKey).toBe("sk-kimi");
  });

  it("returns [] when config missing", () => {
    expect(kimiAdapter.load()).toEqual([]);
  });
});

describe("crushAdapter", () => {
  it("parses ~/.config/crush/crush.json", () => {
    writeConfig(
      ".config/crush/crush.json",
      JSON.stringify({
        providers: {
          openai: {
            id: "openai",
            name: "OpenAI",
            base_url: "https://api.openai.com/v1",
            type: "openai",
            api_key: "sk-crush",
            models: [{ id: "gpt-4o", name: "GPT-4o" }],
          },
        },
      }),
    );
    const providers = crushAdapter.load();
    expect(providers).toHaveLength(1);
    expect(providers[0].baseUrl).toBe("https://api.openai.com/v1");
    expect(providers[0].apiKey).toBe("sk-crush");
    expect(providers[0].kind).toBe("openai");
    expect(providers[0].models).toEqual(["gpt-4o"]);
  });
});
