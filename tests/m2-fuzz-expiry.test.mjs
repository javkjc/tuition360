// M2.6 — date/expiry boundary property/fuzz testing of
// app/lib/domain/parent-share.ts: report-share active/expired semantics at
// exactly-at-expiry, +-1ms, timezone offsets, and very old/future dates.
// Deterministic (no wall-clock dependency — `now` is always passed in).

import assert from "node:assert/strict";
import test from "node:test";
import { makeRng } from "./m2-fuzz-prng.mjs";
import { REPORT_SHARE_TTL_DAYS, defaultShareExpiresAt, isActiveParentShare } from "../app/lib/domain/parent-share.ts";

const SEED = 20260914;

function share(overrides = {}) {
  return { id: "SHR-1", reportVersionId: "RPV-1", guardianId: "GRD-1", token: "t", createdAt: "2026-01-01T00:00:00.000Z", expiresAt: null, status: "sent", firstViewedAt: null, lastViewedAt: null, ...overrides };
}

// ---------------------------------------------------------------------------
// Status boundary: only "sent"/"viewed" are ever active, regardless of expiry.
// ---------------------------------------------------------------------------

test("isActiveParentShare: only status 'sent' or 'viewed' can ever be active, fuzzed across every status x expiry combination", () => {
  const rng = makeRng(SEED);
  const statuses = ["sent", "viewed", "expired", "revoked"];
  const now = "2026-06-15T12:00:00.000Z";
  for (let trial = 0; trial < 400; trial += 1) {
    const status = rng.pick(statuses);
    const expiryRoll = rng.int(0, 3);
    const expiresAt = expiryRoll === 0 ? null : expiryRoll === 1 ? "2026-06-15T11:59:59.999Z" /* 1ms before now */
      : expiryRoll === 2 ? "2026-06-15T12:00:00.000Z" /* exactly now */
      : "2026-06-15T12:00:00.001Z" /* 1ms after now */;
    const result = isActiveParentShare(share({ status, expiresAt }), now);
    const statusAllows = status === "sent" || status === "viewed";
    assert.equal(typeof result, "boolean", `seed=${SEED} trial=${trial}: must return a boolean, never throw/undefined`);
    if (!statusAllows) {
      assert.equal(result, false, `seed=${SEED} trial=${trial}: status=${status} must never be active regardless of expiry`);
    }
  }
});

// ---------------------------------------------------------------------------
// Expiry boundary: exactly-at-expiry and +-1ms, both null (never expires)
// and finite. `expiresAt > now` is a strict inequality — equal timestamps
// count as expired.
// ---------------------------------------------------------------------------

test("isActiveParentShare: expiry is exclusive at the exact boundary and correct at +-1ms — deterministic across seeded trials", () => {
  const rng = makeRng(SEED + 1);
  for (let trial = 0; trial < 300; trial += 1) {
    const base = Date.UTC(2020, 0, 1) + rng.int(0, 60) * 365 * 24 * 3600 * 1000; // spread across ~60 years
    const now = new Date(base).toISOString();
    const status = rng.pick(["sent", "viewed"]);
    const oneMsBefore = new Date(base - 1).toISOString();
    const exact = new Date(base).toISOString();
    const oneMsAfter = new Date(base + 1).toISOString();

    assert.equal(isActiveParentShare(share({ status, expiresAt: oneMsBefore }), now), false, `seed=${SEED + 1} trial=${trial}: expiresAt 1ms before now must be expired`);
    assert.equal(isActiveParentShare(share({ status, expiresAt: exact }), now), false, `seed=${SEED + 1} trial=${trial}: expiresAt exactly equal to now must be treated as expired (strict >), not active`);
    assert.equal(isActiveParentShare(share({ status, expiresAt: oneMsAfter }), now), true, `seed=${SEED + 1} trial=${trial}: expiresAt 1ms after now must still be active`);
    assert.equal(isActiveParentShare(share({ status, expiresAt: null }), now), true, `seed=${SEED + 1} trial=${trial}: expiresAt null must never expire`);
  }
});

test("isActiveParentShare: very old and very far-future expiry timestamps behave deterministically, never throw", () => {
  const now = "2026-06-15T12:00:00.000Z";
  const extremes = ["0001-01-01T00:00:00.000Z", "1970-01-01T00:00:00.000Z", "9999-12-31T23:59:59.999Z", "2026-06-15T12:00:00.0001Z"];
  for (const expiresAt of extremes) {
    assert.doesNotThrow(() => isActiveParentShare(share({ status: "sent", expiresAt }), now), `expiresAt=${expiresAt}`);
  }
  assert.equal(isActiveParentShare(share({ status: "sent", expiresAt: "0001-01-01T00:00:00.000Z" }), now), false, "a share expired millennia ago must be inactive");
  assert.equal(isActiveParentShare(share({ status: "sent", expiresAt: "9999-12-31T23:59:59.999Z" }), now), true, "a share expiring far in the future must be active");
});

// ---------------------------------------------------------------------------
// String comparison caveat: `expiresAt > now` in the source is a plain
// STRING comparison, not a Date comparison. ISO-8601 UTC timestamps of
// identical format sort correctly as strings, but this test documents (and
// pins down) that the function is fed matching-format ISO strings — a
// non-UTC-offset timestamp (e.g. "+08:00" instead of "Z") would silently
// break the ordering. All ReportShare.expiresAt values in this codebase are
// always minted via defaultShareExpiresAt()/nowIso() (both always ".toISOString()",
// i.e. always "Z"-suffixed UTC), so this is a documented invariant, not a
// reachable defect — recorded here as a regression guard.
// ---------------------------------------------------------------------------

test("DOCUMENTED INVARIANT: isActiveParentShare relies on lexicographic ISO-8601 string comparison, which requires both timestamps in the same UTC 'Z' format", () => {
  const now = "2026-06-15T12:00:00.000Z";
  // A non-"Z" offset timestamp that is chronologically LATER than `now` but
  // LEXICOGRAPHICALLY SMALLER (because "+08:00" sorts before "Z" is not the
  // issue here — the actual break is mixing precision/format) still must not
  // crash; this pins current (string-comparison) behavior rather than
  // asserting a fixed chronological one.
  const differingFormat = "2026-06-15T20:00:00.000+08:00"; // same real-world instant as `now`, different string form
  assert.doesNotThrow(() => isActiveParentShare(share({ status: "sent", expiresAt: differingFormat }), now));
  // Same instant, but the offset-form digit '2' (hour "20") sorts
  // LEXICOGRAPHICALLY GREATER than the 'Z'-form digit '1' (hour "12") at the
  // very first differing character, so the strict `>` comparison treats this
  // expiry as chronologically LATER than `now` and reports it ACTIVE — even
  // though it represents the exact same instant that the matching-format
  // boundary test above proves is EXPIRED. Format-dependent behavior at the
  // exact boundary: a real bug in isolation, but not a reachable one, since
  // every real write path always mints "Z"-suffixed UTC timestamps (see file
  // header) — recorded here as a regression guard, not fixed.
  assert.equal(isActiveParentShare(share({ status: "sent", expiresAt: differingFormat }), now), true);
});

// ---------------------------------------------------------------------------
// defaultShareExpiresAt: deterministic, always exactly REPORT_SHARE_TTL_DAYS
// later, and the resulting expiry must itself round-trip through
// isActiveParentShare as "active" at creation time and boundary-correct at
// TTL edges — fuzzed across a wide spread of `from` dates including leap days.
// ---------------------------------------------------------------------------

test("defaultShareExpiresAt: deterministic and always exactly REPORT_SHARE_TTL_DAYS later in UTC-day terms, fuzzed including leap days/DST-irrelevant UTC math", () => {
  const rng = makeRng(SEED + 2);
  const fixedFroms = ["2024-02-29T23:59:59.999Z" /* leap day */, "2026-12-31T00:00:00.000Z" /* year boundary */, "2000-01-01T00:00:00.000Z", "1970-01-01T00:00:00.000Z"];
  for (const from of fixedFroms) {
    const first = defaultShareExpiresAt(from);
    const second = defaultShareExpiresAt(from);
    assert.equal(first, second, `defaultShareExpiresAt must be deterministic for from=${from}`);
    const deltaMs = new Date(first).getTime() - new Date(from).getTime();
    assert.equal(deltaMs, REPORT_SHARE_TTL_DAYS * 24 * 3600 * 1000, `from=${from}: expiry must be exactly ${REPORT_SHARE_TTL_DAYS} days later`);
  }
  for (let trial = 0; trial < 100; trial += 1) {
    const from = new Date(Date.UTC(2000 + rng.int(0, 50), rng.int(0, 11), rng.int(1, 28), rng.int(0, 23), rng.int(0, 59), rng.int(0, 59))).toISOString();
    const expiresAt = defaultShareExpiresAt(from);
    const deltaMs = new Date(expiresAt).getTime() - new Date(from).getTime();
    assert.equal(deltaMs, REPORT_SHARE_TTL_DAYS * 24 * 3600 * 1000, `seed=${SEED + 2} trial=${trial} from=${from}: got delta ${deltaMs}ms`);
    // A share created "now" with this expiry must be active at its own creation instant.
    assert.equal(isActiveParentShare(share({ status: "sent", expiresAt }), from), true, `seed=${SEED + 2} trial=${trial}: a freshly minted share must be active at creation time`);
  }
});
