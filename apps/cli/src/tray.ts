/*
 * tray — OpenTray system tray integration for API Monitor.
 *
 * Intent (orthogonal): own the native tray icon lifecycle and reflect
 * monitoring status (ok/down counts, connection state) via icon + menu.
 *
 * The tray polls GET /api/targets every 5s and updates:
 *   - Icon text: "✓3" (all ok) or "✗1" (some down)
 *   - Tooltip: "API Monitor — 3/5 ok"
 *   - Menu: status summary + "Open Web UI" + "Quit"
 */

import { createTray, type CreateTrayHandle, type TrayIcon } from "opentray";

export interface TrayStatus {
  okCount: number;
  totalCount: number;
  connected: boolean;
}

let tray: CreateTrayHandle | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;

/// Build the tray icon based on current status.
function statusIcon(status: TrayStatus): TrayIcon {
  if (!status.connected) return { "text-only": "··" };
  if (status.okCount === status.totalCount) return { "text-only": `✓${status.okCount}` };
  const down = status.totalCount - status.okCount;
  return { "text-only": `✗${down}` };
}

/// Build the menu items based on current status.
function statusMenu(status: TrayStatus, webUrl: string) {
  const label = !status.connected
    ? "Reconnecting…"
    : status.okCount === status.totalCount
      ? `All ${status.okCount} targets OK`
      : `${status.totalCount - status.okCount} of ${status.totalCount} down`;
  return {
    items: [
      { type: "item" as const, id: 0, title: label, enabled: false },
      "-",
      { type: "item" as const, id: 1, title: "Open Web UI", primaryEvent: true },
      "-",
      { type: "item" as const, id: 99, title: "Quit" },
    ],
  };
}

/// Create the system tray. Returns the handle + a setter to update status.
export async function createStatusTray(
  webUrl: string,
  onOpenWeb?: () => void,
  onQuit?: () => void,
): Promise<{
  setStatus: (status: TrayStatus) => Promise<void>;
  destroy: () => Promise<void>;
}> {
  tray = await createTray(
    {
      id: "dev.gaubee.api-monitor",
      icon: { "text-only": "··" },
      tooltip: { title: "API Monitor", description: "Starting…" },
      menu: statusMenu({ okCount: 0, totalCount: 0, connected: false }, webUrl),
    },
    {
      appId: "dev.gaubee.api-monitor",
      appName: "API Monitor",
    },
  );

  // Handle menu clicks.
  tray.onMenuClick(({ itemId }) => {
    if (itemId === 1 && onOpenWeb) onOpenWeb();
    if (itemId === 99 && onQuit) onQuit();
  });

  async function setStatus(status: TrayStatus): Promise<void> {
    if (!tray) return;
    await tray.setIcon(statusIcon(status));
    await tray.setTooltip({
      title: "API Monitor",
      description: status.connected
        ? `${status.okCount}/${status.totalCount} ok`
        : "Reconnecting…",
    });
    await tray.setMenu(statusMenu(status, webUrl));
  }

  async function destroy(): Promise<void> {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    if (tray) { await tray.destroy(); tray = null; }
  }

  return { setStatus, destroy };
}

/// Poll the server for status and update the tray.
export function startStatusPolling(
  serverUrl: string,
  setStatus: (status: TrayStatus) => Promise<void>,
  intervalMs = 5000,
): void {
  async function poll() {
    try {
      const res = await fetch(`${serverUrl}/api/targets`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const targets = (await res.json()) as { probed: boolean; lastOk: boolean; target: { enabled: boolean } }[];
      const enabled = targets.filter((t) => t.target.enabled);
      const okCount = enabled.filter((t) => t.probed && t.lastOk).length;
      await setStatus({ okCount, totalCount: enabled.length, connected: true });
    } catch {
      await setStatus({ okCount: 0, totalCount: 0, connected: false });
    }
  }

  poll(); // immediate
  pollTimer = setInterval(poll, intervalMs);
}
