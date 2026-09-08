import assert from "node:assert/strict";
import test from "node:test";

import { extractTuition360Resource, TUITION360_RESOURCES } from "../app/data/api-contract.ts";
import { RemoteStorageAdapter } from "../app/data/remote-storage.ts";
import { EduTrackRepository } from "../app/data/repository.ts";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { EduTrackService } from "../app/services/edu-track-service.ts";

test("production remote storage uses the T2 screening command and atomic completion handoff", async () => {
  const nativeRequest = globalThis.Request;
  const nativeFetch = globalThis.fetch;
  const serverRepository = new EduTrackRepository(new MemoryStorageAdapter(buildSeedDatabase()));
  const serverService = new EduTrackService(serverRepository);
  const revisions = new Map(TUITION360_RESOURCES.map((resource) => [resource, 0]));
  const calls = [];

  globalThis.Request = class RelativeRequest extends nativeRequest {
    constructor(input, init) {
      super(typeof input === "string" && input.startsWith("/") ? `https://tuition.example.invalid${input}` : input, init);
    }
  };
  globalThis.fetch = async (input) => {
    const request = input instanceof globalThis.Request ? input : new globalThis.Request(input);
    const path = new URL(request.url).pathname;
    const body = await request.clone().json();
    calls.push(path);

    if (path === "/api/screenings" && request.method === "POST") {
      assert.equal(body.expectedRevision, revisions.get("screenings"));
      serverService.startScreening(body.screening.studentId, undefined, body.screening.id);
      revisions.set("screenings", revisions.get("screenings") + 1);
      const envelope = extractTuition360Resource(serverRepository.getSnapshot(), "screenings");
      return Response.json({ resource: "screenings", revision: revisions.get("screenings"), payload: envelope.payload });
    }

    if (path.match(/^\/api\/screenings\/[^/]+\/complete$/) && request.method === "POST") {
      for (const resource of ["screenings", "students", "enrolments", "reports"]) {
        assert.equal(body.expectedRevisions[resource], revisions.get(resource));
      }
      const screeningId = path.split("/")[3];
      serverService.completeScreening(screeningId, body.screening.scores, body.screening.observations);
      const responses = ["screenings", "students", "enrolments", "reports"].map((resource) => {
        revisions.set(resource, revisions.get(resource) + 1);
        const envelope = extractTuition360Resource(serverRepository.getSnapshot(), resource);
        return { resource, revision: revisions.get(resource), payload: envelope.payload };
      });
      return Response.json({ responses });
    }

    return new Response("Not found", { status: 404 });
  };

  try {
    const remote = new RemoteStorageAdapter(new MemoryStorageAdapter(buildSeedDatabase()));
    const repository = new EduTrackRepository(remote);
    const service = new EduTrackService(repository);
    const screeningId = service.startScreening("STU-0003", "STF-tan");
    await new Promise((resolve) => setTimeout(resolve, 0));
    service.completeScreening(screeningId, ["80", "80", "80", "80"], "Remote T2 completion.");
    for (let attempt = 0; attempt < 50; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(remote.getLastError(), null);
    assert.deepEqual(calls, ["/api/screenings", `/api/screenings/${screeningId}/complete`]);
    assert.equal(serverRepository.getSnapshot().assessmentSessions.find((session) => session.id === screeningId)?.status, "completed");
    assert.equal(serverRepository.getSnapshot().enrolments.find((item) => item.sourceScreeningId === screeningId)?.curriculumVersionId, "CV-acp-c-v1");
    assert.equal(serverRepository.getSnapshot().reportVersions.find((item) => item.sessionId === screeningId)?.recommendationCurriculumVersionId, "CV-acp-c-v1");
  } finally {
    globalThis.Request = nativeRequest;
    globalThis.fetch = nativeFetch;
  }
});

test("production remote storage uses typed Lesson commands without replacing history", async () => {
  const nativeRequest = globalThis.Request;
  const nativeFetch = globalThis.fetch;
  const serverRepository = new EduTrackRepository(new MemoryStorageAdapter(buildSeedDatabase()));
  const serverService = new EduTrackService(serverRepository);
  const revisions = new Map(TUITION360_RESOURCES.map((resource) => [resource, 0]));
  const calls = [];

  globalThis.Request = class RelativeRequest extends nativeRequest {
    constructor(input, init) {
      super(typeof input === "string" && input.startsWith("/") ? "https://tuition.example.invalid" + input : input, init);
    }
  };
  globalThis.fetch = async (input) => {
    const request = input instanceof globalThis.Request ? input : new globalThis.Request(input);
    const path = new URL(request.url).pathname;
    const body = await request.clone().json();
    calls.push(path);
    if (path === "/api/lessons/start" && request.method === "POST") {
      assert.deepEqual(body.expectedRevisions, { lessons: 0, enrolments: 0 });
      const beforeReviews = serverRepository.getSnapshot().reviews.filter((review) => review.enrolmentId === body.enrolmentId);
      serverService.startEnrolment(body.enrolmentId);
      revisions.set("lessons", revisions.get("lessons") + 1);
      revisions.set("enrolments", revisions.get("enrolments") + 1);
      const serverState = serverRepository.getSnapshot();
      const newReviews = serverState.reviews.filter((review) => review.enrolmentId === body.enrolmentId && !beforeReviews.some((item) => item.id === review.id));
      if (newReviews.length > 0) revisions.set("reviews", (revisions.get("reviews") ?? 0) + 1);
      return Response.json({
        responses: [
          {
            resource: "lessons",
            revision: revisions.get("lessons"),
            patch: {
              lessonSessions: serverState.lessonSessions.filter((session) => session.enrolmentId === body.enrolmentId),
              activityRecords: serverState.activityRecords.filter((record) => record.entityId === body.enrolmentId),
            },
          },
          {
            resource: "enrolments",
            revision: revisions.get("enrolments"),
            patch: {
              enrolments: serverState.enrolments.filter((enrolment) => enrolment.id === body.enrolmentId),
              activityRecords: [],
            },
          },
          {
            resource: "reviews",
            revision: revisions.get("reviews") ?? 0,
            patch: { reviews: newReviews, assessmentSessions: [], activityRecords: [] },
          },
        ],
      });
    }
    const complete = path.match(/^\/api\/lessons\/([^/]+)\/complete$/);
    if (complete && request.method === "POST") {
      assert.deepEqual(body.expectedRevisions, { lessons: 1, enrolments: 1 });
      serverService.completeLesson(complete[1], body.lesson);
      revisions.set("lessons", revisions.get("lessons") + 1);
      const serverState = serverRepository.getSnapshot();
      return Response.json({
        responses: [{
          resource: "lessons",
          revision: revisions.get("lessons"),
          patch: {
            lessonSessions: serverState.lessonSessions.filter((session) => session.enrolmentId === "ENR-k-2"),
            activityRecords: serverState.activityRecords.filter((record) => record.entityId === complete[1]),
          },
        }],
      });
    }
    return new Response("Not found", { status: 404 });
  };

  try {
    const initialCount = serverRepository.getSnapshot().lessonSessions.filter((session) => session.enrolmentId === "ENR-k-2").length;
    const remote = new RemoteStorageAdapter(new MemoryStorageAdapter(buildSeedDatabase()));
    const repository = new EduTrackRepository(remote);
    const service = new EduTrackService(repository);
    service.startEnrolment("ENR-k-2");
    for (let attempt = 0; attempt < 50 && calls.length < 1; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    const lesson = repository.getSnapshot().lessonSessions.find((session) => session.enrolmentId === "ENR-k-2" && session.status === "current");
    assert.ok(lesson);
    service.completeLesson(lesson.id, { activitiesConducted: ["Delivered"], teacherObservations: "Recorded", resultSummary: "Complete", issueTakeHome: false });
    for (let attempt = 0; attempt < 50; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(remote.getLastError(), null);
    assert.deepEqual(calls, ["/api/lessons/start", "/api/lessons/" + lesson.id + "/complete"]);
    assert.equal(serverRepository.getSnapshot().lessonSessions.filter((session) => session.enrolmentId === "ENR-k-2").length, initialCount);
    assert.equal(serverRepository.getSnapshot().lessonSessions.find((session) => session.id === lesson.id)?.status, "completed");
    // ENR-k-2 is seeded with no review rows (a screening-recommendation
    // enrolment, like completeScreening creates) -- starting it must backfill
    // its review scaffolding, and the client cache must reconcile the real,
    // server-assigned review ids rather than keeping none at all.
    const serverReviews = serverRepository.getSnapshot().reviews.filter((review) => review.enrolmentId === "ENR-k-2");
    assert.equal(serverReviews.length, 2, "starting an enrolment with no reviews must backfill them server-side");
    const clientReviews = repository.getSnapshot().reviews.filter((review) => review.enrolmentId === "ENR-k-2");
    assert.equal(clientReviews.length, 2, "the client cache must reconcile the backfilled reviews");
    assert.equal(repository.getSnapshot().lessonSessions.filter((session) => session.enrolmentId === "ENR-j-2").length, 12);
  } finally {
    globalThis.Request = nativeRequest;
    globalThis.fetch = nativeFetch;
  }
});

test("production remote storage saves Lesson progress through the typed PATCH command", async () => {
  const nativeRequest = globalThis.Request;
  const nativeFetch = globalThis.fetch;
  const serverRepository = new EduTrackRepository(new MemoryStorageAdapter(buildSeedDatabase()));
  const serverService = new EduTrackService(serverRepository, "STF-lim");
  const calls = [];

  globalThis.Request = class RelativeRequest extends nativeRequest {
    constructor(input, init) {
      super(typeof input === "string" && input.startsWith("/") ? `https://tuition.example.invalid${input}` : input, init);
    }
  };
  globalThis.fetch = async (input) => {
    const request = input instanceof globalThis.Request ? input : new globalThis.Request(input);
    const path = new URL(request.url).pathname;
    const body = await request.clone().json();
    calls.push(path);
    const lessonMatch = path.match(/^\/api\/lessons\/([^/]+)$/);
    if (lessonMatch && request.method === "PATCH") {
      assert.deepEqual(body.expectedRevisions, { lessons: 0, enrolments: 0 });
      serverService.saveLessonProgress(lessonMatch[1], body.lesson);
      const serverState = serverRepository.getSnapshot();
      return Response.json({
        responses: [{
          resource: "lessons",
          revision: 1,
          patch: {
            lessonSessions: serverState.lessonSessions.filter((session) => session.enrolmentId === "ENR-j-2"),
            activityRecords: serverState.activityRecords.filter((record) => record.entityId === lessonMatch[1]),
          },
        }],
      });
    }
    return new Response("Not found", { status: 404 });
  };

  try {
    const remote = new RemoteStorageAdapter(new MemoryStorageAdapter(buildSeedDatabase()));
    const repository = new EduTrackRepository(remote);
    const service = new EduTrackService(repository);
    const lesson = repository.getSnapshot().lessonSessions.find((session) => session.id === "ENR-j-2-LES-07");
    assert.ok(lesson);
    service.saveLessonProgress(lesson.id, {
      activitiesConducted: ["Guided practice"],
      teacherObservations: "Progress saved remotely.",
      resultSummary: "On track",
    });
    for (let attempt = 0; attempt < 50 && calls.length < 1; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(remote.getLastError(), null);
    assert.deepEqual(calls, [`/api/lessons/${lesson.id}`]);
    assert.equal(serverRepository.getSnapshot().lessonSessions.find((item) => item.id === lesson.id)?.status, "current");
    assert.equal(serverRepository.getSnapshot().lessonSessions.find((item) => item.id === lesson.id)?.teacherObservations, "Progress saved remotely.");
    assert.equal(repository.getSnapshot().lessonSessions.find((item) => item.id === lesson.id)?.status, "current");
  } finally {
    globalThis.Request = nativeRequest;
    globalThis.fetch = nativeFetch;
  }
});

async function assertRemoteLessonFailure(status) {
  const nativeRequest = globalThis.Request;
  const nativeFetch = globalThis.fetch;
  const authoritative = buildSeedDatabase();
  const authoritativeLesson = authoritative.lessonSessions.find((item) => item.id === "ENR-j-2-LES-07");
  authoritativeLesson.teacherObservations = "Authoritative server state";
  const remote = new RemoteStorageAdapter(new MemoryStorageAdapter(buildSeedDatabase()));
  const repository = new EduTrackRepository(remote);
  const service = new EduTrackService(repository);

  globalThis.Request = class RelativeRequest extends nativeRequest {
    constructor(input, init) {
      super(typeof input === "string" && input.startsWith("/") ? `https://tuition.example.invalid${input}` : input, init);
    }
  };
  globalThis.fetch = async (input) => {
    const request = input instanceof globalThis.Request ? input : new globalThis.Request(input);
    const path = new URL(request.url).pathname;
    if (request.method === "POST") return Response.json({ error: "simulated_failure" }, { status });
    const resource = path.slice("/api/".length);
    if (!TUITION360_RESOURCES.includes(resource)) return new Response("Not found", { status: 404 });
    const envelope = extractTuition360Resource(authoritative, resource);
    return Response.json({ resource, revision: 9, payload: envelope.payload });
  };

  try {
    const acknowledgement = service.completeLesson("ENR-j-2-LES-07", {
      activitiesConducted: ["Unsaved client activity"],
      teacherObservations: "Unsaved client note",
      issueTakeHome: false,
    });
    assert.equal(acknowledgement instanceof Promise, true);
    assert.equal(await acknowledgement, false);
    assert.equal(repository.getSnapshot().lessonSessions.find((item) => item.id === "ENR-j-2-LES-07").status, "current");
    assert.equal(repository.getSnapshot().lessonSessions.find((item) => item.id === "ENR-j-2-LES-07").teacherObservations, "Authoritative server state");
    assert.equal(remote.getLastError() instanceof Error, true);
  } finally {
    globalThis.Request = nativeRequest;
    globalThis.fetch = nativeFetch;
  }
}

test("production Lesson 409 does not acknowledge success and reconciles authoritative state", async () => {
  await assertRemoteLessonFailure(409);
});

test("production Lesson 500 does not acknowledge success and restores authoritative state", async () => {
  await assertRemoteLessonFailure(500);
});
