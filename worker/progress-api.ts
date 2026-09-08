import type { AccessIdentityConfiguration } from "@zeren/reusable-auth/auth";
import { createApplicationRuntimeLogger } from "@zeren/reusable-auth/integration";
import { getEnrolmentProgress, getStudentProgress } from "../app/data/progress";
import { authorizeTuition360Request, type Tuition360AuthEnvironment } from "./integration/access-control/route-guard";
import { D1EduTrackRepository, payloadIntegrityLogFields } from "./repositories/d1-edutrack-repository";

export const PROGRESS_READ_PERMISSIONS = [
  "students.read",
  "enrolments.read",
  "curricula.read",
  "screenings.read",
  "lessons.read",
  "take_home_notes.read",
  "reviews.read",
] as const;

export type ProgressResource = "student" | "enrolment";
type ProgressAuthorizationOptions = Readonly<Pick<AccessIdentityConfiguration, "keySet" | "now">>;

export async function handleProgressRequest(
  request: Request,
  environment: Tuition360AuthEnvironment,
  resource: ProgressResource,
  recordId: string,
  authorizationOptions: ProgressAuthorizationOptions = {},
): Promise<Response> {
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
  const authorization = await authorizeTuition360Request(request, environment, PROGRESS_READ_PERMISSIONS[0], authorizationOptions);
  if (authorization instanceof Response) return authorization;
  if (PROGRESS_READ_PERMISSIONS.slice(1).some((permission) => !authorization.actor.permissions.includes(permission))) {
    return Response.json({ error: "permission_denied" }, { status: 403 });
  }
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });

  try {
    const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
    if (resource === "student") {
      const database = await repository.loadStudentProgressSnapshot(recordId);
      if (!database.students.some((student) => student.id === recordId)) {
        return Response.json({ error: "student_not_found" }, { status: 404 });
      }
      return Response.json({ progress: getStudentProgress(database, recordId) });
    }

    const database = await repository.loadEnrolmentProgressSnapshot(recordId);
    const enrolment = database.enrolments.find((item) => item.id === recordId) ?? null;
    if (!enrolment) return Response.json({ error: "enrolment_not_found" }, { status: 404 });
    if (!database.students.some((student) => student.id === enrolment.studentId)) {
      return Response.json({ error: "enrolment_not_found" }, { status: 404 });
    }
    return Response.json({ progress: getEnrolmentProgress(database, enrolment) });
  } catch (error: unknown) {
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({
      event: "tuition360.progress.read_failed",
      fields: { resource, errorName: error instanceof Error ? error.name : "UnknownError", ...payloadIntegrityLogFields(error) },
    });
    return Response.json({ error: "progress_read_failed" }, { status: 500 });
  }
}
