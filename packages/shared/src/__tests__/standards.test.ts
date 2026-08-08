import { describe, it, expect } from "vite-plus/test";
import {
  STANDARDS,
  STANDARD_LIST,
  STANDARD_VALUES,
  DEFAULT_STANDARD,
  inferStandard,
  resolveStandard,
  geminiProbeUrl,
  openaiResponsesVerdict,
  openaiChatVerdict,
  anthropicVerdict,
  geminiVerdict,
} from "../standards.ts";

// ── 各协议标准的 URL / 请求体 / 鉴权头 ──

describe("openai-responses standard", () => {
  const std = STANDARDS["openai-responses"];

  it("builds /responses URL", () => {
    expect(std.requestUrl("https://api.openai.com/v1")).toBe("https://api.openai.com/v1/responses");
    expect(std.requestUrl("https://api.openai.com/v1/")).toBe(
      "https://api.openai.com/v1/responses",
    );
  });

  it("auto-adds /v1 when base lacks version prefix", () => {
    expect(std.requestUrl("https://my-proxy.example.com")).toBe(
      "https://my-proxy.example.com/v1/responses",
    );
  });

  it("builds minimal probe body with ping + max_output_tokens:1", () => {
    const parsed = JSON.parse(std.buildRequest("gpt-4o-mini"));
    expect(parsed.model).toBe("gpt-4o-mini");
    expect(parsed.input).toBe("ping");
    expect(parsed.max_output_tokens).toBe(1);
    expect(parsed.reasoning.effort).toBe("minimal");
  });

  it("uses Bearer auth", () => {
    expect(std.authHeaders("sk-test").authorization).toBe("Bearer sk-test");
    expect(std.authHeaders("")).toEqual({});
  });
});

describe("openai-chat standard", () => {
  const std = STANDARDS["openai-chat"];

  it("builds /chat/completions URL", () => {
    expect(std.requestUrl("https://api.openai.com/v1")).toBe(
      "https://api.openai.com/v1/chat/completions",
    );
  });

  it("auto-adds /v1 when base lacks version prefix", () => {
    expect(std.requestUrl("https://api.deepseek.com")).toBe(
      "https://api.deepseek.com/v1/chat/completions",
    );
    expect(std.requestUrl("https://api.z.ai/api/paas/v4")).toBe(
      "https://api.z.ai/api/paas/v4/chat/completions",
    );
  });

  it("builds minimal probe body with messages + max_completion_tokens:1", () => {
    const parsed = JSON.parse(std.buildRequest("gpt-4o-mini"));
    expect(parsed.model).toBe("gpt-4o-mini");
    expect(parsed.messages).toEqual([{ role: "user", content: "ping" }]);
    // max_tokens 已 deprecated（o-series 不兼容），改用 max_completion_tokens
    expect(parsed.max_completion_tokens).toBe(1);
    expect(parsed.max_tokens).toBeUndefined();
  });

  it("uses Bearer auth", () => {
    expect(std.authHeaders("sk-test").authorization).toBe("Bearer sk-test");
  });
});

describe("anthropic standard", () => {
  const std = STANDARDS.anthropic;

  it("builds /messages URL with /v1 base", () => {
    expect(std.requestUrl("https://api.anthropic.com/v1")).toBe(
      "https://api.anthropic.com/v1/messages",
    );
  });

  it("auto-adds /v1 when base lacks version prefix (z.ai gateway pattern)", () => {
    // z.ai / 智谱网关 baseUrl 不含 /v1，必须自动补全为 /v1/messages
    expect(std.requestUrl("https://api.z.ai/api/anthropic")).toBe(
      "https://api.z.ai/api/anthropic/v1/messages",
    );
    expect(std.requestUrl("https://open.bigmodel.cn/api/anthropic")).toBe(
      "https://open.bigmodel.cn/api/anthropic/v1/messages",
    );
  });

  it("builds minimal probe body", () => {
    const parsed = JSON.parse(std.buildRequest("claude-3-5-sonnet"));
    expect(parsed.model).toBe("claude-3-5-sonnet");
    expect(parsed.messages).toEqual([{ role: "user", content: "ping" }]);
    expect(parsed.max_tokens).toBe(1);
  });

  it("uses dual auth: x-api-key (official) + Authorization Bearer (z.ai/智谱 gateway)", () => {
    const h = std.authHeaders("sk-ant-test");
    expect(h["x-api-key"]).toBe("sk-ant-test");
    expect(h.authorization).toBe("Bearer sk-ant-test");
    expect(h["anthropic-version"]).toBe("2023-06-01");
  });

  it("still sends anthropic-version when apiKey is empty", () => {
    expect(std.authHeaders("")["anthropic-version"]).toBe("2023-06-01");
  });
});

describe("gemini standard", () => {
  const std = STANDARDS.gemini;

  it("uses x-goog-api-key header (official standard)", () => {
    expect(std.authHeaders("AIza-test")["x-goog-api-key"]).toBe("AIza-test");
  });

  it("authHeaders empty when apiKey is empty", () => {
    expect(std.authHeaders("")).toEqual({});
  });

  it("builds minimal probe body with contents + generationConfig", () => {
    const parsed = JSON.parse(std.buildRequest("gemini-2.0-flash"));
    expect(parsed.contents).toEqual([{ parts: [{ text: "ping" }] }]);
    expect(parsed.generationConfig.maxOutputTokens).toBe(1);
  });

  it("geminiProbeUrl embeds model in path (auth now via header, not query)", () => {
    const url = geminiProbeUrl(
      "https://generativelanguage.googleapis.com/v1beta",
      "gemini-2.0-flash",
    );
    expect(url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent",
    );
  });

  it("geminiProbeUrl URL-encodes special chars in model", () => {
    const url = geminiProbeUrl("https://x/v1beta", "gemini 1.5 pro");
    expect(url).toContain("models/gemini%201.5%20pro:generateContent");
  });
});

// ── 注册表完整性 ──

describe("registry", () => {
  it("STANDARD_VALUES lists all 4 standards", () => {
    expect(STANDARD_VALUES).toHaveLength(4);
    expect(STANDARD_VALUES).toContain("openai-responses");
    expect(STANDARD_VALUES).toContain("openai-chat");
    expect(STANDARD_VALUES).toContain("anthropic");
    expect(STANDARD_VALUES).toContain("gemini");
  });

  it("STANDARD_LIST matches STANDARD_VALUES with labels", () => {
    expect(STANDARD_LIST.map((s) => s.value)).toEqual([...STANDARD_VALUES]);
    for (const s of STANDARD_LIST) expect(s.label.length).toBeGreaterThan(0);
  });

  it("every standard implements all ProbeStandard members", () => {
    for (const id of STANDARD_VALUES) {
      const std = STANDARDS[id];
      expect(std.id).toBe(id);
      expect(typeof std.requestUrl).toBe("function");
      expect(typeof std.buildRequest).toBe("function");
      expect(typeof std.authHeaders).toBe("function");
    }
  });

  it("DEFAULT_STANDARD is openai-responses", () => {
    expect(DEFAULT_STANDARD).toBe("openai-responses");
  });
});

// ── inferStandard 双重推断矩阵 ──

describe("inferStandard", () => {
  describe("kind 维度（优先）", () => {
    it("responses → openai-responses", () => {
      expect(inferStandard("responses")).toBe("openai-responses");
      expect(inferStandard("OpenAI-Responses")).toBe("openai-responses");
    });

    it("chat / openai → openai-chat", () => {
      expect(inferStandard("chat")).toBe("openai-chat");
      expect(inferStandard("openai")).toBe("openai-chat");
      expect(inferStandard("openai-chat")).toBe("openai-chat");
    });

    it("anthropic / claude → anthropic", () => {
      expect(inferStandard("anthropic")).toBe("anthropic");
      expect(inferStandard("Claude")).toBe("anthropic");
    });

    it("gemini / google-generative-ai → gemini", () => {
      expect(inferStandard("gemini")).toBe("gemini");
      expect(inferStandard("google-generative-ai")).toBe("gemini");
      expect(inferStandard("google")).toBe("gemini");
    });

    it("未知 kind 返回 null（落 agent 兜底）", () => {
      // 未知 kind + 未知 agent → DEFAULT
      expect(inferStandard("some-unknown-kind")).toBe(DEFAULT_STANDARD);
    });

    it("kind 前后空白 + 大小写不敏感", () => {
      expect(inferStandard("  Responses  ")).toBe("openai-responses");
    });
  });

  describe("agentId 维度（兜底）", () => {
    it("codex → openai-responses", () => {
      expect(inferStandard(undefined, "codex")).toBe("openai-responses");
      // kind 缺失时 codex 兜底 responses
      expect(inferStandard(undefined, "codex")).toBe("openai-responses");
    });

    it("claude-code → anthropic", () => {
      expect(inferStandard(undefined, "claude-code")).toBe("anthropic");
    });

    it("gemini-cli → gemini", () => {
      expect(inferStandard(undefined, "gemini-cli")).toBe("gemini");
    });

    it("opencode/zcode/pi → openai-chat", () => {
      expect(inferStandard(undefined, "opencode")).toBe("openai-chat");
      expect(inferStandard(undefined, "zcode")).toBe("openai-chat");
      expect(inferStandard(undefined, "pi")).toBe("openai-chat");
    });

    it("未知 agent → DEFAULT_STANDARD", () => {
      expect(inferStandard(undefined, "qoder")).toBe(DEFAULT_STANDARD);
      expect(inferStandard(undefined, "trae")).toBe(DEFAULT_STANDARD);
    });
  });

  describe("kind 优先于 agentId", () => {
    it("codex provider 显式标 chat → openai-chat（不盲信 agent 默认）", () => {
      expect(inferStandard("chat", "codex")).toBe("openai-chat");
    });

    it("claude-code provider 显式标 openai → openai-chat", () => {
      expect(inferStandard("openai", "claude-code")).toBe("openai-chat");
    });
  });

  it("全缺失 → DEFAULT_STANDARD", () => {
    expect(inferStandard()).toBe(DEFAULT_STANDARD);
    expect(inferStandard(undefined, undefined)).toBe(DEFAULT_STANDARD);
  });
});

// ── resolveStandard 安全回退 ──

describe("resolveStandard", () => {
  it("returns valid standard as-is", () => {
    expect(resolveStandard("anthropic")).toBe("anthropic");
  });

  it("falls back to DEFAULT for unknown ids", () => {
    expect(resolveStandard("bogus")).toBe(DEFAULT_STANDARD);
    expect(resolveStandard("")).toBe(DEFAULT_STANDARD);
  });
});

// ── interpretResponse 成功判定（正向证明）──
// 核心防御：代理网关常把上游错误包装成 HTTP 200 + body 错误结构。
// 成功必须由响应体的协议成功标志正向证明，而非仅靠 HTTP 2xx。

describe("openaiResponsesVerdict", () => {
  const v = openaiResponsesVerdict;

  it("200 + {output:[]} → ok", () => {
    expect(v({ status: 200, body: '{"output":[]}' })).toEqual({ ok: true, reason: "" });
  });

  it("200 + 缺 output → fail（捕获网关包装）", () => {
    const r = v({ status: 200, body: '{"success":false,"code":500,"msg":"404 NOT_FOUND"}' });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("404 NOT_FOUND");
  });

  it("401 → fail + 提取 error.message", () => {
    const r = v({ status: 401, body: '{"error":{"message":"Invalid API key"}}' });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("Invalid API key");
  });

  it("200 + 非 JSON → fail", () => {
    expect(v({ status: 200, body: "ok" })).toEqual({ ok: false, reason: "no JSON body" });
  });
});

describe("openaiChatVerdict", () => {
  const v = openaiChatVerdict;

  it("200 + {choices:[]} → ok", () => {
    expect(v({ status: 200, body: '{"choices":[]}' })).toEqual({ ok: true, reason: "" });
  });

  it("200 + 缺 choices → fail（z.ai 网关 case）", () => {
    const r = v({ status: 200, body: '{"success":false,"msg":"upstream error"}' });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("upstream error");
  });

  it("500 + {error:{message}} → fail + 提取", () => {
    const r = v({ status: 500, body: '{"error":{"message":"server down"}}' });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("server down");
  });
});

describe("anthropicVerdict", () => {
  const v = anthropicVerdict;

  it('200 + {type:"message"} → ok', () => {
    expect(v({ status: 200, body: '{"type":"message"}' })).toEqual({ ok: true, reason: "" });
  });

  it("200 + 缺 type:message → fail（z.ai anthropic 网关 case）", () => {
    // 这正是用户报告的 bug：z.ai 返回 {code:500,msg:"404 NOT_FOUND",success:false}
    const r = v({ status: 200, body: '{"code":500,"msg":"404 NOT_FOUND","success":false}' });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("404 NOT_FOUND");
  });

  it("403 + {error:{type}} → fail + 提取 type", () => {
    const r = v({ status: 403, body: '{"error":{"type":"forbidden"}}' });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("forbidden");
  });
});

describe("geminiVerdict", () => {
  const v = geminiVerdict;

  it("200 + {candidates:[]} → ok", () => {
    expect(v({ status: 200, body: '{"candidates":[]}' })).toEqual({ ok: true, reason: "" });
  });

  it("400 + Gemini error 格式 → fail + 提取", () => {
    const r = v({
      status: 400,
      body: '{"error":{"message":"API key not valid","status":"INVALID_ARGUMENT"}}',
    });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("API key not valid");
  });

  it("200 + 缺 candidates → fail", () => {
    expect(v({ status: 200, body: '{"success":false}' }).ok).toBe(false);
  });
});

// ── ProbeStandard.interpretResponse 注册表挂载 ──

describe("STANDARDS interpretResponse wiring", () => {
  it("every standard has interpretResponse", () => {
    for (const id of STANDARD_VALUES) {
      expect(typeof STANDARDS[id].interpretResponse).toBe("function");
    }
  });
});
