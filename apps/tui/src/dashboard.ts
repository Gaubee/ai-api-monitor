/*
 * dashboard — blessed rendering of the read-only TUI dashboard.
 *
 * Intent (orthogonal): render TuiState into a blessed screen layout.
 * No data fetching, no state mutation — pure display.
 *
 * Layout:
 *   ┌ header (title + ok count + connection indicator) ┐
 *   ├ scrollable list of target cards                  ┤
 *   │  each card: status dot + name + model + sparkline │
 *   │             + stats footer                        │
 *   └ help bar (keys)                                   ┘
 */

import blessed from "blessed";
import type { Widgets } from "blessed";
import { targetSparkline, type TuiState, type TargetStatus } from "./ws-client.ts";

// severity → blessed color tag. 0=grey 1=green 2=cyan 3=yellow 4=red 5=red+bold
const SEV_COLOR = ["gray", "green", "cyan", "yellow", "red", "red"];
// Unicode block heights for severity 0-5 (sparkline bars).
// 0=no-data renders as a faint dot so it's visually distinct from green.
const SEV_BLOCK = ["⋅", "▂", "▃", "▄", "▅", "▆"];

function statusDot(s: TargetStatus): string {
  if (s.target.paused) return `{yellow-fg}●{/}`;
  if (!s.probed) return `{gray-fg}○{/}`;
  return s.lastOk ? `{green-fg}●{/}` : `{red-fg}●{/}`;
}

function statusText(s: TargetStatus): string {
  if (!s.probed) return "—";
  if (!s.lastOk) return `{red-fg}down{/}`;
  if (s.lastLatencyMs >= 0) return `${s.lastLatencyMs}ms`;
  return "ok";
}

/// Build a colored sparkline string from bucket severities.
/// Each bucket is one Unicode block char wrapped in a color tag.
function sparklineLine(buckets: { severity: number; label: string }[], maxBars: number): string {
  const visible = buckets.slice(-maxBars);
  return visible
    .map((b) => {
      const color = SEV_COLOR[b.severity] ?? "gray";
      const block = SEV_BLOCK[b.severity] ?? "⋅";
      return `{${color}-fg}${block}{/}`;
    })
    .join("");
}

export interface DashboardWidgets {
  header: Widgets.BoxElement;
  list: Widgets.ListElement;
  footer: Widgets.BoxElement;
}

export function createDashboard(screen: Widgets.Screen): DashboardWidgets {
  const header = blessed.box({
    parent: screen,
    top: 0,
    left: 0,
    right: 0,
    height: 3,
    border: { type: "line" },
    tags: true,
    content: "",
  });

  const list = blessed.list({
    parent: screen,
    top: 3,
    left: 0,
    right: 0,
    bottom: 3,
    keys: true,
    vi: true,
    mouse: true,
    scrollable: true,
    alwaysScroll: true,
    tags: true,
    border: { type: "line" },
    label: " Targets ",
    style: {
      selected: { bg: "blue", fg: "white" },
      item: { fg: "white" },
    },
  });

  const footer = blessed.box({
    parent: screen,
    bottom: 0,
    left: 0,
    right: 0,
    height: 3,
    border: { type: "line" },
    tags: true,
    content:
      " {bold}[q]{/bold} quit   {bold}[↑↓]{/bold} scroll   {bold}[1-7]{/bold} chart window   {bold}[n]{/bold} notify",
  });

  screen.append(header);
  screen.append(list);
  screen.append(footer);
  list.focus();

  return { header, list, footer };
}

/// Re-render the entire dashboard from state.
export function renderDashboard(
  widgets: DashboardWidgets,
  screen: Widgets.Screen,
  state: TuiState,
  globalPeriod: string,
) {
  const { header, list } = widgets;

  // Header: title + ok/total + connection indicator + web URL + recovery alert.
  const enabled = state.statuses.filter((s) => s.target.enabled);
  const okCount = enabled.filter((s) => s.probed && s.lastOk).length;
  const conn = state.connected ? `{green-fg}● live{/}` : `{yellow-fg}● reconnecting…{/}`;
  const notifyTag = state.notifyEnabled ? `{green-fg}🔔{/}` : `{gray-fg}🔔off{/}`;
  const webUrl = process.env.WEB_URL ? `  {gray-fg}web: ${process.env.WEB_URL}{/}` : "";
  // portless 在用时，附本地端口 URL 作为辅助（需求：本地端口始终独立可用）。
  const localWebUrl =
    process.env.LOCAL_WEB_URL && process.env.LOCAL_WEB_URL !== process.env.WEB_URL
      ? `  {gray-fg}port: ${process.env.LOCAL_WEB_URL}{/}`
      : "";
  // Transition message: show for 10 seconds after recovery or failure.
  let transitionMsg = "";
  if (state.lastTransition && Date.now() - state.lastTransition.at < 10_000) {
    if (state.lastTransition.type === "recovery") {
      transitionMsg = `  {green-fg}✅ ${state.lastTransition.providerName}/${state.lastTransition.model} recovered{/}`;
    } else {
      transitionMsg = `  {red-fg}🔴 ${state.lastTransition.providerName}/${state.lastTransition.model} down{/}`;
    }
  }
  header.setContent(
    ` {bold}API Monitor{/}   ${okCount}/${enabled.length} ok   ${conn}   ${notifyTag}${webUrl}${localWebUrl}${transitionMsg}`,
  );

  // Each enabled target becomes multiple list lines (card).
  const items: string[] = [];
  for (const s of enabled) {
    const spark = targetSparkline(
      state,
      s.target.id,
      s.target.chartPeriod === "inherit" ? globalPeriod : s.target.chartPeriod,
    );
    // Sparkline width: use most of the line, leave room for stats.
    const maxBars = 50;
    const line = sparklineLine(spark, maxBars);
    const pausedTag = s.target.paused ? " {yellow-fg}[paused]{/}" : "";
    const sourceTag = s.target.source === "codex" ? "{cyan-fg}[codex]{/}" : "{gray-fg}[manual]{/}";

    items.push(
      `${statusDot(s)} {bold}${s.target.providerName}{/} / {gray-fg}${s.target.model}{/} ${sourceTag}${pausedTag}`,
    );
    items.push(`  Status: ${statusText(s)}    ${line}`);
    items.push(
      `  total:${s.probeCount}  streak:${s.consecutiveFailures}  on-ok:${s.target.onSuccessSec}s  on-fail:${s.target.onFailSec}s`,
    );
    items.push(""); // blank separator between cards
  }

  if (items.length === 0) {
    list.setItems(["{gray-fg}No enabled targets. Use the web UI to configure.{/}"]);
  } else {
    list.setItems(items);
  }

  screen.render();
}
