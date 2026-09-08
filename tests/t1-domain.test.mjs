import assert from "node:assert/strict";
import test from "node:test";

import { buildSeedDatabase } from "../app/data/seed.ts";
import { EduTrackRepository } from "../app/data/repository.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { DomainError, EduTrackService } from "../app/services/edu-track-service.ts";

function makeRuntime() {
  const repo = new EduTrackRepository(new MemoryStorageAdapter(buildSeedDatabase()));
  return { repo, service: new EduTrackService(repo) };
}

test("student commands create and update a profile without changing enrolment history", () => {
  const { repo, service } = makeRuntime();

  const student = service.createStudent({
    name: "Rhea Calder",
    dateOfBirth: "2018-03-12",
    schoolLevel: "Primary 1",
    assignedTeacherId: "STF-tan",
    notes: "Prefers short, structured activities.",
  });

  assert.equal(student.name, "Rhea Calder");
  assert.equal(student.initial, "R");
  assert.equal(student.updatedAt, student.createdAt);

  const updated = service.updateStudent(student.id, {
    name: "Rhea Calder-Smith",
    schoolLevel: "Primary 2",
    notes: "Updated learning note.",
  });

  assert.equal(updated.name, "Rhea Calder-Smith");
  assert.equal(updated.initial, "R");
  assert.equal(updated.schoolLevel, "Primary 2");
  assert.notEqual(updated.updatedAt, student.updatedAt);
  assert.equal(repo.enrolmentsForStudent(student.id).length, 0);
});

test("typed mutations record the authenticated actor separately from assignment data", () => {
  const repo = new EduTrackRepository(new MemoryStorageAdapter(buildSeedDatabase()));
  const service = new EduTrackService(repo, "STF-authenticated");
  service.createEnrolment({
    studentId: "STU-0003",
    curriculumId: "CUR-fcp-a",
    curriculumVersionId: "CV-fcp-a-v3",
    teacherId: "STF-tan",
    startDate: "2026-09-01",
  });
  assert.equal(repo.getSnapshot().activityRecords[0].actorStaffId, "STF-authenticated");
  assert.equal(repo.getSnapshot().enrolments.at(-1)?.teacherId, "STF-tan");
});

test("guardian commands use normalized links and allow one guardian across students", () => {
  const { repo, service } = makeRuntime();
  const guardian = service.addGuardian("STU-0003", {
    name: "Morgan Calder",
    relationship: "Parent",
    email: "morgan.calder@example.invalid",
    phone: "+65 0000 0012",
    isPrimary: true,
  });

  service.linkExistingGuardian("STU-0001", guardian.id, false);

  assert.deepEqual(
    repo.guardiansForStudent("STU-0003").map((item) => item.id),
    [guardian.id, "GRD-a", "GRD-family"],
  );
  assert.deepEqual(
    repo.guardiansForStudent("STU-0001").map((item) => item.id),
    ["GRD-j", "GRD-family", guardian.id],
  );

  service.unlinkGuardian("STU-0001", guardian.id);
  assert.equal(repo.guardiansForStudent("STU-0001").some((item) => item.id === guardian.id), false);
  assert.equal(repo.guardiansForStudent("STU-0003").some((item) => item.id === guardian.id), true);
});

test("repository lookup helpers load one snapshot and omit unknown templates", () => {
  const database = buildSeedDatabase();
  let loads = 0;
  const storage = {
    load() {
      loads += 1;
      return database;
    },
    save() {},
  };
  const repo = new EduTrackRepository(storage);

  loads = 0;
  assert.equal(repo.guardianByStudent("STU-0001")?.id, "GRD-j");
  assert.equal(loads, 1);

  loads = 0;
  assert.deepEqual(
    repo.lessonTemplatesByIds(["CV-fcp-a-v3-TPL-01", "missing-template", "CV-fcp-a-v3-TPL-02"]).map((item) => item.id),
    ["CV-fcp-a-v3-TPL-01", "CV-fcp-a-v3-TPL-02"],
  );
  assert.equal(loads, 1);
});

test("enrolment commands pin the requested curriculum version and reject mismatched versions", () => {
  const { repo, service } = makeRuntime();
  const enrolment = service.createEnrolment({
    studentId: "STU-0003",
    curriculumId: "CUR-fcp-a",
    curriculumVersionId: "CV-fcp-a-v3",
    teacherId: "STF-tan",
    startDate: "2026-09-01",
  });

  assert.equal(enrolment.curriculumVersionId, "CV-fcp-a-v3");
  assert.equal(enrolment.status, "enrolled");

  assert.throws(
    () => service.createEnrolment({
      studentId: "STU-0003",
      curriculumId: "CUR-fcp-a",
      curriculumVersionId: "CV-fdp-b-v2",
      teacherId: "STF-tan",
      startDate: "2026-09-01",
    }),
    DomainError,
  );

  const updated = service.updateEnrolment(enrolment.id, {
    status: "in_progress",
    startDate: "2026-09-02",
  });
  assert.equal(updated.status, "in_progress");
  assert.equal(updated.curriculumVersionId, "CV-fcp-a-v3");
  assert.equal(repo.enrolmentById(enrolment.id).curriculumVersionId, "CV-fcp-a-v3");
});

test("student and enrolment commands fail safely for missing or cross-student records", () => {
  const { service } = makeRuntime();

  assert.throws(() => service.updateStudent("STU-nope", { name: "No one" }), DomainError);
  assert.throws(() => service.updateEnrolment("ENR-nope", { status: "cancelled" }), DomainError);
  assert.throws(() => service.unlinkGuardian("STU-0002", "GRD-j"), DomainError);
});
