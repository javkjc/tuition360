// Independent unit-level test suite for the @zeren/pagination module itself
// — no Tuition360 domain types, no DB, no HTTP. It also acts as a
// regression guard for 1.7 ("no silent fallback to full-table behavior"):
// if the MAX_PAGE_SIZE clamp, or the "malformed cursor is rejected rather
// than silently treated as page one" behavior, is ever loosened or removed,
// this test fails immediately rather than only showing up as a slow/
// expensive endpoint later. tests/students-pagination.test.mjs and
// tests/reviews-reports-lessons-pagination.test.mjs additionally prove the
// same invariants end-to-end over real HTTP + JWT + migrated SQLite, through
// Tuition360's routes.

import assert from "node:assert/strict";
import test from "node:test";
import { decodeCursor, DEFAULT_PAGE_SIZE, encodeCursor, InvalidCursorError, MAX_PAGE_SIZE, parsePagination, projectPage } from "../src/index.ts";

test("parsePagination clamps an oversized limit to MAX_PAGE_SIZE, never honouring it as-is", () => {
  const url = new URL("https://tuition.example.invalid/api/students/list?limit=999999999");
  const parsed = parsePagination(url);
  assert.equal(parsed.limit, MAX_PAGE_SIZE, "a huge requested limit must be clamped, not passed through — passing it through is exactly the silent full-table fallback 1.7 forbids");
});

test("parsePagination falls back to DEFAULT_PAGE_SIZE for a missing, zero, or non-numeric limit — never 'no limit'", () => {
  const missing = parsePagination(new URL("https://tuition.example.invalid/api/students/list"));
  assert.equal(missing.limit, DEFAULT_PAGE_SIZE);
  const zero = parsePagination(new URL("https://tuition.example.invalid/api/students/list?limit=0"));
  assert.equal(zero.limit, DEFAULT_PAGE_SIZE);
  const negative = parsePagination(new URL("https://tuition.example.invalid/api/students/list?limit=-5"));
  assert.equal(negative.limit, DEFAULT_PAGE_SIZE);
  const nonNumeric = parsePagination(new URL("https://tuition.example.invalid/api/students/list?limit=all"));
  assert.equal(nonNumeric.limit, DEFAULT_PAGE_SIZE, "a non-numeric limit (e.g. ?limit=all) must not be interpreted as 'return everything'");
});

test("parsePagination rejects a malformed cursor instead of silently restarting at page one", () => {
  const url = new URL("https://tuition.example.invalid/api/students/list?cursor=%25%25not-base64%25%25");
  assert.throws(() => parsePagination(url), InvalidCursorError);
});

test("encodeCursor/decodeCursor round-trip, including sort keys containing spaces", () => {
  const cursor = { sortKey: "Ari Rowan", id: "STU-0003" };
  const decoded = decodeCursor(encodeCursor(cursor));
  assert.deepEqual(decoded, cursor);
});

// projectPage extracted from reports-list-api.ts/reviews-list-api.ts/
// lessons-list-api.ts/students-list-api.ts, which each hand-rolled an
// identical rowsById-Map-plus-flatMap projection before this was factored
// out (V2 modularity review). These tests lock the exact behavior every
// one of those call sites already depended on.
test("projectPage preserves the order of ids, not the order of rows", () => {
  const rows = [{ id: "b", v: 2 }, { id: "a", v: 1 }, { id: "c", v: 3 }];
  const result = projectPage(["c", "a", "b"], rows, (row) => row.id);
  assert.deepEqual(result.map((row) => row.id), ["c", "a", "b"]);
});

test("projectPage silently drops an id with no matching row instead of throwing", () => {
  const rows = [{ id: "a", v: 1 }];
  const result = projectPage(["a", "missing", "a-again-but-different-object"], rows, (row) => row.id);
  assert.deepEqual(result.map((row) => row.id), ["a"]);
});

test("projectPage returns an empty array for an empty id list, even with rows present", () => {
  const rows = [{ id: "a", v: 1 }];
  assert.deepEqual(projectPage([], rows, (row) => row.id), []);
});
