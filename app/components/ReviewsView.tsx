"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { CriterionResult } from "../lib/domain/types";
import { TIER_PROFILES } from "../lib/domain/types";
import { computeOverallScore, parseScore, resolveTier } from "../lib/domain/scoring";
import { completedScreening, curriculumLabelFor } from "../data/selectors";
import { useEduTrackDatabase, useEduTrackService } from "../hooks/edu-track";
import { ContextualNavigation, PageHeader } from "./AppShell";
import { NotFoundView } from "./not-found-view";
import { Button, Icon, Panel, ScoreBar, StatusPill } from "./ui";

const REVIEW_KIND_LABELS = {
  mid_review: "Mid Review",
  final_review: "Final Review",
} as const;

export function ReviewsIndexView() {
  const db = useEduTrackDatabase();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All review types");
  const normalized = query.trim().toLowerCase();

  const rows = useMemo(
    () =>
      db.reviews.map((review) => {
        const student = db.students.find((item) => item.id === review.studentId);
        const session = review.sessionId
          ? db.assessmentSessions.find((item) => item.id === review.sessionId)
          : null;
        return {
          review,
          studentInitial: student?.initial ?? "—",
          programme: curriculumLabelFor(db, review.enrolmentId),
          score: session?.overallScore ?? null,
        };
      }),
    [db],
  );

  const visibleRows = rows.filter(({ review, studentInitial }) => {
    const matchesQuery =
      !normalized ||
      studentInitial.toLowerCase().includes(normalized) ||
      review.studentId.toLowerCase().includes(normalized);
    const matchesFilter =
      filter === "All review types" || REVIEW_KIND_LABELS[review.kind] === filter;
    return matchesQuery && matchesFilter;
  });

  return (
    <div className="page-stack">
      <PageHeader eyebrow="Workspace / Reviews" title="Reviews" description="Compare measurable progress at the moments that matter in each curriculum." />
      <div className="filter-bar filter-bar-panel"><label className="search-field"><Icon glyph="⌕" /><span className="sr-only">Search reviews</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search student or review" /></label><label className="select-field"><span className="sr-only">Review type</span><select value={filter} onChange={(event) => setFilter(event.target.value)}><option>All review types</option><option>Mid Review</option><option>Final Review</option></select><Icon glyph="⌄" /></label></div>
      <Panel className="table-panel"><div className="responsive-table-wrap"><table className="data-table reviews-table"><caption className="sr-only">Upcoming reviews and decisions</caption><thead><tr><th>Student</th><th>Curriculum</th><th>Review type</th><th>Review point</th><th>Status</th><th /></tr></thead><tbody>{visibleRows.map((row) => (
        <tr className="clickable-row" key={row.review.id} tabIndex={0} onClick={() => router.push(`/students/${row.review.studentId}/reviews/${row.review.id}`)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); router.push(`/students/${row.review.studentId}/reviews/${row.review.id}`); } }}>
          <td data-label="Student"><div className="student-cell"><div className="avatar avatar-tiny">{row.studentInitial}</div><div><strong>Student {row.studentInitial}</strong><span>{row.review.studentId}</span></div></div></td>
          <td data-label="Curriculum">{row.programme}</td>
          <td data-label="Review type">{REVIEW_KIND_LABELS[row.review.kind]}</td>
          <td data-label="Review point">{`Due after lesson ${row.review.dueAfterLessonOrder}${row.score !== null ? ` · scored ${row.score} / 100` : ""}`}</td>
          <td data-label="Status"><StatusPill tone={row.review.status === "completed" ? "teal" : row.review.status === "due" ? "amber" : "blue"}>{row.review.status}</StatusPill></td>
          <td className="row-action"><Button variant="ghost" size="compact" aria-label={`Open ${REVIEW_KIND_LABELS[row.review.kind]} for Student ${row.studentInitial}`} onClick={(event) => { event.stopPropagation(); router.push(`/students/${row.review.studentId}/reviews/${row.review.id}`); }}><Icon glyph="›" /></Button></td>
        </tr>
      ))}</tbody></table></div></Panel>
      {visibleRows.length === 0 ? <p className="table-secondary">No reviews match your filters.</p> : null}
    </div>
  );
}

export function ReviewDetailView({ studentId, reviewId }: { studentId: string; reviewId: string }) {
  const db = useEduTrackDatabase();
  const service = useEduTrackService();
  const [error, setError] = useState<string | null>(null);

  const review = db.reviews.find((item) => item.id === reviewId);
  if (!review || review.studentId !== studentId) {
    return <NotFoundView title="Review not found" description={`No review ${reviewId} exists for this student.`} backHref="/reviews" backLabel="Back to reviews" />;
  }
  const student = db.students.find((item) => item.id === studentId);
  if (!student) {
    return <NotFoundView title="Student not found" description={`No student exists with id ${studentId}.`} backHref="/students" backLabel="Back to students" />;
  }
  const screening = completedScreening(db, studentId);
  const enrolmentSessions = (kind: "mid_review" | "final_review") =>
    db.assessmentSessions.find(
      (session) =>
        session.studentId === studentId &&
        session.enrolmentId === review.enrolmentId &&
        session.kind === kind &&
        session.status === "completed",
    ) ?? null;
  const midSession = enrolmentSessions("mid_review");
  const finalSession = enrolmentSessions("final_review");
  const draftSession =
    review.sessionId != null && review.status !== "completed"
      ? db.assessmentSessions.find((session) => session.id === review.sessionId && session.status === "draft") ?? null
      : null;
  const assessmentVersion = draftSession
    ? db.assessmentVersions.find((version) => version.id === draftSession.assessmentVersionId)
    : undefined;
  const rubricVersion = draftSession
    ? db.rubricVersions.find((version) => version.id === draftSession.rubricVersionId)
    : undefined;

  const points: Array<number | null> = [
    screening?.overallScore ?? null,
    midSession?.overallScore ?? null,
    finalSession?.overallScore ?? null,
  ];
  const baseline = screening?.criterionResults ?? [];
  const latestResults: Array<CriterionResult> =
    (review.kind === "final_review" ? finalSession?.criterionResults : midSession?.criterionResults) ??
    screening?.criterionResults ??
    [];
  const deltaOf = (label: string): string | null => {
    const before = baseline.find((item) => item.label === label)?.score ?? null;
    const after = latestResults.find((item) => item.label === label)?.score ?? null;
    if (before === null || after === null || !baseline.length) return null;
    const delta = after - before;
    return `${delta > 0 ? "+" : ""}${delta}`;
  };

  return (
    <div className="page-stack">
      <ContextualNavigation
        items={[
          { label: "Students", href: "/students" },
          { label: `Student ${student.initial}`, href: `/students/${studentId}` },
          { label: REVIEW_KIND_LABELS[review.kind] },
        ]}
        backHref={`/students/${studentId}`}
        backLabel="Back to student"
      />
      <PageHeader eyebrow="Workspace / Reviews" title={`${REVIEW_KIND_LABELS[review.kind]} · Student ${student.initial}`} description={`${curriculumLabelFor(db, review.enrolmentId)} · due after lesson ${review.dueAfterLessonOrder}`} />
      {error ? <p role="alert" className="table-secondary">{error}</p> : null}
      <Panel title="Progress comparison" eyebrow={review.status === "completed" ? "Completed review" : "Pending review"}>
        <div className="comparison-grid">
          <div className="comparison-chart" role="img" aria-label={`Progress comparison for Student ${student.initial}: screening ${points[0] ?? "not recorded"}, mid review ${points[1] ?? "not recorded"}, final review ${points[2] ?? "not recorded"}.`}>
            <div className="chart-grid-lines"><span /><span /><span /><span /></div>
            <svg className="comparison-chart-svg" viewBox="0 0 600 180" preserveAspectRatio="none" aria-hidden="true">
              {points.slice(1).map((value, index) => {
                const previous = points[index];
                if (value === null || previous === null) return null;
                const x1 = [48, 300][index] ?? 0;
                const x2 = [300, 552][index] ?? 0;
                return <line key={`${x1}-${x2}`} x1={x1} y1={180 - previous * 1.8} x2={x2} y2={180 - value * 1.8} />;
              })}
            </svg>
            <div className="chart-points">
              {[8, 50, 92].map((left, index) => (
                <i className={`chart-point ${points[index] === null ? "is-pending" : ""}`} key={`${left}-${points[index] ?? "pending"}`} style={{ left: `${left}%`, top: `${points[index] === null ? 50 : 100 - (points[index] as number)}%` }}>{points[index] ?? "—"}</i>
              ))}
            </div>
            <div className="chart-labels"><span>Screening</span><span>Mid review</span><span>Final review</span></div>
          </div>
          <div className="score-list">
            {latestResults.map((result) => (
              <ScoreBar key={result.criterionId} label={result.label} value={result.score} delta={deltaOf(result.label) ?? undefined} />
            ))}
            {latestResults.length === 0 ? <p className="table-secondary">No category scores recorded yet.</p> : null}
          </div>
        </div>
        {review.status !== "completed" && !draftSession ? (
          <div className="panel-footer-action">
            <Button variant="primary" onClick={() => {
              setError(null);
              try {
                service.startReview(review.id);
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : "Could not start the review");
              }
            }}>Conduct this review <Icon glyph="→" /></Button>
          </div>
        ) : null}
        {draftSession && assessmentVersion && rubricVersion ? (
          <DraftReviewScoring
            rawScoresInitial={assessmentVersion.criteria.map(() => "")}
            criteria={assessmentVersion.criteria.map((criterion) => ({ id: criterion.id, label: criterion.label, weight: criterion.weight }))}
            maxCriterionScore={assessmentVersion.maxCriterionScore}
            onComplete={(scores, observations) => {
              setError(null);
              try {
                service.completeReview(review.id, scores, observations);
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : "Could not complete the review");
              }
            }}
          />
        ) : null}
        {review.status === "completed" ? <CompletedReviewNote sessionId={draftSession ? null : review.sessionId} /> : null}
      </Panel>
    </div>
  );
}

function CompletedReviewNote({ sessionId }: { sessionId: string | null }) {
  const db = useEduTrackDatabase();
  const session = sessionId ? db.assessmentSessions.find((item) => item.id === sessionId) : null;
  const report = session
    ? db.reportVersions.find(
        (item) => item.sessionId === session.id && item.enrolmentId === session.enrolmentId,
      )
    : null;
  if (!session) return null;
  return (
    <div className="panel-footer-action">
      <StatusPill tone="teal">{`${session.overallScore ?? "—"} / 100 · ${session.tierResult ? TIER_PROFILES[session.tierResult].label : "—"}`}</StatusPill>
      {report ? <Link href={`/reports/${report.id}`} className="button button-primary button-compact">Open published report <Icon glyph="→" /></Link> : null}
    </div>
  );
}

function DraftReviewScoring({
  rawScoresInitial,
  criteria,
  maxCriterionScore,
  onComplete,
}: {
  rawScoresInitial: string[];
  criteria: Array<{ id: string; label: string; weight: number }>;
  maxCriterionScore: number;
  onComplete: (scores: string[], observations: string) => void;
}) {
  const [rawScores, setRawScores] = useState(rawScoresInitial);
  const [observations, setObservations] = useState("");
  const parsed = rawScores.map((raw) => parseScore(raw, maxCriterionScore));
  const allValid = parsed.every((score) => score !== null);
  return (
    <>
      <div className="score-entry-list">
        {criteria.map((criterion, index) => (
          <div className="score-entry" key={criterion.id}>
            <div><strong>{criterion.label}</strong><span>{Math.round(criterion.weight * 100)}% of result</span></div>
            <div className="score-input-wrap">
              <label><span className="sr-only">{`${criterion.label} score out of ${maxCriterionScore}`}</span><input type="number" min={0} max={maxCriterionScore} value={rawScores[index]} onChange={(event) => setRawScores((current) => current.map((item, itemIndex) => (itemIndex === index ? event.target.value : item)))} /></label>
              <span>/ {maxCriterionScore}</span>
            </div>
          </div>
        ))}
      </div>
      <label className="field field-wide"><span>Review observations</span><textarea value={observations} onChange={(event) => setObservations(event.target.value)} rows={3} /></label>
      <div className="panel-footer-action">
        <Button variant="primary" disabled={!allValid} onClick={() => allValid && onComplete(rawScores, observations)}>Complete review <Icon glyph="✓" /></Button>
        {!allValid ? <span className="helper-text">{`Every category needs a whole number between 0 and ${maxCriterionScore}.`}</span> : null}
      </div>
    </>
  );
}
