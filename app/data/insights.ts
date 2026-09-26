import type { EduTrackDatabase } from "./storage";
import type { EnrolmentStatus, ReviewOutcome, ShareStatus } from "../lib/domain/types";
import { buildStudentProgressIndex, type ProgressJourneyStage, type StudentProgress } from "./progress";
import { buildWorkQueue, visibleWorkQueue, type WorkItemCategory } from "./work-queue";
import { effectiveParentShareStatus } from "../lib/domain/parent-share";

/**
 * Journey-stage distribution reuses `StudentProgress.journeyStage` (progress.ts)
 * verbatim — the same canonical stage already shown on Student360 and driving
 * journey-step UI — rather than a second, parallel classification that could
 * drift from it. This is a position in the journey, distinct from
 * `WorkItemCategory` (work-queue.ts) which is "something needs doing right
 * now": a student can be in `LESSON_DELIVERY` with nothing currently actionable.
 */
const JOURNEY_STAGE_LABEL: Record<ProgressJourneyStage, string> = {
  SCREENING: "Screening",
  ENROLMENT: "Enrolment",
  LESSON_DELIVERY: "Lesson delivery",
  TAKE_HOME_SUPPORT: "Lesson delivery",
  CURRICULUM_REVIEW: "Review",
  COMPLETED: "Completed",
};

/** Best-fit drill-down for each stage, reusing the existing work-queue/student-list filters (see 1.6) rather than inventing a new one. `ENROLMENT` covers recommended/parent_accepted/enrolled-but-not-started, so the parent-decision queue is the closest actionable filter. */
const JOURNEY_STAGE_HREF: Record<ProgressJourneyStage, string> = {
  SCREENING: "/work?category=screening",
  ENROLMENT: "/work?category=parent_decision",
  LESSON_DELIVERY: "/work?category=lesson_delivery",
  TAKE_HOME_SUPPORT: "/work?category=lesson_delivery",
  CURRICULUM_REVIEW: "/work?category=reviews",
  COMPLETED: "/students?status=completed",
};

export interface StageCount {
  readonly stage: ProgressJourneyStage;
  readonly label: string;
  readonly count: number;
  readonly href: string;
}

export interface WorkloadCount {
  readonly category: WorkItemCategory;
  readonly label: string;
  readonly count: number;
  readonly href: string;
}

const WORK_CATEGORIES: readonly WorkItemCategory[] = [
  "screening", "parent_decision", "lesson_delivery", "reviews", "reports", "curriculum",
];

const WORK_CATEGORY_LABEL: Record<WorkItemCategory, string> = {
  screening: "Screening",
  parent_decision: "Parent decision",
  lesson_delivery: "Lesson delivery",
  reviews: "Reviews",
  reports: "Reports",
  curriculum: "Curriculum",
};

export interface CurriculumInsight {
  readonly definitionId: string;
  readonly name: string;
  readonly activeEnrolments: number;
  readonly completedCycles: number;
  readonly publishedVersions: number;
  readonly draftVersions: number;
}

export interface ReviewOutcomeCount {
  readonly kind: "mid_review" | "final_review";
  readonly outcome: ReviewOutcome | "not_recorded";
  readonly count: number;
}

export type ReportShareBucket = ShareStatus | "not_shared";

export interface ReportShareCount {
  readonly bucket: ReportShareBucket;
  readonly count: number;
}

export interface InsightsSummary {
  readonly totalStudents: number;
  readonly journeyStages: readonly StageCount[];
  readonly workload: readonly WorkloadCount[];
  readonly activeEnrolments: number;
  readonly historicalEnrolments: number;
  readonly curricula: readonly CurriculumInsight[];
  readonly reviewOutcomes: readonly ReviewOutcomeCount[];
  readonly reportShares: readonly ReportShareCount[];
  readonly reportsGenerated: number;
}

// STANDALONE CORRECTNESS FIX, not E1-specific behavior — this changes an
// existing, centre-wide Insights number for ANY parent_accepted enrolment,
// independent of E1's relationship model. Previously excluded
// "parent_accepted" while progress.ts's isCurrentEnrolmentStatus already
// included it (a pre-existing, two-definitions-of-"active" inconsistency
// flagged but deliberately left unfixed by
// docs/product/E1_FLEXIBLE_ENROLMENT_RELATIONSHIPS.md §18/§29 during design,
// since no data could exercise the gap while at most one non-historical
// enrolment existed per student). E1 made the gap exercisable (a student can
// now legitimately be parent_accepted on one enrolment while another is also
// current) and so is what surfaced the need to actually correct it now — but
// the correction itself widens what "active" already meant for every
// existing parent_accepted enrolment in the system, E1 or not. A centre
// operator will see their Active Enrolments count (and any affected
// per-curriculum active count) increase by however many parent_accepted
// enrolments already exist, the moment this ships — this is a real,
// user-visible number change, not a new E1 feature.
const ACTIVE_ENROLMENT_STATUSES: readonly EnrolmentStatus[] = ["parent_accepted", "enrolled", "in_progress"];
const HISTORICAL_ENROLMENT_STATUSES: readonly EnrolmentStatus[] = ["completed", "cancelled"];

/**
 * E1 (next-version-local/provisional, §18): counts every one of a student's
 * currently-active enrolments' own stage, not just a single per-student
 * pick — a student with two independent enrolments in different stages must
 * contribute to both stage buckets, not just one. Falls back to the
 * existing single per-student journeyStage for students with no NOW
 * enrolment (screening-only / historical-only), matching prior behavior
 * exactly for the common single-enrolment case.
 */
function buildJourneyStages(db: EduTrackDatabase, progressByStudent: ReadonlyMap<string, StudentProgress>): StageCount[] {
  const counts = new Map<ProgressJourneyStage, number>();
  for (const student of db.students) {
    const progress = progressByStudent.get(student.id);
    if (!progress) continue;
    if (progress.nowEnrolments.length > 0) {
      for (const detail of progress.nowEnrolments) counts.set(detail.journeyStage, (counts.get(detail.journeyStage) ?? 0) + 1);
      continue;
    }
    const stage = progress.journeyStage;
    if (!stage) continue;
    counts.set(stage, (counts.get(stage) ?? 0) + 1);
  }
  return (Object.keys(JOURNEY_STAGE_LABEL) as ProgressJourneyStage[]).map((stage) => ({
    stage,
    label: JOURNEY_STAGE_LABEL[stage],
    count: counts.get(stage) ?? 0,
    href: JOURNEY_STAGE_HREF[stage],
  }));
}

function buildWorkload(db: EduTrackDatabase, permissions: readonly string[], progressByStudent: ReadonlyMap<string, StudentProgress>): WorkloadCount[] {
  // Reuses the progress index already computed once for journeyStages — buildWorkQueue would
  // otherwise recompute StudentProgress per student a second time (getStudentPrimaryAction's
  // own default), doubling the cost of every /api/insights call for no reason.
  const items = visibleWorkQueue(buildWorkQueue(db, progressByStudent), permissions);
  return WORK_CATEGORIES.map((category) => ({
    category,
    label: WORK_CATEGORY_LABEL[category],
    count: items.filter((item) => item.category === category).length,
    href: `/work?category=${category}`,
  }));
}

/** Fails closed on a dangling `curriculumVersionId` (no matching version row) by grouping it under an explicit "Unknown curriculum" bucket rather than throwing or silently dropping the enrolment. */
function buildCurriculumInsights(db: EduTrackDatabase): CurriculumInsight[] {
  const versionsById = new Map(db.curriculumVersions.map((version) => [version.id, version]));
  const definitionsById = new Map(db.curriculumDefinitions.map((definition) => [definition.id, definition]));

  interface Accumulator { name: string; active: number; completed: number; }
  const byDefinition = new Map<string, Accumulator>();

  for (const enrolment of db.enrolments) {
    const version = versionsById.get(enrolment.curriculumVersionId) ?? null;
    const definitionId = version?.definitionId ?? `unknown:${enrolment.curriculumVersionId}`;
    const name = version ? (definitionsById.get(version.definitionId)?.name ?? "Unknown curriculum") : "Unknown curriculum";
    const entry = byDefinition.get(definitionId) ?? { name, active: 0, completed: 0 };
    if (ACTIVE_ENROLMENT_STATUSES.includes(enrolment.status)) entry.active += 1;
    if (enrolment.status === "completed") entry.completed += 1;
    byDefinition.set(definitionId, entry);
  }

  for (const definition of db.curriculumDefinitions) {
    if (!byDefinition.has(definition.id)) byDefinition.set(definition.id, { name: definition.name, active: 0, completed: 0 });
  }

  return [...byDefinition.entries()]
    .map(([definitionId, entry]) => ({
      definitionId,
      name: entry.name,
      activeEnrolments: entry.active,
      completedCycles: entry.completed,
      publishedVersions: db.curriculumVersions.filter((version) => version.definitionId === definitionId && version.status === "published").length,
      draftVersions: db.curriculumVersions.filter((version) => version.definitionId === definitionId && version.status === "draft").length,
    }))
    .sort((left, right) => right.activeEnrolments - left.activeEnrolments || left.name.localeCompare(right.name));
}

function buildReviewOutcomes(db: EduTrackDatabase): ReviewOutcomeCount[] {
  const counts = new Map<string, number>();
  for (const review of db.reviews) {
    if (review.status !== "completed") continue;
    const outcome = review.outcome ?? "not_recorded";
    const key = `${review.kind}:${outcome}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].map(([key, count]) => {
    const [kind, outcome] = key.split(":") as [ReviewOutcomeCount["kind"], ReviewOutcomeCount["outcome"]];
    return { kind, outcome, count };
  });
}

/** Buckets each `current` report by its most recent share's live state (mirrors the ACTIVE/REVOKED/EXPIRED language used in share management UI), never a raw token or count of every historical share row. */
function buildReportShares(db: EduTrackDatabase): ReportShareCount[] {
  const sharesByReport = new Map<string, typeof db.reportShares>();
  for (const share of db.reportShares) {
    const list = sharesByReport.get(share.reportVersionId) ?? [];
    list.push(share);
    sharesByReport.set(share.reportVersionId, list);
  }
  const counts = new Map<ReportShareBucket, number>();
  for (const report of db.reportVersions) {
    if (report.status !== "current") continue;
    const shares = [...(sharesByReport.get(report.id) ?? [])].sort((left, right) => right.createdAt.localeCompare(left.createdAt));
    const latest = shares[0] ?? null;
    const bucket: ReportShareBucket = latest ? effectiveParentShareStatus(latest) : "not_shared";
    counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
  }
  return [...counts.entries()].map(([bucket, count]) => ({ bucket, count }));
}

/**
 * The single, shared, read-only analytics projection behind `/api/insights`
 * and the demo-mode `/insights` view. Deterministic: same `db` snapshot and
 * `permissions` always produce the same summary — no clocks, no randomness.
 * Every number traces back to an existing record; nothing is persisted here.
 */
export function buildInsightsSummary(db: EduTrackDatabase, permissions: readonly string[]): InsightsSummary {
  const progressByStudent = buildStudentProgressIndex(db);
  return {
    totalStudents: db.students.length,
    journeyStages: buildJourneyStages(db, progressByStudent),
    workload: buildWorkload(db, permissions, progressByStudent),
    activeEnrolments: db.enrolments.filter((enrolment) => ACTIVE_ENROLMENT_STATUSES.includes(enrolment.status)).length,
    historicalEnrolments: db.enrolments.filter((enrolment) => HISTORICAL_ENROLMENT_STATUSES.includes(enrolment.status)).length,
    curricula: buildCurriculumInsights(db),
    reviewOutcomes: buildReviewOutcomes(db),
    reportShares: buildReportShares(db),
    reportsGenerated: db.reportVersions.length,
  };
}
