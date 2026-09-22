// F3 security re-audit (this session) — same pattern as the Z6 finding
// (a guardian-facing bearer token logged via the raw request pathname,
// fixed by routeClassOf/logApiRequest — see tests/request-context.test.mjs),
// re-checked against surfaces that did not exist or were not audited in
// that session: the XLSX/JSON data-exchange adapters (Z7) and their upload
// envelope, and every import/export/curriculum-import catch block's
// server-side error logging.
//
// Findings this session (see the final report for the full writeup):
//  1. No client-supplied filename is ever transmitted to the server at all
//     — the upload envelope is `{ format, content }` (app/lib/data-exchange/
//     formats.ts's readDataExchangeUpload), never a filename field — so
//     there is no "uploaded filename in a log line" vector to guard against
//     in this codebase's current upload design. This test asserts that
//     property directly, as a regression guard: if a future change adds a
//     filename field to the envelope, this test must be revisited alongside
//     wherever that field is logged.
//  2. Every import/export/curriculum-import catch block logs only
//     `errorName(error)` and `payloadIntegrityLogFields(error)` (resource
//     type + internal record id, never a share/report token or raw error
//     message) — never `error.message`, `error.stack`, or `String(error)`.
//     A hostile or malformed upload's content could in principle end up
//     inside a thrown error's message; keeping raw error content out of the
//     structured log fields (as opposed to the already-bounded/truncated
//     client-facing message — see boundedParseErrorMessage,
//     MAX_PAGE_SIZE=300 — in app/lib/data-exchange/core.ts) is what this
//     test enforces so that property can't silently regress.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { readDataExchangeUpload } from "../app/lib/data-exchange/formats.ts";

const LOGGED_CATCH_SOURCES = [
  "../worker/import-export-api.ts",
  "../worker/curriculum-import-api.ts",
  "../worker/export-api.ts",
].map((relative) => fileURLToPath(new URL(relative, import.meta.url)));

// Matches the body of every `createApplicationRuntimeLogger(...).error({ ... })`
// call so each one can be checked in isolation, rather than scanning the
// whole file (which would also match this test file's own comments).
const LOGGER_CALL_PATTERN = /createApplicationRuntimeLogger\([^)]*\)\.error\(\{[\s\S]*?\}\);/g;

test("readDataExchangeUpload's envelope carries only {format, content} — no filename field exists to leak into a log line", () => {
  const upload = readDataExchangeUpload({ format: "csv", content: "a,b\n1,2", filename: "secret-plan-Q4.csv" }, "students");
  assert.ok(!("filename" in upload) && !("error" in upload));
  assert.deepEqual(Object.keys(upload).sort(), ["adapter", "content"]);
  assert.equal(upload.content, "a,b\n1,2", "a filename field on the request body must be silently ignored, never surfaced");
});

for (const path of LOGGED_CATCH_SOURCES) {
  test(`${path.split("/").pop()}: every server-side error-log call logs errorName/payloadIntegrityLogFields only, never raw error.message/stack`, async () => {
    const source = await readFile(path, "utf8");
    const calls = [...source.matchAll(LOGGER_CALL_PATTERN)].map((match) => match[0]);
    assert.ok(calls.length > 0, `expected at least one createApplicationRuntimeLogger(...).error(...) call in ${path}`);
    for (const call of calls) {
      assert.doesNotMatch(call, /error\.message/, `${path} must not log a raw error message: ${call}`);
      assert.doesNotMatch(call, /error\.stack/, `${path} must not log a raw error stack: ${call}`);
      assert.doesNotMatch(call, /String\(error\)/, `${path} must not log a stringified raw error: ${call}`);
      assert.match(call, /errorName\(error\)/, `${path} must log errorName(error): ${call}`);
    }
  });
}
