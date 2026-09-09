import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { generateKeyPair, SignJWT } from "jose";

import { extractTuition360Resource } from "../app/data/api-contract.ts";
import { curriculumPublishReadinessErrors } from "../app/lib/domain/curriculum-validation.ts";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { EduTrackRepository } from "../app/data/repository.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { EduTrackService } from "../app/services/edu-track-service.ts";
import { D1EduTrackRepository } from "../worker/repositories/d1-edutrack-repository.ts";
import { FULL_ACCESS_SCOPE } from "../worker/integration/access-control/access-scope.ts";
import { handleCurriculumRequest } from "../worker/curriculum-api.ts";

function serviceFixture() {
  const seed = buildSeedDatabase();
  const repository = new EduTrackRepository(new MemoryStorageAdapter(seed));
  return { seed, repository, service: new EduTrackService(repository, "STF-tan") };
}

function baseCurriculumInput(overrides = {}) {
  return {
    name: "Sensory Integration Programme",
    code: "SIP-1",
    description: "A new pathway for sensory-focused development.",
    targetTier: "tier_b",
    relatedAssessmentDefinitionId: "ASM-communication",
    midReviewLessonNumber: 3,
    expectedDurationWeeks: 8,
    finalReviewRequirements: "All lessons complete; final score recorded.",
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Draft creation
// ---------------------------------------------------------------------------

test("createCurriculum starts life as a v1 draft, unlinked from currentVersionId until published", () => {
  const { service, repository } = serviceFixture();
  const result = service.createCurriculum(baseCurriculumInput());
  assert.equal(result.version.status, "draft");
  assert.equal(result.version.versionNumber, 1);
  assert.equal(result.version.definitionId, result.definition.id);
  assert.equal(result.definition.currentVersionId, null, "nothing is offered for enrolment until publish");
  assert.deepEqual(result.version.lessonTemplateIds, []);

  const db = repository.getSnapshot();
  assert.ok(db.curriculumDefinitions.some((item) => item.id === result.definition.id));
  assert.ok(db.curriculumVersions.some((item) => item.id === result.version.id));
});

test("createCurriculum rejects an unknown assessment definition, a duplicate code, and invalid review/duration fields", () => {
  const { service } = serviceFixture();
  assert.throws(() => service.createCurriculum(baseCurriculumInput({ relatedAssessmentDefinitionId: "AD-nonexistent" })), /assessment definition/);
  assert.throws(() => service.createCurriculum(baseCurriculumInput({ code: "FCP-A" })), /already exists/); // seeded code
  assert.throws(() => service.createCurriculum(baseCurriculumInput({ midReviewLessonNumber: 0 })), /Mid-review lesson number/);
  assert.throws(() => service.createCurriculum(baseCurriculumInput({ expectedDurationWeeks: 0 })), /Expected duration/);
  assert.throws(() => service.createCurriculum(baseCurriculumInput({ name: "" })), /Curriculum name is required/);
});

// ---------------------------------------------------------------------------
// Editing a draft: add, edit, reorder, remove lesson templates
// ---------------------------------------------------------------------------

test("a draft's lesson templates can be added, edited, reordered, and removed", () => {
  const { service, repository } = serviceFixture();
  const { version } = service.createCurriculum(baseCurriculumInput());

  const first = service.addLessonTemplate(version.id, { title: "Intro", overview: "Warm-up", objectives: ["Meet the student"], plannedActivities: ["Icebreaker"] });
  const second = service.addLessonTemplate(version.id, { title: "Core skills", overview: "Build vocabulary", objectives: [], plannedActivities: [] });
  const third = service.addLessonTemplate(version.id, { title: "Practice", overview: "Applied practice", objectives: [], plannedActivities: [] });
  assert.deepEqual([first.order, second.order, third.order], [1, 2, 3]);

  const edited = service.updateLessonTemplate(second.id, { title: "Core vocabulary skills" });
  assert.equal(edited.title, "Core vocabulary skills");
  assert.equal(edited.order, 2, "editing content never changes position");

  service.reorderLessonTemplates(version.id, [third.id, first.id, second.id]);
  const afterReorder = repository.getSnapshot().lessonTemplates.filter((item) => item.curriculumVersionId === version.id).sort((a, b) => a.order - b.order);
  assert.deepEqual(afterReorder.map((item) => item.id), [third.id, first.id, second.id]);

  service.removeLessonTemplate(first.id);
  const afterRemove = repository.getSnapshot().lessonTemplates.filter((item) => item.curriculumVersionId === version.id).sort((a, b) => a.order - b.order);
  assert.deepEqual(afterRemove.map((item) => item.id), [third.id, second.id]);
  assert.deepEqual(afterRemove.map((item) => item.order), [1, 2], "removal closes the gap, keeping order contiguous");

  const updatedVersion = repository.getSnapshot().curriculumVersions.find((item) => item.id === version.id);
  assert.deepEqual(updatedVersion.lessonTemplateIds, [third.id, second.id], "lessonTemplateIds mirrors the current order");
});

test("draft edits are rejected once the version is no longer a draft", () => {
  const { service, repository } = serviceFixture();
  const enrolment = repository.getSnapshot().enrolments.find((item) => item.id === "ENR-j-2");
  const versionId = enrolment.curriculumVersionId; // a real published, enrolled-in version
  assert.throws(() => service.addLessonTemplate(versionId, { title: "x", overview: "", objectives: [], plannedActivities: [] }), /Only a draft curriculum version/);
  assert.throws(() => service.updateCurriculumVersion(versionId, { expectedDurationWeeks: 20 }), /Only a draft curriculum version/);
  const templateId = repository.getSnapshot().lessonTemplates.find((item) => item.curriculumVersionId === versionId).id;
  assert.throws(() => service.updateLessonTemplate(templateId, { title: "hijacked" }), /Only a draft curriculum version/);
  assert.throws(() => service.removeLessonTemplate(templateId), /Only a draft curriculum version/);
});

// ---------------------------------------------------------------------------
// Amend: creates a new draft, published version and its enrolments untouched
// ---------------------------------------------------------------------------

test("amendCurriculum clones a published version's lessons into a new draft, leaving the published version and its enrolments untouched", () => {
  const { service, repository } = serviceFixture();
  const before = repository.getSnapshot();
  const published = before.curriculumVersions.find((item) => item.id === "CV-fdp-b-v2");
  const publishedTemplatesBefore = before.lessonTemplates.filter((item) => item.curriculumVersionId === published.id);
  const pinnedEnrolment = before.enrolments.find((item) => item.curriculumVersionId === published.id);
  assert.ok(pinnedEnrolment, "fixture sanity: at least one enrolment is pinned to this published version");

  const draft = service.amendCurriculum(published.definitionId);
  assert.equal(draft.status, "draft");
  assert.equal(draft.versionNumber, published.versionNumber + 1);
  assert.notEqual(draft.id, published.id);

  const after = repository.getSnapshot();
  const publishedAfter = after.curriculumVersions.find((item) => item.id === published.id);
  assert.deepEqual(publishedAfter, published, "the published version row is byte-identical after amend");
  const publishedTemplatesAfter = after.lessonTemplates.filter((item) => item.curriculumVersionId === published.id);
  assert.deepEqual(publishedTemplatesAfter, publishedTemplatesBefore, "the published version's own lesson templates are untouched");
  const enrolmentAfter = after.enrolments.find((item) => item.id === pinnedEnrolment.id);
  assert.deepEqual(enrolmentAfter, pinnedEnrolment, "the pinned enrolment is completely untouched");
  assert.equal(enrolmentAfter.curriculumVersionId, published.id, "the enrolment still points at v2, not the new draft");

  const draftTemplates = after.lessonTemplates.filter((item) => item.curriculumVersionId === draft.id);
  assert.equal(draftTemplates.length, publishedTemplatesBefore.length);
  assert.deepEqual(draftTemplates.map((item) => item.title).sort(), publishedTemplatesBefore.map((item) => item.title).sort());
  assert.ok(draftTemplates.every((item) => !publishedTemplatesBefore.some((source) => source.id === item.id)), "cloned templates are new rows, not shared with the published version");
});

test("amendCurriculum refuses a second concurrent draft and refuses a curriculum with no published version", () => {
  const { service } = serviceFixture();
  service.amendCurriculum("CUR-fdp-b");
  assert.throws(() => service.amendCurriculum("CUR-fdp-b"), /A draft already exists/);

  const brandNew = service.createCurriculum(baseCurriculumInput());
  assert.throws(() => service.amendCurriculum(brandNew.definition.id), /Amend requires a published curriculum version/);
});

// ---------------------------------------------------------------------------
// Discard draft
// ---------------------------------------------------------------------------

test("discardCurriculumDraft deletes a draft version and its lesson templates, leaves the published version and its enrolments untouched, and frees the draft slot for another amend", () => {
  const { service, repository } = serviceFixture();
  const before = repository.getSnapshot();
  const published = before.curriculumVersions.find((item) => item.id === "CV-fdp-b-v2");
  const pinnedEnrolment = before.enrolments.find((item) => item.curriculumVersionId === published.id);
  assert.ok(pinnedEnrolment, "fixture sanity: at least one enrolment is pinned to this published version");

  const draft = service.amendCurriculum("CUR-fdp-b");
  const draftTemplatesBefore = repository.getSnapshot().lessonTemplates.filter((item) => item.curriculumVersionId === draft.id);
  assert.ok(draftTemplatesBefore.length > 0, "fixture sanity: the cloned draft actually has lesson templates");

  service.discardCurriculumDraft(draft.id);

  const after = repository.getSnapshot();
  assert.equal(after.curriculumVersions.some((item) => item.id === draft.id), false, "the draft version row is gone");
  assert.equal(after.lessonTemplates.some((item) => item.curriculumVersionId === draft.id), false, "the draft's lesson templates are gone");

  const publishedAfter = after.curriculumVersions.find((item) => item.id === published.id);
  assert.deepEqual(publishedAfter, published, "the published version is byte-identical after discarding an unrelated draft");
  const enrolmentAfter = after.enrolments.find((item) => item.id === pinnedEnrolment.id);
  assert.deepEqual(enrolmentAfter, pinnedEnrolment, "the pinned enrolment is completely untouched");

  const secondDraft = service.amendCurriculum("CUR-fdp-b");
  assert.equal(secondDraft.status, "draft", "the draft slot is free again once the first draft is discarded");
});

test("discardCurriculumDraft only accepts a draft-status version", () => {
  const { service, repository } = serviceFixture();
  const published = repository.getSnapshot().curriculumVersions.find((item) => item.id === "CV-fdp-b-v2");
  assert.throws(() => service.discardCurriculumDraft(published.id), /Only a draft curriculum version/);

  const archived = service.archiveCurriculumVersion(published.id, { force: true });
  assert.throws(() => service.discardCurriculumDraft(archived.id), /Only a draft curriculum version/);
});

// ---------------------------------------------------------------------------
// Publish validation
// ---------------------------------------------------------------------------

test("publish fails closed: no lessons and missing final review requirements are rejected", () => {
  const { service } = serviceFixture();
  const { version } = service.createCurriculum(baseCurriculumInput({ finalReviewRequirements: "" }));
  assert.throws(() => service.publishCurriculumVersion(version.id), /At least one lesson template.*Final review requirements/s);
});

test("a single-lesson draft does not require a mid-review point as part of readiness, regardless of the configured value", () => {
  const { service } = serviceFixture();
  const { version } = service.createCurriculum(baseCurriculumInput({ midReviewLessonNumber: 3, finalReviewRequirements: "" }));
  service.addLessonTemplate(version.id, { title: "Only lesson", overview: "", objectives: [], plannedActivities: [] });
  // midReviewLessonNumber (3) is nowhere near the single lesson — still not required to publish.
  assert.throws(() => service.publishCurriculumVersion(version.id), /^DomainError: Final review requirements must be recorded before publishing$/);

  service.updateCurriculumVersion(version.id, { finalReviewRequirements: "Complete the one lesson." });
  const published = service.publishCurriculumVersion(version.id);
  assert.equal(published.status, "published");
});

test("once there is more than one lesson, publish enforces 1 <= midReviewLessonNumber < lastLessonNumber", () => {
  const { service } = serviceFixture();
  const { version } = service.createCurriculum(baseCurriculumInput({ midReviewLessonNumber: 2, finalReviewRequirements: "Complete both lessons." }));
  service.addLessonTemplate(version.id, { title: "Lesson one", overview: "", objectives: [], plannedActivities: [] });
  service.addLessonTemplate(version.id, { title: "Lesson two", overview: "", objectives: [], plannedActivities: [] });
  // midReviewLessonNumber (2) equals lastLessonNumber (2) — must be strictly before it.
  assert.throws(() => service.publishCurriculumVersion(version.id), /mid-review point must be at least lesson 1 and fall before the final lesson/);

  service.updateCurriculumVersion(version.id, { midReviewLessonNumber: 1 });
  const published = service.publishCurriculumVersion(version.id);
  assert.equal(published.status, "published");
});

test("curriculumPublishReadinessErrors enforces the [1, lastLessonNumber) bound directly, including a value below 1", () => {
  const templates = [{ order: 1 }, { order: 2 }, { order: 3 }];
  const base = { expectedDurationWeeks: 4, finalReviewRequirements: "Done." };
  const boundMessage = "The mid-review point must be at least lesson 1 and fall before the final lesson";
  assert.deepEqual(curriculumPublishReadinessErrors({ ...base, midReviewLessonNumber: 0 }, templates), [boundMessage]);
  assert.deepEqual(curriculumPublishReadinessErrors({ ...base, midReviewLessonNumber: -1 }, templates), [boundMessage]);
  assert.deepEqual(curriculumPublishReadinessErrors({ ...base, midReviewLessonNumber: 3 }, templates), [boundMessage]);
  assert.deepEqual(curriculumPublishReadinessErrors({ ...base, midReviewLessonNumber: 2 }, templates), []);
  // A single-lesson curriculum is exempt from the mid-review requirement entirely.
  assert.deepEqual(curriculumPublishReadinessErrors({ ...base, midReviewLessonNumber: 99 }, [{ order: 1 }]), []);
  assert.deepEqual(curriculumPublishReadinessErrors({ ...base, midReviewLessonNumber: 0 }, [{ order: 1 }]), []);
});

test("publish succeeds once at least one lesson exists, the mid-review point precedes the final lesson, and requirements are recorded", () => {
  const { service, repository } = serviceFixture();
  const { definition, version } = service.createCurriculum(baseCurriculumInput({ midReviewLessonNumber: 1, finalReviewRequirements: "Complete both lessons." }));
  service.addLessonTemplate(version.id, { title: "Lesson one", overview: "", objectives: [], plannedActivities: [] });
  service.addLessonTemplate(version.id, { title: "Lesson two", overview: "", objectives: [], plannedActivities: [] });

  const published = service.publishCurriculumVersion(version.id);
  assert.equal(published.status, "published");
  assert.ok(published.publishedAt);
  assert.equal(published.lessonTemplateIds.length, 2);

  const definitionAfter = repository.getSnapshot().curriculumDefinitions.find((item) => item.id === definition.id);
  assert.equal(definitionAfter.currentVersionId, version.id, "publishing makes this the definition's current version");
});

test("a published version, once published, is fully immutable — even to the service methods that only accept drafts", () => {
  const { service } = serviceFixture();
  const { version } = service.createCurriculum(baseCurriculumInput({ midReviewLessonNumber: 1 }));
  service.addLessonTemplate(version.id, { title: "Lesson one", overview: "", objectives: [], plannedActivities: [] });
  service.addLessonTemplate(version.id, { title: "Lesson two", overview: "", objectives: [], plannedActivities: [] });
  service.publishCurriculumVersion(version.id);
  assert.throws(() => service.publishCurriculumVersion(version.id), /Only a draft curriculum version/);
});

// ---------------------------------------------------------------------------
// Archive: stops new enrolments, existing enrolments untouched
// ---------------------------------------------------------------------------

test("archiving a version with active enrolments is blocked by default", () => {
  const { service, repository } = serviceFixture();
  const before = repository.getSnapshot();
  const activeEnrolment = before.enrolments.find((item) => item.id === "ENR-j-2");
  assert.equal(activeEnrolment.status, "in_progress");
  const versionId = activeEnrolment.curriculumVersionId;

  assert.throws(() => service.archiveCurriculumVersion(versionId), /Cannot archive: 3 active enrolments still pinned to this version/);

  const after = repository.getSnapshot();
  assert.equal(after.curriculumVersions.find((item) => item.id === versionId).status, "published", "the version must remain published — the block must not partially apply");
  assert.deepEqual(after.enrolments.find((item) => item.id === "ENR-j-2"), activeEnrolment);
});

test("archiving a version with active enrolments succeeds with the force override, and leaves those enrolments completely untouched", () => {
  const { service, repository } = serviceFixture();
  const before = repository.getSnapshot();
  const activeEnrolment = before.enrolments.find((item) => item.id === "ENR-j-2");
  assert.equal(activeEnrolment.status, "in_progress");
  const versionId = activeEnrolment.curriculumVersionId;

  const archived = service.archiveCurriculumVersion(versionId, { force: true });
  assert.equal(archived.status, "archived");

  const after = repository.getSnapshot();
  const enrolmentAfter = after.enrolments.find((item) => item.id === "ENR-j-2");
  assert.deepEqual(enrolmentAfter, activeEnrolment, "the active enrolment is completely untouched by archiving its version");
  assert.equal(enrolmentAfter.curriculumVersionId, versionId);
});

test("archiving is blocked for every non-terminal enrolment status, not just in_progress, and never for completed/cancelled ones", () => {
  const { service, repository } = serviceFixture();
  const { definition, version: draft } = service.createCurriculum(baseCurriculumInput());
  service.addLessonTemplate(draft.id, { title: "Only lesson", overview: "", objectives: [], plannedActivities: [] });
  const published = service.publishCurriculumVersion(draft.id);

  for (const status of ["recommended", "parent_accepted", "enrolled", "in_progress"]) {
    const { service: freshService, repository: freshRepository } = serviceFixture();
    const { version: freshDraft } = freshService.createCurriculum(baseCurriculumInput({ code: `${status.toUpperCase()}-1` }));
    freshService.addLessonTemplate(freshDraft.id, { title: "Only lesson", overview: "", objectives: [], plannedActivities: [] });
    const freshPublished = freshService.publishCurriculumVersion(freshDraft.id);
    const enrolment = freshService.createEnrolment({ studentId: "STU-0002", curriculumId: freshDraft.definitionId, curriculumVersionId: freshPublished.id, startDate: null });
    freshRepository.replaceSnapshot({
      ...freshRepository.getSnapshot(),
      enrolments: freshRepository.getSnapshot().enrolments.map((item) => item.id === enrolment.id ? { ...item, status } : item),
    });
    assert.throws(
      () => freshService.archiveCurriculumVersion(freshPublished.id),
      /Cannot archive: 1 active enrolment still pinned to this version/,
      `status "${status}" must block archiving`,
    );
  }

  // A student who completed or cancelled is not "active" -- archiving must proceed without force.
  const completedEnrolment = service.createEnrolment({ studentId: "STU-0002", curriculumId: definition.id, curriculumVersionId: published.id, startDate: null });
  repository.replaceSnapshot({
    ...repository.getSnapshot(),
    enrolments: repository.getSnapshot().enrolments.map((item) => item.id === completedEnrolment.id ? { ...item, status: "cancelled" } : item),
  });
  const archived = service.archiveCurriculumVersion(published.id);
  assert.equal(archived.status, "archived");
});

test("archiving the definition's current version clears currentVersionId to the next published version, or null if none remain", () => {
  const { service, repository } = serviceFixture();
  const definitionId = "CUR-fcp-a";
  service.archiveCurriculumVersion("CV-fcp-a-v3");
  const definitionAfter = repository.getSnapshot().curriculumDefinitions.find((item) => item.id === definitionId);
  // CV-fcp-a-v3 was the only version for this definition in the seed, so nothing remains.
  assert.equal(definitionAfter.currentVersionId, null);
});

test("only a published version can be archived", () => {
  const { service } = serviceFixture();
  const { version } = service.createCurriculum(baseCurriculumInput());
  assert.throws(() => service.archiveCurriculumVersion(version.id), /Only a published curriculum version can be archived/);
});

// ---------------------------------------------------------------------------
// Enrolment creation rejects a non-published version
// ---------------------------------------------------------------------------

test("createEnrolment rejects a draft curriculum version, even for a student who could otherwise enrol", () => {
  const { service } = serviceFixture();
  const { definition, version } = service.createCurriculum(baseCurriculumInput());
  assert.throws(
    () => service.createEnrolment({ studentId: "STU-0001", curriculumId: definition.id, curriculumVersionId: version.id, startDate: null }),
    /Only a published curriculum version can be enrolled into/,
  );
});

test("createEnrolment rejects an archived curriculum version", () => {
  const { service } = serviceFixture();
  const archived = service.archiveCurriculumVersion("CV-acp-c-v1", { force: true });
  assert.throws(
    () => service.createEnrolment({ studentId: "STU-0001", curriculumId: archived.definitionId, curriculumVersionId: archived.id, startDate: null }),
    /Only a published curriculum version can be enrolled into/,
  );
});

test("createEnrolment still succeeds for a genuinely published version", () => {
  const { service } = serviceFixture();
  const enrolment = service.createEnrolment({ studentId: "STU-0003", curriculumId: "CUR-fcp-a", curriculumVersionId: "CV-fcp-a-v3", startDate: null });
  assert.equal(enrolment.curriculumVersionId, "CV-fcp-a-v3");
});

// ---------------------------------------------------------------------------
// HTTP layer: permissions (C1 — CENTRE_ADMIN manages, TEACHER read-only)
// ---------------------------------------------------------------------------

const baseEnvironment = {
  CLOUDFLARE_ACCESS_TEAM_DOMAIN: "access.example.invalid",
  CLOUDFLARE_ACCESS_AUD: "tuition360-test-audience",
};

async function identityToken(privateKey) {
  return new SignJWT({ email: "teacher@example.invalid" })
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer("https://access.example.invalid")
    .setAudience("tuition360-test-audience")
    .setIssuedAt(1700000000)
    .setExpirationTime(4102444800)
    .sign(privateKey);
}

function authDatabase(permissions) {
  return {
    prepare(sql) {
      const execute = (values) => ({
        async first() {
          if (sql.includes("SELECT 1 AS allowed")) return permissions.includes(values.at(-1)) ? { allowed: 1 } : null;
          if (sql.includes("FROM users")) return { id: "user-1", email: "teacher@example.invalid", display_name: "Teacher", status: "ACTIVE", created_at: "2026-01-01", updated_at: "2026-01-01", last_login_at: null };
          return null;
        },
        async all() {
          if (sql.includes("FROM roles")) return { results: [{ id: "role-1", role_key: "TEACHER", name: "Teacher", description: null, is_system: 0, manifest_key: "TEACHER", source: "APPLICATION_DEFAULT", lifecycle_status: "ACTIVE", created_at: "2026-01-01", updated_at: "2026-01-01" }] };
          if (sql.includes("SELECT DISTINCT p.key")) return { results: permissions.map((key) => ({ key })) };
          return { results: [] };
        },
      });
      return { ...execute([]), bind(...values) { return execute(values); } };
    },
  };
}

const migrationFiles = [
  "0001_edutrack_snapshots.sql", "0002_tuition360_normalized.sql", "0003_student_guardian_metadata.sql",
  "0004_t2_screening_history.sql", "0005_t2_integrity_constraints.sql", "0006_t2_6_lesson_foundation.sql",
  "0007_t4_take_home_support.sql", "0008_t6_curriculum_reviews.sql", "0009_t7_next_curriculum.sql",
  "0010_staff_identity_link.sql", "0011_student_guardian_field_limits.sql", "0012_report_share_expiry.sql",
];

function d1(database) {
  return {
    prepare(sql) {
      const statement = (values) => ({
        async first() { return database.prepare(sql).get(...values) ?? null; },
        async all() { return { results: database.prepare(sql).all(...values), success: true }; },
        async run() { database.prepare(sql).run(...values); return { success: true, meta: { changes: 1 } }; },
        raw() { return []; },
      });
      return { ...statement([]), bind(...values) { return statement(values); }, raw() { return []; } };
    },
    async batch(statements) {
      database.exec("BEGIN");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        database.exec("COMMIT");
        return results;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

async function applicationDatabase() {
  const database = new DatabaseSync(":memory:");
  for (const filename of migrationFiles) database.exec(await readFile(new URL(`../migrations/${filename}`, import.meta.url), "utf8"));
  database.exec("CREATE TABLE audit_events (id TEXT PRIMARY KEY, actor_user_id TEXT, actor_label TEXT, actor_email TEXT, action TEXT NOT NULL, category TEXT NOT NULL, source TEXT NOT NULL, outcome TEXT NOT NULL, target_type TEXT, target_id TEXT, target_label TEXT, before_state TEXT, after_state TEXT, metadata TEXT, request_id TEXT, created_at TEXT NOT NULL)");
  const applicationD1 = d1(database);
  const repository = new D1EduTrackRepository(applicationD1, FULL_ACCESS_SCOPE);
  const seed = buildSeedDatabase();
  for (const resource of ["students", "curricula", "screenings", "enrolments", "lessons", "reviews", "reports"]) {
    assert.equal(await repository.replaceResource(extractTuition360Resource(seed, resource), 0), 1, resource);
  }
  database.prepare("INSERT INTO tuition360_staff_identities (identity_user_id, staff_id, linked_at) VALUES (?, ?, ?)").run("user-1", "STF-tan", "2026-01-01T00:00:00.000Z");
  return { database, d1: applicationD1 };
}

function compositeDatabase(application, permissions) {
  const authorization = authDatabase(permissions);
  return {
    prepare(sql) {
      return sql.includes("tuition360_") || sql.includes("audit_events") ? application.d1.prepare(sql) : authorization.prepare(sql);
    },
    batch: application.d1.batch,
  };
}

test("curriculum mutation API requires curricula.manage — a teacher without it is denied", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await identityToken(privateKey);
  const response = await handleCurriculumRequest(
    new Request("https://tuition.example.invalid/api/curricula", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": token, Origin: "https://tuition.example.invalid", "Content-Type": "application/json" },
      body: JSON.stringify({ ...baseCurriculumInput(), expectedRevision: 1 }),
    }),
    { ...baseEnvironment, DB: compositeDatabase(application, ["curricula.read"]) },
    [],
    { keySet: async () => publicKey },
  );
  assert.equal(response?.status, 403);
  assert.deepEqual(await response.json(), { error: "permission_denied" });
});

test("curriculum mutation API succeeds for a caller with curricula.manage (matches the CENTRE_ADMIN role in the manifest)", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await identityToken(privateKey);
  const response = await handleCurriculumRequest(
    new Request("https://tuition.example.invalid/api/curricula", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": token, Origin: "https://tuition.example.invalid", "Content-Type": "application/json" },
      body: JSON.stringify({ ...baseCurriculumInput(), expectedRevision: 1 }),
    }),
    { ...baseEnvironment, DB: compositeDatabase(application, ["curricula.read", "curricula.manage"]) },
    [],
    { keySet: async () => publicKey },
  );
  assert.equal(response?.status, 200);
  const body = await response.json();
  const created = body.payload.curriculumDefinitions.find((item) => item.code === "SIP-1");
  assert.ok(created, "the new curriculum is present in the returned resource payload");
  const draftVersion = body.payload.curriculumVersions.find((item) => item.definitionId === created.id);
  assert.equal(draftVersion.status, "draft");
});

test("D1 path: the archive route blocks when active enrolments exist, and the force override archives anyway", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await identityToken(privateKey);
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, ["curricula.read", "curricula.manage"]) };
  const options = { keySet: async () => publicKey };

  // CV-fdp-b-v2 is seeded with ENR-j-2 pinned to it at status "in_progress".
  const blocked = await handleCurriculumRequest(
    new Request("https://tuition.example.invalid/api/curricula/CV-fdp-b-v2/archive", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": token, Origin: "https://tuition.example.invalid", "Content-Type": "application/json" },
      body: JSON.stringify({ expectedRevision: 1 }),
    }),
    environment,
    ["CV-fdp-b-v2", "archive"],
    options,
  );
  assert.equal(blocked?.status, 400);
  const blockedBody = await blocked.json();
  assert.match(blockedBody.message, /Cannot archive: 3 active enrolments still pinned to this version/);
  assert.equal(
    application.database.prepare("SELECT status FROM tuition360_curriculum_versions WHERE id = ?").get("CV-fdp-b-v2").status,
    "published",
    "the version must remain published after a blocked archive attempt",
  );

  const forced = await handleCurriculumRequest(
    new Request("https://tuition.example.invalid/api/curricula/CV-fdp-b-v2/archive", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": token, Origin: "https://tuition.example.invalid", "Content-Type": "application/json" },
      body: JSON.stringify({ expectedRevision: 1, force: true }),
    }),
    environment,
    ["CV-fdp-b-v2", "archive"],
    options,
  );
  assert.equal(forced?.status, 200);
  assert.equal(
    application.database.prepare("SELECT status FROM tuition360_curriculum_versions WHERE id = ?").get("CV-fdp-b-v2").status,
    "archived",
    "the force override must actually persist the archive to D1",
  );
  assert.equal(
    application.database.prepare("SELECT status FROM tuition360_enrolments WHERE id = ?").get("ENR-j-2").status,
    "in_progress",
    "the active enrolment itself must be completely untouched by the forced archive",
  );
});

test("method abuse: archive/publish/amend/add-lesson/reorder routes reject non-POST methods instead of executing the mutation", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await identityToken(privateKey);
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, ["curricula.read", "curricula.manage"]) };
  const headers = { "Cf-Access-Jwt-Assertion": token, Origin: "https://tuition.example.invalid", "Content-Type": "application/json" };
  const options = { keySet: async () => publicKey };

  // CV-fdp-b-v2 is seeded published — a DELETE to its /archive route must not archive it.
  const deleteArchive = await handleCurriculumRequest(
    new Request("https://tuition.example.invalid/api/curricula/CV-fdp-b-v2/archive", { method: "DELETE", headers, body: JSON.stringify({ expectedRevision: 1, force: true }) }),
    environment,
    ["CV-fdp-b-v2", "archive"],
    options,
  );
  assert.equal(deleteArchive?.status, 405, "archive must reject a DELETE — only POST may execute the mutation");
  assert.equal(
    application.database.prepare("SELECT status FROM tuition360_curriculum_versions WHERE id = ?").get("CV-fdp-b-v2").status,
    "published",
    "the version must remain published — the DELETE must not have archived it",
  );

  const putPublish = await handleCurriculumRequest(
    new Request("https://tuition.example.invalid/api/curricula/CV-fdp-b-v2/publish", { method: "PUT", headers, body: JSON.stringify({ expectedRevision: 1 }) }),
    environment,
    ["CV-fdp-b-v2", "publish"],
    options,
  );
  assert.equal(putPublish?.status, 405);

  const patchAmend = await handleCurriculumRequest(
    new Request("https://tuition.example.invalid/api/curricula/CUR-fdp-b/amend", { method: "PATCH", headers, body: JSON.stringify({ expectedRevision: 1 }) }),
    environment,
    ["CUR-fdp-b", "amend"],
    options,
  );
  assert.equal(patchAmend?.status, 405);

  const deleteAddLesson = await handleCurriculumRequest(
    new Request("https://tuition.example.invalid/api/curricula/CV-fdp-b-v2/lessons", { method: "DELETE", headers, body: JSON.stringify({ title: "x", overview: "x", objectives: [], plannedActivities: [], expectedRevision: 1 }) }),
    environment,
    ["CV-fdp-b-v2", "lessons"],
    options,
  );
  assert.equal(deleteAddLesson?.status, 405);

  const putReorder = await handleCurriculumRequest(
    new Request("https://tuition.example.invalid/api/curricula/CV-fdp-b-v2/lessons/reorder", { method: "PUT", headers, body: JSON.stringify({ orderedTemplateIds: [], expectedRevision: 1 }) }),
    environment,
    ["CV-fdp-b-v2", "lessons", "reorder"],
    options,
  );
  assert.equal(putReorder?.status, 405);
});

test("D1 path: reordering lesson templates against a stale revision is rejected with a 409 conflict, and the persisted order is untouched", async () => {
  const application = await applicationDatabase();
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const token = await identityToken(privateKey);
  const environment = { ...baseEnvironment, DB: compositeDatabase(application, ["curricula.read", "curricula.manage"]) };
  const headers = { "Cf-Access-Jwt-Assertion": token, Origin: "https://tuition.example.invalid", "Content-Type": "application/json" };
  const options = { keySet: async () => publicKey };

  const created = await handleCurriculumRequest(
    new Request("https://tuition.example.invalid/api/curricula", { method: "POST", headers, body: JSON.stringify({ ...baseCurriculumInput(), expectedRevision: 1 }) }),
    environment,
    [],
    options,
  );
  assert.equal(created?.status, 200);
  const createdBody = await created.json();
  const draftVersion = createdBody.payload.curriculumVersions.find((item) => item.status === "draft");
  let revision = createdBody.revision;

  const templateInput = (title) => ({ title, overview: "Overview", objectives: ["Objective one"], plannedActivities: ["Activity one"], expectedRevision: revision });

  const firstAdded = await handleCurriculumRequest(
    new Request(`https://tuition.example.invalid/api/curricula/${draftVersion.id}/lessons`, { method: "POST", headers, body: JSON.stringify(templateInput("Lesson A")) }),
    environment, [draftVersion.id, "lessons"], options,
  );
  assert.equal(firstAdded?.status, 200);
  revision = (await firstAdded.json()).revision;

  const secondAdded = await handleCurriculumRequest(
    new Request(`https://tuition.example.invalid/api/curricula/${draftVersion.id}/lessons`, { method: "POST", headers, body: JSON.stringify(templateInput("Lesson B")) }),
    environment, [draftVersion.id, "lessons"], options,
  );
  assert.equal(secondAdded?.status, 200);
  const secondBody = await secondAdded.json();
  revision = secondBody.revision;
  const templates = secondBody.payload.lessonTemplates.filter((item) => item.curriculumVersionId === draftVersion.id).sort((a, b) => a.order - b.order);
  assert.equal(templates.length, 2);
  const [first, second] = templates;
  const orderBefore = application.database.prepare("SELECT id, json_extract(payload, '$.order') AS position FROM tuition360_lesson_templates WHERE curriculum_version_id = ? ORDER BY json_extract(payload, '$.order')").all(draftVersion.id);

  // A stale expectedRevision (one behind current) must be rejected as a conflict, not applied.
  const staleReorder = await handleCurriculumRequest(
    new Request(`https://tuition.example.invalid/api/curricula/${draftVersion.id}/lessons/reorder`, {
      method: "POST",
      headers,
      body: JSON.stringify({ orderedTemplateIds: [second.id, first.id], expectedRevision: revision - 1 }),
    }),
    environment, [draftVersion.id, "lessons", "reorder"], options,
  );
  assert.equal(staleReorder?.status, 409);
  const conflictBody = await staleReorder.json();
  assert.equal(conflictBody.error, "resource_conflict");
  assert.equal(conflictBody.revision, revision, "the conflict response reports the actual current revision");
  const orderAfterConflict = application.database.prepare("SELECT id, json_extract(payload, '$.order') AS position FROM tuition360_lesson_templates WHERE curriculum_version_id = ? ORDER BY json_extract(payload, '$.order')").all(draftVersion.id);
  assert.deepEqual(orderAfterConflict, orderBefore, "a stale reorder attempt must not silently corrupt the persisted order");

  // The same reorder replayed against the correct current revision succeeds.
  const freshReorder = await handleCurriculumRequest(
    new Request(`https://tuition.example.invalid/api/curricula/${draftVersion.id}/lessons/reorder`, {
      method: "POST",
      headers,
      body: JSON.stringify({ orderedTemplateIds: [second.id, first.id], expectedRevision: revision }),
    }),
    environment, [draftVersion.id, "lessons", "reorder"], options,
  );
  assert.equal(freshReorder?.status, 200);
  const orderAfterSuccess = application.database.prepare("SELECT id, json_extract(payload, '$.order') AS position FROM tuition360_lesson_templates WHERE curriculum_version_id = ? ORDER BY json_extract(payload, '$.order')").all(draftVersion.id);
  assert.equal(orderAfterSuccess[0].id, second.id);
  assert.equal(orderAfterSuccess[1].id, first.id);
});

test("a GET with no path segments is not intercepted — falls through to the generic bulk resource read", async () => {
  const response = await handleCurriculumRequest(
    new Request("https://tuition.example.invalid/api/curricula"),
    { ...baseEnvironment, DB: undefined },
    [],
  );
  assert.equal(response, null);
});
