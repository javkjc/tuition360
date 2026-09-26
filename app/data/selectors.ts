import type {
  ActivityRecord,
  AssessmentSession,
  CurriculumDefinition,
  Enrolment,
  LessonSession,
  ReportVersion,
  Review,
  Guardian,
  StaffUser,
  Student,
} from "../lib/domain/types";
import type { EduTrackDatabase } from "./storage";
import { buildStudentProgressIndex, enrolmentStatusLabel, getEnrolmentProgress, getStudentProgress, isCurrentEnrolmentStatus, type EnrolmentProgress, type StudentProgress } from "./progress";
import { canStartDelivery } from "../services/edu-track-service";

/**
 * The single kind of onward action to surface for a student's current stage
 * in the journey. `start_screening` and `start_curriculum` are triggered via
 * a service call in the UI layer (no plain navigation target); every other
 * kind is a plain link, carried in `href`.
 */
export type StudentPrimaryActionKind =
  | "start_screening"
  | "continue_screening"
  | "awaiting_parent_decision"
  | "start_curriculum"
  | "continue_lesson"
  | "start_mid_review"
  | "continue_mid_review"
  | "start_final_review"
  | "continue_final_review"
  | "view_report"
  | "start_next_curriculum"
  | "none";

export interface StudentPrimaryAction {
  readonly kind: StudentPrimaryActionKind;
  readonly label: string;
  readonly href: string | null;
  /** Set only for "start_curriculum" — the enrolment the onClick handler should start. */
  readonly enrolmentId: string | null;
}

const NO_ACTION: StudentPrimaryAction = { kind: "none", label: "", href: null, enrolmentId: null };

/**
 * Derives the one next action that best represents where a student is in
 * their journey: Start Screening → Record Parent Decision → Start Curriculum
 * → Continue Lesson → Start Mid Review → Continue Lessons → Start Final
 * Review → View/Share Report → Start Next Curriculum. Entirely derived from
 * existing enrolment/review/report state — no new status field is needed.
 */
export function getStudentPrimaryAction(db: EduTrackDatabase, studentId: string, progress: StudentProgress = getStudentProgress(db, studentId)): StudentPrimaryAction {
  const current = progress.currentEnrolment;
  const pending = progress.pendingEnrolments[0] ?? null;

  // A completed enrolment is never `currentEnrolment` (isCurrentEnrolmentStatus excludes
  // "completed"/"cancelled" by design — it moves to `historicalEnrolments` instead). So the
  // "curriculum just finished" stage only exists when there is nothing current or pending:
  // the most recently created enrolment (last in the ascending-by-createdAt history) is the
  // one whose outcome is still live for the student.
  if (!current && !pending) {
    const lastHistorical = progress.historicalEnrolments[progress.historicalEnrolments.length - 1] ?? null;
    if (lastHistorical && lastHistorical.enrolment.status === "completed" && lastHistorical.finalReport) {
      const nextCurriculumQueued = db.enrolments.some((item) => item.previousEnrolmentId === lastHistorical.enrolment.id);
      if (!nextCurriculumQueued) {
        const finalReview = lastHistorical.reviewProgress.find(
          (item) => item.review.kind === "final_review" && item.review.status === "completed",
        );
        return finalReview
          ? {
              kind: "start_next_curriculum",
              label: "Start next curriculum",
              href: `/students/${studentId}/reviews/${finalReview.review.id}`,
              enrolmentId: null,
            }
          : { kind: "view_report", label: "View report", href: `/reports/${lastHistorical.finalReport.id}`, enrolmentId: null };
      }
    }
  }

  if (current && current.enrolment.status === "in_progress") {
    const nextReview = current.nextPendingReview;
    if (nextReview && nextReview.eligible) {
      const inProgress = nextReview.review.status === "in_progress";
      const reviewLabel = nextReview.review.kind === "mid_review" ? "mid review" : "final review";
      const kind: StudentPrimaryActionKind =
        nextReview.review.kind === "mid_review"
          ? inProgress ? "continue_mid_review" : "start_mid_review"
          : inProgress ? "continue_final_review" : "start_final_review";
      return {
        kind,
        label: `${inProgress ? "Continue" : "Start"} ${reviewLabel}`,
        href: `/students/${studentId}/reviews/${nextReview.review.id}`,
        enrolmentId: null,
      };
    }
    if (current.currentLesson) {
      return {
        kind: "continue_lesson",
        label: "Continue lesson",
        href: `/students/${studentId}/enrolments/${current.enrolment.id}/lessons/${current.currentLesson.id}`,
        enrolmentId: null,
      };
    }
    return NO_ACTION;
  }

  // E1 (next-version-local/provisional): a progression successor that is not
  // yet start-eligible (predecessor not completed) must never surface a
  // "start" action here, even though its own lifecycle status alone
  // (parent_accepted/enrolled) looks identical to a normal ready-to-start
  // enrolment — canStartDelivery is the authoritative, additional guard.
  if (current && (current.enrolment.status === "parent_accepted" || current.enrolment.status === "enrolled") && canStartDelivery(db, current.enrolment)) {
    return { kind: "start_curriculum", label: "Start curriculum", href: null, enrolmentId: current.enrolment.id };
  }

  if (pending && pending.enrolment.status === "recommended") {
    const recommendationReport = pending.screening
      ? db.reportVersions.find(
          (item) =>
            item.sessionId === pending.screening!.session.id &&
            item.type === "screening_evaluation" &&
            item.status === "current",
        ) ?? null
      : null;
    return recommendationReport
      ? {
          kind: "awaiting_parent_decision",
          label: "View recommendation report",
          href: `/reports/${recommendationReport.id}`,
          enrolmentId: null,
        }
      : NO_ACTION;
  }

  if (!current && !pending) {
    const draft = draftScreening(db, studentId);
    if (draft) {
      return { kind: "continue_screening", label: "Continue screening", href: `/students/${studentId}/screenings/${draft.id}`, enrolmentId: null };
    }
    if (!completedScreening(db, studentId)) {
      return { kind: "start_screening", label: "Start screening", href: null, enrolmentId: null };
    }
  }

  return NO_ACTION;
}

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

export interface ReviewRowModel {
  readonly review: Review;
  readonly studentInitial: string;
  readonly programme: string;
  readonly score: number | null;
  readonly report: ReportVersion | null;
  readonly ready: boolean;
}

/**
 * Row view-model shared by ReviewsIndexView's client-side (demo mode) render
 * and GET /api/reviews/list's server-side page build — same reuse shape as
 * buildStudentRows/students-list-api.ts, kept as one function so the two
 * paths can never quietly diverge in what a review row shows.
 */
export function buildReviewRows(db: EduTrackDatabase, reviews: readonly Review[] = db.reviews): readonly ReviewRowModel[] {
  return reviews.map((review) => {
    const student = db.students.find((item) => item.id === review.studentId);
    const session = review.sessionId ? db.assessmentSessions.find((item) => item.id === review.sessionId) : null;
    return {
      review,
      studentInitial: student?.initial ?? "—",
      programme: curriculumLabelFor(db, review.enrolmentId),
      score: session?.overallScore ?? null,
      report: db.reportVersions.find((item) => item.reviewId === review.id && item.status === "current") ?? null,
      ready: (() => {
        const enrolment = db.enrolments.find((item) => item.id === review.enrolmentId && item.studentId === review.studentId);
        if (!enrolment) return false;
        const progress = getEnrolmentProgress(db, enrolment);
        return progress.reviewProgress.find((item) => item.review.id === review.id)?.eligible ?? false;
      })(),
    };
  });
}

export interface ReportRowModel {
  readonly report: ReportVersion;
  readonly studentInitial: string;
  readonly decisionLabel: string;
}

/** Row view-model shared by ReportsIndexView and GET /api/reports/list. */
export function buildReportRows(db: EduTrackDatabase, reports: readonly ReportVersion[] = db.reportVersions): readonly ReportRowModel[] {
  return reports.map((report) => {
    const student = db.students.find((item) => item.id === report.studentId);
    const decision = db.parentDecisions.find((item) => item.reportVersionId === report.id);
    return {
      report,
      studentInitial: student?.initial ?? "—",
      decisionLabel: decision ? (decision.decision === "accepted" ? "Accepted" : "Discussion requested") : "Awaiting response",
    };
  });
}

export interface LessonRowModel {
  readonly session: LessonSession;
  readonly studentInitial: string;
  readonly studentId: string;
  readonly programme: string;
  readonly programmeCode: string | null;
}

/** Row view-model shared by LessonsView and GET /api/lessons/list. */
export function buildLessonRows(db: EduTrackDatabase, sessions: readonly LessonSession[] = db.lessonSessions): readonly LessonRowModel[] {
  return sessions.map((session) => {
    const student = db.students.find((item) => item.id === session.studentId);
    return {
      session,
      studentInitial: student?.initial ?? "—",
      studentId: session.studentId,
      programme: curriculumLabelFor(db, session.enrolmentId),
      programmeCode: null,
    };
  });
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
          : enrolmentStatusLabel(status);
      entries.push({
        key: detail.enrolment.id,
        label: `${name} (v${detail.curriculumVersion.versionNumber})`,
        detail: statusDetail,
        status: isCurrentEnrolmentStatus(status) ? "current" : "upcoming",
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

export function getDashboardStats(
  db: EduTrackDatabase,
  progressByStudent: ReadonlyMap<string, StudentProgress> = buildStudentProgressIndex(db),
): DashboardStats {
  const awaitingScreeningCount = db.students.filter(
    (student) => !progressByStudent.get(student.id)?.screening,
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
  const readyForReviewCount = db.students.filter((student) => progressByStudent.get(student.id)?.currentEnrolment?.readyForReview ?? false).length;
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

export function buildStudentRows(
  db: EduTrackDatabase,
  progressByStudent: ReadonlyMap<string, StudentProgress> = buildStudentProgressIndex(db),
): StudentRowModel[] {
  return db.students.map((student) => {
    const progress = progressByStudent.get(student.id) ?? getStudentProgress(db, student.id);
    const detail = progress.currentEnrolment;
    const pending = progress.pendingEnrolments[0] ?? null;
    const screening = progress.screening?.session ?? null;
    const lastActivity = studentActivities(db, student.id, 1)[0] ?? null;
    const definition = detail?.curriculumDefinition ?? pending?.curriculumDefinition ?? null;

    let stageLabel = screening ? "No active curriculum" : "Awaiting screening";
    let stageTone: StudentRowModel["stageTone"] = "neutral";
    if (detail?.enrolment.status === "in_progress") {
      stageLabel = detail.currentLesson
        ? `Curriculum ${definition?.code ?? ""} · Lesson ${detail.currentLesson.lessonOrder}`
        : `Curriculum ${definition?.code ?? ""} · Lessons complete · Review pending`;
      stageTone = "blue";
    } else if (detail && isCurrentEnrolmentStatus(detail.enrolment.status)) {
      stageLabel = enrolmentStatusLabel(detail.enrolment.status);
      stageTone = "blue";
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
