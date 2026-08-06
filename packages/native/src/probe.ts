// Intents (orthogonal, keep ≤5 per file):
//   [1] Build the /v1/responses request body bytes for a probe.
//   [2] Normalize a transport-error reason into displayable bytes.
//
// The ProbeOutcome SHAPE lives in core.ts (the entry module): the v1 emitter
// requires an interface used as a field type to resolve through the entry's
// own module graph, so a ProbeOutcome defined here and imported by core.ts
// triggers NS9001. This module therefore hands back the raw materials
// (reason bytes) and lets core.ts assemble the ProbeOutcome itself.
//
// The request body is hand-assembled at the byte level (no JSON.stringify in
// the app-core). We keep the body minimal: a fixed prompt, the configured
// model, stream:false. Tokens consumed by a "ping" are tiny but nonzero, so
// usage is a real signal that the model actually ran — that's the point of
// probing /v1/responses rather than /v1/models.

import { asciiBytes } from "@native-sdk/core";
import { idiv } from "./format.ts";

/// Build the JSON request body for /v1/responses. Model name is the only
/// variable part and is escaped/quoted here. The rest is fixed ASCII.
///
/// The probe minimizes cost and latency: `max_output_tokens:1` caps the
/// response to a single token, and `reasoning.effort:"minimal"` asks reasoning
/// models to skip the thinking phase (ignored by non-reasoning models). With
/// `stream:false` the whole buffered response is one token — a cheap, honest
/// "is this endpoint alive and fast" signal.
export function buildRequestBody(model: Uint8Array): Uint8Array {
  const escaped = escapeJsonString(model);
  // {"model":"<m>","input":"ping","stream":false,"max_output_tokens":1,"reasoning":{"effort":"minimal"}}
  const parts: Uint8Array[] = [
    asciiBytes('{"model":"'),
    escaped,
    asciiBytes('","input":"ping","stream":false,"max_output_tokens":1,"reasoning":{"effort":"minimal"}}'),
  ];
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let w = 0;
  for (const p of parts) {
    out.set(p, w);
    w += p.length;
  }
  return out;
}

/// Normalize a transport-error reason (the fetch err arm's bytes, e.g.
/// "connect_failed", "timed_out") into displayable bytes, defaulting to a
/// generic label when the runtime gave nothing. core.ts wraps this into a
/// ProbeOutcome with the right latency/status fields.
export function transportErrorReason(reason: Uint8Array): Uint8Array {
  return reason.length > 0 ? reason : asciiBytes("transport error");
}

// ----------------------------------------------------------- internals

/// Escape the bytes of a model name for safe inclusion inside a JSON string
/// literal. We only need to handle the bytes JSON forbids bare: " \ and the
/// control range. Non-ASCII bytes pass through verbatim (JSON allows raw UTF-8
/// inside strings; the server decodes UTF-8).
function escapeJsonString(raw: Uint8Array): Uint8Array {
  // Worst case: every byte becomes \" (2 bytes), so 2x is a safe upper bound.
  const out = new Uint8Array(raw.length * 2);
  let w = 0;
  for (let i = 0; i < raw.length; i++) {
    const b = raw[i];
    if (b === 0x22) {
      out[w] = 0x5c; w += 1;
      out[w] = 0x22; w += 1;
    } else if (b === 0x5c) {
      out[w] = 0x5c; w += 1;
      out[w] = 0x5c; w += 1;
    } else if (b === 0x0a) {
      out[w] = 0x5c; w += 1;
      out[w] = 0x6e; w += 1; // \n
    } else if (b === 0x0d) {
      out[w] = 0x5c; w += 1;
      out[w] = 0x72; w += 1; // \r
    } else if (b === 0x09) {
      out[w] = 0x5c; w += 1;
      out[w] = 0x74; w += 1; // \t
    } else if (b < 0x20) {
      // Other control chars: \u00XX — six bytes. hexNibble avoids indexing the
      // HEX table with a shifted value (the Zig lowering of `>>` on a JS
      // number does not directly serve as an array index).
      out[w] = 0x5c; w += 1;
      out[w] = 0x75; w += 1;
      out[w] = 0x30; w += 1;
      out[w] = 0x30; w += 1;
      out[w] = hexNibble(idiv(b, 16)); w += 1;
      out[w] = hexNibble(b % 16); w += 1;
    } else {
      out[w] = b; w += 1;
    }
  }
  return out.subarray(0, w);
}

/// One hex nibble (0..15) as its ASCII byte (0x30..0x39, 0x61..0x66).
function hexNibble(n: number): number {
  if (n < 10) return 0x30 + n;
  return 0x61 + (n - 10);
}
