import type { ParentDecision, ReportVersion, Student } from "../lib/domain/types";

export type ParentReportData = Pick<ReportVersion, "id" | "studentId" | "enrolmentId" | "type" | "displayType" | "versionNumber" | "status" | "publishedAt" | "overallScore" | "criterionBreakdown" | "tierLabel" | "recommendationCurriculumDefinitionId" | "teacherSummary" | "strengths" | "developmentAreas">;

export type ParentReportResponse = Readonly<{
  readonly report: ParentReportData;
  readonly student: Pick<Student, "id" | "initial">;
  readonly guardian: Readonly<{ readonly relationship: string }>;
  readonly recommendation: Readonly<{ readonly name: string }> | null;
  readonly decision: Pick<ParentDecision, "decision" | "decidedAt"> | null;
}>;

export type ParentDecisionResponse = Pick<ParentDecision, "decision" | "decidedAt">;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isNullableString(value: unknown): value is string | null {
  return value === null || isString(value);
}

function isNullableNumber(value: unknown): value is number | null {
  return value === null || typeof value === "number";
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isString);
}

function isCriterionBreakdown(value: unknown): value is Array<{ label: string; score: number }> {
  return Array.isArray(value) && value.every((item) => isRecord(item) && isString(item.label) && typeof item.score === "number");
}

function parseDecision(value: unknown): ParentDecisionResponse | null {
  return isRecord(value) && (value.decision === "accepted" || value.decision === "discussion_requested") && isString(value.decidedAt)
    ? { decision: value.decision, decidedAt: value.decidedAt }
    : null;
}

function parseReport(value: unknown): ParentReportData | null {
  if (!isRecord(value)) return null;
  if (!isString(value.id) || !isString(value.studentId) || !isNullableString(value.enrolmentId)) return null;
  if (!isString(value.type) || !isString(value.displayType) || typeof value.versionNumber !== "number" || !isString(value.status) || !isString(value.publishedAt)) return null;
  if (!isNullableNumber(value.overallScore) || !isCriterionBreakdown(value.criterionBreakdown) || !isNullableString(value.tierLabel)) return null;
  if (!isNullableString(value.recommendationCurriculumDefinitionId) || !isString(value.teacherSummary) || !isStringArray(value.strengths) || !isStringArray(value.developmentAreas)) return null;
  return value as ParentReportData;
}

export function parseParentReportResponse(value: unknown): ParentReportResponse | null {
  if (!isRecord(value)) return null;
  const report = parseReport(value.report);
  const student = isRecord(value.student) && isString(value.student.id) && isString(value.student.initial)
    ? { id: value.student.id, initial: value.student.initial }
    : null;
  const guardian = isRecord(value.guardian) && isString(value.guardian.relationship)
    ? { relationship: value.guardian.relationship }
    : null;
  const recommendation = value.recommendation === null
    ? null
    : isRecord(value.recommendation) && isString(value.recommendation.name)
      ? { name: value.recommendation.name }
      : null;
  const decision = value.decision === null ? null : parseDecision(value.decision);
  return report && student && guardian ? { report, student, guardian, recommendation, decision } : null;
}

export function parseParentDecisionResponse(value: unknown): ParentDecisionResponse | null {
  return isRecord(value) ? parseDecision(value.decision) : null;
}
