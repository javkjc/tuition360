// Deterministic, intentionally NON-uniform synthetic dataset generator for
// the S2 performance/load baseline. Produces an EduTrackDatabase-shaped
// object (same shape app/data/seed.ts produces) sized and shaped like an
// accumulated tuition-centre's real data: uneven enrolment counts per
// student, uneven lesson-template lengths per curriculum, and a long tail of
// activity/audit history.
//
// Deliberately NOT uniform — see README section in perf/README.md (or the
// S2 report) for the reasoning: a flat "every student has exactly N
// enrolments of exactly M lessons" dataset makes every query plan look the
// same regardless of index usage and would hide N+1s that only bite on
// skewed real-world data (a student with 6 historical enrolments, a
// curriculum with 24 lessons vs one with 12).

import { DEFINITION_IDS, DEFAULT_TIER_THRESHOLDS } from "../../app/lib/domain/config.ts";

const SCHOOL_ID = "SCH-001";
const TAN = "STF-tan";
const LIM = "STF-lim";
const SARAH = "STF-sarah";
const TEACHERS = [TAN, LIM, SARAH];

// Mulberry32 PRNG — deterministic across runs given the same seed, unlike
// Math.random(), so the generated dataset (and therefore every measurement
// taken against it) is reproducible run to run.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function weightedPick(rand, options) {
  const total = options.reduce((sum, option) => sum + option.weight, 0);
  let roll = rand() * total;
  for (const option of options) {
    roll -= option.weight;
    if (roll <= 0) return option.value;
  }
  return options[options.length - 1].value;
}

function pad(n, width = 4) {
  return String(n).padStart(width, "0");
}

const LESSON_TITLE_POOL = [
  "Baseline Communication", "Listening and Response", "Object Recognition", "Word Association",
  "Guided Instruction", "Sentence Building", "Sentence Development", "Applied Communication",
  "Independent Response", "Context Recognition", "Consolidation", "Programme Completion",
  "Flexible Conversation", "Independent Storytelling", "Applied Vocabulary", "Advanced Programme Review",
  "Descriptive Language", "Sequencing Practice", "Peer Interaction", "Extended Narrative",
  "Question Formation", "Comprehension Check", "Categorisation Drill", "Review and Consolidation",
];

function buildLessonTemplates(curriculumVersionId, count) {
  return Array.from({ length: count }, (_, index) => ({
    id: `${curriculumVersionId}-TPL-${pad(index + 1, 2)}`,
    curriculumVersionId,
    order: index + 1,
    title: LESSON_TITLE_POOL[index % LESSON_TITLE_POOL.length],
    overview: "Structured communication practice combining recognition, guided response, and independent sentence building.",
    objectives: ["Follow two-step instructions", "Recognise and name target vocabulary", "Construct simple sentences independently"],
    plannedActivities: ["Warm-up recognition drill", "Guided matching activity", "Sentence construction practice"],
  }));
}

const COMMUNICATION_CRITERIA = [
  { id: "CRIT-comm-1", label: "Communication", weight: 0.3, guidance: "Follows instructions, verbal response, vocabulary usage" },
  { id: "CRIT-comm-2", label: "Recognition", weight: 0.25, guidance: "Object recognition, category matching, associations" },
  { id: "CRIT-comm-3", label: "Attention", weight: 0.2, guidance: "Sustained attention, task transitions, response time" },
  { id: "CRIT-comm-4", label: "Motor skills", weight: 0.25, guidance: "Fine-motor control, coordination, task completion" },
];

function criterionResults(rand) {
  const base = 45 + Math.floor(rand() * 45);
  return COMMUNICATION_CRITERIA.map((criterion) => ({
    criterionId: criterion.id,
    label: criterion.label,
    weight: criterion.weight,
    score: Math.max(0, Math.min(100, base + Math.floor((rand() - 0.5) * 20))),
  }));
}

function overallOf(scores) {
  const [c, r, a, m] = scores;
  return Math.round(c * 0.3 + r * 0.25 + a * 0.2 + m * 0.25);
}

function tierOf(score) {
  if (score >= 70) return "tier_a";
  if (score >= 40) return "tier_b";
  return "tier_c";
}

function isoDaysAgo(baseMs, days) {
  return new Date(baseMs - days * 24 * 60 * 60 * 1000).toISOString();
}
function isoDaysFrom(baseMs, days) {
  return new Date(baseMs + days * 24 * 60 * 60 * 1000).toISOString();
}

/**
 * @param {object} options
 * @param {number} options.studentCount
 * @param {number} options.seed
 */
export function buildLargeDataset(options) {
  const { studentCount, seed = 42 } = options;
  const rand = mulberry32(seed);
  const now = Date.now();

  const schools = [{ id: SCHOOL_ID, name: "Portfolio Learning Studio" }];
  const staffUsers = [
    { id: TAN, schoolId: SCHOOL_ID, name: "Demo Administrator", initials: "DA", role: "administrator", status: "active" },
    { id: LIM, schoolId: SCHOOL_ID, name: "Demo Teacher", initials: "DT", role: "teacher", status: "active" },
    { id: SARAH, schoolId: SCHOOL_ID, name: "Demo Reviewer", initials: "DR", role: "teacher", status: "active" },
  ];

  const assessmentV1 = {
    id: "ASM-communication-v1", definitionId: DEFINITION_IDS.assessmentCommunication, versionNumber: 1,
    status: "published", maxCriterionScore: 100, criteria: COMMUNICATION_CRITERIA.map((c) => ({ ...c })), publishedAt: "2026-01-05T09:00:00.000Z",
  };
  const assessmentDefinitions = [{ id: DEFINITION_IDS.assessmentCommunication, schoolId: SCHOOL_ID, name: "Communication Assessment", description: "Baseline screening.", currentVersionId: assessmentV1.id }];
  const rubricV1 = { id: "RUB-placement-v1", definitionId: DEFINITION_IDS.rubricPlacement, versionNumber: 1, status: "published", thresholds: DEFAULT_TIER_THRESHOLDS.map((t) => ({ ...t })), publishedAt: "2026-01-05T09:00:00.000Z" };
  const rubricDefinitions = [{ id: DEFINITION_IDS.rubricPlacement, schoolId: SCHOOL_ID, name: "Tuition360 Placement Rubric", currentVersionId: rubricV1.id }];

  // -- curriculum content: 5 versions with deliberately UNEVEN lesson counts
  // (12/12/16/20/24) so "lessons per curriculum" is not a flat constant.
  const curriculumDefinitions = [
    { id: DEFINITION_IDS.curriculumFcpA, schoolId: SCHOOL_ID, name: "Foundation Communication Programme", code: "FCP-A", description: "Foundation-tier communication development.", targetTier: "tier_c", relatedAssessmentDefinitionId: DEFINITION_IDS.assessmentCommunication, currentVersionId: "CV-fcp-a-v3" },
    { id: DEFINITION_IDS.curriculumFdpB, schoolId: SCHOOL_ID, name: "Foundation Development Programme", code: "FDP-B", description: "Core communication and recognition pathway.", targetTier: "tier_b", relatedAssessmentDefinitionId: DEFINITION_IDS.assessmentCommunication, currentVersionId: "CV-fdp-b-v2" },
    { id: DEFINITION_IDS.curriculumAcpC, schoolId: SCHOOL_ID, name: "Advanced Communication Programme", code: "ACP-C", description: "Advanced conversation and storytelling.", targetTier: "tier_a", relatedAssessmentDefinitionId: DEFINITION_IDS.assessmentCommunication, currentVersionId: "CV-acp-c-v1" },
    { id: "CUR-ext-d", schoolId: SCHOOL_ID, name: "Extended Development Programme", code: "EXT-D", description: "Extended-length development pathway for slower-progressing cohorts.", targetTier: "tier_b", relatedAssessmentDefinitionId: DEFINITION_IDS.assessmentCommunication, currentVersionId: "CV-ext-d-v1" },
    { id: "CUR-int-e", schoolId: SCHOOL_ID, name: "Intensive Enrichment Programme", code: "INT-E", description: "Long-form enrichment pathway for advanced students.", targetTier: "tier_a", relatedAssessmentDefinitionId: DEFINITION_IDS.assessmentCommunication, currentVersionId: "CV-int-e-v1" },
  ];
  const curriculumVersions = [
    { id: "CV-fcp-a-v1", definitionId: DEFINITION_IDS.curriculumFcpA, versionNumber: 1, status: "archived", midReviewLessonNumber: 6, expectedDurationWeeks: 12, finalReviewRequirements: "All lessons completed.", publishedAt: "2026-01-06T09:00:00.000Z", lessonTemplateIds: [] },
    { id: "CV-fcp-a-v2", definitionId: DEFINITION_IDS.curriculumFcpA, versionNumber: 2, status: "archived", midReviewLessonNumber: 6, expectedDurationWeeks: 12, finalReviewRequirements: "All lessons completed.", publishedAt: "2026-04-20T09:00:00.000Z", lessonTemplateIds: [] },
    { id: "CV-fcp-a-v3", definitionId: DEFINITION_IDS.curriculumFcpA, versionNumber: 3, status: "published", midReviewLessonNumber: 6, expectedDurationWeeks: 12, finalReviewRequirements: "All 12 lessons completed.", publishedAt: "2026-08-12T09:00:00.000Z", lessonTemplateIds: [] },
    { id: "CV-fdp-b-v2", definitionId: DEFINITION_IDS.curriculumFdpB, versionNumber: 2, status: "published", midReviewLessonNumber: 6, expectedDurationWeeks: 12, finalReviewRequirements: "All 12 lessons completed.", publishedAt: "2026-08-09T09:00:00.000Z", lessonTemplateIds: [] },
    { id: "CV-acp-c-v1", definitionId: DEFINITION_IDS.curriculumAcpC, versionNumber: 1, status: "published", midReviewLessonNumber: 8, expectedDurationWeeks: 16, finalReviewRequirements: "All 16 lessons completed.", publishedAt: "2026-08-18T09:00:00.000Z", lessonTemplateIds: [] },
    { id: "CV-ext-d-v1", definitionId: "CUR-ext-d", versionNumber: 1, status: "published", midReviewLessonNumber: 10, expectedDurationWeeks: 20, finalReviewRequirements: "All 20 lessons completed.", publishedAt: "2026-08-20T09:00:00.000Z", lessonTemplateIds: [] },
    { id: "CV-int-e-v1", definitionId: "CUR-int-e", versionNumber: 1, status: "published", midReviewLessonNumber: 12, expectedDurationWeeks: 24, finalReviewRequirements: "All 24 lessons completed.", publishedAt: "2026-08-22T09:00:00.000Z", lessonTemplateIds: [] },
  ];
  const lessonTemplates = [
    ...buildLessonTemplates("CV-fcp-a-v1", 12), ...buildLessonTemplates("CV-fcp-a-v2", 12), ...buildLessonTemplates("CV-fcp-a-v3", 12),
    ...buildLessonTemplates("CV-fdp-b-v2", 12), ...buildLessonTemplates("CV-acp-c-v1", 16),
    ...buildLessonTemplates("CV-ext-d-v1", 20), ...buildLessonTemplates("CV-int-e-v1", 24),
  ];
  for (const version of curriculumVersions) {
    version.lessonTemplateIds = lessonTemplates.filter((t) => t.curriculumVersionId === version.id).map((t) => t.id);
  }

  // Enrolment curriculum pool — weighted toward the shorter, more common
  // programmes; the two long programmes are the tail (uneven by design).
  const CURRICULUM_POOL = [
    { value: "CV-fcp-a-v3", weight: 0.34 },
    { value: "CV-fdp-b-v2", weight: 0.30 },
    { value: "CV-acp-c-v1", weight: 0.16 },
    { value: "CV-ext-d-v1", weight: 0.12 },
    { value: "CV-int-e-v1", weight: 0.08 },
  ];
  const versionById = new Map(curriculumVersions.map((v) => [v.id, v]));
  const templatesByVersion = new Map(curriculumVersions.map((v) => [v.id, lessonTemplates.filter((t) => t.curriculumVersionId === v.id)]));

  const students = [];
  const guardians = [];
  const studentGuardians = [];
  const enrolments = [];
  const lessonSessions = [];
  const takeHomeNotes = [];
  const assessmentSessions = [];
  const reviews = [];
  const reportVersions = [];
  const reportShares = [];
  const parentDecisions = [];
  const activityRecords = [];

  let activitySeq = 0;
  function pushActivity(studentId, type, entityType, entityId, actor, occurredAt, summary, tone) {
    activitySeq += 1;
    activityRecords.push({ id: `ACT-${pad(activitySeq, 6)}`, type, studentId, entityType, entityId, actorStaffId: actor, occurredAt, summary, tone });
  }

  // Enrolment-count distribution — the shape the task explicitly asked for:
  // most students have 1-2 historical enrolments, a meaningful minority have
  // 3, and a real tail has 4+ (repeat/returning students across multiple
  // programmes over the centre's history).
  const ENROLMENT_COUNT_POOL = [
    { value: 1, weight: 0.45 },
    { value: 2, weight: 0.30 },
    { value: 3, weight: 0.15 },
    { value: 4, weight: 0.07 },
    { value: 5, weight: 0.03 },
  ];

  for (let i = 1; i <= studentCount; i += 1) {
    const studentId = `STU-${pad(i)}`;
    const teacher = TEACHERS[i % TEACHERS.length];
    const createdAt = isoDaysAgo(now, 30 + Math.floor(rand() * 300));
    const status = rand() < 0.85 ? "active" : rand() < 0.5 ? "awaiting_action" : "completed";
    students.push({
      id: studentId, schoolId: SCHOOL_ID, initial: studentId.slice(-2), name: `Synthetic Student ${i}`,
      dateOfBirth: `${2016 + (i % 6)}-0${1 + (i % 9) % 9}-1${i % 9}`, schoolLevel: ["Kindergarten 2", "Primary 1", "Primary 2", "Primary 3"][i % 4],
      assignedTeacherId: teacher, status, notes: "", createdAt, updatedAt: createdAt,
    });

    // Guardians: 70% one guardian, 30% two — an uneven fan-out, not a flat 1:1.
    const guardianCount = rand() < 0.7 ? 1 : 2;
    for (let g = 0; g < guardianCount; g += 1) {
      const guardianId = `GRD-${pad(i)}-${g}`;
      guardians.push({ id: guardianId, name: `Guardian ${i}.${g}`, relationship: g === 0 ? "Mother" : "Father", email: `guardian.${i}.${g}@example.invalid`, phone: `+65 9${pad(i, 3)}${g}000`, status: "active", studentId });
      studentGuardians.push({ studentId, guardianId, isPrimary: g === 0, createdAt });
    }
    const primaryGuardianId = `GRD-${pad(i)}-0`;

    // Screening — every student has one completed screening.
    const screeningId = `SES-${pad(i)}-scr`;
    const screeningScores = criterionResults(rand);
    const screeningOverall = overallOf(screeningScores.map((c) => c.score));
    const screeningTier = tierOf(screeningOverall);
    const enrolmentCount = weightedPick(rand, ENROLMENT_COUNT_POOL);
    const firstCurriculum = weightedPick(rand, CURRICULUM_POOL);
    assessmentSessions.push({
      id: screeningId, studentId, enrolmentId: null, kind: "screening", assessmentVersionId: assessmentV1.id, rubricVersionId: rubricV1.id,
      teacherId: teacher, status: "completed", observations: "Baseline screening observations recorded.",
      criterionResults: screeningScores, overallScore: screeningOverall, tierResult: screeningTier,
      completedAt: createdAt, recommendationCurriculumVersionId: firstCurriculum,
    });
    reportVersions.push({
      id: `RPV-${pad(i)}-scr`, studentId, enrolmentId: null, sessionId: screeningId, type: "screening_evaluation", displayType: "Screening Evaluation",
      versionNumber: 1, status: "current", publishedAt: createdAt, authorTeacherId: teacher, overallScore: screeningOverall,
      criterionBreakdown: screeningScores.map((c) => ({ label: c.label, score: c.score })), tierLabel: screeningTier === "tier_a" ? "Tier A" : screeningTier === "tier_b" ? "Tier B" : "Tier C",
      recommendationCurriculumDefinitionId: versionById.get(firstCurriculum).definitionId, recommendationCurriculumVersionId: firstCurriculum,
      teacherSummary: "Baseline screening summary.", strengths: ["Follows instructions"], developmentAreas: ["Vocabulary usage"],
    });
    pushActivity(studentId, "student_created", "student", studentId, teacher, createdAt, `Student profile created`, "blue");
    pushActivity(studentId, "screening_started", "assessment_session", screeningId, teacher, createdAt, `Screening completed · ${screeningOverall}/100`, "blue");

    let cursor = new Date(createdAt).getTime();
    for (let k = 0; k < enrolmentCount; k += 1) {
      const enrolmentId = `ENR-${pad(i)}-${k + 1}`;
      const isFirst = k === 0;
      const curriculumVersionId = isFirst ? firstCurriculum : weightedPick(rand, CURRICULUM_POOL);
      const version = versionById.get(curriculumVersionId);
      const templates = templatesByVersion.get(curriculumVersionId);
      const totalLessons = templates.length;
      const isLast = k === enrolmentCount - 1;
      const enrolmentStatus = isLast ? weightedPick(rand, [{ value: "in_progress", weight: 0.55 }, { value: "completed", weight: 0.30 }, { value: "recommended", weight: 0.15 }]) : "completed";
      cursor += (7 + Math.floor(rand() * 21)) * 24 * 60 * 60 * 1000;
      const startedAt = new Date(cursor).toISOString();

      const enrolment = {
        id: enrolmentId, studentId, curriculumVersionId, teacherId: teacher,
        startDate: enrolmentStatus === "recommended" ? null : startedAt.slice(0, 10),
        expectedCompletionDate: enrolmentStatus === "recommended" ? null : new Date(cursor + version.expectedDurationWeeks * 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
        completedAt: null, status: enrolmentStatus, createdAt: startedAt, updatedAt: startedAt,
        sourceScreeningId: isFirst ? screeningId : null,
      };

      let completedCount = 0;
      if (enrolmentStatus === "completed") completedCount = totalLessons;
      else if (enrolmentStatus === "in_progress") completedCount = Math.max(1, Math.floor(totalLessons * (0.2 + rand() * 0.7)));

      if (enrolmentStatus !== "recommended") {
        for (let order = 1; order <= totalLessons; order += 1) {
          const template = templates[order - 1];
          const isCompleted = order <= completedCount;
          const isCurrent = !isCompleted && order === completedCount + 1;
          const lessonId = `${enrolmentId}-LES-${pad(order, 2)}`;
          const conductedAt = isCompleted ? new Date(cursor + order * 3 * 24 * 60 * 60 * 1000).toISOString() : null;
          lessonSessions.push({
            id: lessonId, enrolmentId, studentId, lessonTemplateId: template.id, lessonOrder: order, title: template.title,
            status: isCompleted ? "completed" : isCurrent ? "current" : "upcoming", scheduledDate: null, conductedAt,
            plannedActivitiesSnapshot: [...template.plannedActivities],
            activitiesConducted: isCompleted ? ["Object recognition drill", "Guided sentence practice"] : [],
            teacherObservations: isCompleted ? "Engaged well; required minimal prompting." : "",
            resultSummary: isCompleted ? `${6 + (order % 4)} / 10` : null, takeHome: null,
          });
          // Sparse take-home notes: not every lesson, ~28% of completed ones —
          // an uneven fan-out rather than one-per-lesson.
          if (isCompleted && rand() < 0.28) {
            takeHomeNotes.push({
              id: `THN-${pad(i)}-${k + 1}-${pad(order, 2)}`, studentId, enrolmentId, lessonSessionId: lessonId, authorStaffId: teacher,
              note: "Practice recognition drills at home twice this week.", createdAt: conductedAt, updatedAt: conductedAt,
            });
          }
          if (isCompleted && order === completedCount) {
            pushActivity(studentId, "lesson_completed", "lesson_session", lessonId, teacher, conductedAt, `Lesson ${order} completed · ${template.title}`, "teal");
          }
        }

        // Mid review: only once the enrolment has passed the mid point.
        if (completedCount >= version.midReviewLessonNumber) {
          const midSessionId = `SES-${pad(i)}-${k + 1}-mid`;
          const midScores = criterionResults(rand);
          const midOverall = overallOf(midScores.map((c) => c.score));
          const midAt = new Date(cursor + version.midReviewLessonNumber * 3 * 24 * 60 * 60 * 1000).toISOString();
          assessmentSessions.push({ id: midSessionId, studentId, enrolmentId, kind: "mid_review", assessmentVersionId: assessmentV1.id, rubricVersionId: rubricV1.id, teacherId: teacher, status: "completed", observations: "Mid-programme progress observations.", criterionResults: midScores, overallScore: midOverall, tierResult: tierOf(midOverall), completedAt: midAt });
          const midReportId = `RPV-${pad(i)}-${k + 1}-mid`;
          const midReviewId = `REV-${pad(i)}-${k + 1}-mid`;
          reviews.push({ id: midReviewId, enrolmentId, studentId, curriculumVersionId, reviewerId: teacher, kind: "mid_review", status: "completed", sessionId: midSessionId, dueAfterLessonOrder: version.midReviewLessonNumber, observations: "Steady progress.", outcome: "progressing", recommendation: "Continue current pacing.", reportVersionId: midReportId, revision: 1, createdAt: midAt, updatedAt: midAt, completedAt: midAt });
          reportVersions.push({ id: midReportId, studentId, enrolmentId, sessionId: midSessionId, reviewId: midReviewId, curriculumVersionId, type: "mid_curriculum_progress", displayType: "Mid-Curriculum Progress", versionNumber: 1, status: "current", publishedAt: midAt, authorTeacherId: teacher, overallScore: midOverall, criterionBreakdown: midScores.map((c) => ({ label: c.label, score: c.score })), tierLabel: tierOf(midOverall) === "tier_a" ? "Tier A" : tierOf(midOverall) === "tier_b" ? "Tier B" : "Tier C", recommendationCurriculumDefinitionId: null, teacherSummary: "Progress steady since baseline.", strengths: ["Task persistence"], developmentAreas: ["Sentence length"] });
          pushActivity(studentId, "review_completed", "assessment_session", midSessionId, teacher, midAt, `Mid review completed · ${midOverall}/100`, "blue");
          if (rand() < 0.4) pushActivity(studentId, "report_shared", "report_version", midReportId, teacher, midAt, "Mid-programme report shared with guardian", "amber");
        }

        // Final review + completion report only for fully completed enrolments.
        if (enrolmentStatus === "completed") {
          const finalSessionId = `SES-${pad(i)}-${k + 1}-final`;
          const finalScores = criterionResults(rand);
          const finalOverall = overallOf(finalScores.map((c) => c.score));
          const finalAt = new Date(cursor + totalLessons * 3 * 24 * 60 * 60 * 1000).toISOString();
          enrolment.completedAt = finalAt.slice(0, 10);
          assessmentSessions.push({ id: finalSessionId, studentId, enrolmentId, kind: "final_review", assessmentVersionId: assessmentV1.id, rubricVersionId: rubricV1.id, teacherId: teacher, status: "completed", observations: "Final review observations.", criterionResults: finalScores, overallScore: finalOverall, tierResult: tierOf(finalOverall), completedAt: finalAt });
          const finalReportId = `RPV-${pad(i)}-${k + 1}-comp`;
          const finalReviewId = `REV-${pad(i)}-${k + 1}-final`;
          reviews.push({ id: finalReviewId, enrolmentId, studentId, curriculumVersionId, reviewerId: teacher, kind: "final_review", status: "completed", sessionId: finalSessionId, dueAfterLessonOrder: totalLessons, observations: "Programme complete.", outcome: "completed", recommendation: "Review next curriculum options.", reportVersionId: finalReportId, revision: 1, createdAt: finalAt, updatedAt: finalAt, completedAt: finalAt });
          reportVersions.push({ id: finalReportId, studentId, enrolmentId, sessionId: finalSessionId, reviewId: finalReviewId, curriculumVersionId, type: "curriculum_completion", displayType: "Curriculum Completion", versionNumber: 1, status: "current", publishedAt: finalAt, authorTeacherId: teacher, overallScore: finalOverall, criterionBreakdown: finalScores.map((c) => ({ label: c.label, score: c.score })), tierLabel: tierOf(finalOverall) === "tier_a" ? "Tier A" : tierOf(finalOverall) === "tier_b" ? "Tier B" : "Tier C", recommendationCurriculumDefinitionId: null, recommendationCurriculumVersionId: null, teacherSummary: "Programme completed successfully.", strengths: ["Consistent engagement"], developmentAreas: ["Independent sentence formation"], lessonsCompleted: totalLessons, lessonsTotal: totalLessons, takeHomeNotesCount: 0, screeningBaselineScore: screeningOverall, reviewOutcome: "completed", recommendation: "Review next curriculum options." });
          pushActivity(studentId, "review_completed", "assessment_session", finalSessionId, teacher, finalAt, `Final review completed · ${finalOverall}/100`, "blue");

          // Report share + parent decision on ~45% of completion reports —
          // an uneven subset, not "every report gets shared".
          if (rand() < 0.45) {
            const shareId = `SHR-${pad(i)}-${k + 1}`;
            const shareStatus = weightedPick(rand, [{ value: "sent", weight: 0.25 }, { value: "viewed", weight: 0.45 }, { value: "expired", weight: 0.2 }, { value: "revoked", weight: 0.1 }]);
            reportShares.push({ id: shareId, reportVersionId: finalReportId, guardianId: primaryGuardianId, token: `share-token-${pad(i)}-${k + 1}`, createdAt: finalAt, expiresAt: isoDaysFrom(new Date(finalAt).getTime(), shareStatus === "expired" ? -10 : 30), status: shareStatus, firstViewedAt: shareStatus === "viewed" ? finalAt : null, lastViewedAt: shareStatus === "viewed" ? finalAt : null });
            pushActivity(studentId, "report_shared", "report_version", finalReportId, teacher, finalAt, "Completion report shared with guardian", "amber");
            if (shareStatus === "viewed" && rand() < 0.6) {
              parentDecisions.push({ id: `PD-${pad(i)}-${k + 1}`, reportVersionId: finalReportId, guardianId: primaryGuardianId, studentId, recommendationCurriculumDefinitionId: null, decision: "accepted", decidedAt: finalAt });
              pushActivity(studentId, "parent_decision", "parent_decision", `PD-${pad(i)}-${k + 1}`, null, finalAt, "Parent decision recorded", "teal");
            }
          }
        } else if (enrolmentStatus === "in_progress") {
          // Review scaffold for the not-yet-due final review, mirroring how
          // startEnrolment() backfills a "due" review row.
          reviews.push({ id: `REV-${pad(i)}-${k + 1}-final`, enrolmentId, studentId, curriculumVersionId, reviewerId: teacher, kind: "final_review", status: "due", sessionId: null, dueAfterLessonOrder: totalLessons, observations: "", outcome: null, recommendation: null, reportVersionId: null, revision: 1, createdAt: startedAt, updatedAt: startedAt, completedAt: null });
        }
      }

      enrolments.push(enrolment);
      pushActivity(studentId, "enrolment_created", "enrolment", enrolmentId, teacher, startedAt, `Enrolment ${enrolmentStatus}`, "blue");
    }
  }

  return {
    schools, staffUsers, students, guardians, studentGuardians,
    assessmentDefinitions, assessmentVersions: [assessmentV1],
    rubricDefinitions, rubricVersions: [rubricV1],
    curriculumDefinitions, curriculumVersions, lessonTemplates,
    enrolments, lessonSessions, takeHomeNotes, assessmentSessions,
    reviews, reportVersions, reportShares, parentDecisions, activityRecords,
  };
}
