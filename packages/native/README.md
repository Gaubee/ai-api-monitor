# API Monitor

A native desktop **uptime/latency monitor for OpenAI-compatible `/v1/responses`
endpoints**, built with [vercel-labs/native](https://github.com/vercel-labs/native)
(TS app-core compiled to native + `.native` markup, no browser/WebView/JS runtime
in the shipped binary).

Configure multiple endpoints (base URL, API key, model, probe cadence); the
monitor polls each on its own interval. The **wall** lists endpoints with their
last latency + a probe-now button; tap one to open the **detail** view — a
60-bar status chart over a selectable window (1h/3h/12h/1d/3d/7d), each bar
colored by failure ratio (green→red), hover for a tooltip (time-ago · ok/fail
counts · avg latency). Modeled on status.openai.com / status.deepseek.com.

Probes are cheap: `POST /v1/responses` with `stream:false`,
`max_output_tokens:1`, and `reasoning.effort:"minimal"` (skips thinking) — a
single buffered token per probe.

## Quick start

```sh
# requires the native CLI (Node 22.15+ to drive the build; the binary ships none of it)
npm install -g @native-sdk/cli   # or: bun add -g @native-sdk/cli

native dev        # build + run with hot reload
native check      # verify core.ts (subset) + markup + app.zon (strict: --strict)
native build      # ReleaseFast binary in zig-out/bin/
bun test          # logic tests (29 cases) — import the TS core under bun
```

## Tests

Logic tests live in `tests/` and run under `bun test` (the SDK ships
`@native-sdk/core` as plain TS, so the core imports directly — no transpile).
They drive the `update` loop by feeding back the result Msgs the runtime would
otherwise dispatch (the `native dev --core` discipline). Coverage: boot/TOML
decode, the probe cycle (poll_tick → probe_ok → probe_done → finalize), failure
coloring, window switching, detail materialization, form add/edit/delete +
writeFile, TOML round-trip, and `bucketizeAt` unit cases (including the
boundary where a sample exactly at `now` must land in the last bucket — a real
bug the tests caught and fixed).

Configure endpoints in-app via **Configure → + Add**. The first run seeds a
sample "OpenAI" endpoint (empty API key) so the wall is never blank; set a key
to get real probes. Config persists to **`~/.ai-api-monitor/config.toml`**
(TOML array-of-tables). The core reads HOME via the SDK's `envMsgs` channel
(it can't read the env or expand `~` itself) and concatenates the absolute
path; the directory is created on first save.

```toml
[[endpoints]]
id = 1
name = "OpenAI"
baseUrl = "https://api.openai.com/v1"
apiKey = "sk-..."
model = "gpt-4o-mini"
intervalSec = 30
```

## Architecture

The app is one Elm-style loop: `Model` → `update(Model, Msg) → [Model, Cmd]`,
effects as data, declared subscriptions. Native SDK compiles `src/core.ts` to
native code; `src/app.native` is the declarative view bound to the model.

```
src/
├── core.ts     Model/Msg/update/subscriptions + view helpers + Sample/Bucket (entry)
├── app.native  view: wall cards · detail status chart · config · form
├── config.ts   line-oriented config encoding (pure bytes — no Endpoint type)
├── history.ts  period→ms resolution + bucketize (samples → 60 severity buckets)
├── probe.ts    /v1/responses request body (maxToken=1, no thinking) + error reason
├── json.ts     targeted byte-walk to mine usage/error from response bodies
└── format.ts   byte-level number formatting + integer division primitive
```

### Status chart (detail view)

```
samples (ring, 12k cap) ─► bucketizeAt(samples, windowMs, now)
                              │ 60 even buckets over [now−window, now]
                              │ each bucket: ok/fail counts, avg latency
                              │ severity = failure-ratio rung (1=green … 5=red, 0=grey)
                              ▼
                          detailBars: Bucket[]  (model top-level — markup can't
                              iterate a per-endpoint sub-array, so the detail
                              route renders these flat; bars are colored by an
                              <if> ladder on severity since `background` must
                              be a literal token)
```

Period presets re-bucket every endpoint's samples; switching while detail is
open live-refreshes the chart.

### Probe loop (serial, single in-flight)

```
Sub.timer("poll", 1s) ─► poll_tick(at)
                           │ pick next due endpoint (interval elapsed)
                           └─► Cmd.fetch(POST /v1/responses, key="probe")
                                          │
              ┌───────────────────────────┴──────────┐
              ▼                                       ▼
        probe_ok(status, body)                 probe_err(reason)
              │ Cmd.now("probe_done")                 │
              ▼                                       │ finalize fail
        probe_done(at)                                ▼
              │ latency = at − startedAt         (model)
              ▼
        finalize ok → commitOutcome (ring latency window)
```

`Cmd.fetch` is buffered (no SSE streaming); probes are non-streaming
(`stream:false`) and serial — one in flight at a time, keyed `"probe"`.

## Native SDK constraints that shaped the design

These are not quirks of this app — they are the SDK's compile-time rules, and
the code is structured to satisfy them. Worth knowing if you extend it:

- **No JS runtime in the binary** → no `JSON.parse`/`Number.toString`. All text
  is `Uint8Array`; JSON is mined by targeted byte-walks; numbers are formatted
  by hand.
- **NS1016** (integer vs fractional slots): every `number` is compiled to one
  machine type; whole-integer values must never share a slot with fractional
  math. `/` yields fractional even under `Math.floor` for the checker, so we
  use a subtraction-based `idiv` and `Math.trunc` at field-assignment
  boundaries.
- **NS1017** (Cmds only in update's return path): effect values are inert data
  built inline in `return [model, Cmd...]` — never stored in a local, helper,
  or model field. `probeFetchData` returns plain data; the `Cmd.fetch` call
  sits literally in each `case`.
- **NS1005** (core never reads the environment): the config path needs HOME to
  build `~/.ai-api-monitor/config.toml`, but the core can't call `process.env`
  or expand `~`. The SDK's `envMsgs` channel delivers HOME at boot as a
  journaled Msg (`home_set`); the core stores it and concatenates the absolute
  path. Boot defers the config `readFile` until `home_set` lands (the path
  isn't known before).
- **NS1027** (effect keys are string literals): the probe key is the fixed
  literal `"probe"`; re-issue replaces the in-flight fetch (serial probing).
- **NS9001** (v1 emitter subset): named interfaces constructed in one module
  and consumed as a *field type* in another don't map. `Endpoint`/`Sample`/
  `Bucket`/`PeriodKey` live only in `core.ts`; `config.ts` shuttles raw field
  bytes (`DecodedFields`) and `history.ts` imports them back via `import type`.
  Nullable members aren't chain-readable from markup, so the last probe result
  is flattened to non-nullable display fields on `EndpointState`, and form
  fields live at the `Model` top level (not under a nullable `FormState`).
- **Markup `for each` is path-only** (architectural, documented): the iterable
  must be a top-level model field or single-model helper — never a field of a
  loop variable (`<for each="s.buckets">` is illegal). So the per-endpoint
  status chart can't live inside the wall's endpoint loop; the **detail route**
  materializes one endpoint's buckets at the model top level (`detailBars`) and
  renders them flat. Same rule bars per-loop `<chart><series values="{r.x}"/>`.
- **`background` must be a literal token** (dynamic styling is Zig-only): bar
  color can't be a `{binding}`. Severity is a 5-rung failure-ratio ladder
  (green→red) and each rung is its own `<if>` branch picking a literal token.
  Continuous interpolation isn't expressible in markup; the rungs approximate a
  perceptually-stepped sweep.
- **Built-in components ship without chrome**: `card`/`panel`/`code` supply no
  background/border/radius/padding by default — every surface in the markup
  carries `background="surface" radius="lg" border-color="border" padding=...`
  explicitly. `gap` is flow-container-only (never on `card`/`panel`). Toolbar
  rows use one `size` register (`sm`) throughout. Color attrs take token names
  (`surface`, `text_muted`, `success`, `destructive`, …), never raw hex. The
  look is set in `app.zon`: `.theme = "geist"` (Geist typeface, taller control
  ladder, 6px corners) + `.theme_accent = "#2563eb"` (recolors accent + focus
  ring + slider fill together).

## Original requirement

> 使用 https://github.com/vercel-labs/native 开发一个 AI 服务监控器，支持配置 OpenAI response 端点

(2026-08-03, R1) — non-streaming light probes, multi-endpoint list, minimal status wall.

(2026-08-03, R2) — status.openai-style history chart: selectable period
(1h/3h/12h/1d/3d/7d, custom N-days/N-hours hook), 60 evenly-bucketed bars over
the window with per-bucket averaging, hover tooltip (time-ago · ok/fail · avg
latency), failure-ratio coloring (green→red). Wall cards show last latency +
probe-now button; tapping a card opens the per-endpoint detail chart. Probes
send `max_output_tokens:1` + `reasoning.effort:"minimal"` (no thinking).
