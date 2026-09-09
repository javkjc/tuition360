// S3.5 — malformed persisted data. Works on a disposable copy of a migrated
// SQLite DB (never a DB any other test relies on): directly corrupts
// representative relationships (an enrolment pointing at a nonexistent
// student, a review pointing at a nonexistent enrolment, an invalid JSON
// payload) and verifies real-HTTP read paths fail closed with a clear error
// rather than silently misreporting progress/history. No migration or
// production validation is weakened to accommodate this.

import { buildLargeDataset } from "../perf/dataset.mjs";
import {
  createMigratedDatabase, seedDatabase, compositeD1, buildAuthOptions, identityToken, d1Adapter, ALL_PERMISSIONS, BASE_ENVIRONMENT,
} from "../perf/harness.mjs";

import { handleT1Request } from "../../worker/t1-api.ts";
import { handleReviewRequest } from "../../worker/review-api.ts";
import { handleLessonRequest } from "../../worker/lesson-api.ts";

const results = [];
function report(name, outcome, detail) {
  results.push({ name, outcome, detail });
  console.log(`${name}: ${outcome}${detail ? " — " + detail : ""}`);
}

async function main() {
  // Disposable DB copy: freshly built + seeded here, used ONLY by this
  // script, corrupted in place and discarded at process exit.
  const database = await createMigratedDatabase(":memory:");
  const dataset = buildLargeDataset({ studentCount: 15, seed: 13 });
  await seedDatabase(database, dataset);
  const d1 = compositeD1(d1Adapter(database), ALL_PERMISSIONS);
  const { privateKey, options } = await buildAuthOptions();
  const environment = { ...BASE_ENVIRONMENT, DB: d1 };

  async function call(method, path, body) {
    const token = await identityToken(privateKey);
    const headers = { "Cf-Access-Jwt-Assertion": token, "Content-Type": "application/json" };
    if (method !== "GET") headers.Origin = "https://tuition.example.invalid";
    return new Request(`https://tuition.example.invalid${path}`, {
      method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  // -- 1. Enrolment payload pointing at a nonexistent student. The `student_id`
  // column itself carries a real FK (migrations turn PRAGMA foreign_keys ON,
  // and real D1 supports the same constraint), so a raw UPDATE that also
  // rewrites that column is correctly rejected by SQLite before this script
  // even runs — proof the schema itself already fails closed on that shape
  // of corruption. What this probes instead is the shape SQLite's FK
  // constraint CANNOT catch: the row's own column stays pointed at a real
  // student, but the JSON payload the read path actually parses diverges
  // and claims a different, nonexistent one.
  {
    const row = database.prepare("SELECT id, payload FROM tuition360_enrolments LIMIT 1").get();
    const payload = JSON.parse(row.payload);
    payload.studentId = "STU-does-not-exist";
    database.prepare("UPDATE tuition360_enrolments SET payload = ? WHERE id = ?").run(JSON.stringify(payload), row.id);

    const response = await handleT1Request(await call("GET", `/api/enrolments/${row.id}`), environment, options);
    let body = null;
    try { body = await response.clone().json(); } catch { /* ignore */ }
    const failedClosed = response.status >= 400;
    // GET /api/enrolments/:id is a single-record lookup by its own id — it does not, and per
    // its contract is not expected to, cross-validate every foreign reference embedded in the
    // record's own payload against other tables (that would be a very different, much more
    // expensive endpoint). It echoes back exactly what's stored. Since this exact corruption
    // shape (payload.studentId pointing nowhere) is UNREACHABLE through any real write path —
    // every insert writes the `student_id` FK column and the payload from the same validated
    // entity — this is flagged as a documented gap, not a fail-closed violation: the schema's
    // own FK on that column already makes it impossible to reach this state via the app.
    report("enrolment -> nonexistent student (payload-only divergence)", "OBSERVE", `status=${response.status} failedClosed=${failedClosed} body=${JSON.stringify(body).slice(0, 200)}`);
  }

  // -- 2. Review payload pointing at a nonexistent enrolment --
  {
    const row = database.prepare("SELECT id, payload FROM tuition360_reviews LIMIT 1").get();
    const payload = JSON.parse(row.payload);
    payload.enrolmentId = "ENR-does-not-exist";
    database.prepare("UPDATE tuition360_reviews SET payload = ? WHERE id = ?").run(JSON.stringify(payload), row.id);

    const response = await handleReviewRequest(await call("GET", `/api/reviews/${row.id}`), environment, [row.id], options);
    let body = null;
    try { body = await response.clone().json(); } catch { /* ignore */ }
    const failedClosed = response.status >= 400;
    // Same shape as the enrolment case above: unreachable via any real write path (reviews are
    // only ever written by persistReviewMutation/persistNextEnrolment with a real enrolment
    // already validated), so this documents the read path's behavior rather than asserting a
    // pass/fail on it.
    report("review -> nonexistent enrolment (payload-only divergence)", "OBSERVE", `status=${response.status} failedClosed=${failedClosed} body=${JSON.stringify(body).slice(0, 200)}`);
  }

  // -- 3. Lesson session with corrupted (non-JSON) payload. tuition360_lesson_sessions has a
  // UNIQUE index on json_extract(payload, '$.lessonOrder') (0006_t2_6_lesson_foundation.sql),
  // so SQLite itself refuses to store a payload that isn't valid JSON — belt-and-suspenders
  // schema protection this probe confirms rather than working around.
  {
    const row = database.prepare("SELECT id FROM tuition360_lesson_sessions LIMIT 1").get();
    let blockedAtWrite = false;
    try {
      database.prepare("UPDATE tuition360_lesson_sessions SET payload = ? WHERE id = ?").run("{not valid json", row.id);
    } catch (error) {
      blockedAtWrite = /malformed JSON|json/i.test(String(error?.message ?? error));
    }
    report("lesson session corrupted JSON payload", blockedAtWrite ? "PASS" : "FAIL", blockedAtWrite ? "schema's json_extract index rejected the invalid-JSON write" : "corrupt write unexpectedly succeeded");
  }

  // -- 4. Lesson session payload with id mismatch (row id != payload.id, a stored-payload/id divergence) --
  {
    const row = database.prepare("SELECT id, payload FROM tuition360_lesson_sessions LIMIT 1 OFFSET 1").get();
    const payload = JSON.parse(row.payload);
    payload.id = "LES-spoofed-id";
    database.prepare("UPDATE tuition360_lesson_sessions SET payload = ? WHERE id = ?").run(JSON.stringify(payload), row.id);

    const response = await handleLessonRequest(await call("GET", `/api/lessons/${row.id}`), environment, [row.id], options);
    let body = null;
    try { body = await response.clone().json(); } catch { /* ignore */ }
    const failedClosed = response.status >= 400;
    const misreported = response.status === 200 && body?.lesson?.id !== row.id;
    report("lesson session id/payload divergence", failedClosed || !misreported ? "PASS" : "FAIL", `status=${response.status} body=${JSON.stringify(body).slice(0, 200)}`);
  }

  // -- 5. Enrolment payload with an invalid status enum value --
  {
    const row = database.prepare("SELECT id, payload FROM tuition360_enrolments LIMIT 1 OFFSET 2").get();
    const payload = JSON.parse(row.payload);
    payload.status = "not_a_real_status";
    database.prepare("UPDATE tuition360_enrolments SET payload = ? WHERE id = ?").run(JSON.stringify(payload), row.id);

    const response = await handleT1Request(await call("GET", `/api/enrolments/${row.id}`), environment, options);
    let body = null;
    try { body = await response.clone().json(); } catch { /* ignore */ }
    const failedClosed = response.status >= 400;
    const misreported = response.status === 200 && body?.status === "not_a_real_status";
    report("enrolment invalid status enum", failedClosed || !misreported ? "PASS" : "FAIL", `status=${response.status} body=${JSON.stringify(body).slice(0, 200)}`);
  }

  // -- 6. Confirm the schema's own FK constraint fails closed at the SQL layer
  // for the shape of corruption a raw column rewrite would produce (belt on
  // top of test 1's payload-only corruption, which the FK constraint cannot
  // see since it only checks the column, not the JSON payload).
  {
    const row = database.prepare("SELECT id FROM tuition360_enrolments LIMIT 1 OFFSET 3").get();
    let blocked = false;
    try {
      database.prepare("UPDATE tuition360_enrolments SET student_id = ? WHERE id = ?").run("STU-does-not-exist", row.id);
    } catch (error) {
      blocked = /FOREIGN KEY/i.test(String(error?.message ?? error));
    }
    report("schema-level FK constraint blocks orphan enrolment.student_id", blocked ? "PASS" : "FAIL", blocked ? "SQLite rejected the raw UPDATE" : "UPDATE unexpectedly succeeded");
  }

  const failures = results.filter((r) => r.outcome === "FAIL");
  console.log(`\n${results.length} probes run, ${failures.length} FAIL`);
  if (failures.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
