// Boot + config-load tests: initialModel, home_set, TOML decode, first-run
// seeding. These exercise the paths that most user-visible behavior depends on.

import { test, expect } from "bun:test";
import { boot, step, stepCmd, utf8, bytes } from "./helpers.ts";

test("initialModel returns [model, Cmd.none] (boot read is deferred to home_set)", () => {
  const h = boot({ configBytes: bytes("") }); // first-run path
  // First-run seeds exactly one sample endpoint ("OpenAI").
  expect(h.model.states.length).toBe(1);
  expect(utf8(h.model.states[0].endpoint.name)).toBe("OpenAI");
  expect(h.model.route).toBe("wall");
  expect(h.model.running).toBe(true);
  expect(h.model.windowKey).toBe("1h");
});

test("home_set after boot is a no-op (homeDir already set)", () => {
  // boot() already consumed a home_set; a second one returns a bare model
  // (update returns Model, not [Model,Cmd]) — detectable because the wrapper
  // synthesizes a {op:none} Cmd only when update returned a bare model.
  const h = boot({ configBytes: bytes("") });
  const [, cmd] = stepCmd(h, { kind: "home_set", value: bytes("/home/x") });
  expect((cmd as { op: string }).op).toBe("none");
  // HOME value did not change (still the boot value).
  expect(utf8(h.model.homeDir)).toBe("/tmp/fake-home");
});

test("TOML config loads multiple endpoints with all fields", () => {
  const toml = bytes(
    `[[endpoints]]
id = 1
name = "OpenAI"
baseUrl = "https://api.openai.com/v1"
apiKey = "sk-abc"
model = "gpt-4o-mini"
intervalSec = 30

[[endpoints]]
id = 5
name = "Local"
baseUrl = "http://localhost:8000/v1"
apiKey = ""
model = "qwen"
intervalSec = 10
`,
  );
  const h = boot({ configBytes: toml });
  expect(h.model.states.length).toBe(2);
  const [a, b] = h.model.states;
  expect(a.endpoint.id).toBe(1);
  expect(utf8(a.endpoint.name)).toBe("OpenAI");
  expect(utf8(a.endpoint.apiKey)).toBe("sk-abc");
  expect(a.endpoint.intervalSec).toBe(30);
  expect(b.endpoint.id).toBe(5);
  expect(utf8(b.endpoint.model)).toBe("qwen");
  expect(b.endpoint.intervalSec).toBe(10);
  // nextEndpointId is one past the max survivor id.
  expect(h.model.nextEndpointId).toBe(6);
});

test("config_load_failed not_found seeds sample endpoint, clears bootError", () => {
  const h = boot({ configBytes: bytes("") });
  expect(h.model.states.length).toBe(1);
  expect(utf8(h.model.states[0].endpoint.name)).toBe("OpenAI");
  expect(h.model.bootError.length).toBe(0);
});

test("config_load_failed with a real IO error surfaces bootError", () => {
  const h = boot({ configBytes: bytes("") });
  step(h, { kind: "config_load_failed", reason: bytes("io_failed") });
  // config_load_failed always seeds the sample; bootError reflects the reason
  // only when it's NOT not_found.
  // (Re-dispatching after boot exercises the path with a non-not_found reason.)
  expect(h.model.bootError.length).toBeGreaterThan(0);
});

test("intervalSec is clamped to [5, 3600] on load", () => {
  const toml = bytes(
    `[[endpoints]]
id = 1
name = "x"
baseUrl = "u"
apiKey = ""
model = "m"
intervalSec = 2
`,
  );
  const h = boot({ configBytes: toml });
  expect(h.model.states[0].endpoint.intervalSec).toBe(5);
});

test("a row missing model defaults to gpt-4o-mini", () => {
  const toml = bytes(
    `[[endpoints]]
id = 1
name = "x"
baseUrl = "u"
apiKey = ""
intervalSec = 30
`,
  );
  const h = boot({ configBytes: toml });
  expect(utf8(h.model.states[0].endpoint.model)).toBe("gpt-4o-mini");
});
