// Test helpers: drive the core's update loop without a host by feeding the
// result Msgs the runtime would otherwise dispatch. The core is plain TS that
// node/bun can import directly (the SDK ships `@native-sdk/core` as TS); we pay
// back the Cmd effects by hand, exactly the `native dev --core` discipline.
//
// Intents:
//   [1] boot the model (initialModel + home_set → readFile boot).
//   [2] step: apply one Msg, returning the next model (drains any Cmd).
//   [3] bytes helpers for TOML/fixtures.

import { initialModel, update, type Msg, type Model } from "../src/core.ts";
import { asciiBytes, type Cmd } from "@native-sdk/core";

/// A bootstrapped model + a single helper to advance it. We never run real
/// effects — `step` returns the committed model and discards the Cmd (tests
/// that need an effect's result Msg feed it explicitly via the next step).
export interface Harness {
  model: Model;
}

/// Create a harness with HOME set and the (notional) config file loaded from
/// the given TOML bytes. Pass empty bytes to simulate a first-run (the core
/// seeds a sample endpoint on config_load_failed/not_found).
export function boot(opts?: { readonly home?: Uint8Array; readonly configBytes?: Uint8Array }): Harness {
  const [m0] = initialModel();
  const home = opts?.home ?? asciiBytes("/tmp/fake-home");
  // home_set → [model, readFile]; take the model, skip the read effect.
  const r1 = update(m0, { kind: "home_set", value: home });
  const m1 = Array.isArray(r1) ? r1[0] : r1;
  if (opts?.configBytes === undefined) {
    // Simulate first-run: file not found.
    const r2 = update(m1, { kind: "config_load_failed", reason: asciiBytes("not_found") });
    return { model: Array.isArray(r2) ? r2[0] : r2 };
  }
  const r2 = update(m1, { kind: "config_loaded", bytes: opts.configBytes });
  return { model: Array.isArray(r2) ? r2[0] : r2 };
}

/// Apply one Msg, return the resulting Model (Cmd dropped). Use `stepCmd` when
/// you need the Cmd too.
export function step(h: Harness, msg: Msg): Model {
  const r = update(h.model, msg);
  const next = Array.isArray(r) ? (r as [Model, Cmd<Msg>])[0] : r;
  h.model = next;
  return next;
}

/// Apply one Msg, return [Model, Cmd]. Use to assert which effect fired.
export function stepCmd(h: Harness, msg: Msg): readonly [Model, Cmd<Msg>] {
  const r = update(h.model, msg);
  if (Array.isArray(r)) {
    const pair = r as [Model, Cmd<Msg>];
    h.model = pair[0];
    return pair;
  }
  h.model = r;
  return [r, { op: "none" } as Cmd<Msg>];
}

/// Read a UTF-8 string off bytes (for asserting on text fields).
export function utf8(b: Uint8Array): string {
  return new TextDecoder().decode(b);
}

/// Encode a string to bytes (for fixtures).
export function bytes(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}
