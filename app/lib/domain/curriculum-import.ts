import { curriculumDefinitionValidationError, curriculumVersionValidationError, lessonTemplateMutationValidationError } from "./curriculum-validation";
import type { PlacementTier } from "./types";

/**
 * CSV import shape for curriculum draft content — the second Z4 data-exchange
 * consumer, chosen because it is materially different from Student import in
 * every dimension the investigation asked for:
 *
 *  - cardinality: one Student row is one entity; here MANY rows (one per
 *    lesson) describe ONE curriculum, grouped by `curriculum_code`.
 *  - domain rules: curriculum creation requires a valid, existing
 *    AssessmentDefinition reference and a unique code — neither has a
 *    Student-import equivalent.
 *  - failure conditions: a bad lesson row does not doom the whole curriculum;
 *    a bad curriculum-definition row (or a duplicate code) dooms every lesson
 *    row grouped under it, since there is nothing to attach them to.
 *
 * Scope is deliberately narrow: only what already exists as a first-class,
 * already-validated domain command is imported (EduTrackService.
 * createCurriculum + addLessonTemplate, always producing a brand-new v1
 * draft). Never imported: published-version mutations, enrolments, student
 * progress, or historical report data. A `curriculum_code` that already
 * exists is reported as a duplicate and its rows are skipped — this module
 * never merges import content into an existing curriculum or draft; see the
 * "merge semantics" note in the Z4 report for why create-new-only was chosen
 * over inventing merge behaviour.
 */
export const CURRICULUM_IMPORT_COLUMNS = [
  "curriculum_code",
  "curriculum_name",
  "curriculum_description",
  "curriculum_target_tier",
  "curriculum_related_assessment_definition_id",
  "curriculum_mid_review_lesson_number",
  "curriculum_expected_duration_weeks",
  "curriculum_final_review_requirements",
  "lesson_title",
  "lesson_overview",
  "lesson_objectives",
  "lesson_planned_activities",
] as const;

/**
 * Objectives/planned-activities are naturally list-valued but a CSV cell is
 * one string — semicolon-separated within the cell, mirroring how the manual
 * lesson-template form already trims/drops blank entries.
 */
const LIST_SEPARATOR = ";";

export const CURRICULUM_IMPORT_TEMPLATE_CSV =
  "curriculum_code,curriculum_name,curriculum_description,curriculum_target_tier,curriculum_related_assessment_definition_id,curriculum_mid_review_lesson_number,curriculum_expected_duration_weeks,curriculum_final_review_requirements,lesson_title,lesson_overview,lesson_objectives,lesson_planned_activities\r\n"
  + "EXAMPLE-A,Example Curriculum,A short description of the programme,tier_b,ASSESS-EXAMPLE,2,8,Complete the final assessment checklist,Lesson 1 — Introductions,Warm welcome and baseline check-in,Recognise own name;Make eye contact,Greeting routine;Name card activity\r\n"
  + "EXAMPLE-A,,,,,,,,Lesson 2 — Building Vocabulary,Introduce five new core words,Point to named objects,Flashcard drill\r\n";

function isPlacementTier(value: string): value is PlacementTier {
  return value === "tier_a" || value === "tier_b" || value === "tier_c";
}

function splitList(value: string): string[] {
  return value.split(LIST_SEPARATOR).map((item) => item.trim()).filter((item) => item.length > 0);
}

export interface CurriculumImportLessonInput {
  readonly title: string;
  readonly overview: string;
  readonly objectives: string[];
  readonly plannedActivities: string[];
}

export interface CurriculumImportDefinitionInput {
  readonly name: string;
  readonly description: string;
  readonly targetTier: PlacementTier;
  readonly relatedAssessmentDefinitionId: string;
  readonly midReviewLessonNumber: number;
  readonly expectedDurationWeeks: number;
  readonly finalReviewRequirements: string;
}

export interface CurriculumImportRowInput {
  readonly curriculumCode: string;
  /** Populated only on a row that carries the curriculum-level fields (normally the first row for a given code); `null` on a continuation row. */
  readonly curriculum: CurriculumImportDefinitionInput | null;
  readonly lesson: CurriculumImportLessonInput;
}

export type CurriculumImportRowResult =
  | { readonly ok: true; readonly rowNumber: number; readonly input: CurriculumImportRowInput }
  | { readonly ok: false; readonly rowNumber: number; readonly error: string };

/**
 * Parses and structurally validates one CSV row. Lesson fields use the exact
 * same shape rules as manual lesson-template entry
 * (`lessonTemplateMutationValidationError`); curriculum-definition fields
 * (present only on the row that introduces a `curriculum_code`) use the same
 * rules manual curriculum creation uses (`curriculumDefinitionValidationError`
 * / `curriculumVersionValidationError`). Live checks — does the
 * `curriculum_code` already exist, does the referenced
 * AssessmentDefinition id exist — require the real database and are
 * performed by the caller, mirroring how Student import separates
 * structural row parsing from the live duplicate check.
 */
export function parseCurriculumImportRow(row: Readonly<Record<string, string>>, rowNumber: number): CurriculumImportRowResult {
  const curriculumCode = (row.curriculum_code ?? "").trim();
  if (!curriculumCode) return { ok: false, rowNumber, error: "curriculum_code is required on every row" };

  const lessonTitle = (row.lesson_title ?? "").trim();
  const lessonOverview = (row.lesson_overview ?? "").trim();
  const objectives = splitList(row.lesson_objectives ?? "");
  const plannedActivities = splitList(row.lesson_planned_activities ?? "");
  const lessonError = lessonTemplateMutationValidationError({ title: lessonTitle, overview: lessonOverview, objectives, plannedActivities });
  if (lessonError) return { ok: false, rowNumber, error: lessonError };
  const lesson: CurriculumImportLessonInput = { title: lessonTitle, overview: lessonOverview, objectives, plannedActivities };

  const rawName = (row.curriculum_name ?? "").trim();
  const rawDescription = (row.curriculum_description ?? "").trim();
  const rawTargetTier = (row.curriculum_target_tier ?? "").trim();
  const rawAssessmentId = (row.curriculum_related_assessment_definition_id ?? "").trim();
  const rawMidReview = (row.curriculum_mid_review_lesson_number ?? "").trim();
  const rawDuration = (row.curriculum_expected_duration_weeks ?? "").trim();
  const rawFinalReview = (row.curriculum_final_review_requirements ?? "").trim();
  const anyCurriculumFieldFilled = Boolean(rawName || rawDescription || rawTargetTier || rawAssessmentId || rawMidReview || rawDuration || rawFinalReview);

  if (!anyCurriculumFieldFilled) {
    return { ok: true, rowNumber, input: { curriculumCode, curriculum: null, lesson } };
  }

  if (!rawName) return { ok: false, rowNumber, error: "curriculum_name is required on the row that introduces a curriculum_code" };
  if (!isPlacementTier(rawTargetTier)) return { ok: false, rowNumber, error: "curriculum_target_tier must be tier_a, tier_b, or tier_c" };
  if (!rawAssessmentId) return { ok: false, rowNumber, error: "curriculum_related_assessment_definition_id is required on the row that introduces a curriculum_code" };
  const midReviewLessonNumber = Number(rawMidReview);
  const expectedDurationWeeks = Number(rawDuration);
  if (!Number.isInteger(midReviewLessonNumber)) return { ok: false, rowNumber, error: "curriculum_mid_review_lesson_number must be a whole number" };
  if (!Number.isInteger(expectedDurationWeeks)) return { ok: false, rowNumber, error: "curriculum_expected_duration_weeks must be a whole number" };

  const definitionError = curriculumDefinitionValidationError({ name: rawName, code: curriculumCode, description: rawDescription });
  if (definitionError) return { ok: false, rowNumber, error: definitionError };
  const versionError = curriculumVersionValidationError({ midReviewLessonNumber, expectedDurationWeeks, finalReviewRequirements: rawFinalReview });
  if (versionError) return { ok: false, rowNumber, error: versionError };

  return {
    ok: true,
    rowNumber,
    input: {
      curriculumCode,
      curriculum: {
        name: rawName,
        description: rawDescription,
        targetTier: rawTargetTier,
        relatedAssessmentDefinitionId: rawAssessmentId,
        midReviewLessonNumber,
        expectedDurationWeeks,
        finalReviewRequirements: rawFinalReview,
      },
      lesson,
    },
  };
}

export interface CurriculumImportGroup {
  readonly curriculumCode: string;
  readonly curriculum: CurriculumImportDefinitionInput;
  readonly rows: ReadonlyArray<{ readonly rowNumber: number; readonly lesson: CurriculumImportLessonInput }>;
}

/**
 * Groups successfully-parsed rows by `curriculum_code`, in first-seen order.
 * A row is only ever grouped once its code has a definition (from an earlier
 * row in the same file) — a continuation row whose code has no group yet
 * (because the introducing row was itself invalid, or never present) is
 * reported as its own row error rather than silently dropped or attached to
 * the wrong curriculum. This is the one place import cardinality genuinely
 * differs from Student's one-row-one-entity shape, which is why it lives
 * here rather than in the generic core.
 */
export function groupCurriculumImportRows(results: readonly CurriculumImportRowResult[]): { readonly groups: readonly CurriculumImportGroup[]; readonly rowErrors: ReadonlyMap<number, string> } {
  const groups = new Map<string, { curriculum: CurriculumImportDefinitionInput; rows: { rowNumber: number; lesson: CurriculumImportLessonInput }[] }>();
  const order: string[] = [];
  const rowErrors = new Map<number, string>();
  for (const result of results) {
    if (!result.ok) {
      rowErrors.set(result.rowNumber, result.error);
      continue;
    }
    const { curriculumCode, curriculum, lesson } = result.input;
    let group = groups.get(curriculumCode);
    if (!group) {
      if (!curriculum) {
        rowErrors.set(result.rowNumber, `curriculum_name, curriculum_target_tier, curriculum_related_assessment_definition_id, curriculum_mid_review_lesson_number, curriculum_expected_duration_weeks, and curriculum_final_review_requirements are required on the row that introduces curriculum_code "${curriculumCode}"`);
        continue;
      }
      group = { curriculum, rows: [] };
      groups.set(curriculumCode, group);
      order.push(curriculumCode);
    }
    group.rows.push({ rowNumber: result.rowNumber, lesson });
  }
  return {
    groups: order.map((curriculumCode) => {
      const group = groups.get(curriculumCode)!;
      return { curriculumCode, curriculum: group.curriculum, rows: group.rows };
    }),
    rowErrors,
  };
}
