/*
 * tray — OpenTray system tray integration for API Monitor.
 *
 * Icon: dynamic RGBA grid — each enabled target is one cell in a
 * near-square grid. Green = ok, Red = down. Grid dimensions derived
 * from ceil(sqrt(n)): 1→1×1, 2→1×2, 3→2×2, 5→2×3, 9→3×3, etc.
 * Gap between cells = max(10%, 1px) of icon size.
 *
 * Sound: the daemon (not the web UI) plays chimes on status transitions.
 * Recovery (down→ok) = ascending sine pair; Failure (ok→down) = descending.
 */

import { createTray, type CreateTrayHandle, type Icon, type IconImage } from "opentray";

export interface TargetStatus {
  id: string;
  ok: boolean;
  probed: boolean;
}

export interface TrayStatus {
  targets: TargetStatus[];
  connected: boolean;
}

let tray: CreateTrayHandle | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;

// ── Grid icon generation ──

/// Compute near-square grid dimensions for N cells.
/// 1→1×1, 2→1×2, 3→2×2, 5→2×3, 9→3×3, 10→3×4, etc.
function gridDims(n: number): { cols: number; rows: number } {
  if (n <= 0) return { cols: 1, rows: 1 };
  const side = Math.ceil(Math.sqrt(n));
  // cols = side, rows = ceil(n / side) — fills row by row
  const cols = side;
  const rows = Math.ceil(n / cols);
  return { cols, rows };
}

/// Render a grid icon as raw RGBA pixels.
/// Each target = one cell. Green if ok, Red if down.
/// Transparent background, gap = max(10%, 1px).
function renderGridIcon(targets: TargetStatus[], size = 32): Icon {
  const { cols, rows } = gridDims(targets.length);
  const gap = Math.max(Math.round(size * 0.1), 1);
  const cellW = Math.floor((size - gap * (cols + 1)) / cols);
  const cellH = Math.floor((size - gap * (rows + 1)) / rows);

  // If cells are too small, shrink grid logic — minimum 2px cells.
  const minCell = 2;
  const effectiveCellW = Math.max(cellW, minCell);
  const effectiveCellH = Math.max(cellH, minCell);

  // RGBA buffer (4 bytes per pixel). Must be number[] — OpenTray's serializer
  // rejects Uint8Array ("invalid type: map, expected a sequence").
  const data: number[] = Array.from({ length: size * size * 4 }, () => 0);

  // Helper: set a pixel in the buffer.
  function setPixel(x: number, y: number, r: number, g: number, b: number, a: number) {
    if (x < 0 || x >= size || y < 0 || y >= size) return;
    const idx = (y * size + x) * 4;
    data[idx] = r;
    data[idx + 1] = g;
    data[idx + 2] = b;
    data[idx + 3] = a;
  }

  // Helper: fill a rectangle.
  function fillRect(
    x0: number,
    y0: number,
    w: number,
    h: number,
    r: number,
    g: number,
    b: number,
    a: number,
  ) {
    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) {
        setPixel(x, y, r, g, b, a);
      }
    }
  }

  for (let i = 0; i < targets.length; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = gap + col * (effectiveCellW + gap);
    const y = gap + row * (effectiveCellH + gap);
    const t = targets[i];
    // Bright green = ok, bright red = down, dim gray = not yet probed.
    // Matches web UI: unprobed uses muted-foreground (gray), not amber.
    const [r, g, b] = !t.probed ? [120, 120, 120] : t.ok ? [76, 255, 76] : [255, 76, 76];
    fillRect(x, y, effectiveCellW, effectiveCellH, r, g, b, 255);
  }

  const iconImage: IconImage = { type: "rgba", data: data as number[], width: size, height: size };
  return { "icon-only": iconImage };
}

/// Build the menu items based on current status.
function statusMenu(status: TrayStatus) {
  const targets = status.targets;
  const okCount = targets.filter((t) => t.ok).length;
  const label = !status.connected
    ? "Reconnecting…"
    : okCount === targets.length
      ? `All ${okCount} targets OK`
      : `${targets.length - okCount} of ${targets.length} down`;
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
      icon: {
        "icon-only": {
          type: "rgba",
          data: Array.from({ length: 32 * 32 * 4 }, () => 0),
          width: 32,
          height: 32,
        },
      },
      tooltip: { title: "API Monitor", description: "Starting…" },
      menu: statusMenu({ targets: [], connected: false }),
    },
    {
      appId: "dev.gaubee.api-monitor",
      appName: "API Monitor",
    },
  );

  tray.onMenuClick(({ itemId }) => {
    if (itemId === 1 && onOpenWeb) onOpenWeb();
    if (itemId === 99 && onQuit) onQuit();
  });

  async function setStatus(status: TrayStatus): Promise<void> {
    if (!tray) return;
    const okCount = status.targets.filter((t) => t.ok).length;
    // Update icon, tooltip, menu independently — one failing shouldn't block others.
    try {
      if (status.connected && status.targets.length > 0) {
        await tray.setIcon(renderGridIcon(status.targets));
      } else {
        await tray.setIcon({
          "icon-only": {
            type: "rgba",
            data: Array.from({ length: 32 * 32 * 4 }, () => 0),
            width: 32,
            height: 32,
          },
        });
      }
    } catch {
      /* icon update non-fatal */
    }
    try {
      await tray.setTooltip({
        title: "API Monitor",
        description: status.connected ? `${okCount}/${status.targets.length} ok` : "Reconnecting…",
      });
    } catch {
      /* tooltip update non-fatal */
    }
    try {
      await tray.setMenu(statusMenu(status));
    } catch {
      /* menu update non-fatal */
    }
  }

  async function destroy(): Promise<void> {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (tray) {
      await tray.destroy();
      tray = null;
    }
  }

  return { setStatus, destroy };
}

// ── Status polling + transition detection + sound ──

/// Play a sound on the daemon process (Node/Bun, no browser).
/// Uses `afplay` on macOS to play a short generated WAV.
function playSound(type: "recovery" | "failure"): void {
  // Generate a WAV in-memory and play via afplay (macOS).
  // Recovery: 523Hz→659Hz ascending. Failure: 659Hz→392Hz descending.
  const freqs = type === "recovery" ? [523, 659] : [659, 392];
  const sampleRate = 22050;
  const toneDuration = 0.15; // seconds per tone
  const totalSamples = Math.ceil(sampleRate * toneDuration * freqs.length);
  const samples = new Int16Array(totalSamples);

  for (let fi = 0; fi < freqs.length; fi++) {
    const freq = freqs[fi];
    const startSample = Math.ceil(sampleRate * toneDuration * fi);
    const endSample = Math.ceil(sampleRate * toneDuration * (fi + 1));
    for (let i = startSample; i < endSample && i < totalSamples; i++) {
      const t = (i - startSample) / sampleRate;
      const envelope =
        Math.min(1, t * 50) * Math.min(1, (toneDuration - (i - startSample) / sampleRate) * 10);
      samples[i] = Math.round(Math.sin(2 * Math.PI * freq * t) * envelope * 0.3 * 32767);
    }
  }

  // Write WAV header + data to temp file and play.
  const wav = Buffer.alloc(44 + samples.length * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + samples.length * 2, 4);
  wav.write("WAVE", 8);
  wav.write("fmt ", 12);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(1, 22); // mono
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) {
    wav.writeInt16LE(samples[i], 44 + i * 2);
  }

  const os = require("node:os");
  const path = require("node:path");
  const fs = require("node:fs");
  const tmpFile = path.join(os.tmpdir(), `ai-monitor-chime-${Date.now()}.wav`);
  fs.writeFileSync(tmpFile, wav);

  const { exec } = require("node:child_process");
  exec(`afplay "${tmpFile}"`, () => {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      /* cleanup */
    }
  });
}

/// Poll the server for status, update the tray, and detect transitions.
/// Plays a sound when a target goes down→ok (recovery) or ok→down (failure).
export function startStatusPolling(
  serverUrl: string,
  setStatus: (status: TrayStatus) => Promise<void>,
  intervalMs = 5000,
): void {
  let prevStatus = new Map<string, boolean>(); // targetId → lastOk

  async function poll() {
    try {
      const res = await fetch(`${serverUrl}/api/targets`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const raw = (await res.json()) as {
        target: { id: string; enabled: boolean };
        probed: boolean;
        lastOk: boolean;
      }[];
      const enabled = raw.filter((t) => t.target.enabled);
      const targets: TargetStatus[] = enabled.map((t) => ({
        id: t.target.id,
        probed: t.probed,
        ok: t.probed && t.lastOk,
      }));

      // Detect transitions and play sounds.
      for (const t of targets) {
        const prev = prevStatus.get(t.id);
        if (prev !== undefined && prev !== t.ok) {
          // Transition: if prev was true (ok) and now false → failure.
          // If prev was false (down) and now true → recovery.
          if (!t.ok && prev) playSound("failure");
          if (t.ok && !prev) playSound("recovery");
        }
      }

      // Update prevStatus.
      prevStatus = new Map(targets.map((t) => [t.id, t.ok]));

      await setStatus({ targets, connected: true });
    } catch {
      await setStatus({ targets: [], connected: false });
    }
  }

  void poll();
  pollTimer = setInterval(poll, intervalMs);
}
