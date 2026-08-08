# API Monitor

Uptime/latency monitor for AI API endpoints. Supports 4 protocol standards (**OpenAI Responses / OpenAI Chat / Anthropic / Gemini**), with correct response success/failure detection (not just HTTP 2xx). Auto-discovers API providers from 24 AI coding agents (aligned with the [OpenSpec](https://github.com/Fission-AI/OpenSpec) supported-tools list).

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

The server auto-discovers providers from agent configs. Manual targets persist in `~/.ai-api-monitor/config.toml`. Use the web UI to manage targets.

### Supported agents (24)

Aligned with the [OpenSpec supported-tools list](https://github.com/Fission-AI/OpenSpec/blob/main/docs/supported-tools.md). Each adapter reads the agent's config and infers the correct protocol standard automatically.

| Agent               | Config path                                        | Protocol                              |
| ------------------- | -------------------------------------------------- | ------------------------------------- |
| Codex               | `~/.codex/config.toml`                             | OpenAI Responses/Chat (by `wire_api`) |
| Claude Code         | `~/.claude/settings.json`                          | Anthropic                             |
| OpenCode            | `~/.config/opencode/opencode.json`                 | by `kind`                             |
| ZCode               | `~/.zcode/v2/config.json`                          | by `kind`                             |
| Crush (Charm)       | `~/.config/crush/crush.json`                       | by `type`                             |
| Continue            | `~/.continue/config.json`                          | by `provider`                         |
| Kimi Code           | `~/.kimi/config.toml`                              | OpenAI                                |
| ReasonIX            | `~/.reasonix/config.toml`                          | by `kind`                             |
| Qwen Code           | `~/.qwen/settings.json`                            | OpenAI                                |
| Vibe (Mistral)      | `~/.vibe/config.toml`                              | OpenAI                                |
| ForgeCode           | `~/.forge/config.toml`                             | OpenAI                                |
| JetBrains Junie     | `~/.junie/models/*.json`                           | by `apiType`                          |
| Pi                  | `~/.pi/agent/models.json`                          | by `api`                              |
| Qoder               | `~/.qoder/.config.json`                            | OpenAI                                |
| Trae                | `~/Library/Application Support/Trae/settings.json` | OpenAI                                |
| iFlow               | `~/.iflow/settings.json`                           | OpenAI                                |
| CodeBuddy (Tencent) | `~/.codebuddy/settings.json`                       | OpenAI                                |
| MiniMax Code        | `~/.minimax/config.json`                           | OpenAI                                |
| Roo Code            | VS Code globalStorage                              | OpenAI                                |
| Kilo Code           | `~/.kilocode/settings.json`                        | OpenAI                                |
| CoStrict            | `~/.costrict/config.json` + `auth.json`            | OpenAI                                |
| GitHub Copilot      | env `COPILOT_PROVIDER_*`                           | by `COPILOT_PROVIDER_TYPE`            |
| Factory Droid       | `~/.factory/settings.json`                         | OpenAI                                |
| Gemini CLI          | `~/.gemini/settings.json` + env                    | Gemini                                |

**Not supported** (C-tier: OAuth / SecureStorage / SaaS — apiKey not readable from config files):
Cursor, Cline, Augment (Auggie), Kiro, Amazon Q, Devin, Windsurf, Lingma, CodeArts Agent (Huawei), Antigravity, IBM Bob. These agents authenticate via OAuth flows or OS keychain storage, so their API keys cannot be auto-discovered. Add them as manual targets with an explicit API key instead.

## Build & publish

```bash
pnpm build        # vp pack all apps + vite build web
pnpm publish      # publish to npm (prepublishOnly auto-builds)
```

## CI

GitHub Actions runs `pnpm typecheck` + `pnpm build` on every push/PR (`.github/workflows/ci.yml`).
