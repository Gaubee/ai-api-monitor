# API Monitor

Uptime/latency monitor for OpenAI-compatible `/v1/responses` endpoints. Auto-discovers API providers from AI coding agents (Codex, Claude Code, ZCode, Pi, OpenCode, Qoder, Trae, Gemini CLI).

Two frontends share one probe engine:

| Frontend             | Tech                                   | Use case                          |
| -------------------- | -------------------------------------- | --------------------------------- |
| **Web** (`apps/web`) | Svelte 5 + shadcn-svelte + Tailwind v4 | Browser-based management & charts |
| **TUI** (`apps/tui`) | blessed + blessed-contrib              | Terminal dashboard (read-only)    |

The **CLI** (`apps/cli`) orchestrates everything: daemon process (server + web + system tray) + foreground TUI.

## Monorepo structure

```
api-monitor/
├── apps/
│   ├── server/    # Hono HTTP + WebSocket server
│   ├── web/       # Svelte 5 management UI (Vite)
│   ├── tui/       # blessed terminal dashboard
│   └── cli/       # Unified launcher + daemon + OpenTray tray
├── packages/
│   └── shared/    # Types, bucketize, probe helpers
├── scripts/
│   └── build.ts   # vp pack build for npm publish
├── pnpm-workspace.yaml
└── tsconfig.base.json
```

## Quick start

```bash
# Install dependencies
pnpm install

# Launch everything (starts daemon + TUI)
ai-api-monitor

# Or web-only mode (starts daemon, prints web URL)
ai-api-monitor web

# Development (server + web hot-reload)
pnpm dev
```

The daemon runs server + web + system tray in the background. Multiple TUI sessions share one daemon. The web UI is for configuration (add/remove endpoints, adjust intervals, enable/disable targets).

## CLI commands

```
ai-api-monitor              Launch TUI (starts daemon if needed)
ai-api-monitor tui          Same as above (explicit)
ai-api-monitor web          Start daemon + print web URL (no TUI)
ai-api-monitor daemon start    Start daemon in background
ai-api-monitor daemon stop     Stop daemon
ai-api-monitor daemon restart  Restart daemon
ai-api-monitor daemon status   Show daemon status
ai-api-monitor --help          Show help
```

## TUI keys

| Key            | Action                                        |
| -------------- | --------------------------------------------- |
| `q` / `Ctrl+C` | Quit TUI (daemon keeps running)               |
| `↑` / `↓`      | Scroll target list                            |
| `1`–`7`        | Switch chart window (1h, 3h, 12h, 1d, 3d, 7d) |
| `n`            | Toggle recovery notifications (terminal bell) |

## Troubleshooting

**Daemon won't start** — check logs:

```bash
cat ~/.ai-api-monitor/daemon.log
```

**Stop a stuck daemon:**

```bash
ai-api-monitor daemon stop
```

## Configuration

The server auto-discovers providers from agent configs (`~/.codex/`, `~/.claude/`, `~/.zcode/`, `~/.pi/`, etc.). Manual targets persist in `~/.ai-api-monitor/config.toml`. Use the web UI to manage targets.

## Build & publish

```bash
pnpm build        # vp pack all apps + vite build web
pnpm publish      # publish to npm (prepublishOnly auto-builds)
```

## CI

GitHub Actions runs `pnpm typecheck` + `pnpm build` on every push/PR (`.github/workflows/ci.yml`).
