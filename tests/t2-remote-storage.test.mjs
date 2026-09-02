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
