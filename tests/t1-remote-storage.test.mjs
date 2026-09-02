import assert from "node:assert/strict";
import test from "node:test";

import { extractTuition360Resource } from "../app/data/api-contract.ts";
import { RemoteStorageAdapter } from "../app/data/remote-storage.ts";
import { EduTrackRepository } from "../app/data/repository.ts";
import { buildSeedDatabase } from "../app/data/seed.ts";
import { MemoryStorageAdapter } from "../app/data/storage.ts";
import { EduTrackService } from "../app/services/edu-track-service.ts";

test("production remote storage uses the guardian domain command for primary changes", async () => {
  const nativeRequest = globalThis.Request;
  const nativeFetch = globalThis.fetch;
  const serverRepository = new EduTrackRepository(new MemoryStorageAdapter(buildSeedDatabase()));
  const serverService = new EduTrackService(serverRepository);
  const calls = [];
  let serverRevision = 0;

  globalThis.Request = class RelativeRequest extends nativeRequest {
    constructor(input, init) {
      super(typeof input === "string" && input.startsWith("/") ? `https://tuition.example.invalid${input}` : input, init);
    }
  };
  globalThis.fetch = async (input) => {
    const request = input instanceof globalThis.Request ? input : new globalThis.Request(input);
    const body = await request.clone().json();
    const path = new URL(request.url).pathname;
    calls.push({ path, expectedRevision: body.expectedRevision });
    const match = path.match(/^\/api\/students\/([^/]+)\/guardians\/([^/]+)$/);
    if (!match || request.method !== "POST" || typeof body.isPrimary !== "boolean") {
      return new Response("Not found", { status: 404 });
    }
    assert.equal(body.expectedRevision, serverRevision);
    serverService.linkExistingGuardian(match[1], match[2], body.isPrimary);
    serverRevision += 1;
    const envelope = extractTuition360Resource(serverRepository.getSnapshot(), "students");
    return Response.json({ resource: "students", revision: serverRevision, payload: envelope.payload });
  };

  try {
    const remote = new RemoteStorageAdapter(new MemoryStorageAdapter(buildSeedDatabase()));
    const repository = new EduTrackRepository(remote);
    new EduTrackService(repository).linkExistingGuardian("STU-0001", "GRD-family", true);

    for (let attempt = 0; attempt < 50 && calls.length < 2; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    assert.equal(remote.getLastError(), null);
    assert.deepEqual(calls, [
      { path: "/api/students/STU-0001/guardians/GRD-family", expectedRevision: 0 },
    ]);
    assert.deepEqual(
      serverRepository.studentGuardianLinksForStudent("STU-0001").map((link) => ({ guardianId: link.guardianId, isPrimary: link.isPrimary })),
      [
        { guardianId: "GRD-j", isPrimary: false },
        { guardianId: "GRD-family", isPrimary: true },
      ],
    );
  } finally {
    globalThis.Request = nativeRequest;
    globalThis.fetch = nativeFetch;
  }
});
