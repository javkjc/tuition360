// M2: tiny deterministic seeded PRNG + generator helpers shared by the M2
// property/fuzz test files (tests/m2-fuzz-*.test.mjs).
//
// Deliberately NOT a fuzzing platform/library: this is ~20 lines of
// mulberry32 (public-domain algorithm, widely used for exactly this —
// small, fast, decent statistical quality, and most importantly *fully
// deterministic and portable across Node versions/platforms* given a fixed
// 32-bit seed) plus a handful of small generator functions built on top.
// Every property test below logs its seed in the failure message so any
// failure is exactly reproducible by re-running with that seed.

/** mulberry32: 32-bit seeded PRNG, returns a function producing floats in [0, 1). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeRng(seed) {
  const next = mulberry32(seed);
  return {
    float: () => next(),
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    bool: () => next() < 0.5,
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    shuffle(arr) {
      const copy = [...arr];
      for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = Math.floor(next() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy;
    },
  };
}

const ASCII_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .,-'";
// A grab-bag of hostile-but-valid-JS-string code points: combining marks,
// emoji (including multi-codeunit ZWJ sequences), RTL/BOM/zero-width
// characters, and lone (unpaired) surrogates — all legal JS string content.
const UNICODE_POOL = [
  "é", "́", "🧒", "👨‍👩‍👧‍👦", "😀", "𝕊", "​", "﻿", "‮",
  "ç", "ñ", "字", "🏳️‍🌈", "\uD800", "\uDC00", "\u200B", "\t", "\n",
];

export function randomAsciiString(rng, length) {
  let out = "";
  for (let i = 0; i < length; i += 1) out += ASCII_CHARS[rng.int(0, ASCII_CHARS.length - 1)];
  return out;
}

export function randomUnicodeString(rng, length) {
  let out = "";
  while (out.length < length) out += rng.pick(UNICODE_POOL);
  return out.slice(0, length + 4); // don't hard-truncate mid-surrogate for the common case; length is approximate on purpose
}

/** A curated set of "hostile" non-string values used to probe runtime type boundaries. */
export const HOSTILE_NON_STRINGS = [
  null, undefined, 0, -1, NaN, Infinity, -Infinity, [], [1, 2], {}, { a: 1 }, true, false, () => {}, Symbol("x"),
];

export const HOSTILE_NUMBERS = [
  NaN, Infinity, -Infinity, -1, -0.5, 0, -0, 1.5, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1,
  Number.MIN_SAFE_INTEGER, null, undefined, "5", [], {},
];
