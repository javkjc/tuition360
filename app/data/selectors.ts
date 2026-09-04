import type {
  ActivityRecord,
  AssessmentSession,
  CurriculumDefinition,
  Enrolment,
  ReportVersion,
  Review,
  Guardian,
  StaffUser,
  Student,
} from "../lib/domain/types";
import type { EduTrackDatabase } from "./storage";
import { getEnrolmentProgress, getStudentProgress, type EnrolmentProgress } from "./progress";

/** Read-model helpers: pure functions over the database snapshot. */

export type EnrolmentDetail = EnrolmentProgress;

export function findStudent(db: EduTrackDatabase, studentId: string): Student | null {
  return db.students.find((student) => student.id === studentId) ?? null;
}

export function guardiansForStudent(db: EduTrackDatabase, studentId: string): Guardian[] {
  const linkedIds = db.studentGuardians
    .filter((link) => link.studentId === studentId)
    .sort((left, right) => Number(right.isPrimary) - Number(left.isPrimary))
    .map((link) => link.guardianId);
  return linkedIds.flatMap((id) => db.guardians.find((guardian) => guardian.id === id) ?? []);
}

export function staffName(db: EduTrackDatabase, staffId: string | null): string {
  if (!staffId) return "—";
  return db.staffUsers.find((staff) => staff.id === staffId)?.name ?? "—";
}

export function completedScreening(db: EduTrackDatabase, studentId: string): AssessmentSession | null {
  return getStudentProgress(db, studentId).screening?.session ?? null;
}

export function draftScreening(db: EduTrackDatabase, studentId: string): AssessmentSession | null {
  return db.assessmentSessions
    .filter((session) => session.studentId === studentId && session.kind === "screening" && session.status === "draft")
    .sort((left, right) => (right.updatedAt ?? right.createdAt ?? "").localeCompare(left.updatedAt ?? left.createdAt ?? ""))[0] ?? null;
}

export function enrolmentsForStudent(db: EduTrackDatabase, studentId: string): EnrolmentDetail[] {
  return db.enrolments
    .filter((enrolment) => enrolment.studentId === studentId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((enrolment) => enrolmentDetail(db, enrolment));
}

export function enrolmentDetail(db: EduTrackDatabase, enrolment: Enrolment): EnrolmentDetail {
  return getEnrolmentProgress(db, enrolment);
}

export function curriculumDefinitions(db: EduTrackDatabase): CurriculumDefinition[] {
  return db.curriculumDefinitions;
}

export function curriculumLabelFor(db: EduTrackDatabase, enrolmentId: string): string {
  const enrolment = db.enrolments.find((item) => item.id === enrolmentId);
  if (!enrolment) return "—";
  const version = db.curriculumVersions.find((item) => item.id === enrolment.curriculumVersionId);
  const definition = version
    ? db.curriculumDefinitions.find((item) => item.id === version.definitionId)
    : undefined;
  return definition?.name ?? "—";
}

export interface JourneyEntry {
  key: string;
  label: string;
  detail: string;
  status: "completed" | "current" | "upcoming";
}

export function buildJourneyTimeline(db: EduTrackDatabase, studentId: string): Array<JourneyEntry> {
  const entries: Array<JourneyEntry> = [];
  const screening = completedScreening(db, studentId);
  const draft = draftScreening(db, studentId);
  if (!screening && !draft) {
    entries.push({ key: "screening", label: "Screening", detail: "Not started", status: "current" });
  }
  const enrolments = enrolmentsForStudent(db, studentId);

  for (const detail of enrolments) {
    const name = detail.curriculumDefinition?.name ?? "Curriculum";
    const status = detail.enrolment.status;
    for (const review of detail.reviews) {
      if (review.status !== "completed") continue;
      const session = review.sessionId
        ? db.assessmentSessions.find((item) => item.id === review.sessionId)
        : null;
      entries.push({
        key: review.id,
        label: review.kind === "mid_review" ? `Mid Review · ${name}` : `Final Review · ${name}`,
        detail: session?.overallScore != null ? `Completed · ${session.overallScore} / 100` : "Completed",
        status: "completed",
      });
    }
    if (status === "completed") {
      entries.push({
        key: detail.enrolment.id,
        label: `${name} (v${detail.curriculumVersion.versionNumber})`,
        detail: `${detail.lessons.length} lessons · completed`,
        status: "completed",
      });
    } else {
      const currentLesson = detail.lessons.find((lesson) => lesson.status === "current");
      const statusDetail =
        status === "in_progress"
          ? currentLesson
            ? `Lesson ${currentLesson.lessonOrder} of ${detail.lessons.length}`
            : `${detail.progressPercent}% complete`
          : status === "parent_accepted"
            ? "Parent accepted · ready to start"
            : status === "recommended"
              ? "Awaiting parent decision"
              : status;
      entries.push({
        key: detail.enrolment.id,
        label: `${name} (v${detail.curriculumVersion.versionNumber})`,
        detail: statusDetail,
        status: status === "in_progress" ? "current" : "upcoming",
      });
    }
    for (const review of detail.reviews) {
      if (review.status === "completed") continue;
      entries.push({
        key: `${review.id}-due`,
        label: review.kind === "mid_review" ? `Mid Review · ${name}` : `Final Review · ${name}`,
        detail: `Due after lesson ${review.dueAfterLessonOrder}`,
        status: "upcoming",
      });
    }
  }

  if (screening) {
    entries.unshift({
      key: screening.id,
      label: "Screening",
      detail: `Completed · ${screening.overallScore} / 100`,
      status: "completed",
    });
  } else if (draft) {
    entries.unshift({ key: draft.id, label: "Screening", detail: "In progress", status: "current" });
  }
  return entries;
}

export function activeEnrolment(db: EduTrackDatabase, studentId: string): EnrolmentDetail | null {
  return getStudentProgress(db, studentId).currentEnrolment;
}

export function reportsForStudent(db: EduTrackDatabase, studentId: string): ReportVersion[] {
  return db.reportVersions
    .filter((report) => report.studentId === studentId)
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
}

export function currentReports(db: EduTrackDatabase): ReportVersion[] {
  return db.reportVersions.filter((report) => report.status === "current");
}

export function latestActivities(db: EduTrackDatabase, limit: number): ActivityRecord[] {
  return [...db.activityRecords].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)).slice(0, limit);
}

export function studentActivities(db: EduTrackDatabase, studentId: string, limit?: number): ActivityRecord[] {
  const records = db.activityRecords
    .filter((record) => record.studentId === studentId)
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
  return limit ? records.slice(0, limit) : records;
}

// ---------------------------------------------------------------------------
// Dashboard statistics — every number derived from records.
// ---------------------------------------------------------------------------

export interface DashboardStats {
  totalStudents: number;
  awaitingScreeningCount: number;
  awaitingParentDecisionCount: number;
  lessonsCompletedCount: number;
  readyForReviewCount: number;
  dueReviews: Array<Review & { studentInitial: string }>;
  attentionTotal: number;
}

export function getDashboardStats(db: EduTrackDatabase): DashboardStats {
  const awaitingScreeningCount = db.students.filter(
    (student) => !completedScreening(db, student.id),
  ).length;
  const recommendedEnrolmentIds = new Set(
    db.enrolments.filter((enrolment) => enrolment.status === "recommended").map((item) => item.id),
  );
  const decidedReportIds = new Set(db.parentDecisions.map((decision) => decision.reportVersionId));
  const awaitingParentDecisionCount = db.reportVersions.filter(
    (report) =>
      report.type === "screening_evaluation" &&
      report.status === "current" &&
      !decidedReportIds.has(report.id),
  ).length;
  const lessonsCompletedCount = db.lessonSessions.filter((session) => session.status === "completed").length;
  const readyForReviewCount = db.students.filter((student) => getStudentProgress(db, student.id).currentEnrolment?.readyForReview ?? false).length;
  const dueReviews = db.reviews
    .filter((review) => review.status !== "completed")
    .map((review) => ({
      ...review,
      studentInitial: db.students.find((student) => student.id === review.studentId)?.initial ?? "?",
    }));
  return {
    totalStudents: db.students.length,
    awaitingScreeningCount,
    awaitingParentDecisionCount,
    lessonsCompletedCount,
    readyForReviewCount,
    dueReviews,
    attentionTotal: awaitingScreeningCount + awaitingParentDecisionCount + recommendedEnrolmentIds.size + readyForReviewCount,
  };
}

/** Rows for the students table: derived status/progress/latest activity. */
export interface StudentRowModel {
  student: Student;
  teacher: StaffUser | null;
  ageLabel: string;
  programmeLabel: string;
  programmeCode: string | null;
  stageLabel: string;
  stageTone: "teal" | "blue" | "amber" | "neutral";
  progressPercent: number;
  latestActivitySummary: string;
  statusBucket: "Active" | "Awaiting action" | "Completed";
}

export function formatAge(dateOfBirth: string, today = new Date()): string {
  const dob = new Date(dateOfBirth + "T00:00:00Z");
  let months = (today.getUTCFullYear() - dob.getUTCFullYear()) * 12 + (today.getUTCMonth() - dob.getUTCMonth());
  if (today.getUTCDate() < dob.getUTCDate()) months -= 1;
  const years = Math.floor(months / 12);
  const remainder = months - years * 12;
  return `${years}y ${remainder}m`;
}

function formatDate(iso: string): string {
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const date = new Date(iso.length === 10 ? iso + "T00:00:00Z" : iso);
  return `${date.getUTCDate()} ${months[date.getUTCMonth()]}`;
}

export function activityDisplayDate(record: ActivityRecord): string {
  return formatDate(record.occurredAt);
}

export function buildStudentRows(db: EduTrackDatabase): StudentRowModel[] {
  return db.students.map((student) => {
    const progress = getStudentProgress(db, student.id);
    const detail = progress.currentEnrolment;
    const pending = progress.pendingEnrolments[0] ?? null;
    const screening = progress.screening?.session ?? null;
    const lastActivity = studentActivities(db, student.id, 1)[0] ?? null;
    const definition = detail?.curriculumDefinition ?? pending?.curriculumDefinition ?? null;

    let stageLabel = screening ? "No active curriculum" : "Awaiting screening";
    let stageTone: StudentRowModel["stageTone"] = "neutral";
    if (detail?.enrolment.status === "in_progress") {
      stageLabel = `Curriculum ${definition?.code ?? ""} · Lesson ${detail.currentLesson?.lessonOrder ?? 1}`;
      stageTone = "blue";
    } else if (detail?.enrolment.status === "parent_accepted") {
      stageLabel = "Parent accepted · ready to start";
      stageTone = "teal";
    } else if (pending?.enrolment.status === "recommended") {
      stageLabel = "Awaiting parent decision";
      stageTone = "amber";
    } else if (pending?.enrolment.status === "parent_accepted") {
      stageLabel = "Parent accepted · ready to start";
      stageTone = "amber";
    } else if (progress.journeyStage === "COMPLETED") {
      stageLabel = "Curriculum completed";
      stageTone = "teal";
    }

    const statusBucket: StudentRowModel["statusBucket"] =
      progress.journeyStage === "COMPLETED"
        ? "Completed"
        : stageTone === "neutral" || stageTone === "amber"
        ? "Awaiting action"
        : "Active";

    return {
      student,
      teacher: db.staffUsers.find((staff) => staff.id === student.assignedTeacherId) ?? null,
      ageLabel: formatAge(student.dateOfBirth),
      programmeLabel:
        detail?.curriculumDefinition?.name ??
        pending?.curriculumDefinition?.name ??
        (screening ? "Recommendation ready" : "Not assigned"),
      programmeCode: definition?.code ?? null,
      stageLabel,
      stageTone,
      progressPercent: detail?.lessonsProgress.percent ?? 0,
      latestActivitySummary: lastActivity
        ? lastActivity.summary
        : screening
          ? `Screening completed · ${formatDate(screening.completedAt ?? "")}`
          : "No recorded activity",
      statusBucket,
    };
  });
}
