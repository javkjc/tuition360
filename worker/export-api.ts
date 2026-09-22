import type { DataExchangeExportRow } from "../app/lib/data-exchange/core";
import { resolveFormatAdapter } from "../app/lib/data-exchange/formats";
import { CURRICULUM_IMPORT_COLUMNS } from "../app/lib/domain/curriculum-import";
import { EXPORT_RESOURCE_METADATA, type ExportResourceId } from "../app/lib/domain/export-registry";
import type { EduTrackDatabase } from "../app/data/storage";
import { authorizeTuition360Request, type Tuition360AuthEnvironment } from "./integration/access-control/route-guard";
import { D1EduTrackRepository, payloadIntegrityLogFields } from "./repositories/d1-edutrack-repository";
import { createApplicationRuntimeLogger } from "@zeren/reusable-auth/integration";
import { errorName, type AccessIdentityConfiguration } from "@zeren/reusable-auth/auth";

type ExportAuthorizationOptions = Readonly<Pick<AccessIdentityConfiguration, "keySet" | "now">>;

/** Canonical export row — the same shape every format adapter serialises. */
type CsvRow = DataExchangeExportRow;

/**
 * Every supported export, its required permission, CSV column order, and
 * how to project the loaded database into rows. Deliberately excludes
 * `ReportShare.token` (a credential, never exported) and raw
 * assessment/report score breakdowns (kept behind the in-app views that
 * already gate them, not bundled into a bulk CSV) — see
 * docs/implementation/DATA_PORTABILITY.md for the full rationale per field.
 */
const EXPORTS: Readonly<Record<ExportResourceId, { readonly permission: string; readonly headers: readonly string[]; readonly rows: (db: EduTrackDatabase) => CsvRow[] }>> = {
  students: {
    permission: EXPORT_RESOURCE_METADATA.students.permission,
    headers: ["id", "name", "date_of_birth", "school_level", "assigned_teacher_id", "status", "notes", "primary_guardian_name", "primary_guardian_relationship", "primary_guardian_email", "primary_guardian_phone"],
    rows: (db) => db.students.map((student) => {
      const primaryLink = db.studentGuardians.find((link) => link.studentId === student.id && link.isPrimary);
      const guardian = primaryLink ? db.guardians.find((item) => item.id === primaryLink.guardianId) ?? null : null;
      return {
        id: student.id,
        name: student.name,
        date_of_birth: student.dateOfBirth,
        school_level: student.schoolLevel,
        assigned_teacher_id: student.assignedTeacherId,
        status: student.status,
        notes: student.notes,
        primary_guardian_name: guardian?.name ?? "",
        primary_guardian_relationship: guardian?.relationship ?? "",
        primary_guardian_email: guardian?.email ?? "",
        primary_guardian_phone: guardian?.phone ?? "",
      };
    }),
  },
  curriculum: {
    permission: EXPORT_RESOURCE_METADATA.curriculum.permission,
    headers: ["definition_id", "definition_name", "definition_code", "target_tier", "version_id", "version_number", "status", "published_at", "mid_review_lesson_number", "expected_duration_weeks", "lesson_count"],
    rows: (db) => db.curriculumVersions.map((version) => {
      const definition = db.curriculumDefinitions.find((item) => item.id === version.definitionId);
      return {
        definition_id: version.definitionId,
        definition_name: definition?.name ?? "",
        definition_code: definition?.code ?? "",
        target_tier: definition?.targetTier ?? "",
        version_id: version.id,
        version_number: version.versionNumber,
        status: version.status,
        published_at: version.publishedAt ?? "",
        mid_review_lesson_number: version.midReviewLessonNumber,
        expected_duration_weeks: version.expectedDurationWeeks,
        lesson_count: version.lessonTemplateIds.length,
      };
    }),
  },
  /**
   * Row-per-lesson export of each curriculum's latest version (draft or
   * published), in exactly the shape `/api/import/curriculum` expects — the
   * round-trip proof for the Z4 second data-exchange consumer. Distinct from
   * the `curriculum` export above (one row per version, a summary) because
   * import needs lesson-level content, not a version summary.
   */
  curriculumContent: {
    permission: EXPORT_RESOURCE_METADATA.curriculumContent.permission,
    headers: CURRICULUM_IMPORT_COLUMNS,
    rows: (db) => {
      const rows: CsvRow[] = [];
      for (const definition of db.curriculumDefinitions) {
        const latestVersion = db.curriculumVersions
          .filter((version) => version.definitionId === definition.id)
          .sort((left, right) => right.versionNumber - left.versionNumber)[0];
        if (!latestVersion) continue;
        const templates = db.lessonTemplates
          .filter((template) => template.curriculumVersionId === latestVersion.id)
          .sort((left, right) => left.order - right.order);
        for (const template of templates) {
          rows.push({
            curriculum_code: definition.code,
            curriculum_name: definition.name,
            curriculum_description: definition.description,
            curriculum_target_tier: definition.targetTier,
            curriculum_related_assessment_definition_id: definition.relatedAssessmentDefinitionId ?? "",
            curriculum_mid_review_lesson_number: latestVersion.midReviewLessonNumber,
            curriculum_expected_duration_weeks: latestVersion.expectedDurationWeeks,
            curriculum_final_review_requirements: latestVersion.finalReviewRequirements,
            lesson_title: template.title,
            lesson_overview: template.overview,
            lesson_objectives: template.objectives.join(";"),
            lesson_planned_activities: template.plannedActivities.join(";"),
          });
        }
      }
      return rows;
    },
  },
  enrolments: {
    permission: EXPORT_RESOURCE_METADATA.enrolments.permission,
    headers: ["id", "student_id", "curriculum_version_id", "teacher_id", "status", "start_date", "expected_completion_date", "completed_at", "created_at"],
    rows: (db) => db.enrolments.map((enrolment) => ({
      id: enrolment.id,
      student_id: enrolment.studentId,
      curriculum_version_id: enrolment.curriculumVersionId,
      teacher_id: enrolment.teacherId,
      status: enrolment.status,
      start_date: enrolment.startDate ?? "",
      expected_completion_date: enrolment.expectedCompletionDate ?? "",
      completed_at: enrolment.completedAt ?? "",
      created_at: enrolment.createdAt,
    })),
  },
  lessons: {
    permission: EXPORT_RESOURCE_METADATA.lessons.permission,
    headers: ["id", "student_id", "enrolment_id", "lesson_order", "title", "status", "scheduled_date", "conducted_at", "result_summary"],
    rows: (db) => db.lessonSessions.map((session) => ({
      id: session.id,
      student_id: session.studentId,
      enrolment_id: session.enrolmentId,
      lesson_order: session.lessonOrder,
      title: session.title,
      status: session.status,
      scheduled_date: session.scheduledDate ?? "",
      conducted_at: session.conductedAt ?? "",
      result_summary: session.resultSummary ?? "",
    })),
  },
  reviews: {
    permission: EXPORT_RESOURCE_METADATA.reviews.permission,
    headers: ["id", "student_id", "enrolment_id", "kind", "status", "due_after_lesson_order", "outcome", "completed_at"],
    rows: (db) => db.reviews.map((review) => ({
      id: review.id,
      student_id: review.studentId,
      enrolment_id: review.enrolmentId,
      kind: review.kind,
      status: review.status,
      due_after_lesson_order: review.dueAfterLessonOrder,
      outcome: review.outcome ?? "",
      completed_at: review.completedAt ?? "",
    })),
  },
  reports: {
    permission: EXPORT_RESOURCE_METADATA.reports.permission,
    headers: ["id", "student_id", "type", "display_type", "version_number", "status", "published_at", "review_id", "tier_label"],
    rows: (db) => db.reportVersions.map((report) => ({
      id: report.id,
      student_id: report.studentId,
      type: report.type,
      display_type: report.displayType,
      version_number: report.versionNumber,
      status: report.status,
      published_at: report.publishedAt,
      review_id: report.reviewId ?? "",
      tier_label: report.tierLabel ?? "",
    })),
  },
};

export type ExportResource = keyof typeof EXPORTS;

export function isExportResource(value: string): value is ExportResource {
  return Object.prototype.hasOwnProperty.call(EXPORTS, value);
}

/**
 * GET /api/export/:resource?format=csv|xlsx|json — an export of one
 * centre-owned data area.
 *
 * `format` defaults to `csv` so existing links keep working, and is validated
 * against the capability registry server-side (a disabled or unknown format
 * is a 400, never a silent fallback). Every format — CSV included — is
 * serialised through the `DataExchangeFormatAdapter` contract rather than
 * calling a serialiser directly, so there is exactly one export path and the
 * per-format safety rules (CSV formula neutralisation, XLSX string-typed
 * cells) cannot be bypassed by adding a route.
 *
 * Bounded by the same repository read every other page already uses (no new
 * unbounded query path) and requires the same `.read` permission the in-app
 * view for that data already enforces.
 */
export async function handleExportRequest(request: Request, environment: Tuition360AuthEnvironment, resource: ExportResource, authorizationOptions: ExportAuthorizationOptions = {}): Promise<Response> {
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
  const definition = EXPORTS[resource];
  const authorization = await authorizeTuition360Request(request, environment, definition.permission, authorizationOptions);
  if (authorization instanceof Response) return authorization;
  const formatId = new URL(request.url).searchParams.get("format") ?? "csv";
  const adapter = resolveFormatAdapter(resource, "export", formatId);
  if (!adapter) return Response.json({ error: "unsupported_export_format" }, { status: 400 });
  if (!environment.DB) return Response.json({ error: "production_storage_unavailable" }, { status: 503 });

  try {
    const repository = new D1EduTrackRepository(environment.DB, authorization.scope);
    const database = await repository.load();
    const serialized = await adapter.serialize(definition.headers, definition.rows(database));
    return new Response(serialized, {
      headers: {
        "Content-Type": adapter.mimeType,
        "Content-Disposition": `attachment; filename="tuition360-${resource}${adapter.extensions[0]}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error: unknown) {
    createApplicationRuntimeLogger({ requestId: authorization.requestId }).error({
      event: "tuition360.export.failed",
      fields: { resource, format: formatId, errorName: errorName(error), ...payloadIntegrityLogFields(error) },
    });
    return Response.json({ error: "export_failed" }, { status: 500 });
  }
}
