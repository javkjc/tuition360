import { TUITION360_RESOURCE_CONFIG, type Tuition360Resource } from "../app/data/api-contract";
import { createApplicationRuntimeLogger, type ApplicationAuditEvent } from "@zeren/reusable-auth/integration";
import { errorName } from "@zeren/reusable-auth/auth";
import { authorizeTuition360Request, type Tuition360AuthEnvironment } from "./integration/access-control/route-guard";
import { D1EduTrackRepository, payloadIntegrityLogFields } from "./repositories/d1-edutrack-repository";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function countRecords(value: unknown): number {
  if (!isRecord(value)) return 0;
  return Object.values(value).reduce<number>((total, collection) => total + (Array.isArray(collection) ? collection.length : 0), 0);
}

function countStatus(value: unknown, status: string): number {
  if (!isRecord(value)) return 0;
  return Object.values(value).reduce<number>((total, collection) => {
    if (!Array.isArray(collection)) return total;
    return total + collection.filter((entity) => isRecord(entity) && entity.status === status).length;
  }, 0);
}

function recordIndex(value: unknown): Map<string, string> {
  if (!isRecord(value)) return new Map();
  return new Map(Object.values(value).flatMap((collection) => {
    if (!Array.isArray(collection)) return [];
    return collection.flatMap((entity) => {
      if (!isRecord(entity) || typeof entity.id !== "string") return [];
      return [[entity.id, JSON.stringify(entity)] as const];
    });
  }));
}

function changedRecordIds(before: unknown, after: unknown): readonly string[] {
  const previous = recordIndex(before);
  const next = recordIndex(after);
  return [...new Set([...previous.keys(), ...next.keys()])].filter((id) => previous.get(id) !== next.get(id)).sort();
}

function auditAction(resource: Tuition360Resource, before: unknown, after: unknown): string | null {
  switch (resource) {
    case "dashboard": return null;
    case "students": return countRecords(after) > countRecords(before) ? "STUDENT_CREATED" : "STUDENT_UPDATED";
    case "curricula": return "CURRICULUM_UPDATED";
    case "enrolments": return countRecords(after) > countRecords(before) ? "ENROLMENT_CREATED" : "ENROLMENT_UPDATED";
    case "screenings": return countStatus(after, "completed") > countStatus(before, "completed") ? "SCREENING_COMPLETED" : "SCREENING_UPDATED";
    case "lessons": return countStatus(after, "completed") > countStatus(before, "completed") ? "LESSON_COMPLETED" : "LESSON_UPDATED";
    case "assignments": return countRecords(after) > countRecords(before) ? "TAKE_HOME_NOTE_CREATED" : "TAKE_HOME_NOTE_UPDATED";
    case "reviews": return countStatus(after, "completed") > countStatus(before, "completed") ? "REVIEW_COMPLETED" : "REVIEW_UPDATED";
    case "reports": return countStatus(after, "current") > countStatus(before, "current") ? "REPORT_PUBLISHED" : "REPORT_UPDATED";
  }
}

export function buildMutationAuditEvent(resource: Tuition360Resource, before: unknown, after: unknown): ApplicationAuditEvent | null {
  const action = auditAction(resource, before, after);
  if (action === null) return null;
  const changedIds = changedRecordIds(before, after);
  return {
    action,
    category: "APPLICATION",
    outcome: "SUCCESS",
    target: { type: resource, id: changedIds.length === 1 ? changedIds[0] : resource },
    before: { recordCount: countRecords(before) },
    after: { recordCount: countRecords(after) },
    metadata: { changedRecordIds: changedIds, changedRecordCount: changedIds.length },
  };
}

export async function handleResourceRequest(
  request: Request,
  environment: Tuition360AuthEnvironment,
  resource: Tuition360Resource,
): Promise<Response> {
  const configuration = TUITION360_RESOURCE_CONFIG[resource];
  if (request.method !== "GET" && request.method !== "PUT") {
    return new Response(null, { status: 405, headers: { Allow: configuration.managePermission === null ? "GET" : "GET, PUT" } });
  }
  if (request.method === "PUT") {
    return Response.json({ error: "resource_mutation_retired" }, { status: 410, headers: { Allow: "GET" } });
  }
  const permission = configuration.readPermission;
  if (permission === null) return new Response(null, { status: 405, headers: { Allow: "GET" } });
  const authorization = await authorizeTuition360Request(request, environment, permission);
  if (authorization instanceof Response) return authorization;
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });

  const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
  try {
    return Response.json(await repository.readResource(resource));
  } catch (error: unknown) {
    const logger = createApplicationRuntimeLogger({ requestId: authorization.requestId });
    logger.error({ event: "tuition360.resource.failed", fields: { resource, errorName: errorName(error), ...payloadIntegrityLogFields(error) } });
    return Response.json({ error: "resource_request_failed" }, { status: 500 });
  }
}
