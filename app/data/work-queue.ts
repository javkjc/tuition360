import type { CurriculumVersion } from "../lib/domain/types";
import type { EduTrackDatabase } from "./storage";
import { getStudentPrimaryAction, type StudentPrimaryActionKind } from "./selectors";
import { effectiveParentShareStatus, isActiveParentShare } from "../lib/domain/parent-share";
import { shareStatusLabel } from "../lib/domain/status-labels";
import { buildStudentProgressIndex, type StudentProgress } from "./progress";

/**
 * Operational work-queue category. Deliberately mirrors the existing product
 * areas (screening, parent decision, lesson delivery, reviews, reports,
 * curriculum) rather than inventing new workflow states.
 */
export type WorkItemCategory =
  | "screening"
  | "parent_decision"
  | "lesson_delivery"
  | "reviews"
  | "reports"
  | "curriculum";

export interface WorkItem {
  readonly id: string;
  readonly category: WorkItemCategory;
  readonly title: string;
  readonly studentId: string | null;
  readonly studentInitial: string | null;
  readonly status: string;
  readonly reason: string;
  /** Lower sorts first. Deterministic product-usefulness ordering, not urgency scoring. */
  readonly priority: number;
  /** An existing timestamp on the underlying record, or null — never fabricated. */
  readonly referenceDate: string | null;
  readonly actionLabel: string;
  readonly href: string;
  /** The permission the current staff user needs to act on this item; read access alone shows it. */
  readonly requiredPermission: string;
}

const STUDENT_ACTION_MAP: Partial<
  Record<StudentPrimaryActionKind, { category: WorkItemCategory; priority: number; requiredPermission: string; status: string }>
> = {
  continue_screening: { category: "screening", priority: 10, requiredPermission: "screenings.manage", status: "In progress" },
  start_curriculum: { category: "lesson_delivery", priority: 10, requiredPermission: "enrolments.manage", status: "Ready to start" },
  start_next_curriculum: { category: "lesson_delivery", priority: 10, requiredPermission: "enrolments.manage", status: "Ready to start" },
  start_mid_review: { category: "reviews", priority: 20, requiredPermission: "reviews.manage", status: "Ready for review" },
  continue_mid_review: { category: "reviews", priority: 20, requiredPermission: "reviews.manage", status: "In progress" },
  start_final_review: { category: "reviews", priority: 20, requiredPermission: "reviews.manage", status: "Ready for review" },
  continue_final_review: { category: "reviews", priority: 20, requiredPermission: "reviews.manage", status: "In progress" },
  awaiting_parent_decision: { category: "parent_decision", priority: 30, requiredPermission: "parent_reports.manage", status: "Awaiting parent decision" },
  continue_lesson: { category: "lesson_delivery", priority: 50, requiredPermission: "lessons.manage", status: "In progress" },
};

/**
 * Every work item a staff member could act on right now, derived entirely
 * from existing domain state — no persisted queue rows, no fabricated due
 * dates. Reuses the same pure derivation functions the rest of the product
 * already relies on (`getStudentPrimaryAction`, `isActiveParentShare`) so
 * the queue can never drift from what a student's own page or the reports
 * page would show.
 */
export function buildWorkQueue(
  db: EduTrackDatabase,
  progressByStudent: ReadonlyMap<string, StudentProgress> = buildStudentProgressIndex(db),
): WorkItem[] {
  const items: WorkItem[] = [];

  for (const student of db.students) {
    const progress = progressByStudent.get(student.id);
    if (!progress) continue;
    const action = getStudentPrimaryAction(db, student.id, progress);
    const mapping = STUDENT_ACTION_MAP[action.kind];
    if (!mapping) continue;
    items.push({
      id: `${mapping.category}:${student.id}`,
      category: mapping.category,
      title: action.label,
      studentId: student.id,
      studentInitial: student.initial,
      status: mapping.status,
      reason: studentActionReason(action.kind),
      priority: mapping.priority,
      referenceDate: studentReferenceDate(progress, action.kind),
      actionLabel: action.label,
      href: action.href ?? `/students/${student.id}`,
      requiredPermission: mapping.requiredPermission,
    });
  }

  for (const report of db.reportVersions) {
    if (report.status !== "current") continue;
    const shares = db.reportShares
      .filter((share) => share.reportVersionId === report.id)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
    const activeShare = shares.find((share) => isActiveParentShare(share)) ?? null;
    if (activeShare) continue;
    const latestShare = shares[0] ?? null;
    const student = db.students.find((item) => item.id === report.studentId);
    const isReshare = latestShare !== null;
    items.push({
      id: `reports:${report.id}`,
      category: "reports",
      title: isReshare ? "Re-share report" : "Share report",
      studentId: report.studentId,
      studentInitial: student?.initial ?? null,
      status: isReshare ? `Share ${shareStatusLabel(effectiveParentShareStatus(latestShare!)).toLowerCase()}` : "Not shared",
      reason: isReshare
        ? "The previous parent share is no longer active and needs a deliberate re-share."
        : "This published report has not been shared with a guardian yet.",
      priority: 40,
      referenceDate: report.publishedAt,
      actionLabel: isReshare ? "Manage share" : "Share report",
      href: `/reports/${report.id}`,
      requiredPermission: "parent_reports.manage",
    });
  }

  for (const version of db.curriculumVersions) {
    if (version.status !== "draft") continue;
    const definition = db.curriculumDefinitions.find((item) => item.id === version.definitionId);
    items.push({
      id: `curriculum:${version.id}`,
      category: "curriculum",
      title: `Publish ${definition?.name ?? "curriculum"} v${version.versionNumber}`,
      studentId: null,
      studentInitial: null,
      status: "Draft",
      reason: "This curriculum version is drafted but not yet published for enrolment.",
      priority: 60,
      referenceDate: null,
      actionLabel: "Review curriculum",
      href: `/curriculum/${definition?.id ?? version.definitionId}`,
      requiredPermission: "curricula.manage",
    });
  }

  return items.sort((left, right) => {
    if (left.priority !== right.priority) return left.priority - right.priority;
    const leftDate = left.referenceDate ?? "";
    const rightDate = right.referenceDate ?? "";
    if (leftDate !== rightDate) return leftDate.localeCompare(rightDate);
    return left.id.localeCompare(right.id);
  });
}

function studentActionReason(kind: StudentPrimaryActionKind): string {
  switch (kind) {
    case "continue_screening": return "A screening session was started but not completed.";
    case "start_curriculum": return "The parent has accepted a recommendation; lesson delivery has not started.";
    case "start_next_curriculum": return "The current curriculum is complete; the next curriculum has not been queued.";
    case "start_mid_review": return "The student has reached the mid-curriculum review point.";
    case "continue_mid_review": return "A mid-curriculum review was started but not completed.";
    case "start_final_review": return "The student has reached the final curriculum review point.";
    case "continue_final_review": return "A final curriculum review was started but not completed.";
    case "awaiting_parent_decision": return "A recommendation report has been shared and is awaiting the parent's decision.";
    case "continue_lesson": return "The current lesson has not been completed yet.";
    default: return "";
  }
}

/** The most relevant existing timestamp for this action kind — never a fabricated due date. */
function studentReferenceDate(progress: StudentProgress, kind: StudentPrimaryActionKind): string | null {
  switch (kind) {
    case "continue_screening":
      return progress.screening?.session.updatedAt ?? progress.screening?.session.createdAt ?? null;
    case "start_curriculum":
    case "start_next_curriculum":
      return progress.currentEnrolment?.enrolment.updatedAt ?? progress.pendingEnrolments[0]?.enrolment.updatedAt ?? null;
    case "start_mid_review":
    case "continue_mid_review":
    case "start_final_review":
    case "continue_final_review":
      return progress.currentEnrolment?.nextPendingReview?.review.updatedAt
        ?? progress.currentEnrolment?.nextPendingReview?.review.createdAt
        ?? null;
    case "awaiting_parent_decision":
      return progress.pendingEnrolments[0]?.enrolment.updatedAt ?? null;
    case "continue_lesson":
      return progress.currentEnrolment?.currentLesson?.scheduledDate ?? progress.currentEnrolment?.enrolment.updatedAt ?? null;
    default:
      return null;
  }
}

export function filterWorkQueue(items: readonly WorkItem[], category: WorkItemCategory | "all"): WorkItem[] {
  return category === "all" ? [...items] : items.filter((item) => item.category === category);
}

/** Only items whose action the current staff user is actually permitted to perform. */
export function visibleWorkQueue(items: readonly WorkItem[], permissions: readonly string[]): WorkItem[] {
  const granted = new Set(permissions);
  return items.filter((item) => granted.has(item.requiredPermission));
}

/**
 * Client-side variant matching `useTuition360Permission`'s own demo-mode
 * convention: demo mode has no real per-role enforcement, so `mode === "demo"`
 * (or a still-loading permission list, `permissions === null`, in demo) shows
 * everything. In production, a `null` permissions list (not yet loaded)
 * hides every item until the real list arrives, same as every other
 * permission-gated action in this app defaulting to `false` while loading.
 */
export function visibleWorkQueueForClient(
  items: readonly WorkItem[],
  mode: "demo" | "production",
  permissions: readonly string[] | null,
): WorkItem[] {
  if (mode === "demo") return [...items];
  if (!permissions) return [];
  return visibleWorkQueue(items, permissions);
}

export function draftCurriculumWorkItems(versions: readonly CurriculumVersion[]): readonly CurriculumVersion[] {
  return versions.filter((version) => version.status === "draft");
}
