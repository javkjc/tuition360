import assert from "node:assert/strict";
import test from "node:test";

import { extractTuition360Resource, TUITION360_RESOURCES } from "../app/data/api-contract.ts";
import { RemoteStorageAdapter } from "../app/data/remote-storage.ts";
import { EduTrackRepository } from "../app/data/repository.ts";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { EduTrackService } from "../app/services/edu-track-service.ts";

async function settle() {
  for (let index = 0; index < 80; index += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

test("production take-home note commands acknowledge only after add and edit", async () => {
  const nativeRequest = globalThis.Request;
  const nativeFetch = globalThis.fetch;
  const serverRepository = new EduTrackRepository(new MemoryStorageAdapter(buildSeedDatabase()));
  const serverService = new EduTrackService(serverRepository, "STF-tan");
  const revision = 0;
  const calls = [];
  globalThis.Request = class RelativeRequest extends nativeRequest {
    constructor(input, init) { super(typeof input === "string" && input.startsWith("/") ? `https://tuition.example.invalid${input}` : input, init); }
  };
  globalThis.fetch = async (input) => {
    const request = input instanceof globalThis.Request ? input : new globalThis.Request(input);
    const path = new URL(request.url).pathname;
    const body = await request.clone().json();
    calls.push(path);
    if (path === "/api/take-home-notes" && request.method === "POST") {
      assert.equal(body.expectedRevision, revision);
      serverService.addTakeHomeNote(body.note.lessonSessionId, body.note);
      const note = serverRepository.getSnapshot().takeHomeNotes[0];
      return Response.json({ resource: "assignments", revision: 1, patch: { takeHomeNotes: [note], activityRecords: [] } });
    }
    const update = path.match(/^\/api\/take-home-notes\/([^/]+)$/);
    if (update && request.method === "PATCH") {
      const note = serverRepository.getSnapshot().takeHomeNotes.find((item) => item.id === update[1]);
      assert.ok(note);
      serverService.editTakeHomeNote(update[1], body.note);
      const next = serverRepository.getSnapshot().takeHomeNotes.find((item) => item.id === update[1]);
      return Response.json({ resource: "assignments", revision: 2, patch: { takeHomeNotes: [next], activityRecords: [] } });
    }
    return new Response("Not found", { status: 404 });
  };
  try {
    const remote = new RemoteStorageAdapter(new MemoryStorageAdapter(buildSeedDatabase()));
    const repository = new EduTrackRepository(remote);
    const service = new EduTrackService(repository);
    const created = await service.addTakeHomeNote("ENR-j-2-LES-06", { note: "Practise the words." });
    assert.ok(created);
    await settle();
    const note = repository.getSnapshot().takeHomeNotes[0];
    assert.ok(note);
    const updated = await service.editTakeHomeNote(note.id, { note: "Practise the words twice." });
    assert.ok(updated);
    await settle();
    assert.deepEqual(calls, ["/api/take-home-notes", `/api/take-home-notes/${note.id}`]);
    assert.equal(repository.getSnapshot().takeHomeNotes[0].note, "Practise the words twice.");
    assert.equal(repository.getSnapshot().enrolments.find((item) => item.id === "ENR-j-2").status, "in_progress");
  } finally {
    globalThis.Request = nativeRequest;
    globalThis.fetch = nativeFetch;
  }
});

async function assertRemoteNoteFailure(status) {
  const nativeRequest = globalThis.Request;
  const nativeFetch = globalThis.fetch;
  const authoritative = buildSeedDatabase();
  const remote = new RemoteStorageAdapter(new MemoryStorageAdapter(buildSeedDatabase()));
  const repository = new EduTrackRepository(remote);
  const service = new EduTrackService(repository);
  globalThis.Request = class RelativeRequest extends nativeRequest {
    constructor(input, init) { super(typeof input === "string" && input.startsWith("/") ? `https://tuition.example.invalid${input}` : input, init); }
  };
  globalThis.fetch = async (input) => {
    const request = input instanceof globalThis.Request ? input : new globalThis.Request(input);
    const path = new URL(request.url).pathname;
    if (request.method !== "GET") return Response.json({ error: "simulated_failure" }, { status });
    const resource = path.slice("/api/".length);
    if (!TUITION360_RESOURCES.includes(resource)) return new Response("Not found", { status: 404 });
    const envelope = extractTuition360Resource(authoritative, resource);
    return Response.json({ resource, revision: 9, payload: envelope.payload });
  };
  try {
    const acknowledgement = service.addTakeHomeNote("ENR-j-2-LES-06", { note: "Unsaved work" });
    assert.equal(acknowledgement instanceof Promise, true);
    assert.equal(await acknowledgement, null);
    await settle();
    assert.equal(repository.getSnapshot().takeHomeNotes.length, 0);
    assert.equal(remote.getLastError() instanceof Error, true);
  } finally {
    globalThis.Request = nativeRequest;
    globalThis.fetch = nativeFetch;
  }
}

test("production take-home note 409 does not acknowledge success", async () => {
  await assertRemoteNoteFailure(409);
});

test("production take-home note 500 does not acknowledge success", async () => {
  await assertRemoteNoteFailure(500);
});

test("production review commands preserve draft state and finalize the report handoff", async () => {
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
    const body = await request.clone().json();
    const before = serverRepository.getSnapshot();
    const reviewId = path.split("/")[3];
    if (request.method === "POST" && path.endsWith("/start")) serverService.startReview(reviewId, body.revision);
    else if (request.method === "PATCH") serverService.updateReview(reviewId, { scores: body.review.scores, observations: body.review.observations, outcome: body.review.outcome, recommendation: body.review.recommendation, expectedRevision: body.revision });
    else if (request.method === "POST" && path.endsWith("/complete")) serverService.completeReview(reviewId, body.review.scores, body.review.observations, { outcome: body.review.outcome, recommendation: body.review.recommendation, expectedRevision: body.revision });
    else return new Response("Not found", { status: 404 });
    const after = serverRepository.getSnapshot();
    const changed = (beforeItems, afterItems) => afterItems.filter((item) => JSON.stringify(beforeItems.find((candidate) => candidate.id === item.id)) !== JSON.stringify(item));
    const reviewChanges = changed(before.reviews, after.reviews);
    const sessionChanges = changed(before.assessmentSessions, after.assessmentSessions).filter((item) => item.kind !== "screening");
    const activityChanges = changed(before.activityRecords, after.activityRecords);
    const responses = [{ resource: "reviews", revision: body.revision + 1, patch: { reviews: reviewChanges, assessmentSessions: sessionChanges, activityRecords: activityChanges } }];
    const reports = changed(before.reportVersions, after.reportVersions);
    if (reports.length > 0) responses.push({ resource: "reports", revision: 1, patch: { reportVersions: reports, reportShares: [], parentDecisions: [], activityRecords: [] } });
    const enrolments = changed(before.enrolments, after.enrolments);
    if (enrolments.length > 0) responses.push({ resource: "enrolments", revision: 1, patch: { enrolments, activityRecords: [] } });
    return Response.json({ responses });
  };
  try {
    const remote = new RemoteStorageAdapter(new MemoryStorageAdapter(buildSeedDatabase()));
    const repository = new EduTrackRepository(remote);
    const service = new EduTrackService(repository);
    const review = repository.reviewById("REV-r-e1-final");
    assert.ok(review);
    service.startReview("REV-r-e1-final", review.revision ?? 1);
    await settle();
    const started = repository.reviewById("REV-r-e1-final");
    assert.equal(started?.status, "in_progress");
    await service.updateReview("REV-r-e1-final", { scores: ["80", "82", "78", "84"], observations: "Draft observations", outcome: "completed", recommendation: "Continue", expectedRevision: started?.revision ?? 0 });
    await settle();
    const draft = repository.reviewById("REV-r-e1-final");
    assert.equal(draft?.observations, "Draft observations");
    await service.completeReview("REV-r-e1-final", ["80", "82", "78", "84"], "Final observations", { outcome: "completed", recommendation: "Continue", expectedRevision: draft?.revision });
    await settle();
    assert.deepEqual(calls, ["/api/reviews/REV-r-e1-final/start", "/api/reviews/REV-r-e1-final", "/api/reviews/REV-r-e1-final/complete"]);
    assert.equal(repository.reviewById("REV-r-e1-final")?.status, "completed");
    assert.equal(repository.enrolmentById("ENR-r-1")?.status, "completed");
    assert.equal(repository.getSnapshot().reportVersions.filter((report) => report.reviewId === "REV-r-e1-final").length, 1);
  } finally {
    globalThis.Request = nativeRequest;
    globalThis.fetch = nativeFetch;
  }
});

test("production review completion 409 reconciles without acknowledging completion", async () => {
  const nativeRequest = globalThis.Request;
  const nativeFetch = globalThis.fetch;
  const authoritative = new EduTrackRepository(new MemoryStorageAdapter(buildSeedDatabase()));
  const authoritativeService = new EduTrackService(authoritative, "STF-tan");
  globalThis.Request = class RelativeRequest extends nativeRequest {
    constructor(input, init) { super(typeof input === "string" && input.startsWith("/") ? `https://tuition.example.invalid${input}` : input, init); }
  };
  globalThis.fetch = async (input) => {
    const request = input instanceof globalThis.Request ? input : new globalThis.Request(input);
    const path = new URL(request.url).pathname;
    if (request.method === "GET") {
      const resource = path.slice("/api/".length);
      const envelope = extractTuition360Resource(authoritative.getSnapshot(), resource);
      return Response.json({ resource, revision: resource === "reviews" ? 2 : 0, payload: envelope.payload });
    }
    const body = await request.clone().json();
    const reviewId = path.split("/")[3];
    if (request.method === "POST" && path.endsWith("/start")) {
      authoritativeService.startReview(reviewId, body.revision);
      const next = authoritative.getSnapshot();
      return Response.json({ responses: [{
        resource: "reviews",
        revision: 2,
        patch: {
          reviews: [next.reviews.find((review) => review.id === reviewId)],
          assessmentSessions: [next.assessmentSessions.find((session) => session.id === next.reviews.find((review) => review.id === reviewId)?.sessionId)],
          activityRecords: [next.activityRecords[0]],
        },
      }] });
    }
    if (request.method === "POST" && path.endsWith("/complete")) {
      assert.deepEqual(body.expectedRevisions, { reviews: 2, reports: 0, enrolments: 0 });
      return Response.json({ error: "resource_conflict", revisions: { reviews: 3 } }, { status: 409 });
    }
    return new Response("Not found", { status: 404 });
  };
  try {
    const remote = new RemoteStorageAdapter(new MemoryStorageAdapter(buildSeedDatabase()));
    const repository = new EduTrackRepository(remote);
    const service = new EduTrackService(repository);
    service.startReview("REV-r-e1-final", 1);
    await settle();
    const started = repository.reviewById("REV-r-e1-final");
    assert.equal(started?.status, "in_progress");
    const result = await service.completeReview("REV-r-e1-final", ["80", "82", "78", "84"], "Rejected completion", { outcome: "completed", recommendation: "No commit", expectedRevision: started?.revision });
    assert.equal(result, false);
    await settle();
    assert.equal(repository.reviewById("REV-r-e1-final")?.status, "in_progress");
    assert.equal(repository.enrolmentById("ENR-r-1")?.status, "in_progress");
    assert.equal(repository.getSnapshot().reportVersions.filter((report) => report.reviewId === "REV-r-e1-final").length, 0);
    assert.equal(remote.getLastError() instanceof Error, true);
  } finally {
    globalThis.Request = nativeRequest;
    globalThis.fetch = nativeFetch;
  }
});
