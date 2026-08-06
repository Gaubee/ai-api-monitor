# API Monitor

Uptime/latency monitor for OpenAI-compatible `/v1/responses` endpoints.

Three frontends share one probe engine:

| Frontend | Tech | Use case |
|---|---|---|
| **Native** (`packages/native`) | vercel-labs/native SDK (TS core + Zig binary) | Desktop app |
| **Web** (`apps/web`) | Svelte 5 + shadcn-svelte + Tailwind v4 | Browser-based management & charts |
| **TUI** (`apps/tui`) | blessed + blessed-contrib | Terminal dashboard (read-only) |

The **CLI** (`apps/cli`) orchestrates all three: one command starts server + web + TUI.

## Monorepo structure

```
api-monitor/
├── apps/
│   ├── server/    # Hono HTTP + WebSocket server (bun)
│   ├── web/       # Svelte 5 management UI (Vite)
│   ├── tui/       # blessed terminal dashboard (bun)
│   └── cli/       # Unified launcher: spawns server + web + tui
├── packages/
│   ├── shared/    # Types, bucketize, probe helpers (consumed by all apps)
│   └── native/    # Native desktop app (vercel-labs/native SDK)
├── pnpm-workspace.yaml
└── tsconfig.base.json
```

## Quick start

```bash
# Install dependencies
pnpm install

# Launch everything (server + web + TUI)
pnpm ai-api-monitor

# Or web-only mode (server + web, open browser yourself)
pnpm ai-api-monitor web

# Development (server + web hot-reload, no TUI)
pnpm dev
```

When TUI is running, the web UI is available at `http://localhost:5173` for configuration (add/remove endpoints, adjust intervals, enable/disable targets). The TUI is read-only.

## Scripts

| Command | Description |
|---|---|
| `pnpm ai-api-monitor` | Launch CLI: server + web (bg) + TUI (fg) |
| `pnpm ai-api-monitor web` | Launch CLI: server + web only |
| `pnpm dev` | Dev mode: server + web with hot-reload |
| `pnpm build` | Build all web apps |
| `pnpm typecheck` | TypeScript check across all packages |
| `pnpm dev:native` | Native desktop app dev mode (requires `native` CLI) |
| `pnpm build:native` | Build native binary (requires Zig) |
| `pnpm test` | Run native core unit tests (bun test) |

## TUI keys

| Key | Action |
|---|---|
| `q` / `Ctrl+C` | Quit (stops server + web + TUI) |
| `↑` / `↓` | Scroll target list |
| `1`–`7` | Switch chart window (1h, 3h, 12h, 1d, 3d, 7d) |
| `n` | Toggle recovery notifications (terminal bell on down→ok) |

## Troubleshooting

**"Port 3001 is already in use"** — a previous instance is still running:
```bash
pkill -f "apps/server"
```

**"Port 5173 is already in use"** — Vite dev server is still running:
```bash
pkill -f vite
```

## Configuration

The server reads provider config from `~/.codex/config.toml` (read-only) and persists target overrides in `~/.ai-api-monitor/config.toml`. Use the web UI to configure targets, intervals, and enable/disable endpoints.

## CI

GitHub Actions runs `pnpm typecheck` + `pnpm build` on every push/PR (`.github/workflows/ci.yml`).
