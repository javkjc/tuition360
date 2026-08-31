import { emptyDatabase, isEduTrackDatabase } from "../app/data/storage.ts";
import { requireStateAuthorization, type Tuition360AuthModuleAdapter } from "./integration/access-control/route-guard.ts";
import { assertSameOriginMutation } from "@zeren/reusable-auth/security/request-security";

const SNAPSHOT_ID = "tuition360:default";

interface SnapshotRow {
  readonly snapshot_id: string;
  readonly revision: number;
  readonly payload: string;
}

interface StateWrite {
  readonly expectedRevision: number;
  readonly payload: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseStateWrite(value: unknown): StateWrite | null {
  if (!isRecord(value)) return null;
  const expectedRevision = value.expectedRevision;
  if (typeof expectedRevision !== "number" || !Number.isInteger(expectedRevision) || expectedRevision < 0) return null;
  if (!isEduTrackDatabase(value.payload)) return null;
  return {
    expectedRevision,
    payload: value.payload,
  };
}

async function readSnapshot(database: D1Database): Promise<SnapshotRow | null> {
  return database
    .prepare(
      "SELECT snapshot_id, revision, payload FROM tuition360_snapshots WHERE snapshot_id = ? LIMIT 1",
    )
    .bind(SNAPSHOT_ID)
    .first<SnapshotRow>();
}

async function readState(database: D1Database): Promise<{ readonly revision: number; readonly payload: unknown }> {
  const row = await readSnapshot(database);
  if (!row) return { revision: 0, payload: emptyDatabase() };
  const payload: unknown = JSON.parse(row.payload);
  if (!isEduTrackDatabase(payload)) throw new Error("Stored Tuition360 snapshot is invalid");
  return { revision: row.revision, payload };
}

function methodNotAllowed(): Response {
  return new Response(null, { status: 405, headers: { Allow: "GET, PUT" } });
}

function conflict(revision: number): Response {
  return Response.json({ error: "state_conflict", revision }, { status: 409 });
}

export async function handleStateRequest(
  request: Request,
  database: D1Database | undefined,
  authModule?: Tuition360AuthModuleAdapter,
): Promise<Response> {
  const authorizationResponse = await requireStateAuthorization(request, authModule);
  if (authorizationResponse) return authorizationResponse;
  if (!database) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });
  if (request.method === "GET") return Response.json(await readState(database));
  if (request.method !== "PUT") return methodNotAllowed();
  try {
    assertSameOriginMutation(request);
  } catch (error: unknown) {
    if (error instanceof Error && error.name === "CrossOriginRequestError") {
      return Response.json({ error: "cross_origin_request" }, { status: 403 });
    }
    throw error;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch (error: unknown) {
    if (error instanceof SyntaxError) return Response.json({ error: "invalid_state_request" }, { status: 400 });
    throw error;
  }

  const write = parseStateWrite(body);
  if (!write) return Response.json({ error: "invalid_state_request" }, { status: 400 });

  const current = await readSnapshot(database);
  const currentRevision = current?.revision ?? 0;
  if (currentRevision !== write.expectedRevision) return conflict(currentRevision);

  const nextRevision = currentRevision + 1;
  const timestamp = new Date().toISOString();
  const serialized = JSON.stringify(write.payload);

  if (current) {
    const result = await database
      .prepare(
        "UPDATE tuition360_snapshots SET revision = ?, payload = ?, updated_at = ? WHERE snapshot_id = ? AND revision = ?",
      )
      .bind(nextRevision, serialized, timestamp, SNAPSHOT_ID, currentRevision)
      .run();
    if (result.meta.changes !== 1) return conflict((await readState(database)).revision);
  } else {
    try {
      await database
        .prepare(
          "INSERT INTO tuition360_snapshots (snapshot_id, revision, payload, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
        )
        .bind(SNAPSHOT_ID, nextRevision, serialized, timestamp, timestamp)
        .run();
    } catch (error: unknown) {
      if (error instanceof Error && error.message.toLowerCase().includes("unique")) {
        return conflict((await readState(database)).revision);
      }
      throw error;
    }
  }

  return Response.json({ revision: nextRevision });
}
