/*
 * CLI — unified entry point that orchestrates server + web + tui.
 *
 * Intent (orthogonal): process lifecycle management.
 *   `api-monitor`          → spawn server + web (no browser) + tui (foreground)
 *   `api-monitor web`      → spawn server + web only (opens nothing, user visits manually)
 *   `api-monitor --help`   → usage
 *
 * All child processes run in the same process group. On SIGINT/SIGTERM the
 * entire group is killed for a clean exit.
 */

import { spawn, type ChildProcess } from "node:child_process";
import * as path from "node:path";
import * as fs from "node:fs";
import * as net from "node:net";

/// Resolve project root by walking up from this file to find pnpm-workspace.yaml.
function findProjectRoot(): string {
  let dir = import.meta.dirname;
  for (let i = 0; i < 5; i++) {
    if (fs.existsSync(path.join(dir, "pnpm-workspace.yaml"))) return dir;
    dir = path.dirname(dir);
  }
  return path.resolve(import.meta.dirname, "../..");
}

const ROOT = findProjectRoot();
const SERVER_DIR = path.join(ROOT, "apps/server");
const WEB_DIR = path.join(ROOT, "apps/web");
const TUI_DIR = path.join(ROOT, "apps/tui");

/// Pick a random free port. Used for both server and web to avoid conflicts.
function pickFreePort(): number {
  const server = net.createServer();
  server.listen(0, "localhost");
  const port = server.address() && typeof server.address() === "object"
    ? (server.address() as net.AddressInfo).port
    : 0;
  server.close();
  return port;
}

// Use env override or pick a random free port.
const PORT = process.env.PORT ?? String(pickFreePort());
const WEB_PORT = process.env.WEB_PORT ?? String(pickFreePort());

/// The absolute path to the bun binary (process.execPath when running under bun).
const BUN_BIN = process.execPath;
/// Direct path to the vite binary in the web app's node_modules/.bin.
const VITE_BIN = path.join(WEB_DIR, "node_modules", ".bin", "vite");

const children: ChildProcess[] = [];
let exiting = false;

let trayHandle: { setStatus: (s: { okCount: number; totalCount: number; connected: boolean }) => Promise<void>; destroy: () => Promise<void> } | null = null;

function cleanup() {
  if (exiting) return;
  exiting = true;
  // Destroy tray first (async but don't block exit).
  if (trayHandle) void trayHandle.destroy().catch(() => {});
  for (const child of children) {
    try { child.kill("SIGTERM"); } catch { /* already dead */ }
  }
  setTimeout(() => {
    for (const child of children) {
      try { if (!child.killed) child.kill("SIGKILL"); } catch { /* dead */ }
    }
    process.exit(0);
  }, 1000);
}

process.on("SIGINT", cleanup);
process.on("SIGTERM", cleanup);

/// Spawn a child process. Foreground (bg=false) inherits stdio for the TUI;
/// background (bg=true) pipes stdout/stderr for log relay.
function spawnChild(
  cmd: string,
  args: string[],
  opts: { cwd: string; env?: NodeJS.ProcessEnv; bg?: boolean; label?: string },
): ChildProcess {
  const label = opts.label ?? cmd;
  const child = spawn(cmd, args, {
    cwd: opts.cwd,
    env: { ...process.env, ...opts.env },
    stdio: opts.bg ? ["ignore", "pipe", "pipe"] : "inherit",
    detached: false,
  });
  children.push(child);

  if (opts.bg) {
    child.stdout?.on("data", (data: Buffer) => {
      const lines = data.toString().trim();
      if (lines) lines.split("\n").forEach((l) => console.log(`[${label}] ${l}`));
    });
    child.stderr?.on("data", (data: Buffer) => {
      const lines = data.toString().trim();
      if (lines) lines.split("\n").forEach((l) => console.error(`[${label}] ${l}`));
    });
  }

  child.on("exit", (code, signal) => {
    if (!exiting) {
      console.error(`\n[${label}] exited (code=${code} signal=${signal})`);
      cleanup();
    }
  });

  return child;
}

/// Wait for the server to respond on /api/targets (poll every 500ms, timeout 15s).
async function waitForServer(url: string): Promise<boolean> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/targets`);
      if (res.ok) return true;
    } catch { /* not ready */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

function printHelp() {
  console.log(`
API Monitor CLI

Usage:
  api-monitor          Start everything: server + web (background) + tui (foreground)
  api-monitor web      Start server + web only (no tui)
  api-monitor --help   Show this help

Keys (in TUI):
  q / Ctrl+C           Quit
  ↑ / ↓                Scroll target list
  1-7                  Switch chart window (1h, 3h, 12h, 1d, 3d, 7d)
  n                    Toggle recovery notifications

The web UI port and server port are auto-selected (random free ports).
Set PORT / WEB_PORT env vars to override.
`);
}

async function main() {
  const args = process.argv.slice(2);

  if (args.includes("--help") || args.includes("-h")) {
    printHelp();
    return;
  }

  const mode = args[0] ?? "tui"; // "tui" | "web"
  const serverUrl = `http://localhost:${PORT}`;
  const wsUrl = `ws://localhost:${PORT}/ws`;
  console.log(`Server port: ${PORT} · Web port: ${WEB_PORT}`);

  // Verify directories exist.
  for (const [label, dir] of [["server", SERVER_DIR], ["web", WEB_DIR], ["tui", TUI_DIR]] as const) {
    if (!fs.existsSync(dir)) {
      console.error(`\n  ✗ ${label} directory not found: ${dir}`);
      console.error(`    Run this command from the project root.\n`);
      process.exit(1);
    }
  }

  console.log("Starting server…");
  spawnChild(BUN_BIN, ["src/index.ts"], {
    cwd: SERVER_DIR,
    env: { PORT, PATH: process.env.PATH ?? "" },
    bg: true,
    label: "server",
  });

  // Wait for server to be ready.
  console.log(`Waiting for server at ${serverUrl}…`);
  const ok = await waitForServer(serverUrl);
  if (!ok) {
    console.error("\n  ✗ Server failed to start within 15s. Check for errors above.\n");
    cleanup();
    process.exit(1);
  }
  console.log("Server ready.");

  // Create system tray (status icon + menu).
  const webUrl = `http://localhost:${WEB_PORT}`;
  try {
    const { createStatusTray, startStatusPolling } = await import("./tray.ts");
    trayHandle = await createStatusTray(webUrl, () => {
      import("node:child_process").then(({ exec }) => exec(`open ${webUrl}`));
    }, () => {
      cleanup();
    });
    startStatusPolling(serverUrl, async (s) => { await trayHandle?.setStatus(s); });
    console.log("Tray icon created.");
  } catch (e) {
    console.log(`Tray unavailable (${e instanceof Error ? e.message : "unknown"}). Running without tray.`);
  }

  if (mode === "web") {
    console.log("Starting web (no browser auto-open)…");
    spawnChild(VITE_BIN, ["--port", WEB_PORT], {
      cwd: WEB_DIR,
      env: { BROWSER: "none", API_MONITOR_SERVER_PORT: PORT, PATH: process.env.PATH ?? "" },
      label: "web",
    });
    console.log(`\n  Web UI: http://localhost:${WEB_PORT}`);
    console.log("  Press Ctrl+C to stop.\n");
  } else {
    // Default: tui mode. Start web in background, then tui in foreground.
    console.log("Starting web (background, no browser auto-open)…");
    spawnChild(VITE_BIN, ["--port", WEB_PORT], {
      cwd: WEB_DIR,
      env: { BROWSER: "none", API_MONITOR_SERVER_PORT: PORT, PATH: process.env.PATH ?? "" },
      bg: true,
      label: "web",
    });

    console.log("Starting TUI…\n");
    // TUI runs in the foreground (inherited stdio). Pass server/ws URLs.
    const tuiChild = spawnChild(BUN_BIN, ["src/index.ts"], {
      cwd: TUI_DIR,
      env: { SERVER_URL: serverUrl, WS_URL: wsUrl, PATH: process.env.PATH ?? "" },
      label: "tui",
    });
    tuiChild.on("exit", () => {
      console.log("\nTUI closed.");
      cleanup();
    });
  }
}

main().catch((err) => {
  console.error("CLI fatal error:", err);
  cleanup();
  process.exit(1);
});
