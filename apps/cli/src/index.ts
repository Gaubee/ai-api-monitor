/*
 * CLI entry — routes subcommands to daemon management or TUI launch.
 *
 *   ai-api-monitor              → ensureDaemon() + TUI (foreground)
 *   ai-api-monitor tui          → same as above (explicit)
 *   ai-api-monitor web          → ensureDaemon() (no TUI, prints web URL)
 *   ai-api-monitor daemon start → start daemon background process
 *   ai-api-monitor daemon stop  → stop daemon
 *   ai-api-monitor daemon restart
 *   ai-api-monitor daemon status
 *   ai-api-monitor --help
 *   ai-api-monitor --daemon     → internal: run as daemon process
 */

import { spawn } from "node:child_process";
import * as fs from "node:fs";
import {
  ensureDaemon,
  startDaemon,
  stopDaemon,
  restartDaemon,
  getDaemonState,
  isDaemonRunning,
  runDaemon,
  BUN_BIN,
  TUI_DIR,
  TUI_ENTRY,
} from "./daemon.ts";

function printHelp(): void {
  console.log(`
API Monitor CLI

Usage:
  ai-api-monitor              Launch TUI (starts daemon if needed)
  ai-api-monitor tui          Same as above (explicit)
  ai-api-monitor web          Start daemon + print web URL (no TUI)
  ai-api-monitor daemon start    Start daemon in background
  ai-api-monitor daemon stop     Stop daemon
  ai-api-monitor daemon restart  Restart daemon
  ai-api-monitor daemon status   Show daemon status
  ai-api-monitor --help          Show this help

The daemon runs server + web + system tray. Multiple TUI sessions share one daemon.
Logs: ~/.ai-api-monitor/daemon.log
`);
}

/// Spawn the TUI as a foreground process connected to the daemon's WS.
function launchTui(serverUrl: string, wsUrl: string, webUrl: string): void {
  const child = spawn(BUN_BIN, [TUI_ENTRY], {
    cwd: TUI_DIR,
    env: {
      ...process.env,
      SERVER_URL: serverUrl,
      WS_URL: wsUrl,
      WEB_URL: webUrl,
    },
    stdio: "inherit",
  });
  child.on("exit", (code) => {
    process.exit(code ?? 0);
  });
}

async function main() {
  const args = process.argv.slice(2);

  // Internal: run as daemon process.
  if (args.includes("--daemon")) {
    await runDaemon();
    return;
  }

  if (args.includes("--help") || args.includes("-h")) {
    printHelp();
    return;
  }

  const cmd = args[0] ?? "tui";

  // ── daemon subcommands ──
  if (cmd === "daemon") {
    const action = args[1] ?? "status";

    if (action === "start") {
      await startDaemon();
    } else if (action === "stop") {
      await stopDaemon();
    } else if (action === "restart") {
      await restartDaemon();
    } else if (action === "status") {
      const state = getDaemonState();
      if (state && isDaemonRunning()) {
        const uptime = Math.round((Date.now() - state.startedAt) / 1000);
        console.log(`Daemon running:
  PID:       ${state.pid}
  Web:       ${state.webUrl}  (port ${state.webPort})
  Server:    ${state.serverUrl}  (internal, port ${state.serverPort})
  Uptime:    ${uptime}s`);
      } else {
        console.log("Daemon is not running.");
      }
    } else {
      console.error(`Unknown daemon action: ${action}`);
      console.error("Available: start, stop, restart, status");
      process.exit(1);
    }
    return;
  }

  // ── web mode ──
  if (cmd === "web") {
    const { serverUrl, webUrl } = await ensureDaemon();
    console.log(`\n  Web UI: ${webUrl}`);
    console.log(`  API:    ${serverUrl}  (internal, proxied via web)`);
    console.log(`\n  Press Ctrl+C to stop this terminal (daemon continues in background).\n`);
    // Keep the terminal attached so the user can Ctrl+C.
    // The daemon itself runs independently.
    return;
  }

  // ── tui mode (default) ──
  if (cmd === "tui" || cmd === undefined) {
    // Verify TUI directory exists.
    if (!fs.existsSync(TUI_DIR)) {
      console.error(`TUI directory not found: ${TUI_DIR}`);
      process.exit(1);
    }

    const { serverUrl, webUrl } = await ensureDaemon();
    const wsUrl = serverUrl.replace("http", "ws") + "/ws";

    console.log("Launching TUI…");
    launchTui(serverUrl, wsUrl, webUrl);
    return;
  }

  // Unknown command.
  console.error(`Unknown command: ${cmd}`);
  printHelp();
  process.exit(1);
}

main().catch((err) => {
  console.error("CLI error:", err);
  process.exit(1);
});
