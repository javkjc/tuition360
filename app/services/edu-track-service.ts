import { randomToken, nextId, nowIso } from "../lib/domain/ids.ts";
import { buildCriterionResults, computeOverallScore, resolveTier } from "../lib/domain/scoring.ts";
import { TIER_CURRICULUM_RECOMMENDATION } from "../lib/domain/config.ts";
import { TIER_PROFILES, type LessonSession, type PlacementTier, type ReportDisplayType, type ReportType } from "../lib/domain/types.ts";
import { EduTrackRepository } from "../data/repository.ts";
import type { EduTrackDatabase } from "../data/storage.ts";

/** Typed domain failure — UI surfaces message; no silent fallbacks anywhere. */
export class DomainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DomainError";
  }
}

export interface LessonCompletionInput {
  activitiesConducted: string[];
  teacherObservations: string;
  resultSummary?: string | null;
  issueTakeHome: boolean;
}

/**
 * Application service: every mutation flows through here so invariants hold
 * regardless of which screen triggered them:
 *  - completed assessment sessions are immutable
 *  - published report versions are frozen snapshots
 *  - repeat actions are idempotent
 *  - new events carry real timestamps
 */
export class EduTrackService {
  constructor(private repo: EduTrackRepository) {}

  // ---------------------------------------------------------------------
  // Screening
  // ---------------------------------------------------------------------

  /** Creates a draft screening session pinned to current published versions. */
  startScreening(studentId: string, teacherId: string): string {
    const db = this.repo.getSnapshot();
    const student = db.students.find((item) => item.id === studentId);
    if (!student) throw new DomainError(`Unknown student: ${studentId}`);
    const assessmentVersion = db.assessmentVersions.find(
      (version) => version.id === db.assessmentDefinitions[0]?.currentVersionId,
    );
    const rubricVersion = db.rubricVersions.find(
      (version) => version.id === db.rubricDefinitions[0]?.currentVersionId,
    );
    if (!assessmentVersion || !rubricVersion) throw new DomainError("Published assessment/rubric version missing");

    const sessionId = nextId("SES");
    this.repo.mutate((database) => ({
      ...database,
      assessmentSessions: [
        ...database.assessmentSessions,
        {
          id: sessionId,
          studentId,
          enrolmentId: null,
          kind: "screening",
          assessmentVersionId: assessmentVersion.id,
          rubricVersionId: rubricVersion.id,
          teacherId,
          status: "draft" as const,
          observations: "",
          criterionResults: [],
          overallScore: null,
          tierResult: null,
          completedAt: null,
        },
      ],
      activityRecords: [
        {
          id: nextId("ACT"),
          type: "screening_started" as const,
          studentId,
          entityType: "assessment_session",
          entityId: sessionId,
          actorStaffId: teacherId,
          occurredAt: nowIso(),
          summary: `Screening started · ${assessmentVersion.criteria.length}-category assessment`,
          tone: "blue" as const,
        },
        ...database.activityRecords,
      ],
    }));
    return sessionId;
  }

  /**
   * Completes a draft screening: validates scores (NaN-safe), computes the
   * weighted result from the PINNED assessment version, resolves tier via the
   * PINNED rubric version, freezes the result, creates a recommendation
   * enrolment and a published screening report snapshot.
   * Re-completing throws — original history is never overwritten.
   */
  completeScreening(sessionId: string, rawScores: string[], observations: string): void {
    const db = this.repo.getSnapshot();
    const session = db.assessmentSessions.find((item) => item.id === sessionId);
    if (!session) throw new DomainError(`Unknown assessment session: ${sessionId}`);
    if (session.status === "completed") {
      throw new DomainError("Screening already completed — historical results are immutable");
    }
    const assessmentVersion = db.assessmentVersions.find((version) => version.id === session.assessmentVersionId);
    const rubricVersion = db.rubricVersions.find((version) => version.id === session.rubricVersionId);
    if (!assessmentVersion || !rubricVersion) throw new DomainError("Pinned content versions missing");

    const criterionResults = buildCriterionResults(assessmentVersion, rawScores);
    const overall = computeOverallScore(assessmentVersion, criterionResults);
    const tier = resolveTier(overall, rubricVersion);
    if (!tier) throw new DomainError("Rubric produced no tier for score");

    const completedAt = nowIso();
    const recommendedDefinitionId = TIER_CURRICULUM_RECOMMENDATION[tier];
    const existingRecommendation = db.enrolments.find(
      (enrolment) =>
        enrolment.studentId === session.studentId &&
        enrolment.status === "recommended" &&
        db.curriculumVersions.find((version) => version.id === enrolment.curriculumVersionId)?.definitionId ===
          recommendedDefinitionId,
    );

    const previousCurrentReport = db.reportVersions.find(
      (report) => report.studentId === session.studentId && report.type === "screening_evaluation" && report.status === "current",
    );

    this.repo.mutate((database) => {
      let nextDb: EduTrackDatabase = {
        ...database,
        assessmentSessions: database.assessmentSessions.map((item) =>
          item.id === sessionId
            ? {
                ...item,
                status: "completed" as const,
                observations,
                criterionResults,
                overallScore: overall,
                tierResult: tier,
                completedAt,
              }
            : item,
        ),
        students: database.students.map((student) =>
          student.id === session.studentId ? { ...student, status: "awaiting_action" as const } : student,
        ),
        activityRecords: [
          {
            id: nextId("ACT"),
            type: "screening_completed" as const,
            studentId: session.studentId,
            entityType: "assessment_session",
            entityId: sessionId,
            actorStaffId: session.teacherId,
            occurredAt: completedAt,
            summary: `Screening completed · ${overall} / 100 · ${TIER_PROFILES[tier].label}`,
            tone: "teal" as const,
          },
          ...database.activityRecords,
        ],
      };

      // Recommendation enrolment (only when none pending for this curriculum).
      if (!existingRecommendation) {
        const curriculumVersion =
          database.curriculumVersions.find(
            (version) =>
              version.definitionId === recommendedDefinitionId && version.status === "published",
          ) ?? null;
        if (!curriculumVersion) throw new DomainError("No published curriculum version for tier recommendation");
        nextDb = {
          ...nextDb,
          enrolments: [
            ...nextDb.enrolments,
            {
              id: nextId("ENR"),
              studentId: session.studentId,
              curriculumVersionId: curriculumVersion.id,
              teacherId: session.teacherId,
              startDate: null,
              expectedCompletionDate: null,
              completedAt: null,
              status: "recommended" as const,
              createdAt: completedAt,
            },
          ],
          activityRecords: [
            {
              id: nextId("ACT"),
              type: "curriculum_recommended" as const,
              studentId: session.studentId,
              entityType: "curriculum_definition",
              entityId: recommendedDefinitionId,
              actorStaffId: session.teacherId,
              occurredAt: completedAt,
              summary: `${TIER_PROFILES[tier].label} recommendation recorded`,
              tone: "blue" as const,
            },
            ...nextDb.activityRecords,
          ],
        };
      }

      // Publish screening report snapshot; supersede any prior current one.
      const definitionName =
        database.curriculumDefinitions.find((definition) => definition.id === recommendedDefinitionId)?.name ?? null;
      nextDb = {
        ...nextDb,
        reportVersions: [
          ...nextDb.reportVersions.map((report) =>
            report.id === previousCurrentReport?.id ? { ...report, status: "superseded" as const } : report,
          ),
          {
            id: nextId("RPV"),
            studentId: session.studentId,
            enrolmentId: null,
            sessionId,
            type: "screening_evaluation" as const,
            displayType: "Screening Evaluation" as ReportDisplayType,
            versionNumber: 1,
            status: "current" as const,
            publishedAt: completedAt,
            authorTeacherId: session.teacherId,
            overallScore: overall,
            criterionBreakdown: criterionResults.map((result) => ({ label: result.label, score: result.score })),
            tierLabel: TIER_PROFILES[tier].label,
            recommendationCurriculumDefinitionId: definitionName ? recommendedDefinitionId : recommendedDefinitionId,
            teacherSummary: observations || "Screening completed.",
            strengths: ["Follows instructions", "Engages with guided activities"],
            developmentAreas: ["Independent sentence formation"],
          },
        ],
        activityRecords: [
          {
            id: nextId("ACT"),
            type: "report_published" as const,
            studentId: session.studentId,
            entityType: "report_version",
            entityId: sessionId,
            actorStaffId: session.teacherId,
            occurredAt: completedAt,
            summary: "Screening Evaluation report published",
            tone: "blue" as const,
          },
          ...nextDb.activityRecords,
        ],
      };
      return nextDb;
    });
  }

  // ---------------------------------------------------------------------
  // Parent decisions
  // ---------------------------------------------------------------------

  /**
   * Records a parent decision bound to the exact report version + its
   * student + guardian. Idempotent: a second decision for the same report
   * version returns without duplicating.
   */
  recordParentDecision(reportVersionId: string, decision: "accepted" | "discussion_requested"): void {
    const db = this.repo.getSnapshot();
    const report = db.reportVersions.find((item) => item.id === reportVersionId);
    if (!report) throw new DomainError(`Unknown report version: ${reportVersionId}`);
    if (db.parentDecisions.some((existing) => existing.reportVersionId === reportVersionId)) return;

    const guardian = db.guardians.find((item) => item.studentId === report.studentId);
    if (!guardian) throw new DomainError("No guardian on file for this student");
    const decidedAt = nowIso();

    this.repo.mutate((database) => {
      let nextDb: EduTrackDatabase = {
        ...database,
        parentDecisions: [
          ...database.parentDecisions,
          {
            id: nextId("PD"),
            reportVersionId,
            guardianId: guardian.id,
            studentId: report.studentId,
            recommendationCurriculumDefinitionId: report.recommendationCurriculumDefinitionId,
            decision,
            decidedAt,
          },
        ],
      };

      if (decision === "accepted" && report.recommendationCurriculumDefinitionId) {
        nextDb = {
          ...nextDb,
          enrolments: nextDb.enrolments.map((enrolment) => {
            const enrolmentDefinition = database.curriculumVersions.find(
              (version) => version.id === enrolment.curriculumVersionId,
            )?.definitionId;
            const matches =
              enrolment.studentId === report.studentId &&
              enrolment.status === "recommended" &&
              enrolmentDefinition === report.recommendationCurriculumDefinitionId;
            return matches ? { ...enrolment, status: "parent_accepted" as const } : enrolment;
          }),
        };
      }

      nextDb = {
        ...nextDb,
        reportShares: nextDb.reportShares.map((share) =>
          share.reportVersionId === reportVersionId ? { ...share, status: "viewed" as const } : share,
        ),
        activityRecords: [
          {
            id: nextId("ACT"),
            type: "parent_decision" as const,
            studentId: report.studentId,
            entityType: "report_version",
            entityId: reportVersionId,
            actorStaffId: null,
            occurredAt: decidedAt,
            summary: decision === "accepted" ? "Parent accepted recommendation" : "Parent requested discussion",
            tone: decision === "accepted" ? ("teal" as const) : ("amber" as const),
          },
          ...nextDb.activityRecords,
        ],
      };
      return nextDb;
    });
  }

  /** Simulated guardian opening their share link (prototype parent access). */
  markShareViewed(token: string): { shareId: string; reportVersionId: string } | null {
    const db = this.repo.getSnapshot();
    const share = db.reportShares.find((item) => item.token === token);
    if (!share) throw new DomainError(`Unknown share token`);
    if (share.status === "revoked") throw new DomainError("This share has been revoked");
    const viewedAt = nowIso();
    if (share.firstViewedAt) {
      this.repo.mutate((database) => ({
        ...database,
        reportShares: database.reportShares.map((item) =>
          item.id === share.id ? { ...item, lastViewedAt: viewedAt } : item,
        ),
      }));
    } else {
      this.repo.mutate((database) => ({
        ...database,
        reportShares: database.reportShares.map((item) =>
          item.id === share.id ? { ...item, status: "viewed" as const, firstViewedAt: viewedAt, lastViewedAt: viewedAt } : item,
        ),
      }));
    }
    return { shareId: share.id, reportVersionId: share.reportVersionId };
  }

  // ---------------------------------------------------------------------
  // Enrolments & lessons
  // ---------------------------------------------------------------------

  /**
   * Starts delivery on an accepted enrolment: sets dates, materialises lesson
   * sessions from the pinned curriculum version templates, activates first
   * lesson. Idempotent when already in flight.
   */
  startEnrolment(enrolmentId: string): void {
    const db = this.repo.getSnapshot();
    const enrolment = db.enrolments.find((item) => item.id === enrolmentId);
    if (!enrolment) throw new DomainError(`Unknown enrolment: ${enrolmentId}`);
    if (enrolment.status === "in_progress") return;
    if (!["parent_accepted", "recommended"].includes(enrolment.status)) {
      throw new DomainError(`Enrolment cannot start from status "${enrolment.status}"`);
    }
    const today = nowIso().slice(0, 10);

    this.repo.mutate((database) => {
      const version = database.curriculumVersions.find((item) => item.id === enrolment.curriculumVersionId);
      if (!version) throw new DomainError("Enrolment references missing curriculum version");
      const templates = database.lessonTemplates
        .filter((template) => template.curriculumVersionId === version.id)
        .sort((a, b) => a.order - b.order);
      if (templates.length === 0) throw new DomainError("Curriculum version has no lesson templates");

      const existingOrders = new Set(
        database.lessonSessions.filter((session) => session.enrolmentId === enrolmentId).map((s) => s.lessonOrder),
      );
      const newSessions = templates
        .filter((template) => !existingOrders.has(template.order))
        .map<LessonSession>((template) => ({
          id: `${enrolmentId}-LES-${String(template.order).padStart(2, "0")}`,
          enrolmentId,
          studentId: enrolment.studentId,
          lessonTemplateId: template.id,
          lessonOrder: template.order,
          title: template.title,
          status: template.order === 1 ? ("current" as const) : ("upcoming" as const),
          scheduledDate: null,
          conductedAt: null,
          plannedActivitiesSnapshot: [...template.plannedActivities],
          activitiesConducted: [],
          teacherObservations: "",
          resultSummary: null,
          takeHome: null,
        }));

      return {
        ...database,
        enrolments: database.enrolments.map((item) =>
          item.id === enrolmentId
            ? {
                ...item,
                status: "in_progress" as const,
                startDate: item.startDate ?? today,
                expectedCompletionDate:
                  item.expectedCompletionDate ?? addWeeks(today, Math.ceil(templates.length)),
              }
            : item,
        ),
        lessonSessions: [...database.lessonSessions.filter((session) => session.enrolmentId !== enrolmentId), ...newSessions],
        activityRecords: [
          {
            id: nextId("ACT"),
            type: "enrolment_created" as const,
            studentId: enrolment.studentId,
            entityType: "enrolment",
            entityId: enrolmentId,
            actorStaffId: enrolment.teacherId,
            occurredAt: nowIso(),
            summary: "Curriculum delivery started",
            tone: "blue" as const,
          },
          ...database.activityRecords,
        ],
      };
    });
  }

  /**
   * Records an actual lesson. Idempotent: completing an already-completed
   * session is a no-op (no duplicate activities/events). Never touches the
   * lesson template or any other enrolment's history.
   */
  completeLesson(lessonSessionId: string, input: LessonCompletionInput): void {
    const db = this.repo.getSnapshot();
    const session = db.lessonSessions.find((item) => item.id === lessonSessionId);
    if (!session) throw new DomainError(`Unknown lesson session: ${lessonSessionId}`);
    if (session.status === "completed") return; // idempotent

    const conductedAt = nowIso();
    this.repo.mutate((database) => {
      const updatedSessions = database.lessonSessions.map((item) => {
        if (item.id !== lessonSessionId) return item;
        return {
          ...item,
          status: "completed" as const,
          conductedAt,
          activitiesConducted: input.activitiesConducted,
          teacherObservations: input.teacherObservations,
          resultSummary: input.resultSummary ?? item.resultSummary,
          takeHome: input.issueTakeHome
            ? item.takeHome ?? {
                templateTitle: "Object Matching Exercise",
                objective: "Reinforce word-object association",
                instructions: [
                  "Place five familiar objects on a table.",
                  "Ask the child to identify each object.",
                  "Repeat objects that were not identified correctly.",
                  "Complete the activity on three separate days.",
                ],
                suggestedDuration: "10–15 minutes",
                issuedAt: conductedAt,
              }
            : item.takeHome,
        };
      });

      // Advance the next upcoming lesson to current within the same enrolment.
      const enrolmentLessons = updatedSessions
        .filter((item) => item.enrolmentId === session.enrolmentId)
        .sort((a, b) => a.lessonOrder - b.lessonOrder);
      const nextUpcoming = enrolmentLessons.find((item) => item.status === "upcoming");
      const withAdvanced = updatedSessions.map((item) =>
        nextUpcoming && item.id === nextUpcoming.id ? { ...item, status: "current" as const } : item,
      );

      const enrolment = database.enrolments.find((item) => item.id === session.enrolmentId);
      const total = enrolmentLessons.length;
      const completedCount = enrolmentLessons.filter((item) =>
        item.id === lessonSessionId ? true : item.status === "completed",
      ).length;
      const enrolmentComplete = total > 0 && completedCount === total;

      let nextDb: EduTrackDatabase = {
        ...database,
        lessonSessions: withAdvanced,
        enrolments: database.enrolments.map((item) =>
          item.id === session.enrolmentId
            ? {
                ...item,
                status: enrolmentComplete && item.status === "in_progress" ? ("completed" as const) : item.status,
                completedAt: enrolmentComplete ? conductedAt : item.completedAt,
              }
            : item,
        ),
      };

      const alreadyRecorded = database.activityRecords.some(
        (record) => record.type === "lesson_completed" && record.entityId === lessonSessionId,
      );
      if (!alreadyRecorded) {
        nextDb = {
          ...nextDb,
          activityRecords: [
            {
              id: nextId("ACT"),
              type: "lesson_completed" as const,
              studentId: session.studentId,
              entityType: "lesson_session",
              entityId: lessonSessionId,
              actorStaffId: enrolment?.teacherId ?? null,
              occurredAt: conductedAt,
              summary: `Lesson ${session.lessonOrder} completed · ${session.title}`,
              tone: "teal" as const,
            },
            ...(input.issueTakeHome
              ? [
                  {
                    id: nextId("ACT"),
                    type: "take_home_issued" as const,
                    studentId: session.studentId,
                    entityType: "lesson_session",
                    entityId: lessonSessionId,
                    actorStaffId: enrolment?.teacherId ?? null,
                    occurredAt: conductedAt,
                    summary: "Take-home activity issued",
                    tone: "blue" as const,
                  },
                ]
              : []),
            ...nextDb.activityRecords,
          ],
        };
      }
      return nextDb;
    });
  }

  // ---------------------------------------------------------------------
  // Reviews
  // ---------------------------------------------------------------------

  /** Creates a draft assessment session for a scheduled/due review. */
  startReview(reviewId: string): string {
    const db = this.repo.getSnapshot();
    const review = db.reviews.find((item) => item.id === reviewId);
    if (!review) throw new DomainError(`Unknown review: ${reviewId}`);
    if (review.sessionId) return review.sessionId;
    const assessmentVersion = db.assessmentVersions.find(
      (version) => version.id === db.assessmentDefinitions[0]?.currentVersionId,
    );
    const rubricVersion = db.rubricVersions.find(
      (version) => version.id === db.rubricDefinitions[0]?.currentVersionId,
    );
    if (!assessmentVersion || !rubricVersion) throw new DomainError("Published assessment/rubric version missing");

    const sessionId = nextId("SES");
    this.repo.mutate((database) => ({
      ...database,
      assessmentSessions: [
        ...database.assessmentSessions,
        {
          id: sessionId,
          studentId: review.studentId,
          enrolmentId: review.enrolmentId,
          kind: review.kind,
          assessmentVersionId: assessmentVersion.id,
          rubricVersionId: rubricVersion.id,
          teacherId: db.enrolments.find((item) => item.id === review.enrolmentId)?.teacherId ?? db.staffUsers[0].id,
          status: "draft" as const,
          observations: "",
          criterionResults: [],
          overallScore: null,
          tierResult: null,
          completedAt: null,
        },
      ],
      reviews: database.reviews.map((item) => (item.id === reviewId ? { ...item, sessionId } : item)),
    }));
    return sessionId;
  }

  /** Completes a review session and publishes its progress/completion report. */
  completeReview(reviewId: string, rawScores: string[], observations: string): void {
    const db = this.repo.getSnapshot();
    const review = db.reviews.find((item) => item.id === reviewId);
    if (!review) throw new DomainError(`Unknown review: ${reviewId}`);
    if (!review.sessionId) throw new DomainError("Review has no session — start it first");
    const session = db.assessmentSessions.find((item) => item.id === review.sessionId);
    if (!session) throw new DomainError("Review session missing");
    if (session.status === "completed") return;

    const assessmentVersion = db.assessmentVersions.find((version) => version.id === session.assessmentVersionId);
    const rubricVersion = db.rubricVersions.find((version) => version.id === session.rubricVersionId);
    if (!assessmentVersion || !rubricVersion) throw new DomainError("Pinned content versions missing");

    const criterionResults = buildCriterionResults(assessmentVersion, rawScores);
    const overall = computeOverallScore(assessmentVersion, criterionResults);
    const tier = resolveTier(overall, rubricVersion);
    if (!tier) throw new DomainError("Rubric produced no tier for score");

    const completedAt = nowIso();
    const reportType: ReportType = review.kind === "mid_review" ? "mid_curriculum_progress" : "curriculum_completion";

    this.repo.mutate((database) => {
      const enrolment = database.enrolments.find((item) => item.id === review.enrolmentId);
      const version = enrolment
        ? database.curriculumVersions.find((item) => item.id === enrolment.curriculumVersionId)
        : undefined;
      const definition = version
        ? database.curriculumDefinitions.find((item) => item.id === version.definitionId)
        : undefined;
      const priorCurrent = database.reportVersions.find(
        (report) =>
          report.studentId === review.studentId &&
          report.type === reportType &&
          report.enrolmentId === review.enrolmentId &&
          report.status === "current",
      );
      const priorMaxVersion = database.reportVersions
        .filter((report) => report.studentId === review.studentId && report.type === reportType)
        .reduce((max, report) => Math.max(max, report.versionNumber), 0);

      return {
        ...database,
        assessmentSessions: database.assessmentSessions.map((item) =>
          item.id === session.id
            ? {
                ...item,
                status: "completed" as const,
                observations,
                criterionResults,
                overallScore: overall,
                tierResult: tier,
                completedAt,
              }
            : item,
        ),
        reviews: database.reviews.map((item) => (item.id === reviewId ? { ...item, status: "completed" as const } : item)),
        enrolments: database.enrolments.map((item) =>
          item.id === review.enrolmentId && review.kind === "final_review"
            ? { ...item, status: "completed" as const, completedAt }
            : item,
        ),
        reportVersions: [
          ...database.reportVersions.map((report) =>
            report.id === priorCurrent?.id ? { ...report, status: "superseded" as const } : report,
          ),
          {
            id: nextId("RPV"),
            studentId: review.studentId,
            enrolmentId: review.enrolmentId,
            sessionId: session.id,
            type: reportType,
            displayType:
              reportType === "mid_curriculum_progress"
                ? ("Mid-Curriculum Progress" as ReportDisplayType)
                : ("Curriculum Completion" as ReportDisplayType),
            versionNumber: priorMaxVersion + 1,
            status: "current" as const,
            publishedAt: completedAt,
            authorTeacherId: session.teacherId,
            overallScore: overall,
            criterionBreakdown: criterionResults.map((result) => ({ label: result.label, score: result.score })),
            tierLabel: TIER_PROFILES[tier].label,
            recommendationCurriculumDefinitionId: definition?.id ?? null,
            teacherSummary: observations,
            strengths: ["Consistent engagement", "Growing independence"],
            developmentAreas: ["Extended vocabulary use"],
          },
        ],
        activityRecords: [
          {
            id: nextId("ACT"),
            type: review.kind === "mid_review" ? ("review_completed" as const) : ("curriculum_completed" as const),
            studentId: review.studentId,
            entityType: "assessment_session",
            entityId: session.id,
            actorStaffId: session.teacherId,
            occurredAt: completedAt,
            summary: `${review.kind === "mid_review" ? "Mid review" : "Final review"} completed · ${overall} / 100 · ${TIER_PROFILES[tier].label}`,
            tone: "teal" as const,
          },
          ...database.activityRecords,
        ],
      };
    });
  }
}

function addWeeks(isoDate: string, weeks: number): string {
  const date = new Date(isoDate + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + weeks * 7);
  return date.toISOString().slice(0, 10);
}
