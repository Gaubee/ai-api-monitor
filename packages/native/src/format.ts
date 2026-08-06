// Intents (orthogonal, keep ≤5 per file):
//   [1] Byte-level number formatting for markup display (latency ms, counts).
//   [2] Byte-buffer concatenation + number-to-bytes primitives (used by core
//       for byte composition where JS string `+` is banned — NS1018).
//
// Why hand-rolled: the app-core compiles to native with NO JS runtime, so
// Number.toString / JSON are unavailable. Markup bindings interpolate numbers
// via `{n}` for display, but we need grouped forms the built-in expression
// library doesn't cover.
//
// Why `idiv` instead of `Math.floor(a / b)`: NS1016 — the `/` operator yields a
// fractional value, and `Math.floor` does not fully "purify" it for the
// checker when the result flows into an array index or length. An integer
// division built from subtraction keeps the whole pipeline integer-typed.

import { asciiBytes } from "@native-sdk/core";

/// Integer division `⌊a / b⌋` for non-negative a and positive b. Stays
/// integer-typed end to end (no `/` operator), so the result can index arrays.
export function idiv(a: number, b: number): number {
  if (b <= 0 || a <= 0) return 0;
  let q = 0;
  let r = a;
  while (r >= b) {
    r -= b;
    q += 1;
  }
  return q;
}

/// Concatenate byte buffers into one (the byte-stitching primitive). Used to
/// build dynamic byte strings without any JS string runtime (NS1018 bans `+`
/// on strings, so composition is byte-level).
export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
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

/// Unsigned decimal of a non-negative integer into bytes.
export function uintDecimalBytes(n: number): Uint8Array {
  if (!Number.isFinite(n) || n <= 0) return asciiBytes("0"); // "0"
  const digits: number[] = [];
  let v = Math.floor(n);
  while (v > 0) {
    digits.push(0x30 + (v % 10));
    v = idiv(v, 10);
  }
  const out = new Uint8Array(digits.length);
  for (let i = 0; i < digits.length; i++) out[i] = digits[digits.length - 1 - i];
  return out;
}

/// Group every three digits with a thin separator (ASCII space, byte-safe).
/// Used for token counts so large numbers stay scannable in a status wall.
export function groupedDecimalBytes(n: number): Uint8Array {
  const raw = uintDecimalBytes(n);
  const groups = idiv(raw.length + 2, 3); // == ceil(len/3), integer-only
  if (groups <= 1) return raw;
  const leading = raw.length - (groups - 1) * 3; // 1..3
  const outLen = raw.length + (groups - 1);
  const out = new Uint8Array(outLen);
  let w = 0;
  out.set(raw.subarray(0, leading), w);
  w += leading;
  for (let g = 1; g < groups; g++) {
    out[w] = 0x20; // space
    w += 1;
    out.set(raw.subarray(leading + (g - 1) * 3, leading + g * 3), w);
    w += 3;
  }
  return out;
}

/// Join a literal prefix (compile-time bytes) and a number, returning bytes.
/// The common `"probe:" + id` shape, expressed without runtime strings.
export function prefixNumber(prefix: Uint8Array, n: number): Uint8Array {
  return concatBytes([prefix, uintDecimalBytes(n)]);
}

/// Clamp a number to `[lo, hi]`. Defensive against out-of-range interval
/// inputs from a hand-edited config file.
export function clamp(n: number, lo: number, hi: number): number {
  if (!Number.isFinite(n)) return lo;
  return n < lo ? lo : n > hi ? hi : n;
}

/// Whole-millisecond rounded minimum of two latency samples.
export function minMs(a: number, b: number): number {
  if (a < 0) return b;
  if (b < 0) return a;
  return a < b ? a : b;
}

/// Parse an ASCII byte run as a non-negative integer, truncating to whole
/// (NS1016-pure: no `/`). Returns -1 when no digit is seen. The trunc keeps
/// the result integer-typed even though the parameter is nominally `number`.
export function parseAsciiIntTrunc(bytes: Uint8Array): number {
  let v = 0;
  let seen = false;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b >= 0x30 && b <= 0x39) {
      v = v * 10 + (b - 0x30);
      seen = true;
    } else break;
  }
  return seen ? Math.trunc(v) : -1;
}
