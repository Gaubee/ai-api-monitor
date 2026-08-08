import { describe, it, expect, beforeEach, vi, afterEach } from "vite-plus/test";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import type { AppPrefs } from "@api-monitor/shared";

const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "webhook-test-"));
process.env.HOME = TMP_HOME;

const { store } = require("../store.ts");
const { maybeFireWebhook } = require("../webhook.ts");

const TARGET_ID = "test::webhook-target";

function setupTarget(prevOk: boolean): void {
  const states = (store as unknown as { states: Map<string, unknown> }).states;
  states.set(TARGET_ID, {
    target: { id: TARGET_ID, providerName: "test", model: "m" },
    probed: true,
    lastOk: prevOk,
    lastLatencyMs: 200,
    samples: [],
  });
}

const WEBHOOK_PREFS: AppPrefs = {
  notifyEnabled: true,
  webhook: {
    enabled: true,
    url: "https://hook.example.com/notify",
    onFailure: true,
    onRecovery: true,
  },
};

describe("maybeFireWebhook", () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok"));

  beforeEach(() => {
    const s = store as unknown as { states: Map<string, unknown> };
    s.states.clear();
    fetchSpy.mockClear();
  });

  afterEach(() => {
    fetchSpy.mockClear();
  });

  it("fires on failure transition (ok→down)", async () => {
    setupTarget(true); // prevOk = true
    await maybeFireWebhook(TARGET_ID, true, false, WEBHOOK_PREFS);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const call = fetchSpy.mock.calls[0];
    expect(call[0]).toBe("https://hook.example.com/notify");
    const body = JSON.parse(call[1]?.body as string);
    expect(body.event).toBe("failure");
    expect(body.targetId).toBe(TARGET_ID);
  });

  it("fires on recovery transition (down→ok)", async () => {
    setupTarget(false); // prevOk = false
    await maybeFireWebhook(TARGET_ID, false, true, WEBHOOK_PREFS);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string);
    expect(body.event).toBe("recovery");
  });

  it("does NOT fire when state unchanged (ok→ok)", async () => {
    setupTarget(true);
    await maybeFireWebhook(TARGET_ID, true, true, WEBHOOK_PREFS);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("respects onFailure=false", async () => {
    setupTarget(true);
    const prefs = { ...WEBHOOK_PREFS, webhook: { ...WEBHOOK_PREFS.webhook, onFailure: false } };
    await maybeFireWebhook(TARGET_ID, true, false, prefs);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("respects onRecovery=false", async () => {
    setupTarget(false);
    const prefs = { ...WEBHOOK_PREFS, webhook: { ...WEBHOOK_PREFS.webhook, onRecovery: false } };
    await maybeFireWebhook(TARGET_ID, false, true, prefs);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("does not fire when webhook disabled", async () => {
    setupTarget(true);
    const prefs: AppPrefs = {
      notifyEnabled: true,
      webhook: { enabled: false, url: "https://x", onFailure: true, onRecovery: true },
    };
    await maybeFireWebhook(TARGET_ID, true, false, prefs);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("does not fire when url is empty", async () => {
    setupTarget(true);
    const prefs: AppPrefs = {
      notifyEnabled: true,
      webhook: { enabled: true, url: "", onFailure: true, onRecovery: true },
    };
    await maybeFireWebhook(TARGET_ID, true, false, prefs);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("silently swallows fetch errors", async () => {
    setupTarget(true);
    fetchSpy.mockRejectedValueOnce(new Error("network down"));
    await expect(maybeFireWebhook(TARGET_ID, true, false, WEBHOOK_PREFS)).resolves.toBeUndefined();
  });
});
