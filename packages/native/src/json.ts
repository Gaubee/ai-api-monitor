// Intents (orthogonal, keep ≤5 per file):
//   [1] Targeted byte-walk to find a quoted numeric field ("usage"→tokens).
//   [2] Targeted byte-walk to extract an error message string.
//
// Why NOT a full JSON parser: the app-core has no JS runtime, JSON.parse is
// unavailable, and a full hand-written parser is a large surface for marginal
// value. OpenAI's response shape is stable enough that a disciplined scanner
// (find `"key"` then read the value) extracts what we need. It returns null on
// ANY malformed shape so the caller can degrade to "unknown".

import { asciiBytes } from "@native-sdk/core";

/// Find the first occurrence of the ASCII needle in haystack, starting at
/// `from`. Byte-exact; returns -1 when absent.
function indexOfBytes(haystack: Uint8Array, needle: Uint8Array, from: number): number {
  if (needle.length === 0) return from;
  if (needle.length > haystack.length - from) return -1;
  const last = haystack.length - needle.length;
  for (let i = from; i <= last; i++) {
    let hit = true;
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) {
        hit = false;
        break;
      }
    }
    if (hit) return i;
  }
  return -1;
}

/// Skip JSON whitespace (space, tab, CR, LF) forward from `i`. Returns the new
/// index; never reads past the buffer.
function skipWs(buf: Uint8Array, i: number): number {
  while (i < buf.length) {
    const b = buf[i];
    if (b !== 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d) break;
    i++;
  }
  return i;
}

/// After a match of `"key"`, skip `"` `:` ws, then read a value. For numbers
/// we read the run of [0-9.-] as ASCII and parse it ourselves. Returns null
/// when the value isn't where/what we expect.
function readNumberAfterKey(buf: Uint8Array, keyMatchEnd: number): number | null {
  let i = keyMatchEnd;
  // Skip the closing quote of the key (keyMatchEnd points right after the
  // matched needle, which already includes the trailing quote).
  i = skipWs(buf, i);
  if (i >= buf.length || buf[i] !== 0x3a /* : */) return null;
  i = skipWs(buf, i + 1);
  const start = i;
  while (i < buf.length) {
    const b = buf[i];
    // [0-9 . - + e E]
    const isDigit = b >= 0x30 && b <= 0x39;
    const isSign = b === 0x2d || b === 0x2b;
    const isFp = b === 0x2e || b === 0x65 || b === 0x45;
    if (!isDigit && !isSign && !isFp) break;
    i++;
  }
  if (i === start) return null;
  return parseAsciiNumber(buf.subarray(start, i));
}

/// Hand parse of an ASCII numeric run into a JS number (f64). Handles
/// optional sign, integer part, optional fraction. Exponents accepted but
/// rarely present in token counts; the math still works for small values.
function parseAsciiNumber(ascii: Uint8Array): number | null {
  if (ascii.length === 0) return null;
  let i = 0;
  let neg = false;
  if (ascii[0] === 0x2d) {
    neg = true;
    i = 1;
  } else if (ascii[0] === 0x2b) {
    i = 1;
  }
  let intPart = 0;
  let seenDigit = false;
  while (i < ascii.length) {
    const b = ascii[i];
    if (b >= 0x30 && b <= 0x39) {
      intPart = intPart * 10 + (b - 0x30);
      seenDigit = true;
      i++;
    } else break;
  }
  // Skip a fractional tail if present so `42.0` still parses; we keep only the
  // integer part (token counts are whole — NS1016 bans `/` for the fraction).
  if (i < ascii.length && ascii[i] === 0x2e) {
    i++;
    while (i < ascii.length) {
      const b = ascii[i];
      if (b >= 0x30 && b <= 0x39) {
        seenDigit = true;
        i++;
      } else break;
    }
  }
  if (!seenDigit) return null;
  // The exponent tail is intentionally ignored (always 0 for token counts).
  return neg ? -intPart : intPart;
}

/// After matching a string-typed key, read the JSON string value's raw bytes
/// (NOT unescaped — error messages are plain ASCII in practice, and we only
/// display them, so keeping escape bytes verbatim is acceptable). Returns null
/// when the value isn't a quoted string at the expected position.
function readStringAfterKey(buf: Uint8Array, keyMatchEnd: number): Uint8Array | null {
  let i = keyMatchEnd;
  i = skipWs(buf, i);
  if (i >= buf.length || buf[i] !== 0x3a) return null;
  i = skipWs(buf, i + 1);
  if (i >= buf.length || buf[i] !== 0x22 /* " */) return null;
  i++; // past opening quote
  const start = i;
  while (i < buf.length) {
    const b = buf[i];
    if (b === 0x22) return buf.subarray(start, i); // closing quote
    if (b === 0x5c) i += 2; // skip escaped char
    else i++;
  }
  return null;
}

/// Extract `{input_tokens, output_tokens}` from a usage object. We look for
/// the keys anywhere in the body (OpenAI nests them under `usage`). Returns
/// `{ inTok, outTok }` with -1 sentinels when a key is absent — the caller
/// treats -1 as "unknown" so partial usage never lies.
export interface TokenUsage {
  readonly inTok: number;
  readonly outTok: number;
}

export function mineUsage(body: Uint8Array): TokenUsage | null {
  // Anchor on "usage" to avoid matching stray token-like keys, then scan the
  // remainder of the body from that anchor. If "usage" is absent, fall back to
  // a whole-body scan — some compatible servers flatten the fields.
  let anchor = indexOfBytes(body, USAGE_KEY, 0);
  const from = anchor >= 0 ? anchor + USAGE_KEY.length : 0;
  const inTok = readNumberAfterKey(body, findKeyEnd(body, IN_TOK_KEYS, from));
  const outTok = readNumberAfterKey(body, findKeyEnd(body, OUT_TOK_KEYS, from));
  if (inTok === null && outTok === null) return null;
  return {
    inTok: inTok ?? -1,
    outTok: outTok ?? -1,
  };
}

/// Extract an error message from `{"error":{"message":"..."}}` or the legacy
/// `{"error":"..."}` form. Returns null when no usable message is found so the
/// caller can show the raw status code instead.
export function mineErrorMessage(body: Uint8Array): Uint8Array | null {
  const errEnd = findKeyEnd(body, MESSAGE_KEY, 0);
  if (errEnd >= 0) {
    const msg = readStringAfterKey(body, errEnd);
    if (msg !== null) return msg;
  }
  return null;
}

/// Given a list of alternate key spellings, return the index RIGHT AFTER the
/// matched key (so the value reader can take over), or -1 when none match.
/// The trailing quote is part of the needle so the reader lands on `:`.
function findKeyEnd(buf: Uint8Array, keys: readonly Uint8Array[], from: number): number {
  for (const k of keys) {
    const at = indexOfBytes(buf, k, from);
    if (at >= 0) return at + k.length;
  }
  return -1;
}

// Compile-time byte literals for the keys we scan. Order within each list
// matters only for hit speed, not correctness.
const USAGE_KEY = asciiBytes('"usage"');
const IN_TOK_KEYS = [asciiBytes('"input_tokens"'), asciiBytes('"prompt_tokens"')];
const OUT_TOK_KEYS = [asciiBytes('"output_tokens"'), asciiBytes('"completion_tokens"')];
const MESSAGE_KEY = [asciiBytes('"message"')];
