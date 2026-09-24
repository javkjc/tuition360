import { DEFAULT_TIER_THRESHOLDS, DEFINITION_IDS } from "../lib/domain/config.ts";
import type {
  ActivityRecord,
  AssessmentDefinition,
  AssessmentSession,
  AssessmentVersion,
  CriterionResult,
  CurriculumDefinition,
  CurriculumVersion,
  Enrolment,
  Guardian,
  LessonSession,
  LessonTemplate,
  PlacementTier,
  ReportShare,
  ReportVersion,
  Review,
  RubricDefinition,
  RubricVersion,
  School,
  StaffUser,
  Student,
  StudentGuardian,
} from "../lib/domain/types";
import type { EduTrackDatabase } from "./storage";

/**
 * Seed/demo data expressed in the relational domain model.
 * Demonstration content — not application source of truth. Swapping the
 * storage adapter for D1 removes it entirely.
 *
 * Preserved stories (see docs/product/demo-data.md for the full persona map):
 *  - J: screening 61/Tier B; Curriculum A (FCP-A v3) completed with lessons,
 *    mid review 58 and final review 76; Curriculum B (FDP-B v2) in progress at
 *    lesson 6 with issued take-home guidance; mid-progress
 *    report corrected (v1 superseded → v2 accepted); next curriculum (ACP-C)
 *    recommended, awaiting parent decision.
 *  - M: screened 61/Tier B → FDP-B recommended; screening report shared,
 *    awaiting parent decision.
 *  - A: profile created, awaiting screening.
 *  - K: screened 54/Tier C → FCP-A completed, final review 82/Tier A,
 *    completion report accepted → advanced programme accepted, ready to start;
 *    original screening share has since expired.
 *  - R: screened 65/Tier B → FDP-B lessons complete, final review due.
 *  - N: screening in progress (2 of 4 criteria observed), draft session.
 */

const SCHOOL_ID = "SCH-001";
const TAN = "STF-tan";
const LIM = "STF-lim";

/**
 * Report-share expiry gates an "active" boolean off the real clock
 * (see isActiveParentShare), so seed shares are timestamped relative to
 * when the demo boots rather than fixed 2026 dates — otherwise every share
 * would read as expired the moment enough real-world time had passed.
 */
const SEED_NOW = Date.now();
function daysFromSeedNow(days: number): string {
  return new Date(SEED_NOW + days * 24 * 60 * 60 * 1000).toISOString();
}

export const LESSON_TITLES = [
  "Baseline Communication",
  "Listening and Response",
  "Object Recognition",
  "Word Association",
  "Guided Instruction",
  "Sentence Building",
  "Sentence Development",
  "Applied Communication",
  "Independent Response",
  "Context Recognition",
  "Consolidation",
  "Programme Completion",
  "Flexible Conversation",
  "Independent Storytelling",
  "Applied Vocabulary",
  "Advanced Programme Review",
];

const COMMUNICATION_CRITERIA = [
  { id: "CRIT-comm-1", label: "Communication", weight: 0.3, guidance: "Follows instructions, verbal response, vocabulary usage" },
  { id: "CRIT-comm-2", label: "Recognition", weight: 0.25, guidance: "Object recognition, category matching, associations" },
  { id: "CRIT-comm-3", label: "Attention", weight: 0.2, guidance: "Sustained attention, task transitions, response time" },
  { id: "CRIT-comm-4", label: "Motor skills", weight: 0.25, guidance: "Fine-motor control, coordination, task completion" },
] as const;

function criterionResults(scores: [number, number, number, number]): Array<CriterionResult> {
  return COMMUNICATION_CRITERIA.map((criterion, index) => ({
    criterionId: criterion.id,
    label: criterion.label,
    weight: criterion.weight,
    score: scores[index],
  }));
}

/** Weighted overall using the fixed v1 weights — mirrors computeOverallScore. */
function overallOf(scores: [number, number, number, number]): number {
  const [c, r, a, m] = scores;
  return Math.round(c * 0.3 + r * 0.25 + a * 0.2 + m * 0.25);
}

function tierOf(score: number): PlacementTier {
  if (score >= 70) return "tier_a";
  if (score >= 40) return "tier_b";
  return "tier_c";
}

function buildLessonTemplates(curriculumVersionId: string, count: number): LessonTemplate[] {
  return LESSON_TITLES.slice(0, count).map((title, index) => ({
    id: `${curriculumVersionId}-TPL-${String(index + 1).padStart(2, "0")}`,
    curriculumVersionId,
    order: index + 1,
    title,
    overview:
      "Structured communication practice combining recognition, guided response, and independent sentence building.",
    objectives: [
      "Follow two-step instructions",
      "Recognise and name target vocabulary",
      "Construct simple sentences independently",
    ],
    plannedActivities: [
      "Warm-up recognition drill",
      "Guided matching activity",
      "Sentence construction practice",
    ],
  }));
}

interface LessonSeedOptions {
  completedCount: number;
  currentOrder: number | null;
}

function buildLessonSessions(
  enrolmentId: string,
  studentId: string,
  versionId: string,
  lessonCount: number,
  options: LessonSeedOptions,
): LessonSession[] {
  const templates = buildLessonTemplates(versionId, lessonCount);
  return Array.from({ length: lessonCount }, (_, index) => {
    const order = index + 1;
    const isCompleted = order <= options.completedCount;
    const isCurrent = !isCompleted && order === options.currentOrder;
    const template = templates[index];
    return {
      id: `${enrolmentId}-LES-${String(order).padStart(2, "0")}`,
      enrolmentId,
      studentId,
      lessonTemplateId: template.id,
      lessonOrder: order,
      title: template.title,
      status: (isCompleted ? "completed" : isCurrent ? "current" : "upcoming") as LessonSession["status"],
      scheduledDate: null,
      conductedAt: isCompleted ? "2026-08-01T09:00:00.000Z" : null,
      plannedActivitiesSnapshot: [...template.plannedActivities],
      activitiesConducted: isCompleted ? ["Object recognition drill", "Guided sentence practice"] : [],
      teacherObservations: isCompleted ? "Student engaged well and required minimal prompting." : "",
      resultSummary: isCompleted ? "8 / 10" : null,
      takeHome: null,
    } satisfies LessonSession;
  });
}

export function buildSeedDatabase(): EduTrackDatabase {
  // -- school & staff -------------------------------------------------------
  const schools: School[] = [{ id: SCHOOL_ID, name: "Portfolio Learning Studio" }];
  const staffUsers: StaffUser[] = [
    { id: TAN, schoolId: SCHOOL_ID, name: "Demo Administrator", initials: "DA", role: "administrator", status: "active" },
    { id: LIM, schoolId: SCHOOL_ID, name: "Demo Teacher", initials: "DT", role: "teacher", status: "active" },
    { id: "STF-sarah", schoolId: SCHOOL_ID, name: "Demo Reviewer", initials: "DR", role: "teacher", status: "active" },
    { id: "STF-jiawei", schoolId: SCHOOL_ID, name: "Invited Teacher", initials: "IT", role: "teacher", status: "invited" },
  ];

  // -- students & guardians -------------------------------------------------
  const students: Student[] = [
    { id: "STU-0001", schoolId: SCHOOL_ID, initial: "J", name: "Jules Arden", dateOfBirth: "2019-04-14", schoolLevel: "Primary 1", assignedTeacherId: TAN, status: "active", notes: "Responds well to visual prompts.", createdAt: "2026-04-28T08:30:00.000Z", updatedAt: "2026-08-18T02:15:00.000Z" },
    { id: "STU-0002", schoolId: SCHOOL_ID, initial: "M", name: "Mira Sol", dateOfBirth: "2019-11-22", schoolLevel: "Kindergarten 2", assignedTeacherId: TAN, status: "awaiting_action", notes: "", createdAt: "2026-08-19T08:00:00.000Z", updatedAt: "2026-08-19T12:05:00.000Z" },
    { id: "STU-0003", schoolId: SCHOOL_ID, initial: "A", name: "Ari Rowan", dateOfBirth: "2019-06-03", schoolLevel: "Primary 1", assignedTeacherId: TAN, status: "awaiting_action", notes: "Profile created; screening not started.", createdAt: "2026-08-20T09:12:00.000Z", updatedAt: "2026-08-20T09:12:00.000Z" },
    { id: "STU-0004", schoolId: SCHOOL_ID, initial: "K", name: "Kai Mercer", dateOfBirth: "2018-07-19", schoolLevel: "Primary 2", assignedTeacherId: LIM, status: "completed", notes: "", createdAt: "2026-04-20T10:00:00.000Z", updatedAt: "2026-08-16T11:00:00.000Z" },
    { id: "STU-0005", schoolId: SCHOOL_ID, initial: "R", name: "Rhea Tan", dateOfBirth: "2019-02-11", schoolLevel: "Primary 1", assignedTeacherId: TAN, status: "active", notes: "Lessons complete; curriculum review pending.", createdAt: "2026-07-29T08:00:00.000Z", updatedAt: "2026-08-28T11:00:00.000Z" },
    { id: "STU-0006", schoolId: SCHOOL_ID, initial: "N", name: "Nadia Cole", dateOfBirth: "2019-09-08", schoolLevel: "Kindergarten 2", assignedTeacherId: LIM, status: "awaiting_action", notes: "Screening started; two criteria still to observe.", createdAt: "2026-08-25T09:00:00.000Z", updatedAt: "2026-08-27T10:20:00.000Z" },
  ];
  const guardians: Guardian[] = [
    { id: "GRD-j", name: "Sera Arden", studentId: "STU-0001", relationship: "Mother", email: "sera.arden@example.invalid", phone: "+65 0000 0001", status: "active" },
    { id: "GRD-m", name: "Noah Sol", studentId: "STU-0002", relationship: "Father", email: "noah.sol@example.invalid", phone: "+65 0000 0002", status: "active" },
    { id: "GRD-a", name: "Lina Rowan", studentId: "STU-0003", relationship: "Mother", email: "lina.rowan@example.invalid", phone: "+65 0000 0003", status: "active" },
    { id: "GRD-k", name: "Evan Mercer", studentId: "STU-0004", relationship: "Father", email: "evan.mercer@example.invalid", phone: "+65 0000 0004", status: "active" },
    { id: "GRD-family", name: "Dana Whitfield", relationship: "Guardian", email: "dana.whitfield@example.invalid", phone: "+65 0000 0012", status: "active" },
    { id: "GRD-n", name: "Priya Cole", studentId: "STU-0006", relationship: "Mother", email: "priya.cole@example.invalid", phone: "+65 0000 0006", status: "active" },
  ];
  const studentGuardians: StudentGuardian[] = [
    { studentId: "STU-0001", guardianId: "GRD-j", isPrimary: true, createdAt: "2026-04-28T08:31:00.000Z" },
    { studentId: "STU-0001", guardianId: "GRD-family", isPrimary: false, createdAt: "2026-05-02T08:31:00.000Z" },
    { studentId: "STU-0002", guardianId: "GRD-m", isPrimary: true, createdAt: "2026-08-19T08:01:00.000Z" },
    { studentId: "STU-0003", guardianId: "GRD-a", isPrimary: false, createdAt: "2026-08-20T09:13:00.000Z" },
    { studentId: "STU-0003", guardianId: "GRD-family", isPrimary: true, createdAt: "2026-08-20T09:14:00.000Z" },
    { studentId: "STU-0004", guardianId: "GRD-k", isPrimary: true, createdAt: "2026-04-20T10:01:00.000Z" },
    { studentId: "STU-0006", guardianId: "GRD-n", isPrimary: true, createdAt: "2026-08-25T09:01:00.000Z" },
  ];

  // -- assessment & rubric content -----------------------------------------
  const assessmentV1: AssessmentVersion = {
    id: "ASM-communication-v1",
    definitionId: DEFINITION_IDS.assessmentCommunication,
    versionNumber: 1,
    status: "published",
    maxCriterionScore: 100,
    criteria: COMMUNICATION_CRITERIA.map((criterion) => ({ ...criterion })),
    publishedAt: "2026-03-02T09:00:00.000Z",
  };
  const assessmentDefinitions: AssessmentDefinition[] = [
    {
      id: DEFINITION_IDS.assessmentCommunication,
      schoolId: SCHOOL_ID,
      name: "Communication Assessment",
      description: "Baseline screening across four weighted development categories.",
      currentVersionId: assessmentV1.id,
    },
  ];
  const rubricV1: RubricVersion = {
    id: "RUB-placement-v1",
    definitionId: DEFINITION_IDS.rubricPlacement,
    versionNumber: 1,
    status: "published",
    thresholds: DEFAULT_TIER_THRESHOLDS.map((threshold) => ({ ...threshold })),
    publishedAt: "2026-03-02T09:00:00.000Z",
  };
  const rubricDefinitions: RubricDefinition[] = [
    { id: DEFINITION_IDS.rubricPlacement, schoolId: SCHOOL_ID, name: "Tuition360 Placement Rubric", currentVersionId: rubricV1.id },
  ];

  // -- curriculum content ---------------------------------------------------
  const curriculumDefinitions: CurriculumDefinition[] = [
    { id: DEFINITION_IDS.curriculumFcpA, schoolId: SCHOOL_ID, name: "Foundation Communication Programme", code: "FCP-A", description: "Structured communication development for students working toward Tier C foundations.", targetTier: "tier_c", relatedAssessmentDefinitionId: DEFINITION_IDS.assessmentCommunication, currentVersionId: "CV-fcp-a-v3" },
    { id: DEFINITION_IDS.curriculumFdpB, schoolId: SCHOOL_ID, name: "Foundation Development Programme", code: "FDP-B", description: "Core communication and recognition development pathway.", targetTier: "tier_b", relatedAssessmentDefinitionId: DEFINITION_IDS.assessmentCommunication, currentVersionId: "CV-fdp-b-v2" },
    { id: DEFINITION_IDS.curriculumAcpC, schoolId: SCHOOL_ID, name: "Advanced Communication Programme", code: "ACP-C", description: "Advanced conversation, storytelling, and applied vocabulary work.", targetTier: "tier_a", relatedAssessmentDefinitionId: DEFINITION_IDS.assessmentCommunication, currentVersionId: "CV-acp-c-v1" },
  ];

  const curriculumVersions: CurriculumVersion[] = [
    // Historical FCP-A versions — superseded by v3, kept for version-history context.
    { id: "CV-fcp-a-v1", definitionId: DEFINITION_IDS.curriculumFcpA, versionNumber: 1, status: "archived", midReviewLessonNumber: 6, expectedDurationWeeks: 12, finalReviewRequirements: "All 12 lessons completed; overall score and tier recorded against the Communication Assessment.", publishedAt: "2026-01-06T09:00:00.000Z", lessonTemplateIds: [] },
    { id: "CV-fcp-a-v2", definitionId: DEFINITION_IDS.curriculumFcpA, versionNumber: 2, status: "archived", midReviewLessonNumber: 6, expectedDurationWeeks: 12, finalReviewRequirements: "All 12 lessons completed; overall score and tier recorded against the Communication Assessment. Added explicit recognition-drill guidance.", publishedAt: "2026-04-20T09:00:00.000Z", lessonTemplateIds: [] },
    { id: "CV-fcp-a-v3", definitionId: DEFINITION_IDS.curriculumFcpA, versionNumber: 3, status: "published", midReviewLessonNumber: 6, expectedDurationWeeks: 12, finalReviewRequirements: "All 12 lessons completed; overall score and tier recorded against the Communication Assessment.", publishedAt: "2026-08-12T09:00:00.000Z", lessonTemplateIds: [] },
    { id: "CV-fdp-b-v2", definitionId: DEFINITION_IDS.curriculumFdpB, versionNumber: 2, status: "published", midReviewLessonNumber: 6, expectedDurationWeeks: 12, finalReviewRequirements: "All 12 lessons completed; overall score and tier recorded against the Communication Assessment.", publishedAt: "2026-08-09T09:00:00.000Z", lessonTemplateIds: [] },
    { id: "CV-acp-c-v1", definitionId: DEFINITION_IDS.curriculumAcpC, versionNumber: 1, status: "published", midReviewLessonNumber: 8, expectedDurationWeeks: 16, finalReviewRequirements: "All 16 lessons completed; overall score and tier recorded against the Communication Assessment.", publishedAt: "2026-08-18T09:00:00.000Z", lessonTemplateIds: [] },
  ];
  const lessonTemplates: LessonTemplate[] = [
    ...buildLessonTemplates("CV-fcp-a-v1", 12),
    ...buildLessonTemplates("CV-fcp-a-v2", 12),
    ...buildLessonTemplates("CV-fcp-a-v3", 12),
    ...buildLessonTemplates("CV-fdp-b-v2", 12),
    ...buildLessonTemplates("CV-acp-c-v1", 16),
  ];
  for (const version of curriculumVersions) {
    version.lessonTemplateIds = lessonTemplates
      .filter((template) => template.curriculumVersionId === version.id)
      .map((template) => template.id);
  }

  // -- enrolments -----------------------------------------------------------
  const enrolments: Enrolment[] = [
    { id: "ENR-j-1", studentId: "STU-0001", curriculumVersionId: "CV-fcp-a-v3", teacherId: TAN, startDate: "2026-05-04", expectedCompletionDate: "2026-07-24", completedAt: "2026-07-24", status: "completed", createdAt: "2026-05-01T09:00:00.000Z", updatedAt: "2026-07-24T09:00:00.000Z" },
    { id: "ENR-j-2", studentId: "STU-0001", curriculumVersionId: "CV-fdp-b-v2", teacherId: TAN, startDate: "2026-08-03", expectedCompletionDate: "2026-10-23", completedAt: null, status: "in_progress", createdAt: "2026-07-31T14:00:00.000Z", updatedAt: "2026-08-18T02:15:00.000Z" },
    { id: "ENR-j-3", studentId: "STU-0001", curriculumVersionId: "CV-acp-c-v1", teacherId: TAN, startDate: null, expectedCompletionDate: null, completedAt: null, status: "recommended", createdAt: "2026-08-20T10:00:00.000Z", updatedAt: "2026-08-20T10:00:00.000Z", sourceScreeningId: null },
    { id: "ENR-m-1", studentId: "STU-0002", curriculumVersionId: "CV-fdp-b-v2", teacherId: TAN, startDate: null, expectedCompletionDate: null, completedAt: null, status: "recommended", createdAt: "2026-08-19T10:00:00.000Z", updatedAt: "2026-08-19T10:00:00.000Z", sourceScreeningId: "SES-m-screening" },
    { id: "ENR-k-1", studentId: "STU-0004", curriculumVersionId: "CV-fcp-a-v3", teacherId: LIM, startDate: "2026-05-06", expectedCompletionDate: "2026-07-29", completedAt: "2026-07-29", status: "completed", createdAt: "2026-05-02T09:00:00.000Z", updatedAt: "2026-07-29T09:00:00.000Z" },
    { id: "ENR-k-2", studentId: "STU-0004", curriculumVersionId: "CV-acp-c-v1", teacherId: LIM, startDate: null, expectedCompletionDate: null, completedAt: null, status: "parent_accepted", createdAt: "2026-08-16T11:00:00.000Z", updatedAt: "2026-08-16T11:00:00.000Z" },
    { id: "ENR-r-1", studentId: "STU-0005", curriculumVersionId: "CV-fdp-b-v2", teacherId: TAN, startDate: "2026-08-01", expectedCompletionDate: "2026-10-23", completedAt: null, status: "in_progress", createdAt: "2026-07-29T09:00:00.000Z", updatedAt: "2026-08-28T11:00:00.000Z", sourceScreeningId: "SES-r-screening" },
  ];

  // -- assessment sessions --------------------------------------------------
  const assessmentSessions: AssessmentSession[] = [
    {
      id: "SES-j-screening", studentId: "STU-0001", enrolmentId: null, kind: "screening",
      assessmentVersionId: assessmentV1.id, rubricVersionId: rubricV1.id, teacherId: TAN,
      status: "completed", observations: "Engaged well with familiar objects; followed two-step instructions with occasional prompting.",
      criterionResults: criterionResults([58, 64, 60, 62]), overallScore: overallOf([58, 64, 60, 62]),
      tierResult: tierOf(overallOf([58, 64, 60, 62])), completedAt: "2026-05-02T09:30:00.000Z", recommendationCurriculumVersionId: "CV-fdp-b-v2",
    },
    {
      id: "SES-j-e1-mid", studentId: "STU-0001", enrolmentId: "ENR-j-1", kind: "mid_review",
      assessmentVersionId: assessmentV1.id, rubricVersionId: rubricV1.id, teacherId: TAN,
      status: "completed", observations: "Steady comprehension gains; expressive sentences still short.",
      criterionResults: criterionResults([55, 55, 60, 63]), overallScore: overallOf([55, 55, 60, 63]),
      tierResult: tierOf(overallOf([55, 55, 60, 63])), completedAt: "2026-06-15T10:00:00.000Z",
    },
    {
      id: "SES-j-e1-final", studentId: "STU-0001", enrolmentId: "ENR-j-1", kind: "final_review",
      assessmentVersionId: assessmentV1.id, rubricVersionId: rubricV1.id, teacherId: TAN,
      status: "completed", observations: "Strong improvement in comprehension and vocabulary usage.",
      criterionResults: criterionResults([72, 78, 80, 74]), overallScore: overallOf([72, 78, 80, 74]),
      tierResult: tierOf(overallOf([72, 78, 80, 74])), completedAt: "2026-07-22T10:00:00.000Z",
    },
    {
      id: "SES-m-screening", studentId: "STU-0002", enrolmentId: null, kind: "screening",
      assessmentVersionId: assessmentV1.id, rubricVersionId: rubricV1.id, teacherId: TAN,
      status: "completed", observations: "Good foundation with growth areas in expressive communication.",
      criterionResults: criterionResults([58, 64, 60, 62]), overallScore: overallOf([58, 64, 60, 62]),
      tierResult: tierOf(overallOf([58, 64, 60, 62])), completedAt: "2026-08-19T09:40:00.000Z", recommendationCurriculumVersionId: "CV-fdp-b-v2",
    },
    {
      id: "SES-k-screening", studentId: "STU-0004", enrolmentId: null, kind: "screening",
      assessmentVersionId: assessmentV1.id, rubricVersionId: rubricV1.id, teacherId: LIM,
      status: "completed", observations: "Foundations still emerging across categories.",
      criterionResults: criterionResults([50, 56, 52, 58]), overallScore: overallOf([50, 56, 52, 58]),
      tierResult: tierOf(overallOf([50, 56, 52, 58])), completedAt: "2026-05-05T09:00:00.000Z", recommendationCurriculumVersionId: "CV-fcp-a-v3",
    },
    {
      id: "SES-k-e1-final", studentId: "STU-0004", enrolmentId: "ENR-k-1", kind: "final_review",
      assessmentVersionId: assessmentV1.id, rubricVersionId: rubricV1.id, teacherId: LIM,
      status: "completed", observations: "Strong progress across all categories; ready for advanced work.",
      criterionResults: criterionResults([80, 84, 82, 82]), overallScore: overallOf([80, 84, 82, 82]),
      tierResult: tierOf(overallOf([80, 84, 82, 82])), completedAt: "2026-07-27T10:00:00.000Z",
    },
    {
      id: "SES-r-screening", studentId: "STU-0005", enrolmentId: null, kind: "screening",
      assessmentVersionId: assessmentV1.id, rubricVersionId: rubricV1.id, teacherId: TAN,
      status: "completed", observations: "Good foundation with clear readiness for structured development work.",
      criterionResults: criterionResults([64, 66, 63, 67]), overallScore: overallOf([64, 66, 63, 67]),
      tierResult: tierOf(overallOf([64, 66, 63, 67])), completedAt: "2026-07-29T09:30:00.000Z", recommendationCurriculumVersionId: "CV-fdp-b-v2",
    },
    {
      id: "SES-n-screening", studentId: "STU-0006", enrolmentId: null, kind: "screening",
      assessmentVersionId: assessmentV1.id, rubricVersionId: rubricV1.id, teacherId: LIM,
      status: "draft", observations: "Confident with object recognition so far; still to observe attention and motor-skill criteria.",
      criterionResults: criterionResults([60, 68, 0, 0]).slice(0, 2), overallScore: null, tierResult: null, completedAt: null,
      createdAt: "2026-08-25T09:30:00.000Z", updatedAt: "2026-08-27T10:20:00.000Z",
    },
  ];

  // -- lesson sessions ------------------------------------------------------
  const lessonSessions: LessonSession[] = [
    ...buildLessonSessions("ENR-j-1", "STU-0001", "CV-fcp-a-v3", 12, { completedCount: 12, currentOrder: null }),
    ...buildLessonSessions("ENR-j-2", "STU-0001", "CV-fdp-b-v2", 12, { completedCount: 6, currentOrder: 7 }),
    ...buildLessonSessions("ENR-k-1", "STU-0004", "CV-fcp-a-v3", 12, { completedCount: 12, currentOrder: null }),
    ...buildLessonSessions("ENR-k-2", "STU-0004", "CV-acp-c-v1", 16, { completedCount: 0, currentOrder: 1 }),
    ...buildLessonSessions("ENR-r-1", "STU-0005", "CV-fdp-b-v2", 12, { completedCount: 12, currentOrder: null }),
  ];

  // Most recent completed lesson on J's active enrolment carries issued
  // take-home guidance, so the demo shows the feature rather than an
  // always-empty take-home panel on every delivered lesson.
  const jLesson6 = lessonSessions.find((lesson) => lesson.id === "ENR-j-2-LES-06");
  if (jLesson6) {
    jLesson6.takeHome = {
      templateTitle: "Object Matching Exercise",
      objective: "Reinforce word-object association",
      instructions: [
        "Place five familiar objects on a table.",
        "Ask the child to identify each object.",
        "Repeat objects that were not identified correctly.",
        "Complete the activity on three separate days.",
      ],
      suggestedDuration: "10–15 minutes",
      issuedAt: "2026-08-18T02:15:00.000Z",
    };
  }

  // -- reviews ----------------------------------------------------------------
  const reviews: Review[] = [
    { id: "REV-j-e1-mid", enrolmentId: "ENR-j-1", studentId: "STU-0001", curriculumVersionId: "CV-fcp-a-v3", reviewerId: TAN, kind: "mid_review", status: "completed", sessionId: "SES-j-e1-mid", dueAfterLessonOrder: 6, observations: "Steady comprehension gains; expressive sentences still short.", outcome: "progressing", recommendation: "Continue extending sentence length.", reportVersionId: "RPV-j-mid-v2", revision: 2, createdAt: "2026-06-01T09:00:00.000Z", updatedAt: "2026-06-15T10:00:00.000Z", completedAt: "2026-06-15T10:00:00.000Z" },
    { id: "REV-j-e1-final", enrolmentId: "ENR-j-1", studentId: "STU-0001", curriculumVersionId: "CV-fcp-a-v3", reviewerId: TAN, kind: "final_review", status: "completed", sessionId: "SES-j-e1-final", dueAfterLessonOrder: 12, observations: "Strong improvement in comprehension and vocabulary usage.", outcome: "completed", recommendation: "Review next curriculum options.", reportVersionId: "RPV-j-comp-v1", revision: 2, createdAt: "2026-07-01T09:00:00.000Z", updatedAt: "2026-07-22T10:00:00.000Z", completedAt: "2026-07-22T10:00:00.000Z" },
    { id: "REV-j-e2-mid", enrolmentId: "ENR-j-2", studentId: "STU-0001", curriculumVersionId: "CV-fdp-b-v2", reviewerId: TAN, kind: "mid_review", status: "due", sessionId: null, dueAfterLessonOrder: 6, observations: "", outcome: null, recommendation: null, reportVersionId: null, revision: 1, createdAt: "2026-08-01T09:00:00.000Z", updatedAt: "2026-08-01T09:00:00.000Z", completedAt: null },
    { id: "REV-k-e1-final", enrolmentId: "ENR-k-1", studentId: "STU-0004", curriculumVersionId: "CV-fcp-a-v3", reviewerId: LIM, kind: "final_review", status: "completed", sessionId: "SES-k-e1-final", dueAfterLessonOrder: 12, observations: "Strong progress across all categories; ready for advanced work.", outcome: "completed", recommendation: "Move to the advanced communication programme.", reportVersionId: "RPV-k-comp-v1", revision: 2, createdAt: "2026-07-01T09:00:00.000Z", updatedAt: "2026-07-27T10:00:00.000Z", completedAt: "2026-07-27T10:00:00.000Z" },
    { id: "REV-r-e1-final", enrolmentId: "ENR-r-1", studentId: "STU-0005", curriculumVersionId: "CV-fdp-b-v2", reviewerId: TAN, kind: "final_review", status: "due", sessionId: null, dueAfterLessonOrder: 12, observations: "", outcome: null, recommendation: null, reportVersionId: null, revision: 1, createdAt: "2026-08-01T09:00:00.000Z", updatedAt: "2026-08-01T09:00:00.000Z", completedAt: null },
  ];

  // -- reports (immutable frozen snapshots) ------------------------------------
  const reportVersions: ReportVersion[] = [
    {
      id: "RPV-j-scr-v1", studentId: "STU-0001", enrolmentId: null, sessionId: "SES-j-screening",
      type: "screening_evaluation", displayType: "Screening Evaluation", versionNumber: 1, status: "current",
      publishedAt: "2026-05-02T12:00:00.000Z", authorTeacherId: TAN, overallScore: 61,
      criterionBreakdown: [
        { label: "Communication", score: 58 }, { label: "Recognition", score: 64 },
        { label: "Attention", score: 60 }, { label: "Motor skills", score: 62 },
      ],
      tierLabel: "Tier B", recommendationCurriculumDefinitionId: DEFINITION_IDS.curriculumFdpB, recommendationCurriculumVersionId: "CV-fdp-b-v2",
      teacherSummary: "Engaged well with familiar objects; followed two-step instructions with occasional prompting.",
      strengths: ["Follows two-step instructions", "Recognizes familiar objects confidently"],
      developmentAreas: ["Vocabulary usage in new contexts", "Independent sentence formation"],
    },
    {
      id: "RPV-j-mid-v1", studentId: "STU-0001", enrolmentId: "ENR-j-1", sessionId: "SES-j-e1-mid", reviewId: "REV-j-e1-mid", curriculumVersionId: "CV-fcp-a-v3",
      type: "mid_curriculum_progress", displayType: "Mid-Curriculum Progress", versionNumber: 1, status: "superseded",
      publishedAt: "2026-06-16T09:00:00.000Z", authorTeacherId: TAN, overallScore: 58,
      criterionBreakdown: [
        { label: "Communication", score: 55 }, { label: "Recognition", score: 55 },
        { label: "Attention", score: 60 }, { label: "Motor skills", score: 63 },
      ],
      tierLabel: "Tier B", recommendationCurriculumDefinitionId: null,
      teacherSummary: "Steady progress since baseline.", strengths: ["Task persistence"], developmentAreas: ["Sentence length"],
    },
    {
      id: "RPV-j-mid-v2", studentId: "STU-0001", enrolmentId: "ENR-j-1", sessionId: "SES-j-e1-mid", reviewId: "REV-j-e1-mid", curriculumVersionId: "CV-fcp-a-v3",
      type: "mid_curriculum_progress", displayType: "Mid-Curriculum Progress", versionNumber: 2, status: "current",
      publishedAt: "2026-08-04T09:00:00.000Z", authorTeacherId: TAN, overallScore: 58,
      criterionBreakdown: [
        { label: "Communication", score: 55 }, { label: "Recognition", score: 55 },
        { label: "Attention", score: 60 }, { label: "Motor skills", score: 63 },
      ],
      tierLabel: "Tier B", recommendationCurriculumDefinitionId: DEFINITION_IDS.curriculumFdpB, recommendationCurriculumVersionId: "CV-fdp-b-v2",
      teacherSummary: "Comprehension improving steadily; focus next on longer independent sentences.",
      strengths: ["Follows two-step instructions", "Engages well with guided activities"],
      developmentAreas: ["Vocabulary usage in new contexts", "Independent sentence formation"],
    },
    {
      id: "RPV-m-scr-v1", studentId: "STU-0002", enrolmentId: null, sessionId: "SES-m-screening",
      type: "screening_evaluation", displayType: "Screening Evaluation", versionNumber: 1, status: "current",
      publishedAt: "2026-08-19T12:00:00.000Z", authorTeacherId: TAN, overallScore: 61,
      criterionBreakdown: [
        { label: "Communication", score: 58 }, { label: "Recognition", score: 64 },
        { label: "Attention", score: 60 }, { label: "Motor skills", score: 62 },
      ],
      tierLabel: "Tier B", recommendationCurriculumDefinitionId: DEFINITION_IDS.curriculumFdpB, recommendationCurriculumVersionId: "CV-fdp-b-v2",
      teacherSummary: "Good foundation with development opportunities in expressive communication and recognition speed.",
      strengths: ["Recognizes familiar objects confidently"], developmentAreas: ["Expressive communication", "Response speed"],
    },
    {
      id: "RPV-k-comp-v1", studentId: "STU-0004", enrolmentId: "ENR-k-1", sessionId: "SES-k-e1-final", reviewId: "REV-k-e1-final", curriculumVersionId: "CV-fcp-a-v3",
      type: "curriculum_completion", displayType: "Curriculum Completion", versionNumber: 1, status: "current",
      publishedAt: "2026-07-30T09:00:00.000Z", authorTeacherId: LIM, overallScore: 82,
      criterionBreakdown: [
        { label: "Communication", score: 80 }, { label: "Recognition", score: 84 },
        { label: "Attention", score: 82 }, { label: "Motor skills", score: 82 },
      ],
      tierLabel: "Tier A", recommendationCurriculumDefinitionId: DEFINITION_IDS.curriculumAcpC, recommendationCurriculumVersionId: "CV-acp-c-v1",
      teacherSummary: "Strong progress across all categories; recommend the advanced communication programme.",
      strengths: ["Independent response", "Category fluency"], developmentAreas: ["Storytelling structure"],
    },
    {
      id: "RPV-j-comp-v1", studentId: "STU-0001", enrolmentId: "ENR-j-1", sessionId: "SES-j-e1-final", reviewId: "REV-j-e1-final", curriculumVersionId: "CV-fcp-a-v3",
      type: "curriculum_completion", displayType: "Curriculum Completion", versionNumber: 1, status: "current",
      publishedAt: "2026-07-22T10:05:00.000Z", authorTeacherId: TAN, overallScore: 76,
      criterionBreakdown: [
        { label: "Communication", score: 72 }, { label: "Recognition", score: 78 },
        { label: "Attention", score: 80 }, { label: "Motor skills", score: 74 },
      ],
      tierLabel: "Tier B", recommendationCurriculumDefinitionId: null, recommendationCurriculumVersionId: null,
      teacherSummary: "Strong improvement in comprehension and vocabulary usage.", strengths: ["Consistent engagement"], developmentAreas: ["Independent sentence formation"],
      lessonsCompleted: 12, lessonsTotal: 12, takeHomeNotesCount: 0, screeningBaselineScore: 61, reviewOutcome: "completed", recommendation: "Review next curriculum options.",
    },
  ];

  const reportShares: ReportShare[] = [
    // Active — guardian has viewed the current mid-programme report.
    { id: "SHR-j-mid", reportVersionId: "RPV-j-mid-v2", guardianId: "GRD-j", token: "share-token-j-mid", createdAt: daysFromSeedNow(-6), expiresAt: daysFromSeedNow(24), status: "viewed", firstViewedAt: daysFromSeedNow(-5), lastViewedAt: daysFromSeedNow(-4) },
    // Active, awaiting the guardian to open it — pairs with M's recommendation awaiting a parent decision.
    { id: "SHR-m-scr", reportVersionId: "RPV-m-scr-v1", guardianId: "GRD-m", token: "share-token-m-scr", createdAt: daysFromSeedNow(-1), expiresAt: daysFromSeedNow(29), status: "sent", firstViewedAt: null, lastViewedAt: null },
    // Expired — the guardian viewed it, but the link's 30-day window has lapsed.
    { id: "SHR-k-comp", reportVersionId: "RPV-k-comp-v1", guardianId: "GRD-k", token: "share-token-k-comp", createdAt: daysFromSeedNow(-40), expiresAt: daysFromSeedNow(-10), status: "viewed", firstViewedAt: daysFromSeedNow(-39), lastViewedAt: daysFromSeedNow(-38) },
    // Revoked — an early screening share the centre withdrew after a correction.
    { id: "SHR-j-scr", reportVersionId: "RPV-j-scr-v1", guardianId: "GRD-j", token: "share-token-j-scr", createdAt: daysFromSeedNow(-30), expiresAt: daysFromSeedNow(0), status: "revoked", firstViewedAt: daysFromSeedNow(-29), lastViewedAt: daysFromSeedNow(-29) },
  ];

  const parentDecisions: Array<{
    id: string;
    reportVersionId: string;
    guardianId: string;
    studentId: string;
    recommendationCurriculumDefinitionId: string | null;
    decision: "accepted" | "discussion_requested";
    decidedAt: string;
  }> = [
    { id: "PD-j-mid", reportVersionId: "RPV-j-mid-v2", guardianId: "GRD-j", studentId: "STU-0001", recommendationCurriculumDefinitionId: DEFINITION_IDS.curriculumFdpB, decision: "accepted", decidedAt: "2026-07-31T08:32:00.000Z" },
    { id: "PD-k-comp", reportVersionId: "RPV-k-comp-v1", guardianId: "GRD-k", studentId: "STU-0004", recommendationCurriculumDefinitionId: DEFINITION_IDS.curriculumAcpC, decision: "accepted", decidedAt: "2026-08-16T08:32:00.000Z" },
  ];

  const activityRecords: ActivityRecord[] = [
    { id: "ACT-seed-01", type: "lesson_completed", studentId: "STU-0001", entityType: "lesson_session", entityId: "ENR-j-2-LES-06", actorStaffId: TAN, occurredAt: "2026-08-18T02:15:00.000Z", summary: "Lesson 6 completed · Sentence Building · Foundation Development Programme", tone: "teal" },
    { id: "ACT-seed-02", type: "report_shared", studentId: "STU-0002", entityType: "report_version", entityId: "RPV-m-scr-v1", actorStaffId: TAN, occurredAt: "2026-08-19T04:05:00.000Z", summary: "Screening Evaluation shared with guardian", tone: "amber" },
    { id: "ACT-seed-03", type: "parent_decision", studentId: "STU-0004", entityType: "parent_decision", entityId: "PD-k-comp", actorStaffId: null, occurredAt: "2026-08-16T00:32:00.000Z", summary: "Parent accepted Advanced Communication Programme recommendation", tone: "teal" },
    { id: "ACT-seed-04", type: "review_completed", studentId: "STU-0004", entityType: "assessment_session", entityId: "SES-k-e1-final", actorStaffId: LIM, occurredAt: "2026-07-27T02:00:00.000Z", summary: "Final review completed · 82 / 100 · Tier A", tone: "blue" },
    { id: "ACT-seed-05", type: "student_created", studentId: "STU-0003", entityType: "student", entityId: "STU-0003", actorStaffId: TAN, occurredAt: "2026-08-20T01:12:00.000Z", summary: "Student profile created · assigned to Demo Administrator", tone: "blue" },
    { id: "ACT-seed-06", type: "screening_started", studentId: "STU-0006", entityType: "assessment_session", entityId: "SES-n-screening", actorStaffId: LIM, occurredAt: "2026-08-27T02:20:00.000Z", summary: "Screening started · 2 of 4 criteria observed", tone: "blue" },
  ];

  return {
    schools,
    staffUsers,
    students,
    guardians,
    studentGuardians,
    assessmentDefinitions,
    assessmentVersions: [assessmentV1],
    rubricDefinitions,
    rubricVersions: [rubricV1],
    curriculumDefinitions,
    curriculumVersions,
    lessonTemplates,
    enrolments,
    lessonSessions,
    takeHomeNotes: [],
    assessmentSessions,
    reviews,
    reportVersions,
    reportShares,
    parentDecisions,
    activityRecords,
  };
}
