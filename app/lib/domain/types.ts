/**
 * EduTrack domain model.
 *
 * Relational entities: no entity embeds another entity's full history.
 * Students reference guardians, enrolments, sessions and reports by id;
 * historical artifacts pin exact content versions at creation time.
 *
 * All timestamps are ISO 8601 strings (UTC).
 */

// ---------------------------------------------------------------------------
// School & staff
// ---------------------------------------------------------------------------

export interface School {
  id: string;
  name: string;
}

export type StaffRole = "administrator" | "teacher";
export type StaffStatus = "active" | "invited";

export interface StaffUser {
  id: string;
  schoolId: string;
  name: string;
  initials: string;
  role: StaffRole;
  status: StaffStatus;
}

// ---------------------------------------------------------------------------
// Students & guardians
// ---------------------------------------------------------------------------

export type StudentStatus = "active" | "awaiting_action" | "completed";

export interface Student {
  id: string;
  schoolId: string;
  /** Privacy-preserving display initial; never used for business logic. */
  initial: string;
  name: string;
  dateOfBirth: string;
  schoolLevel: string;
  assignedTeacherId: string;
  status: StudentStatus;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export type GuardianStatus = "active" | "pending_verification" | "revoked";

export interface Guardian {
  id: string;
  name: string;
  relationship: string;
  email: string;
  phone: string;
  status: GuardianStatus;
  studentId?: string;
}

export interface StudentGuardian {
  studentId: string;
  guardianId: string;
  isPrimary: boolean;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Assessment & rubric content (versioned)
// ---------------------------------------------------------------------------

export interface VersionRef {
  versionNumber: number;
  status: ContentVersionStatus;
}

export type ContentVersionStatus = "draft" | "published" | "archived";

/** Reusable assessment identity ("Communication Assessment"). */
export interface AssessmentDefinition {
  id: string;
  schoolId: string;
  name: string;
  description: string;
  currentVersionId: string | null;
}

/** A published-or-draft snapshot of an assessment's scoring structure. */
export interface AssessmentVersion {
  id: string;
  definitionId: string;
  versionNumber: number;
  status: ContentVersionStatus;
  maxCriterionScore: number;
  criteria: Array<AssessmentCriterion>;
  publishedAt: string | null;
}

export interface AssessmentCriterion {
  id: string;
  label: string;
  /** Weight as a fraction of the overall score; all weights sum to 1. */
  weight: number;
  guidance: string;
}

/** Reusable rubric identity. A rubric defines tier boundaries. */
export interface RubricDefinition {
  id: string;
  schoolId: string;
  name: string;
  currentVersionId: string | null;
}

export interface RubricVersion {
  id: string;
  definitionId: string;
  versionNumber: number;
  status: ContentVersionStatus;
  thresholds: Array<TierThreshold>;
  publishedAt: string | null;
}

export type PlacementTier = "tier_a" | "tier_b" | "tier_c";

export interface TierThreshold {
  tier: PlacementTier;
  /** Inclusive minimum overall score for this tier. Thresholds descend. */
  minOverallScore: number;
}

export interface TierProfile {
  tier: PlacementTier;
  label: string;
}

/** Static presentation metadata per tier; never per-student branching. */
export const TIER_PROFILES: Record<PlacementTier, TierProfile> = {
  tier_a: { tier: "tier_a", label: "Tier A" },
  tier_b: { tier: "tier_b", label: "Tier B" },
  tier_c: { tier: "tier_c", label: "Tier C" },
};

// ---------------------------------------------------------------------------
// Curriculum content (versioned)
// ---------------------------------------------------------------------------

export interface CurriculumDefinition {
  id: string;
  schoolId: string;
  name: string;
  code: string;
  description: string;
  targetTier: PlacementTier;
  relatedAssessmentDefinitionId: string | null;
  currentVersionId: string | null;
}

export interface CurriculumVersion {
  id: string;
  definitionId: string;
  versionNumber: number;
  status: ContentVersionStatus;
  /** Lesson order after which the mid-curriculum review is due. */
  midReviewLessonNumber: number;
  /** Informational planning figure; nothing derives dates from this. */
  expectedDurationWeeks: number;
  /** Free-text description of what the final review requires — not machine-checked. */
  finalReviewRequirements: string;
  publishedAt: string | null;
  lessonTemplateIds: string[];
}

export interface LessonTemplate {
  id: string;
  curriculumVersionId: string;
  order: number;
  title: string;
  overview: string;
  objectives: string[];
  plannedActivities: string[];
}

// ---------------------------------------------------------------------------
// Assessment sessions (screening / reviews)
// ---------------------------------------------------------------------------

export type AssessmentSessionKind = "screening" | "mid_review" | "final_review";
export type AssessmentSessionStatus = "draft" | "completed";

export interface CriterionResult {
  criterionId: string;
  label: string;
  weight: number;
  /** Raw achieved score for this criterion (0..maxCriterionScore). */
  score: number;
}

/**
 * One conducted assessment for one student. Screening sessions have
 * `enrolmentId: null`; mid/final review sessions belong to an enrolment.
 * Completed sessions are immutable historical records pinned to exact
 * assessment + rubric versions.
 */
export interface AssessmentSession {
  id: string;
  studentId: string;
  enrolmentId: string | null;
  kind: AssessmentSessionKind;
  assessmentVersionId: string;
  rubricVersionId: string;
  teacherId: string;
  status: AssessmentSessionStatus;
  observations: string;
  criterionResults: Array<CriterionResult>;
  overallScore: number | null;
  tierResult: PlacementTier | null;
  completedAt: string | null;
  createdAt?: string;
  updatedAt?: string;
  draftScores?: Array<number | null>;
  recommendationCurriculumVersionId?: string | null;
}

// ---------------------------------------------------------------------------
// Enrolments & lesson sessions
// ---------------------------------------------------------------------------

export type EnrolmentStatus =
  | "recommended"
  | "parent_accepted"
  | "enrolled"
  | "in_progress"
  | "completed"
  | "cancelled";

/**
 * E1 (flexible enrolment relationships, next-version-local/provisional —
 * docs/product/E1_FLEXIBLE_ENROLMENT_RELATIONSHIPS.md). Independent of
 * lifecycle status: an enrolment's relationship kind never implies or
 * substitutes for its `status`.
 */
export type EnrolmentRelationshipType = "independent" | "progression";

export interface Enrolment {
  id: string;
  studentId: string;
  /** Exact curriculum version assigned; later versions never affect this row. */
  curriculumVersionId: string;
  teacherId: string;
  startDate: string | null;
  expectedCompletionDate: string | null;
  completedAt: string | null;
  status: EnrolmentStatus;
  createdAt: string;
  updatedAt: string;
  sourceScreeningId?: string | null;
  previousEnrolmentId?: string | null;
  sourceReviewId?: string | null;
  /**
   * E1, optional for backward compatibility with rows/fixtures predating it —
   * use `deriveRelationshipType`/`deriveRelationshipView`
   * (app/services/edu-track-service.ts) to read the effective value, which
   * falls back to the same deterministic legacy-data rule this field's
   * absence would otherwise leave ambiguous (progression iff
   * `previousEnrolmentId` is set, independent otherwise).
   */
  relationshipType?: EnrolmentRelationshipType;
  /**
   * E1: the general-purpose progression link, set only when
   * `relationshipType === "progression"`. Distinct from `previousEnrolmentId`,
   * which additionally requires an exact completed source review (only set
   * by the legacy `createNextEnrolment` path).
   */
  predecessorEnrolmentId?: string | null;
}

export type LessonSessionStatus = "upcoming" | "current" | "completed";

export interface LessonTakeHomeSuggestion {
  templateTitle: string;
  objective: string;
  instructions: string[];
  suggestedDuration: string;
  issuedAt: string | null;
}

/** A free-text note a teacher attaches to a delivered lesson session — no status or tracking. */
export interface TakeHomeNote {
  id: string;
  studentId: string;
  enrolmentId: string;
  lessonSessionId: string;
  authorStaffId: string;
  note: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * A student's actual lesson record. Snapshots planned activities from the
 * template at session creation so later template edits never rewrite history.
 */
export interface LessonSession {
  id: string;
  enrolmentId: string;
  studentId: string;
  lessonTemplateId: string;
  lessonOrder: number;
  title: string;
  status: LessonSessionStatus;
  scheduledDate: string | null;
  conductedAt: string | null;
  /** Frozen copy of the template plan taken when the session was created. */
  plannedActivitiesSnapshot: string[];
  activitiesConducted: string[];
  teacherObservations: string;
  /** Free-form measurable result, e.g. "7 / 10". Null until recorded. */
  resultSummary: string | null;
  takeHome: LessonTakeHomeSuggestion | null;
}

// ---------------------------------------------------------------------------
// Reviews (enrolment-scoped review points)
// ---------------------------------------------------------------------------

export type ReviewKind = "mid_review" | "final_review";
export type ReviewStatus = "scheduled" | "due" | "in_progress" | "completed";
export type ReviewOutcome = "progressing" | "needs_support" | "completed";

/** Review = a review point on an enrolment, conducted via an assessment session. */
export interface Review {
  id: string;
  enrolmentId: string;
  studentId: string;
  kind: ReviewKind;
  status: ReviewStatus;
  sessionId: string | null;
  dueAfterLessonOrder: number;
  curriculumVersionId?: string;
  reviewerId?: string;
  observations?: string;
  outcome?: ReviewOutcome | null;
  recommendation?: string | null;
  reportVersionId?: string | null;
  revision?: number;
  createdAt?: string;
  updatedAt?: string;
  completedAt?: string | null;
}

// ---------------------------------------------------------------------------
// Reports, shares, parent decisions (all versioned artifacts)
// ---------------------------------------------------------------------------

export type ReportType =
  | "screening_evaluation"
  | "mid_curriculum_progress"
  | "curriculum_completion";

export type ReportDisplayType =
  | "Screening Evaluation"
  | "Mid-Curriculum Progress"
  | "Curriculum Completion";

export type ReportVersionStatus = "current" | "superseded";

/** Immutable frozen snapshot of report content at publication time. */
export interface ReportVersion {
  id: string;
  studentId: string;
  enrolmentId: string | null;
  sessionId: string | null;
  type: ReportType;
  displayType: ReportDisplayType;
  versionNumber: number;
  status: ReportVersionStatus;
  publishedAt: string;
  authorTeacherId: string;
  reviewId?: string | null;
  curriculumVersionId?: string | null;
  /** Frozen copies — never re-derived from live student data. */
  overallScore: number | null;
  criterionBreakdown: Array<{ label: string; score: number }>;
  tierLabel: string | null;
  recommendationCurriculumDefinitionId: string | null;
  recommendationCurriculumVersionId?: string | null;
  teacherSummary: string;
  strengths: string[];
  developmentAreas: string[];
  lessonsCompleted?: number;
  lessonsTotal?: number;
  takeHomeNotesCount?: number;
  screeningBaselineScore?: number | null;
  reviewOutcome?: ReviewOutcome | null;
  recommendation?: string | null;
}

export type ShareStatus = "sent" | "viewed" | "expired" | "revoked";

export interface ReportShare {
  id: string;
  reportVersionId: string;
  guardianId: string;
  /** Opaque token placeholder; production hashing/auth arrives with parent access. */
  token: string;
  createdAt: string;
  expiresAt: string | null;
  status: ShareStatus;
  firstViewedAt: string | null;
  lastViewedAt: string | null;
}

export type ParentDecisionChoice = "accepted" | "discussion_requested";

export interface ParentDecision {
  id: string;
  reportVersionId: string;
  guardianId: string;
  studentId: string;
  recommendationCurriculumDefinitionId: string | null;
  decision: ParentDecisionChoice;
  decidedAt: string;
}

// ---------------------------------------------------------------------------
// Activity records
// ---------------------------------------------------------------------------

export const ACTIVITY_TYPES = [
  "student_created",
  "student_updated",
  "guardian_added",
  "guardian_updated",
  "student_guardian_linked",
  "student_guardian_unlinked",
  "screening_started",
  "screening_updated",
  "screening_completed",
  "report_published",
  "report_shared",
  "parent_viewed",
  "parent_decision",
  "screening_decision",
  "curriculum_recommended",
  "enrolment_created",
  "enrolment_updated",
  "lesson_updated",
  "lesson_completed",
  "take_home_issued",
  "take_home_note_created",
  "take_home_note_updated",
  "review_completed",
  "review_created",
  "review_updated",
  "review_started",
  "report_finalized",
  "curriculum_completed",
  "next_curriculum_recommended",
  "next_curriculum_enrolment_created",
  "progression_enrolment_created",
  "curriculum_draft_created",
  "curriculum_amended",
  "curriculum_draft_updated",
  "curriculum_published",
  "curriculum_archived",
  "curriculum_draft_discarded",
] as const;

export type ActivityType = (typeof ACTIVITY_TYPES)[number];

const ACTIVITY_TYPE_SET: ReadonlySet<string> = new Set(ACTIVITY_TYPES);

export function isActivityType(value: unknown): value is ActivityType {
  return typeof value === "string" && ACTIVITY_TYPE_SET.has(value);
}

/** Structured event — the primary data; display strings are derived. */
export interface ActivityRecord {
  id: string;
  type: ActivityType;
  studentId: string | null;
  /** Related entity reference, e.g. "enrolment:ENR-1" or "report_version:RPV-2". */
  entityType: string | null;
  entityId: string | null;
  actorStaffId: string | null;
  occurredAt: string;
  summary: string;
  tone: "teal" | "blue" | "amber";
}
