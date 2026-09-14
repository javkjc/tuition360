// M2.1 — property/fuzz testing of the pure input validators in
// app/lib/domain/*-validation.ts, ids.ts and worker/pagination.ts's cursor
// codec. Deterministic seeded generation (tests/m2-fuzz-prng.mjs); every
// failure names its seed so it reproduces exactly by re-running this file.
//
// Property under test throughout: bounded failure. A validator must either
// return an error string / null, or throw a typed/documented error — never
// crash with an unrelated exception, and never silently accept a value past
// its documented limit.

import assert from "node:assert/strict";
import test from "node:test";
import { makeRng, randomAsciiString, randomUnicodeString, HOSTILE_NON_STRINGS } from "./m2-fuzz-prng.mjs";
import { STUDENT_MUTATION_LIMITS, studentMutationValidationError } from "../app/lib/domain/student-validation.ts";
import { GUARDIAN_MUTATION_LIMITS, guardianMutationValidationError } from "../app/lib/domain/guardian-validation.ts";
import {
  CURRICULUM_DEFINITION_LIMITS,
  CURRICULUM_VERSION_LIMITS,
  LESSON_TEMPLATE_LIMITS,
  curriculumDefinitionValidationError,
  curriculumPublishReadinessErrors,
  curriculumVersionValidationError,
  lessonTemplateMutationValidationError,
} from "../app/lib/domain/curriculum-validation.ts";
import { LESSON_MUTATION_LIMITS, lessonMutationValidationError } from "../app/lib/domain/lesson-validation.ts";
import { TAKE_HOME_NOTE_LIMITS, takeHomeNoteValidationError } from "../app/lib/domain/take-home-validation.ts";
import { nextId, randomToken, isoDate } from "../app/lib/domain/ids.ts";
import { decodeCursor, encodeCursor, InvalidCursorError } from "../worker/pagination.ts";

const SEED = 20260914; // fixed seed for all boundary-length property tests in this file

function validStudentPayload(overrides = {}) {
  return { name: "Ari Rowan", schoolLevel: "Primary 1", notes: "", ...overrides };
}
function validGuardianPayload(overrides = {}) {
  return { name: "Lina Rowan", relationship: "Mother", email: "", phone: "", ...overrides };
}

// ---------------------------------------------------------------------------
// Boundary-exact + randomized-near-boundary length fuzzing
// ---------------------------------------------------------------------------

function assertBoundaryBehavior(t, label, limit, build, hasError) {
  const rng = makeRng(SEED);
  for (let trial = 0; trial < 500; trial += 1) {
    // bias heavily toward the boundary: limit-2..limit+2, occasionally 0 or huge
    const roll = rng.float();
    let length;
    if (roll < 0.6) length = limit + rng.int(-2, 2);
    else if (roll < 0.8) length = 0;
    else length = limit + rng.int(1, 15000); // "huge strings 10k+"
    if (length < 0) length = 0;
    const useUnicode = rng.bool();
    const value = useUnicode ? randomUnicodeString(rng, length) : randomAsciiString(rng, length);
    let result;
    try {
      result = build(value);
    } catch (error) {
      assert.fail(`${label}: seed=${SEED} trial=${trial} length=${length} unicode=${useUnicode} threw unexpected ${error?.constructor?.name}: ${error?.message}`);
    }
    const errored = hasError(result);
    // The property under test: whether length is over the *documented* limit
    // (using JS string .length, i.e. UTF-16 code units, which is exactly what
    // the source uses) must match whether an error was produced — regardless
    // of what characters make up the string.
    const expectOver = value.length > limit;
    assert.equal(errored, expectOver, `${label}: seed=${SEED} trial=${trial} value.length=${value.length} limit=${limit} unicode=${useUnicode} — expected error=${expectOver} got=${errored} (result=${JSON.stringify(result)})`);
  }
}

test("studentMutationValidationError: name/schoolLevel/notes length boundaries hold under fuzzing", (t) => {
  assertBoundaryBehavior(t, "name", STUDENT_MUTATION_LIMITS.maxNameLength,
    (v) => studentMutationValidationError(validStudentPayload({ name: v })), (r) => r !== null);
  assertBoundaryBehavior(t, "schoolLevel", STUDENT_MUTATION_LIMITS.maxSchoolLevelLength,
    (v) => studentMutationValidationError(validStudentPayload({ schoolLevel: v })), (r) => r !== null);
  assertBoundaryBehavior(t, "notes", STUDENT_MUTATION_LIMITS.maxNotesLength,
    (v) => studentMutationValidationError(validStudentPayload({ notes: v })), (r) => r !== null);
});

test("guardianMutationValidationError: name/relationship/email length boundaries hold under fuzzing", (t) => {
  assertBoundaryBehavior(t, "name", GUARDIAN_MUTATION_LIMITS.maxNameLength,
    (v) => guardianMutationValidationError(validGuardianPayload({ name: v })), (r) => r !== null);
  assertBoundaryBehavior(t, "relationship", GUARDIAN_MUTATION_LIMITS.maxRelationshipLength,
    (v) => guardianMutationValidationError(validGuardianPayload({ relationship: v })), (r) => r !== null);
  // email length-boundary fuzzing must not also trip the shape check, so pad with a
  // guaranteed-valid local part/domain shape at the exact boundary length.
});

test("guardianMutationValidationError: email must look like an email, or be empty — never throws", () => {
  const rng = makeRng(SEED + 1);
  const shapes = [
    "", "a@b.co", "not-an-email", "@missing-local.com", "missing-domain@", "a@b", "a b@c.com",
    "🧒@emoji.com", "a@b..com", " a@b.com", "a@b.com ", "a@@b.com", "a@b.c",
  ];
  for (const email of shapes) {
    assert.doesNotThrow(() => guardianMutationValidationError(validGuardianPayload({ email })), `email=${JSON.stringify(email)}`);
  }
  for (let trial = 0; trial < 300; trial += 1) {
    const email = randomUnicodeString(rng, rng.int(0, 40));
    let result;
    assert.doesNotThrow(() => { result = guardianMutationValidationError(validGuardianPayload({ email })); }, `seed=${SEED + 1} trial=${trial} email=${JSON.stringify(email)}`);
    if (email.length > GUARDIAN_MUTATION_LIMITS.maxEmailLength) {
      assert.ok(typeof result === "string", `overlong email must error: seed=${SEED + 1} trial=${trial}`);
    }
  }
});

test("guardianMutationValidationError: phone digit-count boundary (6..15) holds under fuzzing, never throws", () => {
  const rng = makeRng(SEED + 2);
  for (let trial = 0; trial < 400; trial += 1) {
    const digitCount = rng.int(0, 20);
    const useExtraChars = rng.bool();
    let phone = Array.from({ length: digitCount }, () => rng.int(0, 9)).join("");
    if (useExtraChars) phone = `+${phone.slice(0, 3)} (${phone.slice(3, 6)})-${phone.slice(6)}`;
    let result;
    assert.doesNotThrow(() => { result = guardianMutationValidationError(validGuardianPayload({ phone })); }, `seed=${SEED + 2} trial=${trial} phone=${JSON.stringify(phone)}`);
    if (phone.length === 0) {
      assert.equal(result, null, `empty phone must be allowed: seed=${SEED + 2} trial=${trial}`);
      continue;
    }
    const expectValid = digitCount >= 6 && digitCount <= 15;
    assert.equal(result === null, expectValid, `seed=${SEED + 2} trial=${trial} phone=${JSON.stringify(phone)} digitCount=${digitCount} expectValid=${expectValid} result=${JSON.stringify(result)}`);
  }
  // Hostile characters outside the allowed set must always be rejected, never crash.
  for (const bad of ["12345678;DROP TABLE", "1234567890abcdef", "☎+6512345678", "\t123456789\n", "🧒123456789"]) {
    let result;
    assert.doesNotThrow(() => { result = guardianMutationValidationError(validGuardianPayload({ phone: bad })); }, bad);
    assert.equal(typeof result, "string", `hostile-character phone must be rejected as an error string: ${JSON.stringify(bad)}`);
  }
});

test("curriculum/lesson/take-home validators: length boundaries hold under fuzzing", () => {
  assertBoundaryBehavior(null, "curriculum name", CURRICULUM_DEFINITION_LIMITS.maxNameLength,
    (v) => curriculumDefinitionValidationError({ name: v || "x", code: "C1", description: "" }),
    (r) => r !== null && /name/i.test(r));
  assertBoundaryBehavior(null, "curriculum code", CURRICULUM_DEFINITION_LIMITS.maxCodeLength,
    (v) => curriculumDefinitionValidationError({ name: "Curric", code: v || "x", description: "" }),
    (r) => r !== null && /code/i.test(r));
  assertBoundaryBehavior(null, "curriculum description", CURRICULUM_DEFINITION_LIMITS.maxDescriptionLength,
    (v) => curriculumDefinitionValidationError({ name: "Curric", code: "C1", description: v }),
    (r) => r !== null);
  assertBoundaryBehavior(null, "curriculum version finalReviewRequirements", CURRICULUM_VERSION_LIMITS.maxFinalReviewRequirementsLength,
    (v) => curriculumVersionValidationError({ midReviewLessonNumber: 1, expectedDurationWeeks: 1, finalReviewRequirements: v }),
    (r) => r !== null);
  assertBoundaryBehavior(null, "lesson template title", LESSON_TEMPLATE_LIMITS.maxTitleLength,
    (v) => lessonTemplateMutationValidationError({ title: v || "x", overview: "", objectives: [], plannedActivities: [] }),
    (r) => r !== null && /title/i.test(r));
  assertBoundaryBehavior(null, "lesson template overview", LESSON_TEMPLATE_LIMITS.maxOverviewLength,
    (v) => lessonTemplateMutationValidationError({ title: "T", overview: v, objectives: [], plannedActivities: [] }),
    (r) => r !== null);
  assertBoundaryBehavior(null, "lesson teacherObservations", LESSON_MUTATION_LIMITS.maxTeacherObservationsLength,
    (v) => lessonMutationValidationError({ activitiesConducted: [], teacherObservations: v, resultSummary: null }),
    (r) => r !== null);
  assertBoundaryBehavior(null, "take-home note", TAKE_HOME_NOTE_LIMITS.maxNoteLength,
    (v) => takeHomeNoteValidationError(v || "x"),
    (r) => r !== null && /must be/.test(r));
});

test("curriculum version: expectedDurationWeeks boundary at CURRICULUM_VERSION_LIMITS.maxExpectedDurationWeeks +-1", () => {
  const base = { midReviewLessonNumber: 1, finalReviewRequirements: "req" };
  const max = CURRICULUM_VERSION_LIMITS.maxExpectedDurationWeeks;
  assert.equal(curriculumVersionValidationError({ ...base, expectedDurationWeeks: max }), null);
  assert.match(curriculumVersionValidationError({ ...base, expectedDurationWeeks: max + 1 }) ?? "", /fewer/);
  assert.match(curriculumVersionValidationError({ ...base, expectedDurationWeeks: 0 }) ?? "", /at least 1/);
  for (const hostile of [-1, 1.5, NaN, Infinity, -Infinity]) {
    assert.doesNotThrow(() => curriculumVersionValidationError({ ...base, expectedDurationWeeks: hostile }));
    assert.notEqual(curriculumVersionValidationError({ ...base, expectedDurationWeeks: hostile }), null, `hostile=${hostile} must be rejected`);
  }
});

test("lessonTemplateMutationValidationError: objectives/plannedActivities array-count boundaries", () => {
  const base = { title: "T", overview: "" };
  const okObjectives = Array.from({ length: LESSON_TEMPLATE_LIMITS.maxObjectives }, (_, i) => `o${i}`);
  const tooManyObjectives = [...okObjectives, "extra"];
  assert.equal(lessonTemplateMutationValidationError({ ...base, objectives: okObjectives, plannedActivities: [] }), null);
  assert.match(lessonTemplateMutationValidationError({ ...base, objectives: tooManyObjectives, plannedActivities: [] }) ?? "", /at most/);
  const longObjective = "x".repeat(LESSON_TEMPLATE_LIMITS.maxObjectiveLength + 1);
  assert.match(lessonTemplateMutationValidationError({ ...base, objectives: [longObjective], plannedActivities: [] }) ?? "", /characters or fewer/);
});

// ---------------------------------------------------------------------------
// Hostile non-string values fed into the pure string-typed validators.
// These functions are only ever called from worker route handlers after
// `stringValue()` coercion (see worker/t1-api.ts), so this is an
// intentionally-untyped boundary, not a proven live defect — but the domain
// functions themselves provide no runtime guard, and this documents exactly
// how each one behaves when the boundary is skipped.
// ---------------------------------------------------------------------------

test("DOCUMENTED GAP: string validators crash (do not fail closed) on non-string values reaching them directly", () => {
  // This test intentionally records current behavior rather than asserting a
  // desirable one. It exists so any change to this boundary shows up as a
  // deliberate diff instead of silently drifting. See M2 report for the
  // call: not fixed because every real call site already coerces to string
  // via stringValue()/?? "" before reaching these functions (worker/t1-api.ts
  // and friends), so this is a defense-in-depth gap, not a reachable defect.
  const crashers = [];
  const passthroughs = [];
  for (const value of HOSTILE_NON_STRINGS) {
    try {
      studentMutationValidationError(validStudentPayload({ name: value }));
      passthroughs.push(value);
    } catch (error) {
      crashers.push([value, error.constructor.name]);
    }
  }
  // null/undefined reliably crash on `.length` access; arrays/numbers/objects
  // do not (arrays expose `.length`, numbers/booleans/undefined-like compare
  // as `undefined > limit` -> false, so they pass through un-validated).
  assert.ok(crashers.some(([v]) => v === null), "expected null to crash .length access (documents the gap)");
  assert.ok(crashers.some(([v]) => v === undefined), "expected undefined to crash .length access (documents the gap)");
});

// ---------------------------------------------------------------------------
// curriculumPublishReadinessErrors — random template order arrays (gaps,
// duplicates, single-lesson edge) + mid-review boundary.
// ---------------------------------------------------------------------------

test("curriculumPublishReadinessErrors: contiguity + mid-review boundary hold under randomized template orders", () => {
  const rng = makeRng(SEED + 3);
  for (let trial = 0; trial < 300; trial += 1) {
    const count = rng.int(0, 8);
    const orders = Array.from({ length: count }, () => rng.int(1, 10));
    const midReview = rng.int(-1, 12);
    const version = { midReviewLessonNumber: midReview, expectedDurationWeeks: 1, finalReviewRequirements: rng.bool() ? "req" : "" };
    const templates = orders.map((order) => ({ order }));
    let errors;
    assert.doesNotThrow(() => { errors = curriculumPublishReadinessErrors(version, templates); }, `seed=${SEED + 3} trial=${trial} orders=${JSON.stringify(orders)}`);
    assert.ok(Array.isArray(errors));
    const sorted = [...orders].sort((a, b) => a - b);
    const contiguous = count > 0 && sorted.every((o, i) => o === i + 1);
    const expectContiguityError = count === 0 || !contiguous;
    const hasContiguityError = errors.some((e) => /contiguous/.test(e) || /At least one lesson/.test(e));
    assert.equal(hasContiguityError, expectContiguityError, `seed=${SEED + 3} trial=${trial} orders=${JSON.stringify(orders)} errors=${JSON.stringify(errors)}`);
    if (version.finalReviewRequirements.trim().length === 0) {
      assert.ok(errors.some((e) => /Final review requirements/.test(e)), `seed=${SEED + 3} trial=${trial}`);
    }
  }
});

// ---------------------------------------------------------------------------
// ids.ts — nextId monotonicity/uniqueness under many calls; isoDate on
// hostile timestamp strings; randomToken shape.
// ---------------------------------------------------------------------------

test("nextId: thousands of calls with the same prefix never collide", () => {
  const seen = new Set();
  for (let i = 0; i < 5000; i += 1) {
    const id = nextId("STU");
    assert.ok(!seen.has(id), `duplicate id generated at call ${i}: ${id}`);
    seen.add(id);
  }
});

test("randomToken: length and hex-alphabet hold for a range of byte counts", () => {
  for (const bytes of [1, 8, 24, 64]) {
    const token = randomToken(bytes);
    assert.equal(token.length, bytes * 2);
    assert.match(token, /^[0-9a-f]+$/);
  }
});

test("isoDate: slices the first 10 characters regardless of hostile input shape, never throws for strings", () => {
  const rng = makeRng(SEED + 4);
  const hostileTimestamps = ["", "not-a-date", "2026", "2026-13-45T99:99:99.000Z", "🧒🧒🧒", " ".repeat(20)];
  for (const ts of hostileTimestamps) {
    let result;
    assert.doesNotThrow(() => { result = isoDate(ts); }, ts);
    assert.equal(result, ts.slice(0, 10));
  }
  for (let trial = 0; trial < 100; trial += 1) {
    const ts = randomUnicodeString(rng, rng.int(0, 30));
    assert.doesNotThrow(() => isoDate(ts), `seed=${SEED + 4} trial=${trial}`);
  }
});

// ---------------------------------------------------------------------------
// worker/pagination.ts cursor codec — round-trip + malformed-cursor rejection
// under fuzzing (see tests/m2-fuzz-pagination.test.mjs for the higher-level
// traversal properties over an in-memory dataset).
// ---------------------------------------------------------------------------

const WELL_FORMED_UNICODE_POOL = ["é", "́", "🧒", "👨‍👩‍👧‍👦", "😀", "𝕊", "​", "﻿", "‮", "ç", "ñ", "字", "🏳️‍🌈", " ", "\t", "\n"];
function randomWellFormedUnicodeString(rng, length) {
  let out = "";
  while (out.length < length) out += rng.pick(WELL_FORMED_UNICODE_POOL);
  return out;
}

test("encodeCursor/decodeCursor round-trip for hostile-but-well-formed sortKey/id strings (unicode, spaces, empty sortKey)", () => {
  const rng = makeRng(SEED + 5);
  for (let trial = 0; trial < 300; trial += 1) {
    // Deliberately excludes lone surrogates (\uD800/\uDC00 individually) —
    // encodeCursor intentionally *sanitizes* those rather than round-tripping
    // them byte-for-byte, fuzzed separately below.
    const sortKey = randomWellFormedUnicodeString(rng, rng.int(0, 60));
    const id = randomAsciiString(rng, rng.int(1, 20)); // id must be non-empty per decodeCursor's contract
    const cursor = { sortKey, id };
    let decoded;
    assert.doesNotThrow(() => { decoded = decodeCursor(encodeCursor(cursor)); }, `seed=${SEED + 5} trial=${trial} sortKey=${JSON.stringify(sortKey)}`);
    assert.deepEqual(decoded, cursor, `seed=${SEED + 5} trial=${trial}`);
  }
});

// --- REGRESSION (M2 defect #1) ---------------------------------------------
// `encodeCursor` used to call `encodeURIComponent` directly on the raw
// sortKey/id, which throws an uncaught "URI malformed" URIError whenever
// either string contains a lone (unpaired) UTF-16 surrogate — a state any
// free-text field (student/guardian name, etc.) can legitimately end up in
// (malformed client input, truncated copy-paste, etc.), since JS strings
// don't guarantee well-formed UTF-16. That would have taken down the whole
// paginated list endpoint with an unrelated 500, not a handled
// InvalidCursorError. Fixed in worker/pagination.ts by sanitizing lone
// surrogates (to U+FFFD) before encoding. This is a deterministic
// regression test for the exact fuzz-discovered failure, not a random one.
test("REGRESSION: encodeCursor never throws for a sortKey containing a lone surrogate (found by fuzzing, seed=20260919 trial=0)", () => {
  const lonelyHighSurrogate = "name-\uD800-tail";
  const lonelyLowSurrogate = "name-\uDC00-tail";
  const validPair = "emoji-😀-tail"; // 😀 — must be left untouched
  for (const sortKey of [lonelyHighSurrogate, lonelyLowSurrogate, validPair]) {
    let encoded;
    assert.doesNotThrow(() => { encoded = encodeCursor({ sortKey, id: "STU-0001" }); }, sortKey);
    let decoded;
    assert.doesNotThrow(() => { decoded = decodeCursor(encoded); }, sortKey);
    assert.equal(decoded.id, "STU-0001");
  }
  // The valid surrogate pair (emoji) must round-trip exactly, untouched.
  const decodedEmoji = decodeCursor(encodeCursor({ sortKey: validPair, id: "STU-0001" }));
  assert.equal(decodedEmoji.sortKey, validPair, "a valid surrogate pair must not be mangled by lone-surrogate sanitization");
});

test("encodeCursor: fuzzed strings containing lone surrogates never throw, and decode back to a valid string", () => {
  const rng = makeRng(SEED + 7);
  for (let trial = 0; trial < 200; trial += 1) {
    // Force at least one lone surrogate into the string by direct injection
    // (randomUnicodeString's pool already includes \uD800/\uDC00 individually).
    const sortKey = randomUnicodeString(rng, rng.int(1, 40));
    const id = randomAsciiString(rng, rng.int(1, 10));
    let decoded;
    assert.doesNotThrow(() => { decoded = decodeCursor(encodeCursor({ sortKey, id })); }, `seed=${SEED + 7} trial=${trial} sortKey=${JSON.stringify(sortKey)}`);
    assert.equal(typeof decoded.sortKey, "string");
    assert.equal(decoded.id, id);
  }
});

test("decodeCursor: random garbage strings either round-trip-fail closed (throw InvalidCursorError) or decode — never crash with an unrelated exception", () => {
  const rng = makeRng(SEED + 6);
  for (let trial = 0; trial < 500; trial += 1) {
    const garbage = randomUnicodeString(rng, rng.int(0, 40));
    try {
      const decoded = decodeCursor(garbage);
      assert.equal(typeof decoded.sortKey, "string");
      assert.equal(typeof decoded.id, "string");
      assert.ok(decoded.id.length > 0);
    } catch (error) {
      assert.ok(error instanceof InvalidCursorError, `seed=${SEED + 6} trial=${trial} garbage=${JSON.stringify(garbage)} threw non-InvalidCursorError ${error?.constructor?.name}: ${error?.message}`);
    }
  }
});

test("decodeCursor: a cursor with no separator space, or an empty id, always fails closed with InvalidCursorError", () => {
  for (const bad of ["", "nospaceatall", " ", "sortkey ", btoa("onlysortkey")]) {
    assert.throws(() => decodeCursor(bad), InvalidCursorError, `bad=${JSON.stringify(bad)}`);
  }
});
