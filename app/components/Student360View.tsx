"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ReactNode } from "react";
import { formatDelta } from "../lib/domain/scoring";
import type { CriterionResult, PlacementTier, Student } from "../lib/domain/types";
import {
  activityDisplayDate,
  buildJourneyTimeline,
  completedScreening,
  draftScreening,
  enrolmentsForStudent,
  findStudent,
  getStudentPrimaryAction,
  guardiansForStudent,
  reportsForStudent,
  staffName,
  studentActivities,
  type EnrolmentDetail,
} from "../data/selectors";
import { getStudentProgress, isCurrentEnrolmentStatus } from "../data/progress";
import { canStartDelivery as domainCanStartDelivery, deriveRelationshipView } from "../services/edu-track-service";
import { effectiveParentShareStatus, isActiveParentShare, latestShareForReport } from "../lib/domain/parent-share";
import { enrolmentStatusLabel, enrolmentStatusTone, reportVersionStatusLabel, reportVersionStatusTone, reviewStatusLabel, reviewStatusTone, shareStatusLabel, shareStatusTone, studentStatusLabel, type PillTone } from "../lib/domain/status-labels";
import { useEduTrackDatabase, useEduTrackService, useTuition360Permission } from "../hooks/edu-track";
import { ContextualNavigation, PageHeader } from "./AppShell";
import { NotFoundView } from "./not-found-view";
import { Button, Icon, Panel, ProgressBar, ScoreBar, StatusPill } from "./ui";
import { StudentOperations } from "./T1Management";
import { StudentTakeHomePanel } from "./TakeHomeSupport";
import { ProgressView } from "./ProgressView";

type StudentTab = "Progress" | "Overview" | "Journey" | "Assessments" | "Curriculum" | "Reviews" | "Reports" | "Activity";

function tierLabel(tier: PlacementTier | null): string {
  return tier ? tier.replace("tier_", "Tier ") : "—";
}

export function Student360View({ studentId }: { studentId: string }) {
  const db = useEduTrackDatabase();
  const service = useEduTrackService();
  const canManageScreenings = useTuition360Permission("screenings.manage");
  const canManageEnrolments = useTuition360Permission("enrolments.manage");
  const canManageLessons = useTuition360Permission("lessons.manage");
  const router = useRouter();
  const [tab, setTab] = useState<StudentTab>("Progress");
  const [lessonError, setLessonError] = useState<string | null>(null);
  const [startingDelivery, setStartingDelivery] = useState(false);

  const student = findStudent(db, studentId);
  if (!student) {
    return <NotFoundView title="Student not found" description={`No student exists with id ${studentId}.`} backHref="/students" backLabel="Back to students" />;
  }

  const progress = getStudentProgress(db, studentId);
  const detail = progress.currentEnrolment;
  const pendingEnrolment = progress.pendingEnrolments[0] ?? null;
  const programme = detail ?? pendingEnrolment;
  const screening = progress.screening?.session ?? null;
  const draft = draftScreening(db, studentId);
  const awaitingNextCurriculumDecision = !detail && !pendingEnrolment
    && progress.historicalEnrolments.some((item) => item.enrolment.status === "completed");
  const guardian = guardiansForStudent(db, studentId)[0] ?? null;
  const share = guardian
    ? db.reportShares.find(
        (item) =>
          item.guardianId === guardian.id &&
          isActiveParentShare(item) &&
          db.reportVersions.find((report) => report.id === item.reportVersionId)?.status === "current",
      )
    : null;

  const startScreening = () => {
    if (draft) {
      router.push(`/students/${studentId}/screenings/${draft.id}`);
      return;
    }
    const sessionId = service.startScreening(studentId, student.assignedTeacherId);
    router.push(`/students/${studentId}/screenings/${sessionId}`);
  };

  const startDelivery = async () => {
    if (!detail) return;
    if (startingDelivery) return;
    setLessonError(null);
    setStartingDelivery(true);
    try {
      if (!(await service.startEnrolment(detail.enrolment.id))) {
        setLessonError("Lesson delivery could not be saved. Please try again.");
        return;
      }
      router.push(`/students/${studentId}/enrolments/${detail.enrolment.id}`);
    } catch (cause) {
      setLessonError(cause instanceof Error ? cause.message : "Lesson delivery could not be started");
    } finally {
      setStartingDelivery(false);
    }
  };

  const primaryAction = getStudentPrimaryAction(db, studentId);

  const headerAction = (() => {
    if (primaryAction.kind === "start_screening" || primaryAction.kind === "continue_screening") {
      return canManageScreenings ? <Button variant="primary" onClick={startScreening}>{primaryAction.label} <Icon glyph="→" /></Button> : null;
    }
    if (primaryAction.kind === "start_curriculum") {
      return canManageEnrolments && canManageLessons ? <Button variant="primary" onClick={startDelivery} disabled={startingDelivery}>{primaryAction.label} <Icon glyph="→" /></Button> : null;
    }
    return (
      <div className="header-actions">
        {share ? <Link href={`/parent/report/${share.token}`} className="button button-secondary">Open parent preview</Link> : null}
        {primaryAction.href ? <Link href={primaryAction.href} className="button button-primary">{primaryAction.label} <Icon glyph="→" /></Link> : null}
      </div>
    );
  })();

  return (
    <div className="page-stack">
      <ContextualNavigation
        items={[{ label: "Students", href: "/students" }, { label: `Student ${student.initial}` }]}
        backHref="/students"
        backLabel="Back to students"
      />
      <PageHeader
        eyebrow="Student 360"
        title={student.name}
        description={`Student ${student.initial} · ${student.id} · ${db.schools.find((school) => school.id === student.schoolId)?.name ?? ""}`}
        action={headerAction}
      />
      {lessonError ? <p className="form-error" role="alert">{lessonError}</p> : null}
      <div className="student-summary-strip">
        <SummaryItem label="Current programme" value={programme?.curriculumDefinition?.name ?? (awaitingNextCurriculumDecision ? "Curriculum completed" : screening ? "Recommendation ready" : "Not assigned")} detail={programme ? `${programme.curriculumDefinition?.code ?? ""} · v${programme.curriculumVersion.versionNumber} · ${detail ? "Current enrolment" : "Pending enrolment"}` : awaitingNextCurriculumDecision ? "Deciding on next curriculum" : "—"} />
        <SummaryItem label="Assigned teacher" value={staffName(db, student.assignedTeacherId)} detail="Lead teacher" />
        <SummaryItem label="Current status" value={<StatusPill tone={stageTone(detail, pendingEnrolment)}>{stageLabelOf(detail, pendingEnrolment, Boolean(screening), Boolean(draft), awaitingNextCurriculumDecision)}</StatusPill>} detail={detail ? "Current enrolment" : pendingEnrolment ? "Pending enrolment" : studentStatusLabel(student.status)} />
        <SummaryItem label="Guardian" value={guardian ? guardian.relationship : "None on file"} detail={guardian ? "Contact details protected" : "Add a guardian to share reports"} />
      </div>
      <div className="tab-bar" role="tablist" aria-label="Student 360 sections">
        {(["Progress", "Overview", "Journey", "Assessments", "Curriculum", "Reviews", "Reports", "Activity"] as StudentTab[]).map((item) => (
          <button type="button" role="tab" aria-selected={tab === item} className={tab === item ? "is-active" : ""} key={item} onClick={() => setTab(item)}>{item}</button>
        ))}
      </div>
      {tab === "Progress" ? <ProgressView studentId={studentId} /> : null}
      {tab === "Overview" ? <OverviewTab student={student} studentId={studentId} /> : null}
      {tab === "Journey" ? (
        <Panel title="Chronological journey" eyebrow="History">
          <Timeline items={buildJourneyTimeline(db, studentId)} />
        </Panel>
      ) : null}
      {tab === "Assessments" ? <AssessmentsTab studentId={studentId} /> : null}
      {tab === "Curriculum" ? <CurriculumTab studentId={studentId} canStartDelivery={canManageEnrolments && canManageLessons} /> : null}
      {tab === "Reviews" ? <ReviewsTab studentId={studentId} /> : null}
      {tab === "Reports" ? <ReportsTab studentId={studentId} /> : null}
      {tab === "Activity" ? <ActivityListPanel studentId={studentId} /> : null}
    </div>
  );
}

function stageLabelOf(detail: EnrolmentDetail | null, pending: EnrolmentDetail | null, screened: boolean, hasDraft: boolean, awaitingNextCurriculumDecision: boolean): string {
  const status = detail?.enrolment.status ?? pending?.enrolment.status;
  if (status) return enrolmentStatusLabel(status);
  if (awaitingNextCurriculumDecision) return "Deciding on next curriculum";
  if (hasDraft && !screened) return "Screening in progress";
  if (!screened && !pending) return "Awaiting screening";
  return "Active journey";
}

function stageTone(detail: EnrolmentDetail | null, pending: EnrolmentDetail | null): PillTone {
  const status = detail?.enrolment.status ?? pending?.enrolment.status;
  return status ? enrolmentStatusTone(status) : "neutral";
}

function SummaryItem({ label, value, detail }: { label: string; value: ReactNode; detail: string }) {
  return <div className="summary-item"><span>{label}</span><strong>{value}</strong><small>{detail}</small></div>;
}

function OverviewTab({ student, studentId }: { student: Student; studentId: string }) {
  const db = useEduTrackDatabase();
  const progress = getStudentProgress(db, studentId);
  const detail = progress.currentEnrolment;
  const screening = progress.screening?.session ?? null;

  const latestReviewSession =
    db.assessmentSessions
      .filter((session) => session.studentId === studentId && session.kind !== "screening" && session.status === "completed")
      .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""))[0] ?? null;
  const baseline = screening?.criterionResults ?? null;
  const latest: Array<CriterionResult> = latestReviewSession?.criterionResults ?? baseline ?? [];
  const deltaOf = (label: string): string | null => {
    if (!baseline || !latestReviewSession) return null;
    const before = baseline.find((item) => item.label === label)?.score ?? null;
    const after = latest.find((item) => item.label === label)?.score ?? null;
    if (before === null || after === null) return null;
    return formatDelta(after - before);
  };

  const nextLesson = detail?.currentLesson ?? null;
  const lessonsComplete = detail?.readyForReview === true || detail?.journeyStage === "COMPLETED";
  const nextReview = detail?.reviews.find((review) => review.status !== "completed") ?? null;
  const reviewLink = detail?.reviews.find((review) => review.kind === "final_review") ?? nextReview ?? (latestReviewSession ? db.reviews.find((review) => review.sessionId === latestReviewSession.id) : null);
  const finalReport = detail?.finalReport ?? null;

  return (
    <>
      <div className="student-grid student-grid-top">
        <Panel
          title="Current programme"
          action={
            detail && detail.enrolment.status === "in_progress" ? (
              <Link href={`/students/${studentId}/enrolments/${detail.enrolment.id}`} className="button button-ghost button-compact">Open lessons <Icon glyph="→" /></Link>
            ) : undefined
          }
        >
          {!detail ? (
            <div className="empty-inline">
              <StatusPill>Not assigned</StatusPill>
              <strong>No curriculum yet</strong>
              <p>{screening ? "A recommendation is ready — awaiting parent decision." : "Start with a screening to generate a recommendation."}</p>
            </div>
          ) : (
            <>
              <div className="programme-heading">
                <div>
                  <span className="overline">{detail.curriculumDefinition?.code}</span>
                  <h3>{detail.curriculumDefinition?.name}</h3>
                </div>
                <StatusPill tone={detail.enrolment.status === "in_progress" ? "blue" : "teal"}>
                  v{detail.curriculumVersion.versionNumber}
                </StatusPill>
              </div>
              <div className="programme-progress">
                <ProgressBar value={detail.lessonsProgress.percent} label={`${detail.lessonsProgress.completed} of ${detail.lessonsProgress.total} lessons completed — ${detail.lessonsProgress.percent}%`} />
                <strong>{detail.lessonsProgress.percent}%</strong>
              </div>
              <div className="programme-meta">
                <div><span>Started</span><strong>{detail.enrolment.startDate ?? "Not started"}</strong></div>
                <div><span>Next lesson</span><strong>{nextLesson ? `Lesson ${nextLesson.lessonOrder}` : detail.enrolment.status === "completed" ? "Programme complete" : lessonsComplete ? "Lessons complete · review pending" : "Pending start"}</strong></div>
                <div><span>Curriculum review</span><strong>{finalReport ? "Completed · report available" : detail?.reviews.some((review) => review.status === "in_progress") ? "In progress" : nextReview ? `After lesson ${nextReview.dueAfterLessonOrder}` : "—"}</strong></div>
              </div>
            </>
          )}
        </Panel>
        <Panel
          title="Latest progress"
          action={
            finalReport ? (
              <Link href={`/reports/${finalReport.id}`} className="button button-ghost button-compact">View report <Icon glyph="→" /></Link>
            ) : reviewLink ? (
              <Link href={`/students/${studentId}/reviews/${reviewLink.id}`} className="button button-ghost button-compact">View review <Icon glyph="→" /></Link>
            ) : undefined
          }
        >
          <div className="score-list">
            {latest.map((result) => (
              <ScoreBar
                key={result.criterionId}
                label={result.label}
                value={result.score}
                delta={deltaOf(result.label) ?? (!latestReviewSession && baseline ? "Baseline" : undefined)}
              />
            ))}
            {latest.length === 0 ? <p className="table-secondary">No category scores recorded.</p> : null}
          </div>
          <div className="progress-note">
            <Icon glyph="↗" />
            <span>{latestReviewSession ? "Latest recorded review" : screening ? "Baseline recorded from screening" : "No category scores recorded"}</span>
          </div>
        </Panel>
      </div>
      <div className="student-grid student-grid-bottom">
        <Panel title="Student journey">
          <ol className="journey-timeline is-compact">
            {buildJourneyTimeline(db, studentId).map((entry) => (
              <li className={`journey-item journey-${entry.status}`} key={entry.key}>
                <div className="journey-marker">{entry.status === "completed" ? "✓" : entry.status === "current" ? "●" : "○"}</div>
                <div><strong>{entry.label}</strong><span>{entry.detail}</span></div>
              </li>
            ))}
          </ol>
        </Panel>
        <RecentActivityPanel studentId={studentId} limit={4} />
      </div>
      <StudentTakeHomePanel studentId={studentId} />
      <OriginalScreeningPanel studentId={studentId} />
      <StudentOperations student={student} />
    </>
  );
}

function OriginalScreeningPanel({ studentId }: { studentId: string }) {
  const db = useEduTrackDatabase();
  const screening = completedScreening(db, studentId);
  if (!screening) {
    return (
      <Panel title="Original screening">
        <div className="empty-inline">
          <strong>No screening recorded</strong>
          <p>Start the screening workflow to establish a baseline and generate the first recommendation.</p>
        </div>
      </Panel>
    );
  }
  const report = db.reportVersions.find(
    (item) => item.sessionId === screening.id && item.type === "screening_evaluation",
  );
  const assessmentVersion = db.assessmentVersions.find((version) => version.id === screening.assessmentVersionId);
  const rubricVersion = db.rubricVersions.find((version) => version.id === screening.rubricVersionId);
  const recommendationVersionId = screening.recommendationCurriculumVersionId ?? report?.recommendationCurriculumVersionId ?? null;
  const recommendationVersion = recommendationVersionId ? db.curriculumVersions.find((version) => version.id === recommendationVersionId) ?? null : null;
  const recommendation = recommendationVersion ? db.curriculumDefinitions.find((definition) => definition.id === recommendationVersion.definitionId) ?? null : null;
  return (
    <Panel
      title="Original screening"
      action={
        <div className="header-actions"><Link href={`/students/${studentId}/screenings/${screening.id}`} className="button button-ghost button-compact">View screening <Icon glyph="→" /></Link>{report ? <Link href={`/reports/${report.id}`} className="button button-secondary button-compact">View report <Icon glyph="→" /></Link> : null}</div>
      }
    >
      <div className="screening-summary">
        <div className="screening-score">
          <span>Overall score</span>
          <strong>{screening.overallScore}<small>/100</small></strong>
          <StatusPill tone="teal">{tierLabel(screening.tierResult)}</StatusPill>
        </div>
        <div className="screening-details">
          <div><span>Assessment</span><strong>Communication Assessment v{assessmentVersion?.versionNumber ?? "?"}</strong></div>
          <div><span>Rubric</span><strong>Placement v{rubricVersion?.versionNumber ?? "?"}</strong></div>
          <div><span>Completed</span><strong>{screening.completedAt?.slice(0, 10) ?? "—"}</strong></div>
          <p>{screening.observations}</p>
        </div>
      </div>
      {recommendationVersion ? <div className="recommendation-inline"><span>Recommended curriculum</span><strong>{recommendation?.name ?? "—"}</strong><small>{`Pinned version ${recommendationVersion.versionNumber}`}</small></div> : null}
    </Panel>
  );
}

function RecentActivityPanel({ studentId, limit }: { studentId: string; limit?: number }) {
  const db = useEduTrackDatabase();
  return (
    <Panel title="Recent activity">
      <ActivityRows records={studentActivities(db, studentId, limit)} emptyText="No recorded activity yet." />
    </Panel>
  );
}

function ActivityListPanel({ studentId }: { studentId: string }) {
  const db = useEduTrackDatabase();
  return (
    <Panel title="Activity history" eyebrow="Recorded events">
      <ActivityRows records={studentActivities(db, studentId)} emptyText="No recorded activity yet." />
    </Panel>
  );
}

function ActivityRows({ records, emptyText }: { records: ReturnType<typeof studentActivities>; emptyText: string }) {
  if (records.length === 0) return <p className="table-secondary">{emptyText}</p>;
  return (
    <div className="activity-list activity-list-student">
      {records.map((record) => (
        <div className="activity-row" key={record.id}>
          <span className={`activity-dot dot-${record.tone}`} />
          <div><strong>{record.summary}</strong><span>{activityDisplayDate(record)}</span></div>
          <Icon glyph="›" />
        </div>
      ))}
    </div>
  );
}

function Timeline({ items }: { items: Array<{ key: string; label: string; detail: string; status: string }> }) {
  return (
    <ol className="journey-timeline">
      {items.map((item, index) => (
        <li className={`journey-item journey-${item.status}`} key={item.key}>
          <div className="journey-marker">{item.status === "completed" ? "✓" : item.status === "current" ? index + 1 : "○"}</div>
          <div><strong>{item.label}</strong><span>{item.detail}</span></div>
          {index < items.length - 1 ? <span className="journey-connector" /> : null}
        </li>
      ))}
    </ol>
  );
}

function AssessmentsTab({ studentId }: { studentId: string }) {
  const db = useEduTrackDatabase();
  const sessions = db.assessmentSessions
    .filter((session) => session.studentId === studentId && session.status === "completed")
    .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""));
  const assessmentVersion = db.assessmentVersions[0];
  return (
    <div className="student-grid student-grid-top">
      <Panel title="Assessment record">
        {sessions.length === 0 ? (
          <div className="empty-inline"><strong>No assessments recorded</strong><p>Complete a screening to create the first record.</p></div>
        ) : (
          sessions.map((session) => (
            <div className="record-grid" key={session.id}>
              <div><span>Session</span><strong>{session.kind === "screening" ? "Screening" : session.kind === "mid_review" ? "Mid review" : "Final review"}</strong></div>
              <div><span>Overall</span><strong>{session.overallScore} / 100 · {tierLabel(session.tierResult)}</strong></div>
              <div><span>Pinned assessment</span><strong>v{db.assessmentVersions.find((v) => v.id === session.assessmentVersionId)?.versionNumber ?? "?"}</strong></div>
              <div><span>Pinned rubric</span><strong>v{db.rubricVersions.find((v) => v.id === session.rubricVersionId)?.versionNumber ?? "?"}</strong></div>
            </div>
          ))
        )}
      </Panel>
      <Panel title="Version history">
        <div className="version-row">
          <span className="version-stamp">v{assessmentVersion?.versionNumber ?? "?"}</span>
          <div><strong>{db.assessmentDefinitions[0]?.name}</strong><span>All historical sessions pin this exact version</span></div>
          <StatusPill tone="teal">Published</StatusPill>
        </div>
        <div className="version-row">
          <span className="version-stamp">RUB v{db.rubricVersions[0]?.versionNumber ?? "?"}</span>
          <div><strong>{db.rubricDefinitions[0]?.name}</strong><span>Tier thresholds frozen per completed session</span></div>
          <StatusPill tone="teal">Published</StatusPill>
        </div>
      </Panel>
    </div>
  );
}

function CurriculumTab({ studentId, canStartDelivery }: { studentId: string; canStartDelivery: boolean }) {
  const db = useEduTrackDatabase();
  const service = useEduTrackService();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [startingId, setStartingId] = useState<string | null>(null);
  const details = enrolmentsForStudent(db, studentId);

  const start = async (enrolmentId: string) => {
    if (startingId) return;
    setError(null);
    setStartingId(enrolmentId);
    try {
      if (!(await service.startEnrolment(enrolmentId))) {
        setError("Lesson delivery could not be saved. Please try again.");
        return;
      }
      router.push(`/students/${studentId}/enrolments/${enrolmentId}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Lesson delivery could not be started");
    } finally {
      setStartingId(null);
    }
  };

  return (
    <Panel title="Curriculum history">
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {details.length === 0 ? (
        <div className="empty-inline"><strong>No curricula yet</strong><p>Every curriculum a student takes appears here as its own record.</p></div>
      ) : (
        <div className="curriculum-history">
          {details.map((detail) => {
            const status = detail.enrolment.status;
            // E1 (next-version-local/provisional): a progression successor
            // that exists but is not yet start-eligible (predecessor not
            // completed) must never render a "Start delivery" action — the
            // lifecycle status alone (parent_accepted/enrolled) is not
            // sufficient here, unlike every other enrolment.
            const eligibleToStart = domainCanStartDelivery(db, detail.enrolment);
            const { relationshipType, predecessorEnrolmentId } = deriveRelationshipView(detail.enrolment);
            const predecessorName = relationshipType === "progression" && !eligibleToStart
              ? details.find((item) => item.enrolment.id === predecessorEnrolmentId)?.curriculumDefinition?.name ?? null
              : null;
            return (
              <div className={`history-card ${isCurrentEnrolmentStatus(status) ? "is-current" : ""}`} key={detail.enrolment.id}>
                <div className="history-index">{status === "completed" ? "✓" : isCurrentEnrolmentStatus(status) ? "●" : "○"}</div>
                <div>
                  <strong>{detail.curriculumDefinition?.name}</strong>
                  <span>{detail.curriculumDefinition?.code} · v{detail.curriculumVersion.versionNumber}</span>
                  <small>
                    {detail.lessonsProgress.completed} of {detail.lessonsProgress.total} lessons
                    {detail.enrolment.startDate ? ` · ${detail.enrolment.startDate}` : ""}
                    {detail.enrolment.completedAt ? ` – ${detail.enrolment.completedAt.slice(0, 10)}` : ""}
                    {predecessorName ? ` · Starts after ${predecessorName}` : ""}
                  </small>
                </div>
                {(status === "parent_accepted" || status === "enrolled") && canStartDelivery && eligibleToStart ? (
                  <Button
                    variant="primary"
                    size="compact"
                    onClick={() => start(detail.enrolment.id)}
                    disabled={startingId === detail.enrolment.id}
                  >
                    Start delivery
                  </Button>
                ) : (
                  <StatusPill tone={enrolmentStatusTone(status)}>
                    {enrolmentStatusLabel(status)}
                  </StatusPill>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Panel>
  );
}

function ReviewsTab({ studentId }: { studentId: string }) {
  const db = useEduTrackDatabase();
  const reviews = db.reviews.filter((review) => review.studentId === studentId);
  return (
    <Panel title="Reviews">
      {reviews.length === 0 ? (
        <div className="empty-inline"><strong>No reviews yet</strong><p>Reviews appear once a curriculum reaches its review points.</p></div>
      ) : (
        <div className="review-summary-grid">
          {reviews.map((review) => {
            const session = review.sessionId ? db.assessmentSessions.find((item) => item.id === review.sessionId) : null;
            return (
              <Link key={review.id} href={`/students/${studentId}/reviews/${review.id}`} className="review-row">
                <div className={`review-icon ${review.status === "completed" ? "icon-teal" : "icon-blue"}`}>◫</div>
                <div className="row-copy">
                  <strong>{review.kind === "mid_review" ? "Mid Review" : "Final Review"}</strong>
                  <span>{session?.overallScore != null ? `${session.overallScore} / 100` : `Due after lesson ${review.dueAfterLessonOrder}`}</span>
                </div>
                <StatusPill tone={reviewStatusTone(review.status)}>{reviewStatusLabel(review.status)}</StatusPill>
              </Link>
            );
          })}
        </div>
      )}
    </Panel>
  );
}

function ReportsTab({ studentId }: { studentId: string }) {
  const db = useEduTrackDatabase();
  const reports = reportsForStudent(db, studentId);
  return (
    <Panel title="Reports">
      {reports.length === 0 ? (
        <div className="empty-inline"><strong>No reports published</strong><p>Published reports become immutable snapshots parents can view.</p></div>
      ) : (
        <div className="report-card-stack">
          {reports.map((report) => {
            const latestShare = latestShareForReport(db.reportShares, report.id);
            return (
              <div className="report-card" key={report.id}>
                <div>
                  <span className="overline">{report.displayType} · v{report.versionNumber}</span>
                  <h3>Published {report.publishedAt.slice(0, 10)}</h3>
                </div>
                <div className="report-card-actions">
                  <StatusPill tone={reportVersionStatusTone(report.status)}>{reportVersionStatusLabel(report.status)}</StatusPill>
                  {report.status === "current" ? (
                    latestShare
                      ? <StatusPill tone={shareStatusTone(effectiveParentShareStatus(latestShare))}>{shareStatusLabel(effectiveParentShareStatus(latestShare))}</StatusPill>
                      : <StatusPill tone="neutral">Not shared</StatusPill>
                  ) : null}
                  <Link href={`/reports/${report.id}`} className="button button-primary button-compact">Open report</Link>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Panel>
  );
}
