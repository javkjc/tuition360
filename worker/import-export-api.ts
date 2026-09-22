import { isImportFileParseError, parseImportFile, type DataExchangeFormatAdapter } from "../app/lib/data-exchange/core";
import { isDataExchangeUploadError, readDataExchangeUpload } from "../app/lib/data-exchange/formats";
import { parseStudentImportRow, STUDENT_IMPORT_TEMPLATE_CSV } from "../app/lib/domain/student-import";
import { authorizeTuition360Request, type Tuition360AuthEnvironment } from "./integration/access-control/route-guard";
import { D1EduTrackRepository, payloadIntegrityLogFields } from "./repositories/d1-edutrack-repository";
import { handleT1Request } from "./t1-api";
import { createApplicationRuntimeLogger } from "@zeren/reusable-auth/integration";
import { errorName, type AccessIdentityConfiguration } from "@zeren/reusable-auth/auth";

type ImportAuthorizationOptions = Readonly<Pick<AccessIdentityConfiguration, "keySet" | "now">>;

const MAX_IMPORT_ROWS = 500;

/** Registry key for this dataset — see DATA_EXCHANGE_REGISTRY in app/lib/data-exchange/core.ts. */
const DATASET = "students";

interface JsonRecord {
  [key: string]: unknown;
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** One row's outcome, shared shape between preview (dry-run) and commit (real writes). */
type RowOutcome =
  | { readonly rowNumber: number; readonly status: "valid" | "invalid" | "duplicate"; readonly studentName: string | null; readonly message: string | null }
  | { readonly rowNumber: number; readonly status: "created" | "skipped" | "error"; readonly studentName: string | null; readonly studentId: string | null; readonly message: string | null };

/**
 * GET /api/import/students/template — the downloadable CSV template. No
 * write access needed to see the shape, but still requires being signed in
 * with at least read access so the template isn't a fully anonymous route.
 */
export async function handleStudentImportTemplate(request: Request, environment: Tuition360AuthEnvironment, authorizationOptions: ImportAuthorizationOptions = {}): Promise<Response> {
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
  const authorization = await authorizeTuition360Request(request, environment, "students.read", authorizationOptions);
  if (authorization instanceof Response) return authorization;
  return new Response(STUDENT_IMPORT_TEMPLATE_CSV, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": "attachment; filename=\"tuition360-students-template.csv\"",
      "Cache-Control": "no-store",
    },
  });
}

async function parseRows(content: string | ArrayBuffer, format: DataExchangeFormatAdapter): Promise<{ rowResults: ReturnType<typeof parseStudentImportRow>[] } | { parseError: string }> {
  const parsed = await parseImportFile(content, format, MAX_IMPORT_ROWS);
  if (isImportFileParseError(parsed)) return { parseError: parsed.parseError };
  const rowResults = parsed.rows.map((row, index) => parseStudentImportRow(row, index + 2)); // +2: header is row 1, data starts at row 2
  return { rowResults };
}

/**
 * POST /api/import/students/preview — parses and validates the uploaded CSV
 * against the exact same field-shape rules manual creation uses, plus a
 * live duplicate check against the real database (`studentNameDobExists`,
 * the same check `/api/students/exists` and the "Add student" form use).
 * Performs no writes.
 */
export async function handleStudentsImportPreview(request: Request, environment: Tuition360AuthEnvironment, authorizationOptions: ImportAuthorizationOptions = {}): Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const authorization = await authorizeTuition360Request(request, environment, "students.manage", authorizationOptions);
  if (authorization instanceof Response) return authorization;
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });

  const body = await request.json().catch(() => null);
  const upload = readDataExchangeUpload(body, DATASET);
  if (isDataExchangeUploadError(upload)) return Response.json({ error: upload.error }, { status: 400 });

  const parseResult = await parseRows(upload.content, upload.adapter);
  if ("parseError" in parseResult) return Response.json({ error: "invalid_import_file", message: parseResult.parseError }, { status: 400 });

  try {
    const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
    const outcomes: RowOutcome[] = [];
    for (const result of parseResult.rowResults) {
      if (!result.ok) {
        outcomes.push({ rowNumber: result.rowNumber, status: "invalid", studentName: null, message: result.error });
        continue;
      }
      const duplicate = await repository.studentNameDobExists(result.input.student.name, result.input.student.dateOfBirth, null);
      outcomes.push({
        rowNumber: result.rowNumber,
        status: duplicate ? "duplicate" : "valid",
        studentName: result.input.student.name,
        message: duplicate ? "A student with this name and date of birth already exists" : null,
      });
    }
    const summary = {
      totalRows: outcomes.length,
      validRows: outcomes.filter((item) => item.status === "valid").length,
      invalidRows: outcomes.filter((item) => item.status === "invalid").length,
      duplicateRows: outcomes.filter((item) => item.status === "duplicate").length,
    };
    return Response.json({ summary, rows: outcomes });
  } catch (error: unknown) {
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({
      event: "tuition360.import_students_preview.failed",
      fields: { errorName: errorName(error), ...payloadIntegrityLogFields(error) },
    });
    return Response.json({ error: "import_preview_failed" }, { status: 500 });
  }
}

/**
 * POST /api/import/students/commit — executes the import. Every row that
 * parses and is not a duplicate is created through the exact same route
 * handler manual creation uses (`handleT1Request`, i.e.
 * `EduTrackService.createStudent`/`addGuardian` via `mutateResource`) —
 * never a parallel bulk-write path. Rows commit one at a time (not one D1
 * transaction spanning the whole file): this repository has no primitive
 * for a multi-row atomic batch across independently-keyed student records,
 * so a row-by-row model is used instead, and every row's outcome — created,
 * skipped as a duplicate, or errored — is reported back. No row is ever
 * silently dropped.
 */
export async function handleStudentsImportCommit(request: Request, environment: Tuition360AuthEnvironment, authorizationOptions: ImportAuthorizationOptions = {}): Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const authorization = await authorizeTuition360Request(request, environment, "students.manage", { ...authorizationOptions, mutation: true });
  if (authorization instanceof Response) return authorization;
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });

  const body = await request.json().catch(() => null);
  const upload = readDataExchangeUpload(body, DATASET);
  if (isDataExchangeUploadError(upload)) return Response.json({ error: upload.error }, { status: 400 });

  const parseResult = await parseRows(upload.content, upload.adapter);
  if ("parseError" in parseResult) return Response.json({ error: "invalid_import_file", message: parseResult.parseError }, { status: 400 });

  try {
    const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
    let revision = (await repository.readResource("students")).revision;
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set("Content-Type", "application/json");
    const requestOrigin = new URL(request.url).origin;

    async function callStudentsRoute(path: string, jsonBody: unknown): Promise<{ status: number; body: JsonRecord | null }> {
      const syntheticRequest = new Request(`${requestOrigin}${path}`, {
        method: "POST",
        headers: requestHeaders,
        body: JSON.stringify(jsonBody),
      });
      const response = await handleT1Request(syntheticRequest, environment, authorizationOptions);
      const parsedBody = response ? await response.json().catch(() => null) : null;
      return { status: response?.status ?? 500, body: isRecord(parsedBody) ? parsedBody : null };
    }

    const outcomes: RowOutcome[] = [];
    for (const result of parseResult.rowResults) {
      if (!result.ok) {
        outcomes.push({ rowNumber: result.rowNumber, status: "error", studentName: null, studentId: null, message: result.error });
        continue;
      }
      const duplicate = await repository.studentNameDobExists(result.input.student.name, result.input.student.dateOfBirth, null);
      if (duplicate) {
        outcomes.push({ rowNumber: result.rowNumber, status: "skipped", studentName: result.input.student.name, studentId: null, message: "Skipped — a student with this name and date of birth already exists" });
        continue;
      }

      const studentResponse = await callStudentsRoute("/api/students", { student: result.input.student, expectedRevision: revision });
      if (studentResponse.status !== 200 || typeof studentResponse.body?.revision !== "number") {
        const message = typeof studentResponse.body?.message === "string" ? studentResponse.body.message : `Student creation failed (status ${studentResponse.status})`;
        outcomes.push({ rowNumber: result.rowNumber, status: "error", studentName: result.input.student.name, studentId: null, message });
        continue;
      }
      revision = studentResponse.body.revision;
      const createdStudents = studentResponse.body.payload;
      const createdStudentId = isRecord(createdStudents) && Array.isArray(createdStudents.students)
        ? createdStudents.students.find((item): item is JsonRecord => isRecord(item) && item.name === result.input.student.name && item.dateOfBirth === result.input.student.dateOfBirth)?.id
        : null;

      if (result.input.guardian && typeof createdStudentId === "string") {
        const guardianResponse = await callStudentsRoute(`/api/students/${createdStudentId}`, { guardian: result.input.guardian, expectedRevision: revision });
        if (guardianResponse.status === 200 && typeof guardianResponse.body?.revision === "number") {
          revision = guardianResponse.body.revision;
        } else {
          const message = typeof guardianResponse.body?.message === "string" ? guardianResponse.body.message : `Student created, but guardian creation failed (status ${guardianResponse.status})`;
          outcomes.push({ rowNumber: result.rowNumber, status: "error", studentName: result.input.student.name, studentId: typeof createdStudentId === "string" ? createdStudentId : null, message });
          continue;
        }
      }

      outcomes.push({ rowNumber: result.rowNumber, status: "created", studentName: result.input.student.name, studentId: typeof createdStudentId === "string" ? createdStudentId : null, message: null });
    }

    const summary = {
      totalRows: outcomes.length,
      created: outcomes.filter((item) => item.status === "created").length,
      skipped: outcomes.filter((item) => item.status === "skipped").length,
      errored: outcomes.filter((item) => item.status === "error").length,
    };
    return Response.json({ summary, rows: outcomes });
  } catch (error: unknown) {
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({
      event: "tuition360.import_students_commit.failed",
      fields: { errorName: errorName(error), ...payloadIntegrityLogFields(error) },
    });
    return Response.json({ error: "import_commit_failed" }, { status: 500 });
  }
}
