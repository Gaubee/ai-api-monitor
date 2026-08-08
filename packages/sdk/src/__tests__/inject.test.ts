import { describe, it, expect } from "vite-plus/test";
import { redactHeaders } from "../inject.ts";

describe("redactHeaders", () => {
  it("masks authorization header", () => {
    const out = redactHeaders({ authorization: "Bearer sk-1234567890abcdef" });
    expect(out.authorization).toBe("Bearer s…****");
  });

  it("masks x-api-key header", () => {
    const out = redactHeaders({ "x-api-key": "sk-ant-test1234567890" });
    expect(out["x-api-key"]).toBe("sk-ant-t…****");
  });

  it("passes through non-sensitive headers", () => {
    const out = redactHeaders({ "content-type": "application/json", accept: "*/*" });
    expect(out["content-type"]).toBe("application/json");
    expect(out.accept).toBe("*/*");
  });

  it("masks short keys fully", () => {
    const out = redactHeaders({ authorization: "short" });
    expect(out.authorization).toBe("****");
  });
});
