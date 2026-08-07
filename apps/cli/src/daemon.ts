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

import { spawn, execSync, type ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import * as net from "node:net";
import {
  isPortlessInstalled,
  getPortlessStatus,
  registerPortlessAlias,
  removePortlessAlias,
} from "./portless.ts";

// ── Paths ──

function homeDir(): string {
  return process.env.HOME || os.homedir();
}

const DATA_DIR = path.join(homeDir(), ".ai-api-monitor");
const STATE_FILE = path.join(DATA_DIR, "daemon.json");
const LOG_FILE = path.join(DATA_DIR, "daemon.log");

// ── Project paths ──
// Supports two layouts:
//   1. Published npm package: dist/{cli,server,tui} + web/dist/
//   2. Monorepo dev: apps/{cli,server,tui}/src + apps/web/

const ROOT = (() => {
  let dir = import.meta.dirname;
  // Walk up to find pnpm-workspace.yaml (monorepo dev mode).
  for (let i = 0; i < 5; i++) {
    if (fs.existsSync(path.join(dir, "pnpm-workspace.yaml"))) return dir;
    dir = path.dirname(dir);
  }
  // Published package: import.meta.dirname is dist/cli/, ROOT is 2 levels up.
  return path.resolve(import.meta.dirname, "../..");
})();

const IS_MONOREPO = fs.existsSync(path.join(ROOT, "pnpm-workspace.yaml"));

export const SERVER_DIR = IS_MONOREPO
  ? path.join(ROOT, "apps/server")
  : path.join(ROOT, "dist/server");
export const WEB_DIR = IS_MONOREPO ? path.join(ROOT, "apps/web") : path.join(ROOT, "web");
export const TUI_DIR = IS_MONOREPO ? path.join(ROOT, "apps/tui") : path.join(ROOT, "dist/tui");

// Use bun if available (it can run TS directly), otherwise node (needs .js).
export const BUN_BIN = (() => {
  try {
    const bunPath = execSync("which bun", { encoding: "utf8" }).trim();
    if (bunPath) return bunPath;
  } catch {
    /* not found */
  }
  return process.execPath; // node
})();

export const HAS_BUN = BUN_BIN !== process.execPath;
export const SERVER_ENTRY = IS_MONOREPO
  ? HAS_BUN
    ? "src/index.ts"
    : "src/index.ts" // monorepo always has bun
  : "index.js"; // published dist
export const TUI_ENTRY = IS_MONOREPO ? "src/index.ts" : "index.js";
export const VITE_BIN = IS_MONOREPO
  ? path.join(ROOT, "node_modules", ".bin", "vp") // Vite+ binary (replaces vite)
  : ""; // published mode: no vite, serve static

// ── Portless detection ──
// 检测与交互启动逻辑抽离至 ./portless.ts（前台交互必须在 CLI 进程完成，
// daemon 是 detached 无 TTY 进程，无法交互）。此处仅保留运行时探测。

/// portless 代理当前是否就绪（daemon 内调用，此时前台 CLI 已确保其启动）。
function detectPortless(): boolean {
  return isPortlessInstalled() && getPortlessStatus().running;
}

// ── Daemon state ──

export interface DaemonState {
  pid: number;
  serverPort: number;
  webPort: number;
  startedAt: number;
  /// 本地端口 URL —— 始终独立可用（portless 是扩展能力，不可取代本地访问）。
  serverUrl: string;
  webUrl: string;
  /// portless 稳定 .localhost URL —— portless 在用时存在，否则 null。
  portlessServerUrl: string | null;
  portlessWebUrl: string | null;
}

export function readDaemonState(): DaemonState | null {
  try {
    const text = fs.readFileSync(STATE_FILE, "utf8");
    const raw = JSON.parse(text) as Partial<DaemonState>;
    if (
      !raw.pid ||
      !raw.serverPort ||
      !raw.webPort ||
      !raw.startedAt ||
      // 新增字段缺失（旧版 state 文件）→ 视为无效，强制 daemon 重启重写。
      !raw.serverUrl ||
      !raw.webUrl
    ) {
      return null;
    }
    return {
      pid: raw.pid,
      serverPort: raw.serverPort,
      webPort: raw.webPort,
      startedAt: raw.startedAt,
      serverUrl: raw.serverUrl,
      webUrl: raw.webUrl,
      portlessServerUrl: raw.portlessServerUrl ?? null,
      portlessWebUrl: raw.portlessWebUrl ?? null,
    };
  } catch {
    return null;
  }
}

function writeDaemonState(state: DaemonState): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), "utf8");
}

function clearDaemonState(): void {
  try {
    fs.unlinkSync(STATE_FILE);
  } catch {
    /* already gone */
  }
}

/// Check if a process with the given PID is alive.
function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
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

/// Check if a specific port is free (not in use).
function isPortFree(port: number): boolean {
  try {
    const tester = net.createServer().listen(port, "localhost");
    tester.close();
    return true;
  } catch {
    return false;
  }
}

// ── Server readiness ──

async function waitForServer(url: string, timeoutMs = 15_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/targets`);
      if (res.ok) return true;
    } catch {
      /* not ready */
    }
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

  // ── Port allocation: prefer restart env vars → previous state → random ──
  const restartServerPort = Number(process.env._RESTART_SERVER_PORT) || 0;
  const restartWebPort = Number(process.env._RESTART_WEB_PORT) || 0;
  const prevState = readDaemonState();
  const serverPort =
    restartServerPort && isPortFree(restartServerPort)
      ? restartServerPort
      : prevState?.serverPort && isPortFree(prevState.serverPort)
        ? prevState.serverPort
        : pickFreePort();
  const webPort =
    restartWebPort && isPortFree(restartWebPort)
      ? restartWebPort
      : prevState?.webPort && isPortFree(prevState.webPort)
        ? prevState.webPort
        : pickFreePort();

  // Open log file for child output.
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const logStream = fs.createWriteStream(LOG_FILE, { flags: "a" });
  const ts = () => new Date().toISOString();
  logStream.write(`\n${ts()} === Daemon starting (pid=${process.pid}) ===\n`);

  // ── Portless: if proxy ready, register aliases for stable .localhost URLs ──
  // portless 是扩展能力：本地端口始终独立监听，portless URL 仅作展示增强。
  // 前台 CLI 在启动 daemon 前已交互确认 portless 就绪，此处直接探测即可。
  const usePortless = detectPortless();
  let portlessServerUrl: string | null = null;
  let portlessWebUrl: string | null = null;
  if (usePortless) {
    portlessServerUrl = registerPortlessAlias("server", serverPort);
    portlessWebUrl = registerPortlessAlias("web", webPort);
    logStream.write(`${ts()} Portless: server=${portlessServerUrl}, web=${portlessWebUrl}\n`);
  }

  // 本地端口 URL —— 内部健康检查 / 轮询 / 用户访问始终走这里，永不被 portless 取代。
  const serverUrl = `http://localhost:${serverPort}`;
  const webUrl = `http://localhost:${webPort}`;
  // 展示 URL：portless 在用时优先展示稳定 .localhost URL（tray、open web）。
  const displayWebUrl = portlessWebUrl ?? webUrl;

  const children: ChildProcess[] = [];
  let exiting = false;

  function cleanup() {
    if (exiting) return;
    exiting = true;
    logStream.write(`${ts()} Daemon shutting down…\n`);
    for (const child of children) {
      try {
        child.kill("SIGTERM");
      } catch {
        /* dead */
      }
    }
    setTimeout(() => {
      for (const child of children) {
        try {
          if (!child.killed) child.kill("SIGKILL");
        } catch {
          /* dead */
        }
      }
      // Clean up portless aliases if they were registered.
      if (usePortless) {
        removePortlessAlias("server");
        removePortlessAlias("web");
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
  const serverChild = spawn(BUN_BIN, [SERVER_ENTRY], {
    cwd: SERVER_DIR,
    env: { ...process.env, PORT: String(serverPort) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(serverChild);
  serverChild.stdout?.on("data", (d: Buffer) => logStream.write(`[server] ${String(d)}`));
  serverChild.stderr?.on("data", (d: Buffer) => logStream.write(`[server] ${String(d)}`));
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
  // Monorepo dev mode: spawn vite dev server.
  // Published mode: skip (web is served statically by the server itself).
  if (IS_MONOREPO && VITE_BIN) {
    logStream.write(`${ts()} Starting web (vite dev) on port ${webPort}…\n`);
    const webChild = spawn(VITE_BIN, ["-C", "apps/web", "dev", "--port", String(webPort)], {
      cwd: ROOT,
      env: { ...process.env, BROWSER: "none", API_MONITOR_SERVER_PORT: String(serverPort) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.push(webChild);
    webChild.stdout?.on("data", (d: Buffer) => logStream.write(`[web] ${String(d)}`));
    webChild.stderr?.on("data", (d: Buffer) => logStream.write(`[web] ${String(d)}`));
    webChild.on("exit", (code) => {
      logStream.write(`${ts()} [web] exited (code=${code})\n`);
    });
  } else {
    // Published mode: web served statically by server (web/dist/ served by Hono).
    // The webPort is still the server port in this mode.
    logStream.write(`${ts()} Web: static files served by server (published mode).\n`);
  }

  // 4. Create tray (optional, non-fatal).
  try {
    const { createStatusTray, startStatusPolling } = await import("./tray.ts");
    const trayHandle = await createStatusTray(
      displayWebUrl,
      () => {
        void import("node:child_process").then(({ exec }) => exec(`open ${displayWebUrl}`));
      },
      () => cleanup(),
    );
    startStatusPolling(serverUrl, async (s) => {
      await trayHandle.setStatus(s);
    });
    logStream.write(`${ts()} Tray created.\n`);
  } catch (e) {
    logStream.write(`${ts()} Tray unavailable (${e instanceof Error ? e.message : String(e)}).\n`);
  }

  // 5. Write state file.
  //    本地端口 URL (serverUrl/webUrl) 始终写入；portless URL 独立字段，可能为 null。
  writeDaemonState({
    pid: process.pid,
    serverPort,
    webPort,
    startedAt: Date.now(),
    serverUrl,
    webUrl,
    portlessServerUrl,
    portlessWebUrl,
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
  // In monorepo: apps/cli/src/index.ts. In published: dist/cli/index.js.
  const daemonEntry = IS_MONOREPO
    ? path.join(ROOT, "apps/cli/src/index.ts")
    : path.join(ROOT, "dist/cli/index.js");
  const child = spawn(BUN_BIN, [daemonEntry, "--daemon"], {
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
      console.log(
        `Daemon started (pid=${state.pid}, server=:${state.serverPort}, web=:${state.webPort}).`,
      );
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
  try {
    process.kill(state.pid, "SIGKILL");
  } catch {
    /* dead */
  }
  clearDaemonState();
  console.log("Daemon killed.");
}

/// Restart the daemon.
export async function restartDaemon(): Promise<DaemonState> {
  // Save ports before stop so the new daemon can reuse them.
  const prev = readDaemonState();
  await stopDaemon();
  // Pass saved ports via env so runDaemon can prefer them.
  if (prev) {
    process.env._RESTART_SERVER_PORT = String(prev.serverPort);
    process.env._RESTART_WEB_PORT = String(prev.webPort);
  }
  return startDaemon();
}

/// Ensure daemon is running; start if needed. Returns localhost + display URLs.
/// - `serverUrl`/`webUrl`: 本地端口 URL（始终可用，内部通信与保底访问）。
/// - `displayServerUrl`/`displayWebUrl`: 展示 URL —— portless 在用时为稳定 .localhost URL，
///   否则退化为本地端口 URL。
export async function ensureDaemon(): Promise<{
  serverUrl: string;
  webUrl: string;
  displayServerUrl: string;
  displayWebUrl: string;
}> {
  let state = getDaemonState();
  if (!state) {
    state = await startDaemon();
  }
  return {
    serverUrl: state.serverUrl,
    webUrl: state.webUrl,
    displayServerUrl: state.portlessServerUrl ?? state.serverUrl,
    displayWebUrl: state.portlessWebUrl ?? state.webUrl,
  };
}
