"use client";

import Link from "next/link";
import { useState } from "react";
import { enrolmentDetail, findStudent, staffName } from "../data/selectors";
import { enrolmentStatusLabel, enrolmentStatusTone, lessonStatusLabel, lessonStatusTone } from "../lib/domain/status-labels";
import { useEduTrackDatabase, useEduTrackService, useTuition360Permission } from "../hooks/edu-track";
import { ContextualNavigation, PageHeader } from "./AppShell";
import { NotFoundView } from "./not-found-view";
import { Button, Icon, Panel, ProgressBar, StatusPill } from "./ui";
import { EnrolmentStatusEditor } from "./T1Management";
import { EnrolmentTakeHomePanel } from "./TakeHomeSupport";

export function EnrolmentDetailView({ studentId, enrolmentId }: { studentId: string; enrolmentId: string }) {
  const db = useEduTrackDatabase();
  const service = useEduTrackService();
  const canManageEnrolments = useTuition360Permission("enrolments.manage");
  const canManageLessons = useTuition360Permission("lessons.manage");
  const [lessonError, setLessonError] = useState<string | null>(null);
  const [startingDelivery, setStartingDelivery] = useState(false);
  const student = findStudent(db, studentId);
  const enrolment = db.enrolments.find((item) => item.id === enrolmentId);
  if (!student || !enrolment || enrolment.studentId !== studentId) {
    return (
      <NotFoundView
        title="Enrolment not found"
        description={`No enrolment ${enrolmentId} exists for student ${studentId}.`}
        backHref={`/students/${studentId}`}
        backLabel="Back to student"
      />
    );
  }
  const detail = enrolmentDetail(db, enrolment);
  const statusTone = enrolmentStatusTone(detail.enrolment.status);
  const isHistorical = detail.enrolment.status === "completed" || detail.enrolment.status === "cancelled";
  const currentLesson = detail.currentLesson;
  const startDelivery = async () => {
    if (startingDelivery) return;
    setLessonError(null);
    setStartingDelivery(true);
    try {
      if (!(await service.startEnrolment(enrolmentId))) {
        setLessonError("Lesson delivery was not acknowledged by production storage");
      }
    } catch (cause) {
      setLessonError(cause instanceof Error ? cause.message : "Lesson delivery could not be started");
    } finally {
      setStartingDelivery(false);
    }
  };

  return (
    <div className="page-stack">
      <ContextualNavigation
        items={[
          { label: "Students", href: "/students" },
          { label: `Student ${student.initial}`, href: `/students/${studentId}` },
          { label: detail.curriculumDefinition?.name ?? detail.curriculumVersion.id },
        ]}
        backHref={`/students/${studentId}`}
        backLabel="Back to student"
      />
      <PageHeader
        eyebrow="Enrolment"
        title={detail.curriculumDefinition?.name ?? detail.curriculumVersion.id}
        description={`${student.initial && `Student ${student.initial} · `}${detail.curriculumDefinition?.code ?? ""} · v${detail.curriculumVersion.versionNumber}`}
      />
      <div className="student-summary-strip">
        <div className="summary-item">
          <span>Status</span>
          <strong>
            <StatusPill tone={statusTone}>{enrolmentStatusLabel(detail.enrolment.status)}</StatusPill>
          </strong>
          <small>Assigned teacher · {staffName(db, detail.enrolment.teacherId)}</small>
        </div>
        <div className="summary-item">
          <span>Progress</span>
          <strong>{detail.progressPercent}%</strong>
          <small>{detail.lessonsProgress.completed} of {detail.lessonsProgress.total} lessons completed{detail.readyForReview && detail.enrolment.status !== "completed" ? " · curriculum review pending" : detail.enrolment.status === "completed" ? " · curriculum completed" : ""}</small>
        </div>
        <div className="summary-item">
          <span>Start date</span>
          <strong>{detail.enrolment.startDate ?? "Not started"}</strong>
          <small>Expected completion · {detail.enrolment.expectedCompletionDate ?? "—"}</small>
        </div>
        {detail.enrolment.completedAt ? (
          <div className="summary-item">
            <span>Completed</span>
            <strong>{detail.enrolment.completedAt.slice(0, 10)}</strong>
            <small>Historical record preserved</small>
          </div>
        ) : null}
      </div>
      {isHistorical ? (
        <Panel title="Historical record" eyebrow="Read-only progress">
          <div className="empty-inline"><StatusPill tone={statusTone}>{enrolmentStatusLabel(detail.enrolment.status)}</StatusPill><strong>Historical outcome preserved</strong><p>This view uses the enrolment&apos;s pinned curriculum version and its own lesson, assignment, and review records.</p></div>
        </Panel>
      ) : (
        <Panel title="Operational details" eyebrow="Manage enrolment">
          <EnrolmentStatusEditor key={`${detail.enrolment.id}:${detail.enrolment.status}:${detail.enrolment.startDate ?? ""}:${detail.enrolment.expectedCompletionDate ?? ""}`} enrolmentId={detail.enrolment.id} initialStatus={detail.enrolment.status} startDate={detail.enrolment.startDate} expectedCompletionDate={detail.enrolment.expectedCompletionDate} />
        </Panel>
      )}
      <Panel title="Lessons" eyebrow={`${detail.lessonsProgress.total} lessons`} action={canManageEnrolments && canManageLessons && (detail.enrolment.status === "parent_accepted" || detail.enrolment.status === "enrolled") ? <Button variant="primary" size="compact" onClick={startDelivery} disabled={startingDelivery}>Start delivery <Icon glyph="→" /></Button> : detail.enrolment.status === "in_progress" && currentLesson ? <Link href={`/students/${studentId}/enrolments/${enrolmentId}/lessons/${currentLesson.id}`} className="button button-ghost button-compact">Continue lesson <Icon glyph="→" /></Link> : undefined}>
        <ProgressBar
          value={detail.lessonsProgress.percent}
          label={`${detail.lessonsProgress.completed} of ${detail.lessonsProgress.total} lessons completed — ${detail.lessonsProgress.percent}%`}
        />
        {detail.readyForReview && detail.nextPendingReview ? (
          <div className="progress-callout" role="status">
            <div>
              <strong>Ready for Curriculum Review</strong>
              <span>
                {detail.nextPendingReview.review.kind === "mid_review"
                  ? `Lesson ${detail.nextPendingReview.review.dueAfterLessonOrder} of ${detail.lessonsProgress.total} has been completed. Enrolment remains in progress until Mid Review.`
                  : "All lesson sessions are complete. Enrolment remains in progress until Curriculum Review."}
              </span>
            </div>
            <Link href={`/students/${studentId}/reviews/${detail.nextPendingReview.review.id}`} className="button button-secondary button-compact">Open review <Icon glyph="→" /></Link>
          </div>
        ) : null}
        <div className="curriculum-history">
          {detail.lessons.map((lesson) => (
            <Link
              key={lesson.id}
              href={`/students/${studentId}/enrolments/${enrolmentId}/lessons/${lesson.id}`}
              className={`history-card ${lesson.status === "current" ? "is-current" : ""}`}
            >
              <div className="history-index">
                {lesson.status === "completed" ? "✓" : lesson.status === "current" ? "●" : "○"}
              </div>
              <div>
                <strong>{`Lesson ${lesson.lessonOrder}: ${lesson.title}`}</strong>
                <span>
                  {lesson.status === "completed" && lesson.conductedAt
                    ? `Completed ${lesson.conductedAt.slice(0, 10)}`
                    : lesson.status === "current"
                      ? "Current lesson"
                      : "Upcoming"}
                </span>
              </div>
              <StatusPill tone={lessonStatusTone(lesson.status)}>
                {lessonStatusLabel(lesson.status)}
              </StatusPill>
            </Link>
          ))}
          {detail.lessons.length === 0 ? (
            <p className="table-secondary">No lesson sessions recorded yet{detail.lessonsProgress.total > 0 ? ` for ${detail.lessonsProgress.total} planned lessons` : ""}.</p>
          ) : null}
        </div>
        {lessonError ? <p className="form-error" role="alert">{lessonError}</p> : null}
      </Panel>
      {detail.enrolment.previousEnrolmentId && detail.enrolment.sourceReviewId ? (
        <Panel title="Journey continuity" eyebrow="Source provenance">
          <p className="table-secondary">This enrolment was started from a completed Curriculum Review. <Link href={`/students/${studentId}/enrolments/${detail.enrolment.previousEnrolmentId}`}>View previous enrolment</Link> · <Link href={`/students/${studentId}/reviews/${detail.enrolment.sourceReviewId}`}>View source review</Link></p>
        </Panel>
      ) : null}
      <EnrolmentTakeHomePanel enrolmentId={enrolmentId} studentId={studentId} />
      <Panel title="Reviews" eyebrow="Review points">
        <div className="review-summary-grid">
          {detail.reviews.map((review) => {
            const rowProgress = detail.reviewProgress.find((item) => item.review.id === review.id) ?? null;
            const session = rowProgress?.session ?? null;
            const ready = rowProgress?.eligible ?? false;
            return (
              <Link
                key={review.id}
                href={`/students/${studentId}/reviews/${review.id}`}
                className="review-row"
              >
                <div className={`review-icon ${review.status === "completed" ? "icon-teal" : "icon-blue"}`}>◫</div>
                <div className="row-copy">
                  <strong>{review.kind === "mid_review" ? "Mid Review" : "Final Review"}</strong>
                  <span>
                    {session?.overallScore != null
                      ? `${session.overallScore} / 100`
                      : review.status === "in_progress" ? "In progress" : review.status === "completed" ? "Completed" : ready ? "Ready for review" : `Due after lesson ${review.dueAfterLessonOrder}`}
                  </span>
                </div>
                <StatusPill tone={review.status === "completed" ? "teal" : review.status === "in_progress" ? "blue" : ready ? "amber" : "neutral"}>{review.status === "completed" ? "Completed" : review.status === "in_progress" ? "In progress" : ready ? "Ready" : "Not ready"}</StatusPill>
                {rowProgress?.report ? <StatusPill tone="teal">Report available</StatusPill> : null}
                <Icon glyph="›" />
              </Link>
            );
          })}
          {detail.reviews.length === 0 ? (
            <p className="table-secondary">No reviews scheduled for this enrolment.</p>
          ) : null}
        </div>
      </Panel>
      {detail.finalReport ? (
        <Panel title="Final report" eyebrow="Immutable curriculum outcome" action={<Link href={`/reports/${detail.finalReport.id}`} className="button button-secondary button-compact">Open report <Icon glyph="→" /></Link>}>
          <div className="record-grid"><div><span>Status</span><strong><StatusPill tone="teal">Available · v{detail.finalReport.versionNumber}</StatusPill></strong></div><div><span>Finalized</span><strong>{detail.finalReport.publishedAt.slice(0, 10)}</strong></div><div><span>Review outcome</span><strong>{detail.finalReport.reviewOutcome ?? "—"}</strong></div><div><span>Completed at</span><strong>{detail.enrolment.completedAt?.slice(0, 10) ?? "—"}</strong></div></div>
        </Panel>
      ) : null}
    </div>
  );
}
