import { describe, it, expect } from "vite-plus/test";
import {
  buildRequestBody,
  responsesUrl,
  authHeader,
  PROBE_HEADERS,
  PROBE_TIMEOUT_MS,
} from "../probe.ts";

describe("buildRequestBody", () => {
  it("builds a valid JSON body with the model", () => {
    const body = buildRequestBody("gpt-4o-mini");
    const parsed = JSON.parse(body);
    expect(parsed.model).toBe("gpt-4o-mini");
    expect(parsed.input).toBe("ping");
    expect(parsed.stream).toBe(false);
    expect(parsed.max_output_tokens).toBe(1);
    expect(parsed.reasoning.effort).toBe("minimal");
  });

  it("handles special characters in model name", () => {
    const body = buildRequestBody("glm-5.2[1m]");
    expect(JSON.parse(body).model).toBe("glm-5.2[1m]");
  });
});

describe("responsesUrl", () => {
  it("appends /responses to base URL", () => {
    expect(responsesUrl("https://api.openai.com/v1")).toBe("https://api.openai.com/v1/responses");
  });

  it("trims trailing slash", () => {
    expect(responsesUrl("https://api.openai.com/v1/")).toBe("https://api.openai.com/v1/responses");
  });

  it("handles localhost with port", () => {
    expect(responsesUrl("http://localhost:3000/v1")).toBe("http://localhost:3000/v1/responses");
  });
});

describe("authHeader", () => {
  it("returns Bearer header when apiKey is non-empty", () => {
    const h = authHeader("sk-test123");
    expect(h.authorization).toBe("Bearer sk-test123");
  });

  it("returns empty object when apiKey is empty", () => {
    expect(authHeader("")).toEqual({});
  });
});

describe("constants", () => {
  it("PROBE_HEADERS has content-type json", () => {
    expect(PROBE_HEADERS["content-type"]).toBe("application/json");
  });

  it("PROBE_TIMEOUT_MS is 30s", () => {
    expect(PROBE_TIMEOUT_MS).toBe(30_000);
  });
});
