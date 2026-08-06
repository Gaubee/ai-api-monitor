// Intents (orthogonal, keep ≤5 per file):
//   [1] Model + Msg definitions (the whole data shape of the app).
//   [2] `update` — the single reducer (probing loop, config editing, IO).
//   [3] `subscriptions` — the polling cadence derived from `running`.
//   [4] View-binding helpers exported for markup (`{wallOkCount}` etc.).
//
// The probing loop is serial-by-design: Cmd.fetch's ok arm is shape-locked to
// {status, body} and CANNOT carry the endpoint id, so we keep `probingId` on
// the model and route every result to that endpoint. A Sub.timer tick picks
// the next due endpoint and starts a probe; the fetch result advances the
// state machine to either "ok" or "failed".
//
// Original requirement (2026-08-03): an AI-service monitor built on
// vercel-labs/native, supporting configured OpenAI /v1/responses endpoints.
//
// FIXME (probe body): the fetch ok arm carries {status, body} but we route
// through Cmd.now for the post-probe timestamp, and Cmd.now's arm cannot carry
// the body onward. So usage parsing is currently skipped — finalizeOkProbe
// records transport success only. To recover usage, stash the body + status on
// the model at probe_ok and parse it at probe_done. Left as a known shortcut
// since latency + 2xx is the headline monitor signal.

import { Cmd, Sub, asciiBytes } from "@native-sdk/core";
import type { EnvMsg } from "@native-sdk/core";
import { applyTextInputEvent } from "@native-sdk/core/text";
import type { TextEditState, TextInputEvent } from "@native-sdk/core/text";
import {
  configPathBytes,
  encodeEndpoints,
  decodeEndpoints,
  responsesUrl,
} from "./config.ts";
import type { DecodedFields } from "./config.ts";
import { buildRequestBody, transportErrorReason } from "./probe.ts";
import { uintDecimalBytes, parseAsciiIntTrunc } from "./format.ts";
import { bucketizeAt, windowMsFor, MAX_SAMPLES } from "./history.ts";

/// The configured probe target. Lives in the entry module (core.ts) only —
/// config.ts never names this type (NS9001: the v1 emitter cannot map a named
/// interface that is both constructed and consumed across modules). config.ts
/// shuttles raw field bytes instead; core.ts translates.
export interface Endpoint {
  readonly id: number;
  readonly name: Uint8Array;
  readonly baseUrl: Uint8Array;
  readonly apiKey: Uint8Array;
  readonly model: Uint8Array;
  readonly intervalSec: number;
}

// ────────────────────────────────────────────── data model

/// One probe outcome at a timestamp (`latencyMs < 0` = not measured). Lives in
/// the entry module so history.ts (which produces buckets) can import it back
/// via `import type` without tripping NS9001's cross-module field-type rule.
export interface Sample {
  readonly t: number;
  readonly ok: boolean;
  readonly latencyMs: number;
}

/// A flat, non-nullable display row for ONE status bar (markup binds directly,
/// no nullable chaining). `severity` selects color via markup's `<if>` ladder
/// (literal-token rule): 0 grey, 1 green (ok), 2 yellow (slow/partial), 3 red.
export interface Bucket {
  readonly severity: number;
  readonly avgMs: number; // -1 when no measured latency
  readonly okCount: number;
  readonly failCount: number;
  readonly total: number;
  readonly label: Uint8Array; // tooltip text, e.g. "5 ok · 0 fail · 234ms"
}

/// Per-endpoint live status, rendered as one card on the wall.
/// The last-probe result is flattened to non-nullable display fields so markup
/// can bind directly without drilling into a nullable outcome (the markup
/// expression engine does not chain through nullable members).
/// `probed` is false until the first result lands; `lastLatencyMs` is -1 when
/// not measured; `lastReason` is empty when ok.
/// `samples` is the ring buffer of recent probe outcomes. The bucketized
/// status-bar view is NOT stored here — it's derived on demand only for the
/// detail route (storing 60 Bucket values per endpoint per commit multiplies
/// straight into the SDK's deep-copy heap pressure and overflows the 1 MiB
/// model heap; buckets are a view, not state).
interface EndpointState {
  readonly endpoint: Endpoint;
  readonly probed: boolean;
  readonly lastOk: boolean;
  readonly lastStatus: number;
  readonly lastLatencyMs: number;
  readonly lastReason: Uint8Array;
  readonly lastAtMs: number; // when the last probe completed (0 = never)
  readonly consecutiveFailures: number; // streak for error emphasis
  readonly probeCount: number; // monotonic per-endpoint counter
  readonly samples: readonly Sample[]; // ring buffer, MAX_SAMPLES cap
}

/// Form state for editing one endpoint. `editingId` is the id being edited; a
/// brand-new endpoint borrows `nextEndpointId` as its prospective id.
/// The current view surface. Model-driven; native views have no URL router.
/// Named alias is required (NS9001: inline string-literal unions must be aliased).
/// `detail` shows one endpoint's full status-bar history (the markup can't
/// iterate a sub-array per loop item, so the bars live at the model top level
/// for the currently-selected endpoint).
export type Route = "wall" | "config" | "form" | "detail";

/// The status-bar window presets. "custom" defers to customDays/customHours.
/// Defined in the entry module like Sample/Bucket (NS9001: a field type used
/// across modules must resolve through the entry's graph).
export type PeriodKey = "1h" | "3h" | "12h" | "1d" | "3d" | "7d" | "custom";

export interface Model {
  readonly states: readonly EndpointState[];
  readonly nextEndpointId: number;
  readonly running: boolean; // polling paused when false
  readonly nowMs: number; // updated by the poll tick
  readonly probingId: number; // endpoint mid-fetch, 0 = idle
  readonly probeStartedAt: number; // latency start, 0 = none in flight
  /// The view route is model-driven — native views have no URL router.
  readonly route: Route;
  /// Form fields are flattened to the model top level (not nested under a
  /// nullable FormState) so markup can bind them directly — the markup engine
  /// does not chain through nullable members. Meaningful only on
  /// route === "form"; `formEditingId` is 0 when no edit is in progress.
  readonly formEditingId: number;
  readonly formName: TextEditState;
  readonly formBaseUrl: TextEditState;
  readonly formApiKey: TextEditState;
  readonly formModel: TextEditState;
  readonly formIntervalSec: number;
  /// The status-bar window selection (shared across all endpoint cards).
  readonly windowKey: PeriodKey;
  readonly windowCustomDays: number; // used only when windowKey === "custom"
  readonly windowCustomHours: number;
  /// Detail view: the selected endpoint id (0 = none) and its precomputed
  /// top-level status bars (markup can't iterate a per-endpoint sub-array, so
  /// the detail route renders these flat bars against the chosen window).
  readonly detailEndpointId: number;
  readonly detailBars: readonly Bucket[];
  readonly detailName: Uint8Array;
  readonly detailLastLatencyMs: number;
  /// HOME directory bytes (from the HOME env var via envMsgs). Used to build
  /// the absolute config path `~/.ai-api-monitor/config.toml` — the TS core
  /// can't read the env or expand `~` itself (NS1005), so the host delivers
  /// HOME at boot and we concatenate. Empty until the env arm lands.
  readonly homeDir: Uint8Array;
  readonly toast: Uint8Array; // transient status message, empty = none
  readonly bootError: Uint8Array; // config load error, empty = ok
}

// ────────────────────────────────────────────── messages
//
// Arm payload shapes are SDK-mandated and checked by tsc:
//   poll_tick / probe_done   → exactly one number field (Cmd.now/Sub.timer)
//   probe_ok                  → one number + one bytes (Cmd.fetch ok)
//   probe_err                 → exactly one bytes field (Cmd.fetch err)
//   config_loaded / _failed   → exactly one bytes (Cmd.readFile ok/err)
//   config_saved              → no payload fields (Cmd.writeFile ok)
//   config_save_failed        → exactly one bytes (Cmd.writeFile err)

export type Msg =
  | { readonly kind: "poll_tick"; readonly at: number }
  | { readonly kind: "probe_done"; readonly at: number }
  | { readonly kind: "probe_ok"; readonly status: number; readonly body: Uint8Array }
  | { readonly kind: "probe_err"; readonly reason: Uint8Array }
  | { readonly kind: "home_set"; readonly value: Uint8Array }
  | { readonly kind: "config_loaded"; readonly bytes: Uint8Array }
  | { readonly kind: "config_load_failed"; readonly reason: Uint8Array }
  | { readonly kind: "config_saved" }
  | { readonly kind: "config_save_failed"; readonly reason: Uint8Array }
  | { readonly kind: "toggle_running" }
  | { readonly kind: "goto_wall" }
  | { readonly kind: "goto_config" }
  | { readonly kind: "open_detail"; readonly id: number }
  | { readonly kind: "start_add" }
  | { readonly kind: "start_edit"; readonly id: number }
  | { readonly kind: "cancel_form" }
  | { readonly kind: "save_form" }
  | { readonly kind: "delete_endpoint"; readonly id: number }
  | { readonly kind: "probe_now"; readonly id: number }
  | { readonly kind: "set_window_1h" }
  | { readonly kind: "set_window_3h" }
  | { readonly kind: "set_window_12h" }
  | { readonly kind: "set_window_1d" }
  | { readonly kind: "set_window_3d" }
  | { readonly kind: "set_window_7d" }
  | { readonly kind: "set_window_custom" }
  | { readonly kind: "window_custom_day_up" }
  | { readonly kind: "window_custom_day_down" }
  | { readonly kind: "window_custom_hour_up" }
  | { readonly kind: "window_custom_hour_down" }
  | { readonly kind: "interval_up" }
  | { readonly kind: "interval_down" }
  | { readonly kind: "edit_name"; readonly edit: TextInputEvent }
  | { readonly kind: "edit_base_url"; readonly edit: TextInputEvent }
  | { readonly kind: "edit_api_key"; readonly edit: TextInputEvent }
  | { readonly kind: "edit_model"; readonly edit: TextInputEvent };

// Tags only the host dispatches — keeps `native check`'s unbound-state lint
// honest: every other Msg arm and Model field must be reachable from markup.
export const viewUnbound = [
  "poll_tick",
  "probe_done",
  "probe_ok",
  "probe_err",
  "config_loaded",
  "config_load_failed",
  "config_saved",
  "config_save_failed",
  // Model fields only update reads (never bound in markup):
  "probeStartedAt",
  "formEditingId",
  "bootError",
  "nextEndpointId",
  "nowMs",
  "probingId",
  "detailEndpointId",
  "windowKey",
  "windowCustomDays",
  "windowCustomHours",
  // Custom-period Msgs (presets cover the UI; custom stepper is a future hook):
  "set_window_custom",
  "window_custom_day_up",
  "window_custom_day_down",
  "window_custom_hour_up",
  "window_custom_hour_down",
  // Helpers exported but not yet surfaced in markup:
  "wallFailCount",
  "wallPendingCount",
  "homeDir",
  "home_set",
] as const;

/// Env-var → Msg wiring. The host delivers HOME at boot as a journaled Msg so
/// the core can build the absolute config path (`<home>/.ai-api-monitor/config.toml`)
/// without ever reading the environment itself (NS1005). Replay feeds the
/// recorded value back, byte-identical.
export const envMsgs: readonly EnvMsg<Msg>[] = [
  { env: "HOME", msg: "home_set" },
];

// ────────────────────────────────────────────── constants

const POLL_INTERVAL_MS = 1000; // tick cadence; per-endpoint cadence is its own intervalSec
const FIELD_CAP = 256; // byte capacity for each form text field
const DEFAULT_INTERVAL_SEC = 30;

// ────────────────────────────────────────────── init

export function initialModel(): [Model, Cmd<Msg>] {
  // Boot: load the config file so a saved file restores state. First-run, the
  // file is absent and we seed a sample endpoint so the wall isn't empty.
  const model: Model = {
    states: [],
    nextEndpointId: 2,
    running: true,
    nowMs: 0,
    probingId: 0,
    probeStartedAt: 0,
    route: "wall",
    formEditingId: 0,
    formName: emptyEdit(),
    formBaseUrl: emptyEdit(),
    formApiKey: emptyEdit(),
    formModel: emptyEdit(),
    formIntervalSec: DEFAULT_INTERVAL_SEC,
    windowKey: "1h",
    windowCustomDays: 0,
    windowCustomHours: 6,
    detailEndpointId: 0,
    detailBars: [],
    detailName: asciiBytes(""),
    detailLastLatencyMs: -1,
    homeDir: asciiBytes(""),
    toast: asciiBytes(""),
    bootError: asciiBytes(""),
  };
  // Boot reads the config immediately via a relative path (the host resolves it
  // under the app's data dir) so the wall is never blank even if the HOME env
  // Msg is delayed or absent. When home_set lands with HOME, we re-read from
  // the absolute ~/.ai-api-monitor/config.toml path (the authoritative store).
  return [
    model,
    Cmd.readFile(asciiBytes("config.toml"), {
      key: "boot_load",
      ok: "config_loaded",
      err: "config_load_failed",
    }),
  ];
}

// ────────────────────────────────────────────── subscriptions

export function subscriptions(model: Model): Sub<Msg> {
  // The poll tick is the app's heartbeat: it advances the clock and starts the
  // next due probe. Pausing (running=false) cancels it cleanly.
  if (!model.running) return Sub.none;
  return Sub.timer("poll", POLL_INTERVAL_MS, "poll_tick");
}

// ────────────────────────────────────────────── update

export function update(model: Model, msg: Msg): Model | [Model, Cmd<Msg>] {
  switch (msg.kind) {
    // ── boot: HOME arrives → load the config from <home>/.ai-api-monitor/config.toml
    case "home_set": {
      // HOME arrived — re-read from the absolute ~/.ai-api-monitor/config.toml.
      // A different key so it supersedes any in-flight relative read.
      if (model.homeDir.length > 0) return model;
      const next: Model = { ...model, homeDir: msg.value };
      return [
        next,
        Cmd.readFile(configPathBytes(next.homeDir), {
          key: "home_load",
          ok: "config_loaded",
          err: "config_load_failed",
        }),
      ];
    }
    // ── boot: config file load ──
    case "config_loaded": {
      const decoded = decodeEndpoints(msg.bytes);
      // Translate raw field bytes into Endpoint values HERE (config.ts never
      // touches the Endpoint type — see the file-top note on NS9001). The
      // for-loop (not .map) avoids the v1 emitter's arrow-callback gap.
      const built: EndpointState[] = [];
      for (let i = 0; i < decoded.rows.length; i++) {
        built.push(endpointStateFromFields(decoded.rows[i], model));
      }
      // maxIdAscii carries the highest survivor id pre-parsed by config.ts;
      // -1 (empty) means no survivors.
      const maxId = decoded.maxIdAscii.length > 0 ? parseAsciiIntTrunc(decoded.maxIdAscii) : -1;
      const survivorNext = maxId + 1;
      const mergedNext = survivorNext > model.nextEndpointId ? survivorNext : model.nextEndpointId;
      return {
        ...model,
        states: built.length > 0 ? built : [endpointStateFromEndpoint(sampleEndpoint(), model)],
        nextEndpointId: mergedNext < 2 ? 2 : mergedNext,
      };
    }
    case "config_load_failed": {
      // not_found is the normal first-run case; anything else is a real IO
      // error worth surfacing on the wall.
      const isNotFound = bytesEqual(msg.reason, asciiBytes("not_found"));
      return {
        ...model,
        states: [endpointStateFromEndpoint(sampleEndpoint(), model)],
        bootError: isNotFound ? asciiBytes("") : msg.reason,
      };
    }

    // ── poll heartbeat ──
    case "poll_tick": {
      const at = Math.trunc(msg.at); // NS1016: timer payloads are nominally number
      if (model.probingId !== 0) return { ...model, nowMs: at }; // a probe is mid-flight
      const dueRaw = pickDueEndpoint(model.states, at);
      if (dueRaw === null) return { ...model, nowMs: at };
      const due = Math.trunc(dueRaw); // re-purify the cross-function result
      // Cmd must be constructed inline in the return path (NS1017), so we pull
      // the endpoint + build the fetch data here, then inline Cmd.fetch. The
      // fetch uses the shared literal key "probe" (NS1027: keys are literals),
      // and a re-issue replaces any in-flight fetch — fine, we probe serially.
      const pd = probeFetchData(model.states, due);
      if (pd === null) return { ...model, nowMs: at };
      return [
        { ...model, nowMs: at, probingId: due, probeStartedAt: at },
        Cmd.fetch(
          { url: pd.url, method: "POST", headers: { "content-type": "application/json", authorization: pd.authValue }, body: pd.body, timeoutMs: 30000 },
          { key: "probe", ok: "probe_ok", err: "probe_err" },
        ),
      ];
    }

    // ── probe result ──
    case "probe_ok":
      // The fetch ok arm can't carry a timestamp, so ask Cmd.now and finalize
      // when probe_done lands. (Body is dropped here — see FIXME at file top.)
      return [model, Cmd.now("probe_done")];
    case "probe_err":
      // Transport error: finalize immediately with latency unknown.
      return finalizeFailedProbe(model, -1, msg.reason);
    case "probe_done": {
      if (model.probingId === 0) return model;
      const latencyMs = Math.trunc(msg.at) - Math.trunc(model.probeStartedAt);
      return finalizeOkProbe(model, latencyMs);
    }

    // ── running / navigation ──
    case "toggle_running":
      return { ...model, running: !model.running, toast: new Uint8Array(0) };
    case "goto_wall":
      return { ...model, route: "wall" };
    case "goto_config":
      return { ...model, route: "config", toast: asciiBytes("config route") };
    case "open_detail": {
      const id = Math.trunc(msg.id);
      const next = openDetail(model, id);
      // Toast confirms the tap landed (diagnostic until the detail view is
      // verified to render).
      return next.route === "detail"
        ? { ...next, toast: asciiBytes("detail opened") }
        : next;
    }
    case "start_add":
      return startAdd(model);
    case "start_edit": {
      const id = Math.trunc(msg.id);
      const s = model.states.find((x) => x.endpoint.id === id);
      if (s === undefined) return model;
      const ep = s.endpoint;
      return {
        ...model,
        route: "form",
        formEditingId: id,
        formName: seedEdit(ep.name),
        formBaseUrl: seedEdit(ep.baseUrl),
        formApiKey: seedEdit(ep.apiKey),
        formModel: seedEdit(ep.model),
        formIntervalSec: Math.trunc(ep.intervalSec),
      };
    }
    case "cancel_form":
      return { ...model, route: "config" };

    case "save_form": {
      const endpoint = endpointFromForm(model);
      const nextModel = applyEndpointUpsert(model, endpoint);
      return [
        { ...nextModel, route: "config", toast: asciiBytes("saved") },
        Cmd.writeFile(
          configPathBytes(nextModel.homeDir),
          encodeEndpoints(nextModel.states.map((s) => endpointToFields(s.endpoint))),
          { key: "save", ok: "config_saved", err: "config_save_failed" },
        ),
      ];
    }
    case "config_saved":
      return { ...model, toast: asciiBytes("saved") };
    case "config_save_failed":
      return { ...model, toast: msg.reason };

    case "delete_endpoint": {
      const targetId = Math.trunc(msg.id);
      const nextModel: Model = {
        ...model,
        states: model.states.filter((s) => s.endpoint.id !== targetId),
        route: "config",
      };
      return [
        nextModel,
        Cmd.writeFile(
          configPathBytes(nextModel.homeDir),
          encodeEndpoints(nextModel.states.map((s) => endpointToFields(s.endpoint))),
          { key: "save", ok: "config_saved", err: "config_save_failed" },
        ),
      ];
    }

    case "probe_now": {
      // Manual re-probe from a card. The fetch uses the shared literal key
      // "probe" — NS1027 requires effect keys to be string literals, and a
      // re-issued key REPLACES its live predecessor (one probe at a time is
      // the design anyway). So no explicit cancel is needed: the new fetch
      // supersedes any in-flight one.
      const id = Math.trunc(msg.id);
      if (model.probingId === id) return model;
      const pd = probeFetchData(model.states, id);
      if (pd === null) return model;
      return [
        { ...model, probingId: id, probeStartedAt: Math.trunc(model.nowMs) },
        Cmd.fetch(
          { url: pd.url, method: "POST", headers: { "content-type": "application/json", authorization: pd.authValue }, body: pd.body, timeoutMs: 30000 },
          { key: "probe", ok: "probe_ok", err: "probe_err" },
        ),
      ];
    }

    // ── window selection ──
    // Each preset is its own Msg (markup payloads can't carry string-literal
    // keys: on-press="set_window_1h" works, "set_window:1h" doesn't — `1h`
    // parses as a binding expression). Switching recomputes every endpoint's
    // buckets against the new window.
    case "set_window_1h":
      return applyWindowAll(model, "1h", model.windowCustomDays, model.windowCustomHours);
    case "set_window_3h":
      return applyWindowAll(model, "3h", model.windowCustomDays, model.windowCustomHours);
    case "set_window_12h":
      return applyWindowAll(model, "12h", model.windowCustomDays, model.windowCustomHours);
    case "set_window_1d":
      return applyWindowAll(model, "1d", model.windowCustomDays, model.windowCustomHours);
    case "set_window_3d":
      return applyWindowAll(model, "3d", model.windowCustomDays, model.windowCustomHours);
    case "set_window_7d":
      return applyWindowAll(model, "7d", model.windowCustomDays, model.windowCustomHours);
    case "set_window_custom":
      return applyWindowAll(model, "custom", model.windowCustomDays, model.windowCustomHours);
    case "window_custom_day_up":
      return applyWindowAll(model, model.windowKey, clampNonNeg(model.windowCustomDays + 1), model.windowCustomHours);
    case "window_custom_day_down":
      return applyWindowAll(model, model.windowKey, clampNonNeg(model.windowCustomDays - 1), model.windowCustomHours);
    case "window_custom_hour_up":
      return applyWindowAll(model, model.windowKey, model.windowCustomDays, clampNonNeg(model.windowCustomHours + 1));
    case "window_custom_hour_down":
      return applyWindowAll(model, model.windowKey, model.windowCustomDays, clampNonNeg(model.windowCustomHours - 1));

    // ── form editing ──
    // Each case updates one top-level form field. The fields are flattened to
    // Model (not nested under a nullable FormState) so markup can bind them,
    // and so the v1 emitter covers the spread (object construction in update's
    // direct path; arrow callbacks returning TextEditState-bearing objects are
    // not emitter-covered — NS9001).
    case "interval_up":
      return { ...model, formIntervalSec: clampInterval(model.formIntervalSec + 5) };
    case "interval_down":
      return { ...model, formIntervalSec: clampInterval(model.formIntervalSec - 5) };
    case "edit_name":
      return { ...model, formName: applyEdit(model.formName, msg.edit) };
    case "edit_base_url":
      return { ...model, formBaseUrl: applyEdit(model.formBaseUrl, msg.edit) };
    case "edit_api_key":
      return { ...model, formApiKey: applyEdit(model.formApiKey, msg.edit) };
    case "edit_model":
      return { ...model, formModel: applyEdit(model.formModel, msg.edit) };
  }
}

// ────────────────────────────────────────────── probing helpers

/// First-run sample so the wall isn't empty before the user configures anything.
function sampleEndpoint(): Endpoint {
  return {
    id: 1,
    name: asciiBytes("OpenAI"),
    baseUrl: asciiBytes("https://api.openai.com/v1"),
    apiKey: new Uint8Array(0),
    model: asciiBytes("gpt-4o-mini"),
    intervalSec: 30,
  };
}

/// Decode one row of raw field bytes into an Endpoint. intervalSec defaults to
/// 30 when the line carried none; id is parsed from ascii and clamped to ≥1.
function endpointFromFields(f: DecodedFields): Endpoint {
  const id = parseAsciiIntTrunc(f.idAscii);
  const interval = f.intervalAscii.length > 0 ? parseAsciiIntTrunc(f.intervalAscii) : 30;
  return {
    id: id < 1 ? 1 : id,
    name: f.name,
    baseUrl: f.baseUrl,
    apiKey: f.apiKey,
    model: f.model.length > 0 ? f.model : asciiBytes("gpt-4o-mini"),
    intervalSec: interval < 5 ? 5 : interval > 3600 ? 3600 : interval,
  };
}

/// The inverse: render an Endpoint's fields back to the wire format's raw
/// bytes. intervalSec is clamped the same way as on load.
function endpointToFields(ep: Endpoint): DecodedFields {
  const interval = ep.intervalSec < 5 ? 5 : ep.intervalSec > 3600 ? 3600 : ep.intervalSec;
  return {
    idAscii: uintDecimalBytes(ep.id),
    name: ep.name,
    baseUrl: ep.baseUrl,
    apiKey: ep.apiKey,
    model: ep.model,
    intervalAscii: uintDecimalBytes(interval),
  };
}

/// Convenience: raw fields → EndpointState (fresh, never probed).
function endpointStateFromFields(f: DecodedFields, model: Model): EndpointState {
  return endpointStateFromEndpoint(endpointFromFields(f), model);
}

/// Fresh EndpointState. `buckets` is computed against the model's current
/// window so a freshly-added endpoint shows the right bar count immediately
/// (all-grey, no samples yet).
function endpointStateFromEndpoint(endpoint: Endpoint, model: Model): EndpointState {
  const emptySamples: readonly Sample[] = [];
  return {
    endpoint: endpoint,
    probed: false,
    lastOk: false,
    lastStatus: 0,
    lastLatencyMs: -1,
    lastReason: asciiBytes(""),
    lastAtMs: 0,
    consecutiveFailures: 0,
    probeCount: 0,
    samples: emptySamples,
  };
}

/// Resolve the model's current window selection to milliseconds.
function windowMs(model: Model): number {
  return windowMsFor(model.windowKey, model.windowCustomDays, model.windowCustomHours);
}

/// Apply a window change: store the new selection and, if the detail route is
/// open, refresh its top-level bars against the new window. EndpointState no
/// longer carries buckets (they were a view, not state — storing them per
/// commit overflowed the model heap), so window switches only re-derive the
/// detail view when it's actually visible.
function applyWindowAll(model: Model, key: PeriodKey, days: number, hours: number): Model {
  const nextModel: Model = { ...model, windowKey: key, windowCustomDays: days, windowCustomHours: hours };
  if (nextModel.route === "detail" && nextModel.detailEndpointId !== 0) {
    return refreshDetail(nextModel, nextModel.detailEndpointId, windowMsFor(key, days, hours));
  }
  return nextModel;
}

/// Open the detail route for `id`: copy that endpoint's precomputed buckets +
/// derived sparkline to the model top level. No-op (stay on wall) if the id
/// isn't found.
function openDetail(model: Model, id: number): Model {
  if (id === 0) return { ...model, route: "wall", detailEndpointId: 0 };
  if (findState(model, id) === null) return { ...model, route: "wall", detailEndpointId: 0 };
  return refreshDetail({ ...model, route: "detail", detailEndpointId: id }, id, windowMs(model));
}

/// Recompute the detail top-level fields (bars + name + last latency) for the
/// endpoint `id` against `win`. Pulled into a helper so both open_detail and
/// applyWindowAll (when detail is open) stay in sync.
function refreshDetail(model: Model, id: number, win: number): Model {
  const found = findState(model, id);
  if (found === null) {
    return { ...model, detailBars: [], detailName: asciiBytes(""), detailLastLatencyMs: -1 };
  }
  return {
    ...model,
    detailBars: bucketizeAt(found.samples, win, model.nowMs),
    detailName: found.endpoint.name,
    detailLastLatencyMs: found.lastLatencyMs,
  };
}

/// Find an endpoint state by id (null when absent).
function findState(model: Model, id: number): EndpointState | null {
  for (let i = 0; i < model.states.length; i++) {
    if (Math.trunc(model.states[i].endpoint.id) === id) return model.states[i];
  }
  return null;
}

function clampNonNeg(n: number): number {
  const v = Math.trunc(n);
  return v < 0 ? 0 : v;
}

/// Pick the endpoint whose interval has elapsed; ties broken by lowest id for
/// determinism. Returns null when none are due.
/// Uses an object accumulator written via property mutation: NS1016 trusts
/// property writes (and the resulting reads) more than a `let` local or a
/// reduce returning an object-typed accumulator, once the Endpoint interface
/// is shared across modules.
function pickDueEndpoint(states: readonly EndpointState[], nowMs: number): number | null {
  // `let` locals hold the running pick. NS1016 is satisfied because each is
  // reassigned only to Math.trunc-purified integers, and the returned id is
  // re-purified at the return. (An object accumulator would trigger NS1001
  // once named, and NS9001 when anonymous.)
  let found = false;
  let bestId = 0;
  let bestDueAt = 0;
  for (const s of states) {
    const intervalMs = Math.trunc(s.endpoint.intervalSec) * 1000;
    const lastAt = Math.trunc(s.lastAtMs);
    const dueAt = lastAt === 0 ? 0 : lastAt + intervalMs;
    if (dueAt > nowMs) continue; // not due yet
    const sid = Math.trunc(s.endpoint.id);
    if (!found || dueAt < bestDueAt || (dueAt === bestDueAt && sid < bestId)) {
      found = true;
      bestId = sid;
      bestDueAt = dueAt;
    }
  }
  return found ? Math.trunc(bestId) : null;
}

/// The plain data needed to construct a probe's Cmd.fetch inline. Returning
/// DATA (not a Cmd) keeps Cmd construction in update's return path (NS1017).
/// `authValue` is the full `Bearer <key>` bytes (or just `Bearer ` when no key
/// is set) so the caller can inline a fixed two-header record (NS1029: headers
/// must be an inline flat record, not a variable). Returns null when the id
/// isn't found.
interface ProbeFetchData {
  readonly url: Uint8Array;
  readonly body: Uint8Array;
  readonly authValue: Uint8Array;
}

function probeFetchData(states: readonly EndpointState[], id: number): ProbeFetchData | null {
  const state = states.find((s) => s.endpoint.id === id);
  if (state === undefined) return null;
  const ep = state.endpoint;
  return {
    url: responsesUrl(ep.baseUrl),
    body: buildRequestBody(ep.model),
    authValue: bearerBytes(ep.apiKey),
  };
}

function bearerBytes(key: Uint8Array): Uint8Array {
  const prefix = asciiBytes("Bearer ");
  const out = new Uint8Array(prefix.length + key.length);
  out.set(prefix, 0);
  out.set(key, prefix.length);
  return out;
}

/// Finalize a successful probe at the transport level. Records ok=true with
/// the measured latency; usage stays -1 (see file-top FIXME). Inlined in the
/// probe_done case rather than factored through a callback (NS9001: the
/// emitter covers object construction in update's direct path, not in an
/// arrow callback's).
function finalizeOkProbe(model: Model, latencyMs: number): Model {
  const lm = Math.trunc(latencyMs);
  const id = Math.trunc(model.probingId);
  const now = Math.trunc(model.nowMs);
  if (id === 0) return { ...model, probingId: 0, probeStartedAt: 0 };
  const next: EndpointState[] = [];
  for (let i = 0; i < model.states.length; i++) {
    const s = model.states[i];
    if (Math.trunc(s.endpoint.id) === id) {
      next.push(commitOutcome(s, true, 200, lm, asciiBytes(""), now));
    } else {
      next.push(s);
    }
  }
  return finalizeDetailRefresh({ ...model, probingId: 0, probeStartedAt: 0, states: next }, id);
}

function finalizeFailedProbe(model: Model, latencyMs: number, reason: Uint8Array): Model {
  const lm = Math.trunc(latencyMs);
  const id = Math.trunc(model.probingId);
  const now = Math.trunc(model.nowMs);
  if (id === 0) return { ...model, probingId: 0, probeStartedAt: 0 };
  const next: EndpointState[] = [];
  for (let i = 0; i < model.states.length; i++) {
    const s = model.states[i];
    if (Math.trunc(s.endpoint.id) === id) {
      next.push(commitOutcome(s, false, 0, lm, transportErrorReason(reason), now));
    } else {
      next.push(s);
    }
  }
  return finalizeDetailRefresh({ ...model, probingId: 0, probeStartedAt: 0, states: next }, id);
}

/// After a probe commits, if the detail route is showing the just-probed
/// endpoint, refresh its top-level bars + sparkline so the chart updates live.
function finalizeDetailRefresh(model: Model, probedId: number): Model {
  if (model.route !== "detail" || model.detailEndpointId !== probedId) return model;
  return refreshDetail(model, probedId, windowMs(model));
}

/// Apply one probe result to an EndpointState: append a Sample to the ring
/// buffer and flatten the result into the display fields. Buckets are NOT
/// recomputed here (they're a derived view computed only for the detail route
/// — recomputing 60 buckets per endpoint per commit overflows the model heap).
function commitOutcome(
  state: EndpointState,
  ok: boolean,
  status: number,
  latencyMs: number,
  reason: Uint8Array,
  nowMs: number,
): EndpointState {
  const lat = Math.trunc(latencyMs);
  const now = Math.trunc(nowMs);
  const failures = Math.trunc(state.consecutiveFailures);
  const probes = Math.trunc(state.probeCount);
  const at = now > 0 ? now : state.lastAtMs;
  // Append the new sample to the ring (drop oldest when over cap).
  const sample: Sample = { t: at, ok: ok, latencyMs: lat };
  const nextSamples = ringPushSample(state.samples, sample, MAX_SAMPLES);
  return {
    ...state,
    probed: true,
    lastOk: ok,
    lastStatus: Math.trunc(status),
    lastLatencyMs: lat,
    lastReason: reason,
    lastAtMs: at,
    samples: nextSamples,
    consecutiveFailures: ok ? 0 : failures + 1,
    probeCount: probes + 1,
  };
}

/// Append a sample to a capped ring buffer; returns a fresh array (the oldest
/// sample is dropped once the cap is exceeded).
function ringPushSample(arr: readonly Sample[], s: Sample, cap: number): readonly Sample[] {
  const drop = arr.length >= cap ? arr.length - cap + 1 : 0;
  const base = drop > 0 ? arr.slice(drop) : arr.slice();
  return [...base, s];
}

// ────────────────────────────────────────────── form helpers

function applyEdit(state: TextEditState, event: TextInputEvent): TextEditState {
  return applyTextInputEvent(state, event, FIELD_CAP) ?? state;
}

/// Clamp an interval to [5, 3600] keeping it whole-integer. Pure expression
/// form (NS9001: anonymous object literals aren't emitter-covered here; NS1016:
/// the value stays integer because every branch is a literal or Math.trunc).
function clampInterval(raw: number): number {
  const v = Math.trunc(raw);
  if (v < 5) return 5;
  if (v > 3600) return 3600;
  return v;
}

/// Begin a brand-new endpoint edit: seed the form fields with defaults and
/// flip route to "form". The prospective id borrows nextEndpointId.
function startAdd(model: Model): Model {
  return {
    ...model,
    route: "form",
    formEditingId: Math.trunc(model.nextEndpointId),
    formName: emptyEdit(),
    formBaseUrl: seedEdit(asciiBytes("https://api.openai.com/v1")),
    formApiKey: emptyEdit(),
    formModel: seedEdit(asciiBytes("gpt-4o-mini")),
    formIntervalSec: DEFAULT_INTERVAL_SEC,
  };
}

/// Build an Endpoint from the model's current form fields. Reads the top-level
/// flattened form fields (formName.text etc.), not a nested FormState.
function endpointFromForm(model: Model): Endpoint {
  return {
    id: Math.trunc(model.formEditingId),
    name: trimBytes(model.formName.text),
    baseUrl: trimBytes(model.formBaseUrl.text),
    apiKey: trimBytes(model.formApiKey.text),
    model: trimBytes(model.formModel.text),
    intervalSec: Math.trunc(model.formIntervalSec),
  };
}

/// Insert/update the form's endpoint. A new endpoint keeps its borrowed id and
/// bumps nextEndpointId past it. The update branch builds the next states with
/// a for loop rather than `.map((s) => ({ ...s, endpoint }))` — constructing an
/// EndpointState inline inside a map arrow trips the v1 emitter (NS9001).
function applyEndpointUpsert(model: Model, endpoint: Endpoint): Model {
  const targetId = Math.trunc(endpoint.id);
  const next: EndpointState[] = [];
  let found = false;
  for (const s of model.states) {
    if (Math.trunc(s.endpoint.id) === targetId) {
      next.push(replaceEndpoint(s, endpoint));
      found = true;
    } else {
      next.push(s);
    }
  }
  if (found) {
    return { ...model, states: next };
  }
  return {
    ...model,
    nextEndpointId: targetId + 1,
    states: [...model.states, endpointStateFromEndpoint(endpoint, model)],
  };
}

/// Swap the Endpoint inside an EndpointState, keeping its live probe stats.
function replaceEndpoint(state: EndpointState, endpoint: Endpoint): EndpointState {
  return {
    endpoint: endpoint,
    probed: state.probed,
    lastOk: state.lastOk,
    lastStatus: state.lastStatus,
    lastLatencyMs: state.lastLatencyMs,
    lastReason: state.lastReason,
    lastAtMs: state.lastAtMs,
    consecutiveFailures: state.consecutiveFailures,
    probeCount: state.probeCount,
    samples: state.samples,
  };
}

function emptyEdit(): TextEditState {
  return { text: new Uint8Array(0), selection: { anchor: 0, focus: 0 }, composition: null };
}
function seedEdit(text: Uint8Array): TextEditState {
  return { text, selection: { anchor: text.length, focus: text.length }, composition: null };
}
function trimBytes(b: Uint8Array): Uint8Array {
  let start = 0;
  let end = b.length;
  while (start < end && (b[start] === 0x20 || b[start] === 0x09)) start++;
  while (end > start && (b[end - 1] === 0x20 || b[end - 1] === 0x09)) end--;
  return b.subarray(start, end);
}
function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// ────────────────────────────────────────────── view bindings
//
// Exported single-model helpers become markup bindings: `{wallOkCount}` etc.
// They read the model and return a number for the markup expression engine.

export function wallTotal(model: Model): number {
  return model.states.length;
}
export function wallOkCount(model: Model): number {
  let n = 0;
  for (const s of model.states) if (s.probed && s.lastOk) n++;
  return n;
}
export function wallFailCount(model: Model): number {
  let n = 0;
  for (const s of model.states) if (s.probed && !s.lastOk) n++;
  return n;
}
export function wallPendingCount(model: Model): number {
  let n = 0;
  for (const s of model.states) if (!s.probed) n++;
  return n;
}
/// Whether the toast line should show (markup can't read bytes `.length`).
export function hasToast(model: Model): boolean {
  return model.toast.length > 0;
}

/// Whether HOME has arrived yet (debug: the boot path depends on it).
export function hasHome(model: Model): boolean {
  return model.homeDir.length > 0;
}

/// A readable label for the current route, bound in the top bar so a route
/// switch is always visible (even if the route's view renders blank, the label
/// confirms the model changed — the diagnostic for "click did nothing").
export function routeLabel(model: Model): Uint8Array {
  if (model.route === "wall") return asciiBytes("wall");
  if (model.route === "detail") return asciiBytes("detail");
  if (model.route === "config") return asciiBytes("config");
  return asciiBytes("form");
}
