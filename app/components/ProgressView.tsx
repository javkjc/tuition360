"use client";

import Link from "next/link";
import type { ActivityRecord, EnrolmentStatus, PlacementTier } from "../lib/domain/types";
import { activityDisplayDate } from "../data/selectors";
import { getStudentProgress, type EnrolmentProgress, type ProgressJourneyStep, type ProgressStepStatus } from "../data/progress";
import { useEduTrackDatabase } from "../hooks/edu-track";
import { Icon, Panel, ProgressBar, StatusPill } from "./ui";

function tierLabel(tier: PlacementTier | null): string {
  return tier ? tier.replace("tier_", "Tier ") : "—";
}

function stepTone(status: ProgressStepStatus): "teal" | "blue" | "neutral" {
  return status === "completed" ? "teal" : status === "current" ? "blue" : "neutral";
}

function enrolmentTone(status: EnrolmentStatus): "teal" | "blue" | "amber" | "neutral" {
  switch (status) {
    case "completed": return "teal";
    case "in_progress":
    case "enrolled": return "blue";
    case "recommended":
    case "parent_accepted": return "amber";
    case "cancelled": return "neutral";
  }
}

function reviewSummary(detail: EnrolmentProgress): string {
  if (detail.finalReport) return "Report available";
  if (detail.reviewProgress.some((item) => item.review.status === "in_progress")) return "Review in progress";
  if (detail.readyForReview) return "Ready for review";
  const nextReview = detail.reviewProgress.find((item) => item.review.status !== "completed");
  if (!nextReview) return detail.reviewProgress.length > 0 ? "Review history recorded" : "Not recorded yet";
  return `${nextReview.review.kind === "mid_review" ? "Mid review" : "Final review"} · ${nextReview.review.status}`;
}

function dateLabel(value: string | null): string {
  return value ? value.slice(0, 10) : "—";
}

function recommendationLabel(detail: NonNullable<ReturnType<typeof getStudentProgress>["screening"]>): string {
  const name = detail.recommendationCurriculumDefinition?.name;
  const version = detail.recommendationCurriculumVersion?.versionNumber;
  return name || version ? `${name ?? "Curriculum"} · v${version ?? "—"}` : "—";
}

function ProgressJourney({ steps }: { steps: readonly ProgressJourneyStep[] }) {
  return (
    <ol className="progress-journey">
      {steps.map((step, index) => (
        <li className={`progress-journey-step journey-${step.status}`} key={step.key}>
          <span className="progress-journey-marker" aria-hidden="true">{step.status === "completed" ? "✓" : index + 1}</span>
          <div className="progress-journey-copy">
            <strong>{step.label}</strong>
            <span>{step.detail}</span>
          </div>
          <StatusPill tone={stepTone(step.status)}>{step.status}</StatusPill>
        </li>
      ))}
    </ol>
  );
}

function LessonActivity({ activity }: { activity: ActivityRecord }) {
  return (
    <div className="progress-activity-row">
      <span className="progress-activity-dot" aria-hidden="true" />
      <div>
        <strong>{activity.summary}</strong>
        <span>{activityDisplayDate(activity)}</span>
      </div>
      <Icon glyph="›" />
    </div>
  );
}

function HistoricalEnrolment({ studentId, detail }: { studentId: string; detail: EnrolmentProgress }) {
  const curriculumName = detail.curriculumDefinition?.name ?? detail.curriculumVersion.id;
  return (
    <Link href={`/students/${studentId}/enrolments/${detail.enrolment.id}`} className="progress-history-row">
      <div>
        <strong>{curriculumName}</strong>
        <span>{detail.curriculumDefinition?.code ?? "Pinned curriculum"} · v{detail.curriculumVersion.versionNumber} · {detail.lessonsProgress.completed} of {detail.lessonsProgress.total} lessons</span>
      </div>
      <StatusPill tone={enrolmentTone(detail.enrolment.status)}>{detail.enrolment.status.replace("_", " ")}</StatusPill>
    </Link>
  );
}

function PendingEnrolment({ studentId, detail }: { studentId: string; detail: EnrolmentProgress }) {
  const curriculumName = detail.curriculumDefinition?.name ?? detail.curriculumVersion.id;
  const label = detail.enrolment.status === "recommended" ? "Awaiting parent decision" : detail.enrolment.status.replaceAll("_", " ");
  return (
    <Link href={`/students/${studentId}/enrolments/${detail.enrolment.id}`} className="progress-history-row">
      <div>
        <strong>{curriculumName}</strong>
        <span>{detail.curriculumDefinition?.code ?? "Pinned curriculum"} · v{detail.curriculumVersion.versionNumber} · {label}</span>
      </div>
      <StatusPill tone={enrolmentTone(detail.enrolment.status)}>{label}</StatusPill>
    </Link>
  );
}

export function ProgressView({ studentId }: { studentId: string }) {
  const db = useEduTrackDatabase();
  const progress = getStudentProgress(db, studentId);
  const current = progress.currentEnrolment;
  const pending = progress.pendingEnrolments;
  const primaryPending = pending[0] ?? null;
  const lessonActivities = progress.recentLessonActivity;

  return (
    <div className="progress-layout">
      <div className="progress-evidence-grid">
        <Panel
          title="Current progress"
          eyebrow="Operational view"
          action={current ? <Link href={`/students/${studentId}/enrolments/${current.enrolment.id}`} className="button button-ghost button-compact">Open enrolment <Icon glyph="→" /></Link> : undefined}
        >
          {!current ? (
            <div className="empty-inline">
              <StatusPill tone={primaryPending ? enrolmentTone(primaryPending.enrolment.status) : progress.screening ? "amber" : "neutral"}>{primaryPending ? "Pending enrolment" : progress.screening ? "No active enrolment" : "Screening needed"}</StatusPill>
              <strong>{primaryPending ? primaryPending.enrolment.status === "recommended" ? "Awaiting parent decision" : "Ready to start" : progress.screening ? "Awaiting curriculum enrolment" : "No screening baseline"}</strong>
              <p>{primaryPending ? "This curriculum is active in the journey but is not the primary operational enrolment." : progress.screening ? "The completed screening remains the baseline while a curriculum enrolment is arranged." : "Complete a screening before curriculum progress can be tracked."}</p>
            </div>
          ) : (
            <>
              <div className="programme-heading">
                <div>
                  <span className="overline">{current.curriculumDefinition?.code ?? "Pinned curriculum"}</span>
                  <h3>{current.curriculumDefinition?.name ?? current.curriculumVersion.id}</h3>
                  <span>Version {current.curriculumVersion.versionNumber} · {current.enrolment.status.replace("_", " ")}</span>
                </div>
                <StatusPill tone={enrolmentTone(current.enrolment.status)}>{current.enrolment.status.replace("_", " ")}</StatusPill>
              </div>
              <div className="progress-summary-grid">
                <div className="progress-summary-stat"><span>Lessons</span><strong>{current.lessonsProgress.completed} / {current.lessonsProgress.total}</strong><small>{current.lessonsProgress.percent}% completed</small></div>
                <div className="progress-summary-stat"><span>Take-home</span><strong>{current.assignmentsProgress.completed} / {current.assignmentsProgress.assigned}</strong><small>{current.assignmentsProgress.outstanding} outstanding</small></div>
                <div className="progress-summary-stat"><span>Review</span><strong>{current.finalReport ? "Completed" : current.reviewProgress.some((item) => item.review.status === "in_progress") ? "In progress" : current.readyForReview ? "Ready" : "Pending"}</strong><small>{reviewSummary(current)}</small></div>
              </div>
              <div className="progress-meter">
                <div className="progress-meter-heading"><strong>Lesson delivery</strong><span>{current.lessonsProgress.percent}%</span></div>
                <ProgressBar value={current.lessonsProgress.percent} label={`${current.lessonsProgress.completed} of ${current.lessonsProgress.total} lessons completed — ${current.lessonsProgress.percent}%`} />
                <span className="progress-meter-note">{current.readyForReview ? "All required lesson sessions are complete. Enrolment remains in progress until Curriculum Review." : current.currentLesson ? `Current lesson: Lesson ${current.currentLesson.lessonOrder} · ${current.currentLesson.title}` : current.nextLesson ? `Next lesson: Lesson ${current.nextLesson.lessonOrder} · ${current.nextLesson.title}` : current.lessonsProgress.total === 0 ? "No lesson templates are pinned to this version." : "Lesson delivery has not started."}</span>
              </div>
              {current.readyForReview ? <div className="progress-callout" role="status"><div><strong>Ready for Curriculum Review</strong><span>Take-home completion is not required for readiness under the current rules.</span></div></div> : null}
              {current.finalReport ? <div className="progress-callout" role="status"><div><strong>Curriculum completed</strong><span>Final report v{current.finalReport.versionNumber} is available as an immutable snapshot.</span></div><Link href={`/reports/${current.finalReport.id}`} className="button button-secondary button-compact">Open report <Icon glyph="→" /></Link></div> : null}
            </>
          )}
        </Panel>
        <Panel
          title="Screening baseline"
          eyebrow="Latest relevant completed screening"
          action={progress.screening ? <Link href={`/students/${studentId}/screenings/${progress.screening.session.id}`} className="button button-ghost button-compact">Open screening <Icon glyph="→" /></Link> : undefined}
        >
          {!progress.screening ? (
            <div className="empty-inline"><strong>No completed screening</strong><p>A screening baseline will appear here once the assessment is completed.</p></div>
          ) : (
            <div className="record-grid">
              <div><span>Completed</span><strong>{dateLabel(progress.screening.completedAt)}</strong></div>
              <div><span>Overall score</span><strong>{progress.screening.overallScore ?? "—"} / 100</strong></div>
              <div><span>Placement tier</span><strong>{tierLabel(progress.screening.tierResult)}</strong></div>
              <div><span>Recommendation</span><strong>{recommendationLabel(progress.screening)}</strong></div>
            </div>
          )}
        </Panel>
      </div>

      <div className="progress-evidence-grid">
        <Panel title="Journey position" eyebrow={progress.journeyStage.replaceAll("_", " ")}>
          <ProgressJourney steps={progress.journeySteps} />
        </Panel>
        <Panel title="Take-home support" eyebrow="Optional support">
          {!current ? (
            <p className="table-secondary">No active enrolment to track.</p>
          ) : current.assignments.length === 0 ? (
            <div className="empty-inline"><strong>No take-home work recorded</strong><p>No assignment is treated as incomplete. Optional support can be recorded against a lesson when needed.</p></div>
          ) : (
            <div className="progress-assignment-list">
              {current.assignments.slice(0, 5).map((assignment) => {
                const lesson = current.lessons.find((item) => item.id === assignment.lessonSessionId);
                return <div className="progress-assignment-row" key={assignment.id}><div><strong>{assignment.title}</strong><span>{lesson ? `Lesson ${lesson.lessonOrder}` : "Lesson not linked"} · Assigned {dateLabel(assignment.assignedAt)}</span></div><StatusPill tone={assignment.status === "completed" ? "teal" : "blue"}>{assignment.status}</StatusPill></div>;
              })}
            </div>
          )}
        </Panel>
      </div>

      <div className="progress-evidence-grid">
        <Panel title="Pending enrolments" eyebrow="Other active curricula">
          {pending.length === 0 ? <p className="table-secondary">No pending enrolments.</p> : <div className="progress-history-list">{pending.map((detail) => <PendingEnrolment key={detail.enrolment.id} studentId={studentId} detail={detail} />)}</div>}
        </Panel>
        <Panel title="Historical enrolments" eyebrow="Read-only outcomes">
          {progress.historicalEnrolments.length === 0 ? <p className="table-secondary">No historical enrolments yet.</p> : <div className="progress-history-list">{progress.historicalEnrolments.map((detail) => <HistoricalEnrolment key={detail.enrolment.id} studentId={studentId} detail={detail} />)}</div>}
        </Panel>
      </div>

      <div className="progress-evidence-grid">
        <Panel title="Recent lesson activity" eyebrow="Latest recorded sessions">
          {lessonActivities.length === 0 ? <p className="table-secondary">No lesson activity recorded yet.</p> : <div className="progress-activity-list">{lessonActivities.map((activity) => <LessonActivity key={activity.id} activity={activity} />)}</div>}
        </Panel>
      </div>
    </div>
  );
}
