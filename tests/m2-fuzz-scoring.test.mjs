// M2.4 — property/fuzz testing of app/lib/domain/scoring.ts: boundary
// scores, weight combinations, empty rubrics, extreme-but-valid values.
// Properties: deterministic (same input -> same output every call), never
// NaN, always within [0, 100] where the code intends that bound (checked
// against source), and the "authoritative source" (buildCriterionResults ->
// computeOverallScore -> resolveTier) yields the same value every time it's
// re-derived from the same stored criterion results.

import assert from "node:assert/strict";
import test from "node:test";
import { makeRng, HOSTILE_NUMBERS } from "./m2-fuzz-prng.mjs";
import {
  OVERALL_SCORE_MAX,
  buildCriterionResults,
  computeOverallScore,
  formatDelta,
  isValidRubricThresholds,
  parseScore,
  resolveTier,
} from "../app/lib/domain/scoring.ts";
import { DEFAULT_TIER_THRESHOLDS } from "../app/lib/domain/config.ts";

const SEED = 20260914;

const CRITERIA = [
  { id: "c1", label: "A", weight: 0.25, guidance: "" },
  { id: "c2", label: "B", weight: 0.25, guidance: "" },
  { id: "c3", label: "C", weight: 0.25, guidance: "" },
  { id: "c4", label: "D", weight: 0.25, guidance: "" },
];
const ASSESSMENT_VERSION = { criteria: CRITERIA, maxCriterionScore: 100 };
const RUBRIC_VERSION = { thresholds: DEFAULT_TIER_THRESHOLDS };

// ---------------------------------------------------------------------------
// parseScore: never NaN, always clamped to [0, max], deterministic, and
// bounded-failure on hostile input (returns null, never throws).
// ---------------------------------------------------------------------------

test("parseScore: never throws, never returns NaN, always clamps into [0, max] or null — fuzzed", () => {
  const rng = makeRng(SEED);
  const rawSamples = ["", " ", "0", "100", "-1", "101", "50.5", "50.4", "NaN", "Infinity", "-Infinity",
    "1e3", "0x10", "  42  ", "42abc", "abc42", "🧒", "+5", "-0", "5,000", "5_000"];
  for (const raw of rawSamples) {
    for (const max of [1, 4, 100, 1000]) {
      let result;
      assert.doesNotThrow(() => { result = parseScore(raw, max); }, `raw=${JSON.stringify(raw)} max=${max}`);
      if (result !== null) {
        assert.ok(Number.isFinite(result), `raw=${JSON.stringify(raw)} max=${max}: result must be finite, got ${result}`);
        assert.ok(result >= 0 && result <= max, `raw=${JSON.stringify(raw)} max=${max}: result ${result} out of [0, ${max}]`);
        assert.equal(result, Math.round(result), `raw=${JSON.stringify(raw)} max=${max}: result must be an integer`);
      }
    }
  }
  for (let trial = 0; trial < 300; trial += 1) {
    const max = rng.pick([1, 4, 10, 100, 1000, NaN, -5, 0]);
    const raw = String(rng.pick(HOSTILE_NUMBERS));
    let result;
    assert.doesNotThrow(() => { result = parseScore(raw, max); }, `seed=${SEED} trial=${trial} raw=${raw} max=${max}`);
    if (result !== null) assert.ok(Number.isFinite(result) && result >= 0);
  }
  // determinism
  for (let trial = 0; trial < 50; trial += 1) {
    const raw = String(rng.int(-50, 150));
    const max = 100;
    assert.equal(parseScore(raw, max), parseScore(raw, max), `determinism failed for raw=${raw}`);
  }
});

test("parseScore: hostile non-string `raw` values always return null, never throw (spec: bounded failure)", () => {
  const hostileRaw = [null, undefined, 42, NaN, Infinity, [], {}, true, false, ["50"]];
  for (const raw of hostileRaw) {
    let result;
    assert.doesNotThrow(() => { result = parseScore(raw, 100); }, `raw=${JSON.stringify(raw)}`);
    assert.equal(result, null, `raw=${JSON.stringify(raw)} must be rejected as null, not coerced`);
  }
});

// ---------------------------------------------------------------------------
// computeOverallScore: deterministic, never NaN, and — given weights summing
// to 1 and scores within [0, max] — the result is within [0, 100].
// ---------------------------------------------------------------------------

test("computeOverallScore: deterministic and bounded for valid weight/score combinations — fuzzed", () => {
  const rng = makeRng(SEED + 1);
  for (let trial = 0; trial < 500; trial += 1) {
    const scores = CRITERIA.map(() => rng.int(0, 100));
    const results = CRITERIA.map((c, i) => ({ criterionId: c.id, label: c.label, weight: c.weight, score: scores[i] }));
    const first = computeOverallScore(ASSESSMENT_VERSION, results);
    const second = computeOverallScore(ASSESSMENT_VERSION, results);
    assert.equal(first, second, `seed=${SEED + 1} trial=${trial}: computeOverallScore must be deterministic for identical input`);
    assert.ok(Number.isFinite(first), `seed=${SEED + 1} trial=${trial}: got NaN/Infinity for scores=${JSON.stringify(scores)}`);
    assert.ok(first >= 0 && first <= OVERALL_SCORE_MAX, `seed=${SEED + 1} trial=${trial}: overall ${first} outside [0, ${OVERALL_SCORE_MAX}] for scores=${JSON.stringify(scores)}`);
  }
});

test("computeOverallScore: missing/duplicate/extra criterion results never crash and never fabricate score", () => {
  // Missing result for one criterion — that criterion's contribution is treated as 0 (documented "if (result) total += ...").
  const partial = [{ criterionId: "c1", label: "A", weight: 0.25, score: 100 }];
  assert.doesNotThrow(() => computeOverallScore(ASSESSMENT_VERSION, partial));
  assert.equal(computeOverallScore(ASSESSMENT_VERSION, partial), 25);
  // Empty results.
  assert.equal(computeOverallScore(ASSESSMENT_VERSION, []), 0);
  // Duplicate criterionId results: `.find` takes the FIRST match — document this rather than assume "last wins".
  const duplicated = [
    { criterionId: "c1", label: "A", weight: 0.25, score: 10 },
    { criterionId: "c1", label: "A", weight: 0.25, score: 90 },
  ];
  assert.equal(computeOverallScore(ASSESSMENT_VERSION, duplicated), Math.round(10 * 0.25), "computeOverallScore must use the FIRST matching criterion result, not the last");
  // Unrelated extra results (criterionId not in this version) are ignored, never thrown.
  const extra = [{ criterionId: "not-a-real-criterion", label: "X", weight: 1, score: 100 }];
  assert.doesNotThrow(() => computeOverallScore(ASSESSMENT_VERSION, extra));
  assert.equal(computeOverallScore(ASSESSMENT_VERSION, extra), 0);
});

// ---------------------------------------------------------------------------
// resolveTier: deterministic, bounded-failure on invalid thresholds/score,
// and the "same authoritative source yields the same value" property —
// re-deriving from the same stored overallScore + rubric must always agree.
// ---------------------------------------------------------------------------

test("resolveTier: deterministic and never throws across boundary and hostile overallScore values — fuzzed", () => {
  const rng = makeRng(SEED + 2);
  const boundaries = DEFAULT_TIER_THRESHOLDS.map((t) => t.minOverallScore);
  const probes = [...boundaries.flatMap((b) => [b - 1, b, b + 1]), 0, -1, 100, 101, NaN, Infinity, -Infinity];
  for (const score of probes) {
    let first, second;
    assert.doesNotThrow(() => { first = resolveTier(score, RUBRIC_VERSION); }, `score=${score}`);
    assert.doesNotThrow(() => { second = resolveTier(score, RUBRIC_VERSION); }, `score=${score}`);
    assert.equal(first, second, `resolveTier not deterministic for score=${score}`);
  }
  for (let trial = 0; trial < 200; trial += 1) {
    const score = rng.int(-10, 110);
    const tier = resolveTier(score, RUBRIC_VERSION);
    if (score < 0 || score > 100) {
      assert.equal(tier, null, `seed=${SEED + 2} trial=${trial}: out-of-range score=${score} must resolve to null, not a tier`);
    } else {
      assert.ok(tier === null || ["tier_a", "tier_b", "tier_c"].includes(tier), `seed=${SEED + 2} trial=${trial}: unexpected tier ${tier}`);
    }
  }
});

test("resolveTier: rejects malformed rubric thresholds (duplicate tiers, duplicate minima, missing tier, out-of-range) — fuzzed", () => {
  const rng = makeRng(SEED + 3);
  const validSet = DEFAULT_TIER_THRESHOLDS;
  for (let trial = 0; trial < 200; trial += 1) {
    const mutationKind = rng.int(0, 4);
    let thresholds = validSet.map((t) => ({ ...t }));
    if (mutationKind === 0) thresholds = thresholds.slice(0, -1); // missing a tier
    else if (mutationKind === 1) thresholds[0] = { ...thresholds[0], minOverallScore: thresholds[1].minOverallScore }; // duplicate minimum
    else if (mutationKind === 2) thresholds[0] = { ...thresholds[0], tier: thresholds[1].tier }; // duplicate tier
    else if (mutationKind === 3) thresholds[0] = { ...thresholds[0], minOverallScore: rng.bool() ? -1 : 101 }; // out of range
    else thresholds[0] = { ...thresholds[0], minOverallScore: NaN };
    let valid;
    assert.doesNotThrow(() => { valid = isValidRubricThresholds(thresholds); }, `seed=${SEED + 3} trial=${trial} mutationKind=${mutationKind}`);
    assert.equal(valid, false, `seed=${SEED + 3} trial=${trial} mutationKind=${mutationKind}: mutated thresholds must be rejected — thresholds=${JSON.stringify(thresholds)}`);
    assert.equal(resolveTier(80, { thresholds }), null, `seed=${SEED + 3} trial=${trial}: resolveTier must return null for invalid thresholds rather than guessing a tier`);
  }
});

// ---------------------------------------------------------------------------
// buildCriterionResults: authoritative pipeline — never produces NaN in
// storage; deterministic; consistent whether re-derived once or twice from
// the same raw input (the "same authoritative source" property, since this
// IS the one function every caller must route through — see the file's own
// header comment).
// ---------------------------------------------------------------------------

test("buildCriterionResults -> computeOverallScore -> resolveTier: deterministic end-to-end and never yields NaN, for fuzzed valid raw scores", () => {
  const rng = makeRng(SEED + 4);
  for (let trial = 0; trial < 300; trial += 1) {
    const rawScores = CRITERIA.map(() => String(rng.int(0, 100)));
    const resultsA = buildCriterionResults(ASSESSMENT_VERSION, rawScores);
    const resultsB = buildCriterionResults(ASSESSMENT_VERSION, rawScores);
    assert.deepEqual(resultsA, resultsB, `seed=${SEED + 4} trial=${trial}: buildCriterionResults must be deterministic`);
    const overallA = computeOverallScore(ASSESSMENT_VERSION, resultsA);
    const overallB = computeOverallScore(ASSESSMENT_VERSION, resultsB);
    assert.equal(overallA, overallB, `seed=${SEED + 4} trial=${trial}: same authoritative source must yield the same overall score every time it's read`);
    assert.ok(Number.isFinite(overallA) && overallA >= 0 && overallA <= 100, `seed=${SEED + 4} trial=${trial}: overall ${overallA} out of bounds`);
    const tierA = resolveTier(overallA, RUBRIC_VERSION);
    const tierB = resolveTier(overallB, RUBRIC_VERSION);
    assert.equal(tierA, tierB, `seed=${SEED + 4} trial=${trial}: same overall score must always resolve to the same tier`);
  }
});

test("buildCriterionResults: rejects hostile raw scores (wrong count, non-numeric, out of range) with a thrown Error, never silently accepting a bad score", () => {
  assert.throws(() => buildCriterionResults(ASSESSMENT_VERSION, ["50", "50", "50"]), /Expected 4 scores/);
  assert.throws(() => buildCriterionResults(ASSESSMENT_VERSION, ["50", "50", "50", "not-a-number"]), /Invalid score/);
  assert.throws(() => buildCriterionResults(ASSESSMENT_VERSION, ["50", "50", "50", ""]), /Invalid score/);
  assert.throws(() => buildCriterionResults({ criteria: [], maxCriterionScore: 100 }, []), /Invalid assessment definition/);
  assert.throws(() => buildCriterionResults({ criteria: CRITERIA, maxCriterionScore: 0 }, ["1", "1", "1", "1"]), /Invalid assessment definition/);
  // Weights that don't sum to 1 must be rejected outright — never silently normalized.
  const badWeights = CRITERIA.map((c, i) => ({ ...c, weight: i === 0 ? 0.5 : c.weight }));
  assert.throws(() => buildCriterionResults({ criteria: badWeights, maxCriterionScore: 100 }, ["1", "1", "1", "1"]), /Invalid assessment definition/);
});

// ---------------------------------------------------------------------------
// formatDelta — small pure formatter, boundary at 0.
// ---------------------------------------------------------------------------

test("formatDelta: sign boundary at exactly 0, and never throws for hostile numeric values", () => {
  assert.equal(formatDelta(0), "0");
  assert.equal(formatDelta(1), "+1");
  assert.equal(formatDelta(-1), "-1");
  assert.equal(formatDelta(-0), "0", "negative zero must format the same as zero, not '-0'");
  for (const value of [NaN, Infinity, -Infinity]) {
    assert.doesNotThrow(() => formatDelta(value), `value=${value}`);
  }
});
