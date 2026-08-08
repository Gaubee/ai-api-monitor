import { describe, it, expect } from "vite-plus/test";
import { PROBE_HEADERS, PROBE_TIMEOUT_MS } from "../probe.ts";

describe("constants", () => {
  it("PROBE_HEADERS has content-type json", () => {
    expect(PROBE_HEADERS["content-type"]).toBe("application/json");
  });

  it("PROBE_TIMEOUT_MS is 30s", () => {
    expect(PROBE_TIMEOUT_MS).toBe(30_000);
  });
});
