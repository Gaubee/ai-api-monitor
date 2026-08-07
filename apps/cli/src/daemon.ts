/*
 * daemon — lifecycle management for the API Monitor daemon.
 *
 * The daemon is a singleton background process that owns:
 *   - the Hono server (HTTP + WebSocket)
 *   - the Vite web dev server
 *   - the OpenTray system tray icon
 *
 * State is persisted in ~/.ai-api-monitor/daemon.json so that multiple CLI
 * invocations can discover and reuse a running daemon.
 *
 * Commands:
 *   ai-api-monitor              → ensureDaemon() + spawn TUI (foreground)
 *   ai-api-monitor daemon start → start daemon (background, no TUI)
 *   ai-monitor daemon stop      → stop daemon
 *   ai-api-monitor daemon status→ print daemon state
 */

import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import * as net from "node:net";

// ── Paths ──

function homeDir(): string {
  return process.env.HOME || os.homedir();
}

const DATA_DIR = path.join(homeDir(), ".ai-api-monitor");
const STATE_FILE = path.join(DATA_DIR, "daemon.json");
const LOG_FILE = path.join(DATA_DIR, "daemon.log");

// ── Project paths (resolved from this file) ──

const ROOT = (() => {
  let dir = import.meta.dirname;
  for (let i = 0; i < 5; i++) {
    if (fs.existsSync(path.join(dir, "pnpm-workspace.yaml"))) return dir;
    dir = path.dirname(dir);
  }
  return path.resolve(import.meta.dirname, "../..");
})();

export const SERVER_DIR = path.join(ROOT, "apps/server");
export const WEB_DIR = path.join(ROOT, "apps/web");
export const TUI_DIR = path.join(ROOT, "apps/tui");
export const BUN_BIN = process.execPath;
export const VITE_BIN = path.join(WEB_DIR, "node_modules", ".bin", "vite");

// ── Daemon state ──

export interface DaemonState {
  pid: number;
  serverPort: number;
  webPort: number;
  startedAt: number;
}

export function readDaemonState(): DaemonState | null {
  try {
    const text = fs.readFileSync(STATE_FILE, "utf8");
    return JSON.parse(text) as DaemonState;
  } catch {
    return null;
  }
}

function writeDaemonState(state: DaemonState): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), "utf8");
}

function clearDaemonState(): void {
  try { fs.unlinkSync(STATE_FILE); } catch { /* already gone */ }
}

/// Check if a process with the given PID is alive.
function isPidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch { return false; }
}

/// Is the daemon currently running? Reads daemon.json + verifies pid.
export function isDaemonRunning(): boolean {
  const state = readDaemonState();
  if (!state) return false;
  if (!isPidAlive(state.pid)) {
    clearDaemonState(); // stale state file
    return false;
  }
  return true;
}

/// Get the running daemon's state, or null.
export function getDaemonState(): DaemonState | null {
  return isDaemonRunning() ? readDaemonState() : null;
}

// ── Port allocation ──

function pickFreePort(): number {
  const server = net.createServer();
  server.listen(0, "localhost");
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  server.close();
  return port;
}

// ── Server readiness ──

async function waitForServer(url: string, timeoutMs = 15_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/targets`);
      if (res.ok) return true;
    } catch { /* not ready */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

// ── Daemon process entry point ──
// This function runs INSIDE the daemon process (spawned detached).
// It is triggered when the CLI is invoked with the hidden `--daemon` flag.

export async function runDaemon(): Promise<void> {
  // Single-instance guard: if another daemon is running, exit.
  if (isDaemonRunning()) {
    console.error("Daemon already running. Exiting.");
    process.exit(0);
  }

  const serverPort = pickFreePort();
  const webPort = pickFreePort();
  const serverUrl = `http://localhost:${serverPort}`;

  // Open log file for child output.
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const logStream = fs.createWriteStream(LOG_FILE, { flags: "a" });
  const ts = () => new Date().toISOString();
  logStream.write(`\n${ts()} === Daemon starting (pid=${process.pid}) ===\n`);

  const children: ChildProcess[] = [];
  let exiting = false;

  function cleanup() {
    if (exiting) return;
    exiting = true;
    logStream.write(`${ts()} Daemon shutting down…\n`);
    for (const child of children) {
      try { child.kill("SIGTERM"); } catch { /* dead */ }
    }
    setTimeout(() => {
      for (const child of children) {
        try { if (!child.killed) child.kill("SIGKILL"); } catch { /* dead */ }
      }
      clearDaemonState();
      logStream.write(`${ts()} Daemon stopped.\n`);
      logStream.end();
      process.exit(0);
    }, 1500);
  }

  process.on("SIGTERM", cleanup);
  process.on("SIGINT", cleanup);
  process.on("exit", () => clearDaemonState());

  // 1. Spawn server.
  logStream.write(`${ts()} Starting server on port ${serverPort}…\n`);
  const serverChild = spawn(BUN_BIN, ["src/index.ts"], {
    cwd: SERVER_DIR,
    env: { ...process.env, PORT: String(serverPort) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(serverChild);
  serverChild.stdout?.on("data", (d: Buffer) => logStream.write(`[server] ${d}`));
  serverChild.stderr?.on("data", (d: Buffer) => logStream.write(`[server] ${d}`));
  serverChild.on("exit", (code) => {
    logStream.write(`${ts()} [server] exited (code=${code})\n`);
    cleanup();
  });

  // 2. Wait for server.
  const ready = await waitForServer(serverUrl);
  if (!ready) {
    logStream.write(`${ts()} Server failed to start. Aborting.\n`);
    cleanup();
    process.exit(1);
  }
  logStream.write(`${ts()} Server ready.\n`);

  // 3. Spawn web.
  logStream.write(`${ts()} Starting web on port ${webPort}…\n`);
  const webChild = spawn(VITE_BIN, ["--port", String(webPort)], {
    cwd: WEB_DIR,
    env: { ...process.env, BROWSER: "none", API_MONITOR_SERVER_PORT: String(serverPort) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(webChild);
  webChild.stdout?.on("data", (d: Buffer) => logStream.write(`[web] ${d}`));
  webChild.stderr?.on("data", (d: Buffer) => logStream.write(`[web] ${d}`));
  webChild.on("exit", (code) => {
    logStream.write(`${ts()} [web] exited (code=${code})\n`);
    // Web is non-critical — don't kill daemon if web crashes.
  });

  // 4. Create tray (optional, non-fatal).
  try {
    const { createStatusTray, startStatusPolling } = await import("./tray.ts");
    const trayHandle = await createStatusTray(
      `http://localhost:${webPort}`,
      () => {
        import("node:child_process").then(({ exec }) => exec(`open http://localhost:${webPort}`));
      },
      () => cleanup(),
    );
    startStatusPolling(serverUrl, async (s) => { await trayHandle.setStatus(s); });
    logStream.write(`${ts()} Tray created.\n`);
  } catch (e) {
    logStream.write(`${ts()} Tray unavailable (${e instanceof Error ? e.message : e}).\n`);
  }

  // 5. Write state file.
  writeDaemonState({
    pid: process.pid,
    serverPort,
    webPort,
    startedAt: Date.now(),
  });
  logStream.write(`${ts()} Daemon ready. state written to ${STATE_FILE}\n`);

  // 6. Keep alive.
  setInterval(() => {}, 60_000);
}

// ── CLI-side daemon management ──
// These functions are called from the foreground CLI process.

/// Spawn a new daemon process (detached, background).
export async function startDaemon(): Promise<DaemonState> {
  if (isDaemonRunning()) {
    const existing = readDaemonState()!;
    console.log(`Daemon already running (pid=${existing.pid}).`);
    return existing;
  }

  console.log("Starting daemon…");
  const child = spawn(BUN_BIN, [path.join(ROOT, "apps/cli/src/index.ts"), "--daemon"], {
    cwd: ROOT,
    env: { ...process.env },
    stdio: "ignore",
    detached: true,
  });
  child.unref();

  // Wait for daemon.json to appear (daemon writes it when ready).
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 500));
    const state = readDaemonState();
    if (state && isPidAlive(state.pid)) {
      console.log(`Daemon started (pid=${state.pid}, server=:${state.serverPort}, web=:${state.webPort}).`);
      return state;
    }
  }

  throw new Error("Daemon failed to start within 20s. Check ~/.ai-api-monitor/daemon.log");
}

/// Stop the running daemon.
export async function stopDaemon(): Promise<void> {
  const state = readDaemonState();
  if (!state) {
    console.log("Daemon is not running.");
    return;
  }
  if (!isPidAlive(state.pid)) {
    clearDaemonState();
    console.log("Daemon was not running (stale state cleared).");
    return;
  }

  console.log(`Stopping daemon (pid=${state.pid})…`);
  process.kill(state.pid, "SIGTERM");

  // Wait for daemon.json to be deleted.
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 300));
    if (!fs.existsSync(STATE_FILE)) {
      console.log("Daemon stopped.");
      return;
    }
  }

  // Force kill.
  console.log("Daemon did not stop gracefully, force killing…");
  try { process.kill(state.pid, "SIGKILL"); } catch { /* dead */ }
  clearDaemonState();
  console.log("Daemon killed.");
}

/// Restart the daemon.
export async function restartDaemon(): Promise<DaemonState> {
  await stopDaemon();
  return startDaemon();
}

/// Ensure daemon is running; start if needed. Returns server + web URLs.
export async function ensureDaemon(): Promise<{ serverUrl: string; webUrl: string }> {
  let state = getDaemonState();
  if (!state) {
    state = await startDaemon();
  }
  return {
    serverUrl: `http://localhost:${state.serverPort}`,
    webUrl: `http://localhost:${state.webPort}`,
  };
}
