import { CSV_FORMAT_ADAPTER, countByStatus, isImportFileParseError, parseImportFile, type DataExchangeFormatAdapter } from "../app/lib/data-exchange/core";
import { isDataExchangeUploadError, readDataExchangeUpload } from "../app/lib/data-exchange/formats";
import {
  CURRICULUM_IMPORT_TEMPLATE_CSV,
  groupCurriculumImportRows,
  parseCurriculumImportRow,
  type CurriculumImportLessonInput,
} from "../app/lib/domain/curriculum-import";
import { authorizeTuition360Request, type Tuition360AuthEnvironment } from "./integration/access-control/route-guard";
import { D1EduTrackRepository, payloadIntegrityLogFields } from "./repositories/d1-edutrack-repository";
import { handleCurriculumRequest } from "./curriculum-api";
import { createApplicationRuntimeLogger } from "@zeren/reusable-auth/integration";
import { errorName, type AccessIdentityConfiguration } from "@zeren/reusable-auth/auth";

/**
 * Z4 second data-exchange consumer — curriculum draft content. This handler
 * is deliberately NOT a copy of `import-export-api.ts`'s student flow with
 * names swapped: it groups many CSV rows into one curriculum (student import
 * is one row = one entity), and every write goes through
 * `handleCurriculumRequest` — the exact same route handler
 * `/api/curriculum/*` uses — never a parallel bulk-write path, exactly
 * mirroring how student import reuses `handleT1Request`. Only the CSV
 * parsing/row-limit step (`parseImportFile` + `CSV_FORMAT_ADAPTER`, from
 * app/lib/data-exchange/core.ts) is shared code with student import; the
 * rest is this dataset's own adapter, proving the boundary is real rather
 * than forced.
 */

type ImportAuthorizationOptions = Readonly<Pick<AccessIdentityConfiguration, "keySet" | "now">>;

const MAX_IMPORT_ROWS = 500;

/** Registry key for this dataset — see DATA_EXCHANGE_REGISTRY in app/lib/data-exchange/core.ts. */
const DATASET = "curriculum";

interface JsonRecord { [key: string]: unknown }

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type PreviewRowStatus = "valid" | "invalid" | "duplicate";
type CommitRowStatus = "created" | "skipped" | "error";

type RowOutcome<TStatus extends string> = Readonly<{
  readonly rowNumber: number;
  readonly status: TStatus;
  readonly curriculumCode: string | null;
  readonly lessonTitle: string | null;
  readonly curriculumId: string | null;
  readonly message: string | null;
}>;

/**
 * GET /api/import/curriculum/template — a downloadable CSV template showing
 * the grouped-rows shape (one curriculum, several lesson rows).
 */
export async function handleCurriculumImportTemplate(request: Request, environment: Tuition360AuthEnvironment, authorizationOptions: ImportAuthorizationOptions = {}): Promise<Response> {
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
  const authorization = await authorizeTuition360Request(request, environment, "curricula.read", authorizationOptions);
  if (authorization instanceof Response) return authorization;
  return new Response(CURRICULUM_IMPORT_TEMPLATE_CSV, {
    headers: {
      "Content-Type": CSV_FORMAT_ADAPTER.mimeType,
      "Content-Disposition": "attachment; filename=\"tuition360-curriculum-template.csv\"",
      "Cache-Control": "no-store",
    },
  });
}

async function parseRows(content: string | ArrayBuffer, format: DataExchangeFormatAdapter): Promise<{ readonly rowResults: ReturnType<typeof parseCurriculumImportRow>[] } | { readonly parseError: string }> {
  const parsed = await parseImportFile(content, format, MAX_IMPORT_ROWS);
  if (isImportFileParseError(parsed)) return { parseError: parsed.parseError };
  const rowResults = parsed.rows.map((row, index) => parseCurriculumImportRow(row, index + 2)); // +2: header is row 1, data starts at row 2
  return { rowResults };
}

/**
 * POST /api/import/curriculum/preview — parses and validates the uploaded
 * CSV, grouping rows by `curriculum_code`, and checks each group's code
 * against the live database the same way `/api/curriculum` creation would
 * reject it (a duplicate code). Performs no writes.
 */
export async function handleCurriculumImportPreview(request: Request, environment: Tuition360AuthEnvironment, authorizationOptions: ImportAuthorizationOptions = {}): Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const authorization = await authorizeTuition360Request(request, environment, "curricula.manage", authorizationOptions);
  if (authorization instanceof Response) return authorization;
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });

  const body = await request.json().catch(() => null);
  const upload = readDataExchangeUpload(body, DATASET);
  if (isDataExchangeUploadError(upload)) return Response.json({ error: upload.error }, { status: 400 });

  const parseResult = await parseRows(upload.content, upload.adapter);
  if ("parseError" in parseResult) return Response.json({ error: "invalid_import_file", message: parseResult.parseError }, { status: 400 });

  try {
    const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
    const database = await repository.load();
    const existingCodes = new Set(database.curriculumDefinitions.map((item) => item.code.toLowerCase()));

    const { groups, rowErrors } = groupCurriculumImportRows(parseResult.rowResults);
    const byRow = new Map<number, RowOutcome<PreviewRowStatus>>();
    for (const [rowNumber, error] of rowErrors) {
      byRow.set(rowNumber, { rowNumber, status: "invalid", curriculumCode: null, lessonTitle: null, curriculumId: null, message: error });
    }
    for (const group of groups) {
      const duplicate = existingCodes.has(group.curriculumCode.toLowerCase());
      const message = duplicate ? `A curriculum with code "${group.curriculumCode}" already exists` : null;
      for (const row of group.rows) {
        byRow.set(row.rowNumber, {
          rowNumber: row.rowNumber,
          status: duplicate ? "duplicate" : "valid",
          curriculumCode: group.curriculumCode,
          lessonTitle: row.lesson.title,
          curriculumId: null,
          message,
        });
      }
    }
    const rows = parseResult.rowResults.map((result) => byRow.get(result.rowNumber)!);
    const summary = { totalRows: rows.length, ...countByStatus(rows, ["valid", "invalid", "duplicate"] as const) };
    return Response.json({ summary, rows });
  } catch (error: unknown) {
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({
      event: "tuition360.import_curriculum_preview.failed",
      fields: { errorName: errorName(error), ...payloadIntegrityLogFields(error) },
    });
    return Response.json({ error: "import_preview_failed" }, { status: 500 });
  }
}

/**
 * POST /api/import/curriculum/commit — executes the import. Every curriculum
 * is created via `handleCurriculumRequest`'s `POST /api/curriculum` handler
 * (`EduTrackService.createCurriculum`, always a brand-new v1 draft — never an
 * existing draft or published version), and every lesson row is added via
 * the same handler's `POST /api/curriculum/:versionId/lessons`
 * (`EduTrackService.addLessonTemplate`). A `curriculum_code` that already
 * exists is skipped, not merged: this importer never writes into an existing
 * curriculum's draft.
 */
export async function handleCurriculumImportCommit(request: Request, environment: Tuition360AuthEnvironment, authorizationOptions: ImportAuthorizationOptions = {}): Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const authorization = await authorizeTuition360Request(request, environment, "curricula.manage", { ...authorizationOptions, mutation: true });
  if (authorization instanceof Response) return authorization;
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });

  const body = await request.json().catch(() => null);
  const upload = readDataExchangeUpload(body, DATASET);
  if (isDataExchangeUploadError(upload)) return Response.json({ error: upload.error }, { status: 400 });

  const parseResult = await parseRows(upload.content, upload.adapter);
  if ("parseError" in parseResult) return Response.json({ error: "invalid_import_file", message: parseResult.parseError }, { status: 400 });

  try {
    const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
    const initialDatabase = await repository.load();
    const existingCodes = new Set(initialDatabase.curriculumDefinitions.map((item) => item.code.toLowerCase()));
    let revision = (await repository.readResource("curricula")).revision;
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set("Content-Type", "application/json");
    const requestOrigin = new URL(request.url).origin;

    async function callCurriculumRoute(segments: readonly string[], jsonBody: unknown): Promise<{ status: number; body: JsonRecord | null }> {
      const path = segments.length > 0 ? `/api/curriculum/${segments.join("/")}` : "/api/curriculum";
      const syntheticRequest = new Request(`${requestOrigin}${path}`, {
        method: "POST",
        headers: requestHeaders,
        body: JSON.stringify(jsonBody),
      });
      const response = await handleCurriculumRequest(syntheticRequest, environment, segments, authorizationOptions);
      const parsedBody = response ? await response.json().catch(() => null) : null;
      return { status: response?.status ?? 500, body: isRecord(parsedBody) ? parsedBody : null };
    }

    const { groups, rowErrors } = groupCurriculumImportRows(parseResult.rowResults);
    const byRow = new Map<number, RowOutcome<CommitRowStatus>>();
    for (const [rowNumber, error] of rowErrors) {
      byRow.set(rowNumber, { rowNumber, status: "error", curriculumCode: null, lessonTitle: null, curriculumId: null, message: error });
    }

    for (const group of groups) {
      if (existingCodes.has(group.curriculumCode.toLowerCase())) {
        for (const row of group.rows) {
          byRow.set(row.rowNumber, {
            rowNumber: row.rowNumber, status: "skipped", curriculumCode: group.curriculumCode, lessonTitle: row.lesson.title, curriculumId: null,
            message: `Skipped — a curriculum with code "${group.curriculumCode}" already exists`,
          });
        }
        continue;
      }

      const createResponse = await callCurriculumRoute([], {
        name: group.curriculum.name,
        code: group.curriculumCode,
        description: group.curriculum.description,
        targetTier: group.curriculum.targetTier,
        relatedAssessmentDefinitionId: group.curriculum.relatedAssessmentDefinitionId,
        midReviewLessonNumber: group.curriculum.midReviewLessonNumber,
        expectedDurationWeeks: group.curriculum.expectedDurationWeeks,
        finalReviewRequirements: group.curriculum.finalReviewRequirements,
        expectedRevision: revision,
      });
      if (createResponse.status !== 200 || typeof createResponse.body?.revision !== "number") {
        const message = typeof createResponse.body?.message === "string" ? createResponse.body.message : `Curriculum creation failed (status ${createResponse.status})`;
        for (const row of group.rows) {
          byRow.set(row.rowNumber, { rowNumber: row.rowNumber, status: "error", curriculumCode: group.curriculumCode, lessonTitle: row.lesson.title, curriculumId: null, message });
        }
        continue;
      }
      revision = createResponse.body.revision;
      const payload = createResponse.body.payload;
      // Find the draft version belonging to the just-created definition by code.
      const definitionId = isRecord(payload) && Array.isArray(payload.curriculumDefinitions)
        ? payload.curriculumDefinitions.find((item): item is JsonRecord => isRecord(item) && item.code === group.curriculumCode)?.id
        : null;
      const draftVersion = isRecord(payload) && Array.isArray(payload.curriculumVersions) && typeof definitionId === "string"
        ? payload.curriculumVersions.find((item): item is JsonRecord => isRecord(item) && item.definitionId === definitionId && item.status === "draft")
        : null;
      const resolvedVersionId = typeof draftVersion?.id === "string" ? draftVersion.id : null;
      const curriculumId = typeof definitionId === "string" ? definitionId : null;

      if (!resolvedVersionId) {
        for (const row of group.rows) {
          byRow.set(row.rowNumber, { rowNumber: row.rowNumber, status: "error", curriculumCode: group.curriculumCode, lessonTitle: row.lesson.title, curriculumId, message: "Curriculum was created but its draft version could not be located" });
        }
        continue;
      }

      for (const row of group.rows) {
        const lessonResponse = await callCurriculumRoute([resolvedVersionId, "lessons"], lessonRequestBody(row.lesson, revision));
        if (lessonResponse.status === 200 && typeof lessonResponse.body?.revision === "number") {
          revision = lessonResponse.body.revision;
          byRow.set(row.rowNumber, { rowNumber: row.rowNumber, status: "created", curriculumCode: group.curriculumCode, lessonTitle: row.lesson.title, curriculumId, message: null });
        } else {
          const message = typeof lessonResponse.body?.message === "string" ? lessonResponse.body.message : `Lesson template creation failed (status ${lessonResponse.status})`;
          byRow.set(row.rowNumber, { rowNumber: row.rowNumber, status: "error", curriculumCode: group.curriculumCode, lessonTitle: row.lesson.title, curriculumId, message });
        }
      }
    }

    const rows = parseResult.rowResults.map((result) => byRow.get(result.rowNumber)!);
    const summary = { totalRows: rows.length, ...countByStatus(rows, ["created", "skipped", "error"] as const) };
    return Response.json({ summary, rows });
  } catch (error: unknown) {
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({
      event: "tuition360.import_curriculum_commit.failed",
      fields: { errorName: errorName(error), ...payloadIntegrityLogFields(error) },
    });
    return Response.json({ error: "import_commit_failed" }, { status: 500 });
  }
}

function lessonRequestBody(lesson: CurriculumImportLessonInput, expectedRevision: number): JsonRecord {
  return {
    title: lesson.title,
    overview: lesson.overview,
    objectives: lesson.objectives,
    plannedActivities: lesson.plannedActivities,
    expectedRevision,
  };
}
