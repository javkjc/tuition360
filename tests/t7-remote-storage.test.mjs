import assert from "node:assert/strict";
import test from "node:test";

import { RemoteStorageAdapter } from "../app/data/remote-storage.ts";
import { extractTuition360Resource } from "../app/data/api-contract.ts";
import { EduTrackRepository } from "../app/data/repository.ts";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { EduTrackService } from "../app/services/edu-track-service.ts";

async function settle() {
  for (let index = 0; index < 80; index += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

test("demo and production adapters share next-curriculum eligibility, version pinning, and idempotence", async () => {
  const nativeRequest = globalThis.Request;
  const nativeFetch = globalThis.fetch;
  const serverRepository = new EduTrackRepository(new MemoryStorageAdapter(buildSeedDatabase()));
  const serverService = new EduTrackService(serverRepository, "STF-tan");
  const calls = [];
  globalThis.Request = class RelativeRequest extends nativeRequest {
    constructor(input, init) { super(typeof input === "string" && input.startsWith("/") ? `https://tuition.example.invalid${input}` : input, init); }
  };
  globalThis.fetch = async (input) => {
    const request = input instanceof globalThis.Request ? input : new globalThis.Request(input);
    const path = new URL(request.url).pathname;
    calls.push(path);
    assert.equal(path, "/api/enrolments/ENR-j-1/next");
    const body = await request.clone().json();
    assert.equal(body.studentId, "STU-0001");
    assert.equal(body.enrolmentId, "ENR-t7");
    assert.equal(body.sourceReviewId, "REV-j-e1-final");
    assert.equal(body.curriculumId, "CUR-acp-c");
    assert.equal(body.curriculumVersionId, "CV-acp-c-v1");
    assert.equal(body.teacherId, "STF-tan");
    assert.deepEqual(body.expectedRevisions, { enrolments: 0, reviews: 0 });
    const before = serverRepository.getSnapshot();
    const next = await serverService.createNextEnrolment(body.previousEnrolmentId ?? "ENR-j-1", body.sourceReviewId, { curriculumId: body.curriculumId, curriculumVersionId: body.curriculumVersionId, studentId: body.studentId, teacherId: body.teacherId, enrolmentId: body.enrolmentId });
    const after = serverRepository.getSnapshot();
    const newReviews = after.reviews.filter((item) => !before.reviews.some((candidate) => candidate.id === item.id));
    assert.equal(newReviews.length, 2, "next enrolment must be scaffolded with its own mid/final review rows");
    return Response.json({
      responses: [
        { resource: "enrolments", revision: 1, patch: { enrolments: [next], activityRecords: after.activityRecords.filter((item) => !before.activityRecords.some((candidate) => candidate.id === item.id)) } },
        { resource: "reviews", revision: 1, patch: { reviews: newReviews, assessmentSessions: [], activityRecords: [] } },
      ],
    });
  };
  try {
    const remote = new RemoteStorageAdapter(new MemoryStorageAdapter(buildSeedDatabase()));
    const repository = new EduTrackRepository(remote);
    const service = new EduTrackService(repository);
    const next = await service.createNextEnrolment("ENR-j-1", "REV-j-e1-final", { curriculumId: "CUR-acp-c", curriculumVersionId: "CV-acp-c-v1", enrolmentId: "ENR-t7" });
    await settle();
    assert.equal(next.previousEnrolmentId, "ENR-j-1");
    assert.equal(repository.getSnapshot().enrolments.filter((item) => item.previousEnrolmentId === "ENR-j-1").length, 1);
    assert.equal(repository.getSnapshot().reviews.filter((item) => item.enrolmentId === next.id).length, 2, "client cache must reconcile the server-assigned review rows, not keep its own optimistic guess");
    const repeated = await service.createNextEnrolment("ENR-j-1", "REV-j-e1-final", { curriculumId: "CUR-acp-c", curriculumVersionId: "CV-acp-c-v1" });
    assert.equal(repeated.id, next.id);
    assert.deepEqual(calls, ["/api/enrolments/ENR-j-1/next"]);
  } finally {
    globalThis.Request = nativeRequest;
    globalThis.fetch = nativeFetch;
  }
});

test("remote full-resource parsing rejects unknown activity types", async () => {
  const nativeRequest = globalThis.Request;
  const nativeFetch = globalThis.fetch;
  const seed = buildSeedDatabase();
  const invalidActivity = { ...seed.activityRecords[0], type: "unknown_activity" };
  globalThis.Request = class RelativeRequest extends nativeRequest {
    constructor(input, init) { super(typeof input === "string" && input.startsWith("/") ? `https://tuition.example.invalid${input}` : input, init); }
  };
  globalThis.fetch = async (input) => {
    const request = input instanceof globalThis.Request ? input : new globalThis.Request(input);
    const resource = new URL(request.url).pathname.split("/").at(-1);
    const envelope = extractTuition360Resource(seed, resource);
    const payload = resource === "dashboard" ? { activityRecords: [invalidActivity] } : envelope.payload;
    return Response.json({ resource, revision: 1, payload });
  };
  try {
    const remote = new RemoteStorageAdapter(new MemoryStorageAdapter(seed));
    assert.equal(await remote.hydrate(), false);
    assert.equal(remote.getLastError()?.message, "Invalid dashboard resource response");
  } finally {
    globalThis.Request = nativeRequest;
    globalThis.fetch = nativeFetch;
  }
});
