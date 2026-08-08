import { describe, expect, it } from "vite-plus/test";
import type { CommandRunner } from "../open-or-focus-web.ts";
import { openOrFocusWeb } from "../open-or-focus-web.ts";

interface Call {
  command: string;
  args: readonly string[];
}

function runnerWith(outputs: string[]): { run: CommandRunner; calls: Call[] } {
  const calls: Call[] = [];
  const queue = [...outputs];
  return {
    calls,
    run: async (command, args) => {
      calls.push({ command, args });
      return { stdout: queue.shift() ?? "", stderr: "" };
    },
  };
}

describe("openOrFocusWeb: macOS", () => {
  it("focuses an existing Chrome tab without opening a new one", async () => {
    const { run, calls } = runnerWith(["com.google.Chrome\n", "FOUND\n"]);

    const result = await openOrFocusWeb("http://localhost:5173", { platform: "darwin", run });

    expect(result).toEqual({
      action: "focused",
      platform: "darwin",
      browser: "com.google.Chrome",
    });
    expect(calls).toHaveLength(2);
    expect(calls.some((call) => call.command === "/usr/bin/open")).toBe(false);
    expect(calls[1].args.at(-1)).toBe("http://localhost:5173/");
  });

  it("opens through the system handler when the tab is not found", async () => {
    const { run, calls } = runnerWith(["com.apple.Safari\n", "NOT_FOUND\n", ""]);

    const result = await openOrFocusWeb("http://localhost:5173/", { platform: "darwin", run });

    expect(result).toEqual({
      action: "opened",
      platform: "darwin",
      browser: "com.apple.Safari",
      reason: "tab-not-found",
    });
    expect(calls.at(-1)).toEqual({
      command: "/usr/bin/open",
      args: ["http://localhost:5173/"],
    });
  });

  it("falls back for unsupported browsers", async () => {
    const { run, calls } = runnerWith(["org.mozilla.firefox\n", ""]);

    const result = await openOrFocusWeb("https://localhost:5173/path?x=1&y=2", {
      platform: "darwin",
      run,
    });

    expect(result.reason).toBe("browser-unsupported");
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual({
      command: "/usr/bin/open",
      args: ["https://localhost:5173/path?x=1&y=2"],
    });
  });

  it("falls back when AppleScript automation fails", async () => {
    const calls: Call[] = [];
    const run: CommandRunner = async (command, args) => {
      calls.push({ command, args });
      if (calls.length === 1) return { stdout: "com.brave.Browser\n", stderr: "" };
      if (calls.length === 2) throw new Error("-1743 not authorized");
      return { stdout: "", stderr: "" };
    };

    const result = await openOrFocusWeb("http://localhost:5173", { platform: "darwin", run });

    expect(result.reason).toBe("browser-automation-failed");
    expect(calls.at(-1)?.command).toBe("/usr/bin/open");
  });
});

describe("openOrFocusWeb: Windows", () => {
  it("focuses a UI Automation tab without invoking the URL opener", async () => {
    const { run, calls } = runnerWith(["FOUND\r\n"]);

    const result = await openOrFocusWeb("http://localhost:61234", { platform: "win32", run });

    expect(result).toEqual({ action: "focused", platform: "win32" });
    expect(calls).toHaveLength(1);
    expect(calls[0].command).toBe("powershell.exe");
    expect(calls[0].args).toContain("-EncodedCommand");
  });

  it("falls back to the Windows URL handler when no tab is found", async () => {
    const { run, calls } = runnerWith(["NOT_FOUND\r\n", ""]);

    const result = await openOrFocusWeb("http://localhost:61234", { platform: "win32", run });

    expect(result.reason).toBe("tab-not-found");
    expect(calls.at(-1)).toEqual({
      command: "rundll32.exe",
      args: ["url.dll,FileProtocolHandler", "http://localhost:61234/"],
    });
  });
});

describe("openOrFocusWeb: other platforms", () => {
  it("uses xdg-open on Linux", async () => {
    const { run, calls } = runnerWith([""]);

    const result = await openOrFocusWeb("http://localhost:5173", { platform: "linux", run });

    expect(result).toEqual({
      action: "opened",
      platform: "linux",
      reason: "tab-focus-unsupported",
    });
    expect(calls[0]).toEqual({ command: "xdg-open", args: ["http://localhost:5173/"] });
  });

  it("rejects non-web URLs before running a command", async () => {
    const { run, calls } = runnerWith([]);

    await expect(
      openOrFocusWeb("file:///tmp/index.html", { platform: "darwin", run }),
    ).rejects.toThrow("Unsupported Web UI protocol");
    expect(calls).toEqual([]);
  });
});
