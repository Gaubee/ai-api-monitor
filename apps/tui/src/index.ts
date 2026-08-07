/*
 * TUI entry — create blessed screen, connect WS client, render dashboard.
 *
 * Intent (orthogonal): bootstrap the terminal app lifecycle.
 * Data comes from ws-client, rendering from dashboard.
 */

import type { Widgets } from "blessed";
import { targetSparkline, type TuiState } from "./ws-client.ts";

const SERVER_URL = process.env.SERVER_URL ?? "http://localhost:3001";
const WS_URL = process.env.WS_URL ?? `ws://localhost:3001/ws`;

/// Non-TTY mode: print a plain-text snapshot to stdout every 3 seconds.
/// Used for CI/headless testing. Enabled when stdout is not a TTY.
function runHeadless(state: TuiState, connected: boolean) {
  const enabled = state.statuses.filter((s) => s.target.enabled);
  const okCount = enabled.filter((s) => s.probed && s.lastOk).length;
  const lines: string[] = [];
  lines.push(
    `API Monitor  ${okCount}/${enabled.length} ok  ${connected ? "live" : "reconnecting"}`,
  );
  lines.push("─".repeat(60));
  for (const s of enabled) {
    const dot = s.target.paused ? "●" : s.probed ? (s.lastOk ? "●" : "●") : "○";
    const status = s.probed ? (s.lastOk ? `${s.lastLatencyMs}ms` : "down") : "—";
    const spark = targetSparkline(
      state,
      s.target.id,
      s.target.chartPeriod === "inherit" ? "1h" : s.target.chartPeriod,
    );
    const bars = spark
      .slice(-50)
      .map((b) => " .:=▓█"[Math.min(b.severity, 5)])
      .join("");
    lines.push(
      `${dot} ${s.target.providerName}/${s.target.model} [${s.target.source}]${s.target.paused ? " [paused]" : ""}`,
    );
    lines.push(`  ${status}  ${bars}`);
    lines.push(
      `  total:${s.probeCount} streak:${s.consecutiveFailures} on-ok:${s.target.onSuccessSec}s on-fail:${s.target.onFailSec}s`,
    );
    lines.push("");
  }
  console.log(lines.join("\n"));
}

async function main() {
  const blessed = (await import("blessed")).default;
  const { createWsClient } = await import("./ws-client.ts");
  const { createDashboard, renderDashboard } = await import("./dashboard.ts");

  // Headless mode: non-TTY stdout (e.g. piped, CI, agent testing).
  if (!process.stdout.isTTY) {
    const client = createWsClient(SERVER_URL, WS_URL);
    client.connect();
    // Print a snapshot on every state change (rate-limited to 1/sec).
    let lastPrint = 0;
    client.onChange(() => {
      const now = Date.now();
      if (now - lastPrint > 1000) {
        lastPrint = now;
        console.log("\x1b[2J\x1b[H"); // clear screen + cursor home
        runHeadless(client.state, client.state.connected);
      }
    });
    setTimeout(() => runHeadless(client.state, client.state.connected), 5000);
    setInterval(() => {}, 1000); // keep alive
    return;
  }

  const screen: Widgets.Screen = blessed.screen({
    smartCSR: true,
    title: "API Monitor",
    fullUnicode: true,
  });

  const widgets = createDashboard(screen);
  const client = createWsClient(SERVER_URL, WS_URL);

  // Global chart window period (1-7 keys cycle presets).
  const periods = ["1h", "3h", "12h", "1d", "3d", "7d"];
  let globalPeriod: string = periods[0];

  let prevTransitionAt = 0;

  function rerender() {
    // Detect a new transition event since last render → emit terminal bell.
    if (
      client.state.notifyEnabled &&
      client.state.lastTransition &&
      client.state.lastTransition.at !== prevTransitionAt
    ) {
      prevTransitionAt = client.state.lastTransition.at;
      // Failure = double bell (urgent), recovery = single bell.
      if (client.state.lastTransition.type === "failure") {
        process.stdout.write("\x07\x07");
      } else {
        process.stdout.write("\x07");
      }
    }
    renderDashboard(widgets, screen, client.state, globalPeriod);
  }

  client.onChange(rerender);

  // Key bindings.
  screen.key(["q", "C-c"], () => process.exit(0));
  screen.key(["n"], () => {
    // 上行 set-prefs：后端广播给所有端（Web/tray 同步）。
    client.setNotifyEnabled(!client.state.notifyEnabled);
  });
  screen.key(["1", "2", "3", "4", "5", "6", "7"], (_ch, key) => {
    const idx = Number(key.name) - 1;
    if (idx >= 0 && idx < periods.length) {
      globalPeriod = periods[idx];
      rerender();
    }
  });

  // Initial render before WS connects.
  rerender();

  // Connect WS.
  client.connect();

  // If WS doesn't connect within 3s, show a hint.
  setTimeout(() => {
    if (!client.state.connected) {
      widgets.header.setContent(
        ` {bold}API Monitor{/}   {yellow-fg}Waiting for server at ${SERVER_URL}…{/}`,
      );
      screen.render();
    }
  }, 3000);
}

main().catch((err) => {
  console.error("TUI fatal error:", err);
  process.exit(1);
});
