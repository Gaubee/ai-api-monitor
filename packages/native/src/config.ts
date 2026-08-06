// Intents (orthogonal, keep ≤5 per file):
//   [1] Line-oriented on-disk encoding (load/save) — pure bytes, NO Endpoint.
//   [2] The per-app config file path.
//
// This module is deliberately Endpoint-agnostic. The v1 emitter (NS9001)
// cannot map a named interface that is constructed here AND consumed in
// core.ts, so we keep the wire format at the byte level: callers in core.ts
// translate between Endpoint values and the field-byte arrays this module
// hands out. Each endpoint is 6 tab-separated fields on a line:
//   id<TAB>name<TAB>baseUrl<TAB>apiKey<TAB>model<TAB>intervalSec

import { asciiBytes } from "@native-sdk/core";

/// The absolute config path bytes: `<homeDir>/.ai-api-monitor/config.toml`.
/// `homeDir` comes from the HOME env var (delivered via envMsgs in core.ts);
/// if it's empty (env unset — e.g. under replay), the relative fallback keeps
/// the app bootable while the file simply won't load.
export function configPathBytes(homeDir: Uint8Array): Uint8Array {
  if (homeDir.length === 0) return asciiBytes(".ai-api-monitor/config.toml");
  // Concatenate home + "/.ai-api-monitor/config.toml".
  const suffix = asciiBytes("/.ai-api-monitor/config.toml");
  const out = new Uint8Array(homeDir.length + suffix.length);
  out.set(homeDir, 0);
  out.set(suffix, homeDir.length);
  return out;
}

/// One decoded endpoint as raw field bytes. `intervalAscii` is empty when the
/// line had no sixth field (caller defaults). This is the bridge type: core.ts
/// parses id/interval from the ascii fields and wraps the text fields straight
/// into an Endpoint.
export interface DecodedFields {
  readonly idAscii: Uint8Array;
  readonly name: Uint8Array;
  readonly baseUrl: Uint8Array;
  readonly apiKey: Uint8Array;
  readonly model: Uint8Array;
  readonly intervalAscii: Uint8Array;
}

/// The result of decoding the whole file: one DecodedFields per surviving
/// line, plus the highest id seen (as ascii bytes, empty when none) so the
/// caller can compute nextEndpointId without re-reading the shared Endpoint
/// interface (NS1016 whole-program integer tracking).
export interface DecodeResult {
  readonly rows: readonly DecodedFields[];
  readonly maxIdAscii: Uint8Array; // empty when no survivors
}

/// Decode TOML bytes into per-endpoint field rows. The parser is a minimal
/// line-walker: it recognizes `[[endpoints]]` (start a new row) and
/// `key = "value"` / `key = <int>` lines, assigning into the current row.
/// Unknown keys / malformed lines are skipped so a hand edit never bricks the
/// app. Only the keys we write are read (id/name/baseUrl/apiKey/model/
/// intervalSec); whitespace and comments are ignored.
export function decodeEndpoints(bytes: Uint8Array): DecodeResult {
  const rows: DecodedFields[] = [];
  let current: WipRow | null = null;
  let maxId = 0;
  let seen = false;
  let lineStart = 0;
  for (let i = 0; i <= bytes.length; i++) {
    const atEnd = i === bytes.length;
    const b = atEnd ? 0x0a : bytes[i];
    if (b === 0x0a || b === 0x0d) {
      if (i > lineStart) {
        const line = bytes.subarray(lineStart, i);
        if (isTableHeader(line)) {
          // Close the previous row.
          const prev = current;
          if (prev !== null) {
            const f = finalizeWip(prev);
            if (f !== null) {
              rows.push(f);
              const idVal = parseAsciiInt(f.idAscii);
              if (idVal > maxId) maxId = idVal;
              seen = true;
            }
          }
          current = newWipRow();
        } else {
          const kv = parseKv(line);
          const cur = current;
          if (kv !== null && cur !== null) {
            current = applyKv(cur, kv.key, kv.value);
          }
        }
      }
      lineStart = i + 1;
    }
  }
  // Close the trailing row (file without a final blank line).
  const trailing = current;
  if (trailing !== null) {
    const f = finalizeWip(trailing);
    if (f !== null) {
      rows.push(f);
      const idVal = parseAsciiInt(f.idAscii);
      if (idVal > maxId) maxId = idVal;
      seen = true;
    }
  }
  return { rows, maxIdAscii: seen ? uintToAscii(maxId) : asciiBytes("") };
}

/// Encode rows as a TOML array-of-tables. Each row emits a `[[endpoints]]`
/// header followed by its six key=value lines. String values are quoted with
/// `"`/`\` escaped; integer values (id, intervalSec) are bare.
export function encodeEndpoints(rows: readonly DecodedFields[]): Uint8Array {
  const parts: Uint8Array[] = [];
  for (let i = 0; i < rows.length; i++) {
    parts.push(asciiBytes("[[endpoints]]\n"));
    parts.push(asciiBytes("id = "));
    parts.push(rows[i].idAscii);
    parts.push(asciiBytes("\nname = \""));
    parts.push(escapeTomlString(rows[i].name));
    parts.push(asciiBytes("\"\nbaseUrl = \""));
    parts.push(escapeTomlString(rows[i].baseUrl));
    parts.push(asciiBytes("\"\napiKey = \""));
    parts.push(escapeTomlString(rows[i].apiKey));
    parts.push(asciiBytes("\"\nmodel = \""));
    parts.push(escapeTomlString(rows[i].model));
    parts.push(asciiBytes("\"\nintervalSec = "));
    parts.push(rows[i].intervalAscii.length > 0 ? rows[i].intervalAscii : asciiBytes("30"));
    parts.push(asciiBytes("\n"));
  }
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

/// Build the /v1/responses URL bytes from a base URL. Trims a trailing slash
/// on the base so `https://x/v1` and `https://x/v1/` behave identically.
export function responsesUrl(baseUrl: Uint8Array): Uint8Array {
  let end = baseUrl.length;
  if (end > 0 && baseUrl[end - 1] === 0x2f) end--; // trim trailing '/'
  const out = new Uint8Array(end + RESPONSES_PATH.length);
  out.set(baseUrl.subarray(0, end), 0);
  out.set(RESPONSES_PATH, end);
  return out;
}

// ----------------------------------------------------------- internals

const RESPONSES_PATH = asciiBytes("/responses");

// ── TOML decode internals ───────────────────────────────────────────────
// A buildable row: text fields are byte buffers, numeric fields are ascii so
// finalizeWip can hand back the same DecodedFields shape the line-format did.

interface WipRow {
  id: Uint8Array;
  name: Uint8Array;
  baseUrl: Uint8Array;
  apiKey: Uint8Array;
  model: Uint8Array;
  intervalSec: Uint8Array;
  hasId: boolean;
}

function newWipRow(): WipRow {
  return {
    id: asciiBytes(""),
    name: asciiBytes(""),
    baseUrl: asciiBytes(""),
    apiKey: asciiBytes(""),
    model: asciiBytes(""),
    intervalSec: asciiBytes(""),
    hasId: false,
  };
}

function finalizeWip(w: WipRow): DecodedFields | null {
  // Require an id; everything else defaults.
  if (!w.hasId) return null;
  return {
    idAscii: w.id,
    name: w.name,
    baseUrl: w.baseUrl,
    apiKey: w.apiKey,
    model: w.model,
    intervalAscii: w.intervalSec,
  };
}

/// One parsed `key = value` line (after unquoting). Two named fields rather
/// than a union member so the emitter never has to narrow.
interface KvLine {
  readonly key: Uint8Array;
  readonly value: Uint8Array;
}

/// Is this line a `[[endpoints]]` table header?
function isTableHeader(line: Uint8Array): boolean {
  const trimmed = trimSpace(line);
  return matchesPrefix(trimmed, TABLE_HEADER);
}

/// Parse a `key = value` line into a KvLine, or null (blank/comment/malformed).
/// Strips leading/trailing ASCII whitespace; unquotes basic strings.
function parseKv(line: Uint8Array): KvLine | null {
  const trimmed = trimSpace(line);
  if (trimmed.length === 0) return null;
  if (trimmed[0] === 0x23) return null; // '#' comment
  const eq = findByte(trimmed, 0x3d); // '='
  if (eq < 0) return null;
  const key = trimSpace(trimmed.subarray(0, eq));
  if (key.length === 0) return null;
  const rawValue = trimSpace(trimmed.subarray(eq + 1));
  if (rawValue.length === 0) return null;
  // Unquote string values; pass integers through verbatim (caller parses).
  const value = rawValue[0] === 0x22 ? unquoteString(rawValue) : rawValue;
  return { key: key, value: value };
}

/// Return a NEW WipRow with one field updated, built in a single literal so
/// no named-record field is mutated (NS1001). Unknown keys return the row
/// unchanged.
function applyKv(w: WipRow, key: Uint8Array, value: Uint8Array): WipRow {
  const isId = bytesEqual(key, KEY_ID);
  return {
    id: isId ? value : w.id,
    name: bytesEqual(key, KEY_NAME) ? value : w.name,
    baseUrl: bytesEqual(key, KEY_BASE) ? value : w.baseUrl,
    apiKey: bytesEqual(key, KEY_APIKEY) ? value : w.apiKey,
    model: bytesEqual(key, KEY_MODEL) ? value : w.model,
    intervalSec: bytesEqual(key, KEY_INTERVAL) ? value : w.intervalSec,
    hasId: isId ? true : w.hasId,
  };
}

/// Strip ASCII spaces/tabs from both ends.
function trimSpace(bytes: Uint8Array): Uint8Array {
  let s = 0;
  let e = bytes.length;
  while (s < e && (bytes[s] === 0x20 || bytes[s] === 0x09)) s += 1;
  while (e > s && (bytes[e - 1] === 0x20 || bytes[e - 1] === 0x09)) e -= 1;
  return bytes.subarray(s, e);
}

function findByte(bytes: Uint8Array, needle: number): number {
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === needle) return i;
  }
  return -1;
}

function matchesPrefix(bytes: Uint8Array, prefix: Uint8Array): boolean {
  if (bytes.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (bytes[i] !== prefix[i]) return false;
  }
  return true;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/// Unquote a `"..."` TOML basic string: strip the quotes and resolve the
/// escapes we emit (`\"` `\\`). Unknown escapes pass through verbatim.
function unquoteString(raw: Uint8Array): Uint8Array {
  // raw[0] === '"'. Closing quote is the last byte (we accept a trailing
  // closing quote at raw.length-1 when present; otherwise take to end).
  const end = raw.length > 1 && raw[raw.length - 1] === 0x22 ? raw.length - 1 : raw.length;
  const out = new Uint8Array(end - 1);
  let w = 0;
  let i = 1;
  while (i < end) {
    const b = raw[i];
    if (b === 0x5c && i + 1 < end) {
      // escape: \" → ", \\ → \
      const n = raw[i + 1];
      if (n === 0x22) {
        out[w] = 0x22;
        w += 1;
        i += 2;
        continue;
      }
      if (n === 0x5c) {
        out[w] = 0x5c;
        w += 1;
        i += 2;
        continue;
      }
    }
    out[w] = b;
    w += 1;
    i += 1;
  }
  return out.subarray(0, w);
}

/// Escape a value for safe inclusion in a TOML basic string (quotes the
/// result is added by the caller). Handles " and \ and the control bytes.
function escapeTomlString(raw: Uint8Array): Uint8Array {
  const out = new Uint8Array(raw.length * 2);
  let w = 0;
  for (let i = 0; i < raw.length; i++) {
    const b = raw[i];
    if (b === 0x22 || b === 0x5c) {
      out[w] = 0x5c;
      w += 1;
      out[w] = b;
      w += 1;
    } else if (b === 0x0a) {
      out[w] = 0x5c;
      w += 1;
      out[w] = 0x6e; // \n
      w += 1;
    } else if (b === 0x0d) {
      out[w] = 0x5c;
      w += 1;
      out[w] = 0x72; // \r
      w += 1;
    } else if (b === 0x09) {
      out[w] = 0x5c;
      w += 1;
      out[w] = 0x74; // \t
      w += 1;
    } else if (b < 0x20) {
      // Other control chars: drop (rare; TOML wants \uXXXX but we keep it simple).
    } else {
      out[w] = b;
      w += 1;
    }
  }
  return out.subarray(0, w);
}

function parseAsciiInt(bytes: Uint8Array): number {
  let v = 0;
  let i = 0;
  let seen = false;
  while (i < bytes.length) {
    const b = bytes[i];
    if (b >= 0x30 && b <= 0x39) {
      v = v * 10 + (b - 0x30);
      seen = true;
      i += 1;
    } else break;
  }
  return seen ? v : -1;
}

function uintToAscii(n: number): Uint8Array {
  if (!Number.isFinite(n) || n <= 0) return asciiBytes("0");
  const digits: number[] = [];
  let v = Math.floor(n);
  while (v > 0) {
    digits.push(0x30 + (v % 10));
    v = Math.floor(v / 10);
  }
  const out = new Uint8Array(digits.length);
  for (let i = 0; i < digits.length; i++) out[i] = digits[digits.length - 1 - i];
  return out;
}

// Compile-time byte literals for the TOML keys/header we recognize.
const TABLE_HEADER = asciiBytes("[[endpoints]]");
const KEY_ID = asciiBytes("id");
const KEY_NAME = asciiBytes("name");
const KEY_BASE = asciiBytes("baseUrl");
const KEY_APIKEY = asciiBytes("apiKey");
const KEY_MODEL = asciiBytes("model");
const KEY_INTERVAL = asciiBytes("intervalSec");
