"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { CriterionResult, Enrolment, ReportVersion, Review } from "../lib/domain/types";
import { TIER_PROFILES } from "../lib/domain/types";
import { parseScore } from "../lib/domain/scoring";
import { buildReviewRows, completedScreening, curriculumLabelFor, type ReviewRowModel } from "../data/selectors";
import { fetchReviewsList } from "../data/reviews-list";
import { getEnrolmentProgress } from "../data/progress";
import { enrolmentStatusLabel, reviewStatusLabel } from "../lib/domain/status-labels";
import { useEduTrackDatabase, useEduTrackService, useTuition360Mode, useTuition360Permission } from "../hooks/edu-track";
import { usePagination } from "../hooks/use-pagination";
import { ContextualNavigation, PageHeader } from "./AppShell";
import { NotFoundView } from "./not-found-view";
import { Button, Icon, Pagination, Panel, ScoreBar, StatusPill } from "./ui";

const REVIEW_KIND_LABELS = {
  mid_review: "Mid Review",
  final_review: "Final Review",
} as const;

const PAGE_SIZE = 25;

type ReviewsIndexProps = {
  query: string;
  setQuery: (value: string) => void;
  filter: string;
  setFilter: (value: string) => void;
};

function reviewKindParam(filter: string): "mid_review" | "final_review" | undefined {
  return filter === "Mid Review" ? "mid_review" : filter === "Final Review" ? "final_review" : undefined;
}

export function ReviewsIndexView() {
  const mode = useTuition360Mode();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All review types");

  return (
    <div className="page-stack">
      <PageHeader eyebrow="Workspace / Reviews" title="Reviews" description="Compare measurable progress at the moments that matter in each curriculum." />
      <div className="filter-bar filter-bar-panel"><label className="search-field"><Icon glyph="⌕" /><span className="sr-only">Search reviews</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search student or review" /></label><label className="select-field"><span className="sr-only">Review type</span><select value={filter} onChange={(event) => setFilter(event.target.value)}><option>All review types</option><option>Mid Review</option><option>Final Review</option></select><Icon glyph="⌄" /></label></div>
      {mode === "production"
        ? <ProductionReviewsTable query={query} filter={filter} />
        : <DemoReviewsTable query={query} filter={filter} />}
    </div>
  );
}

/** Demo mode keeps the full-array client-side filter + usePagination slice — see StudentsView's DemoStudentsTable for the same reasoning. */
function DemoReviewsTable({ query, filter }: Pick<ReviewsIndexProps, "query" | "filter">) {
  const db = useEduTrackDatabase();
  const router = useRouter();
  const normalized = query.trim().toLowerCase();
  const rows = useMemo(() => buildReviewRows(db), [db]);
  const visibleRows = rows.filter(({ review, studentInitial }) => {
    const matchesQuery =
      !normalized ||
      studentInitial.toLowerCase().includes(normalized) ||
      review.studentId.toLowerCase().includes(normalized);
    const matchesFilter =
      filter === "All review types" || REVIEW_KIND_LABELS[review.kind] === filter;
    return matchesQuery && matchesFilter;
  });
  const { page, pageCount, pageRows, goToPage } = usePagination(visibleRows, `${query}|${filter}`);
  return (
    <ReviewsTablePanel
      pageRows={pageRows}
      isEmpty={visibleRows.length === 0}
      footer={<div className="table-footer"><span>Showing {pageRows.length} of {visibleRows.length} records</span><Pagination page={page} pageCount={pageCount} onPageChange={goToPage} /></div>}
      onOpen={(row) => router.push(`/students/${row.review.studentId}/reviews/${row.review.id}`)}
    />
  );
}

/** Production mode: server-searched, server-paginated (GET /api/reviews/list) — see worker/reviews-list-api.ts. */
function ProductionReviewsTable({ query, filter }: Pick<ReviewsIndexProps, "query" | "filter">) {
  const router = useRouter();
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [page, setPage] = useState(1);
  const [cursorsByPage, setCursorsByPage] = useState<Record<number, string | null>>({ 1: null });
  const [items, setItems] = useState<readonly ReviewRowModel[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);

  const filterKey = `${debouncedQuery}|${filter}`;
  const [previousFilterKey, setPreviousFilterKey] = useState(filterKey);
  if (filterKey !== previousFilterKey) {
    setPreviousFilterKey(filterKey);
    setPage(1);
    setCursorsByPage({ 1: null });
  }

  const requestKey = `${page}|${filterKey}`;
  const [pendingKey, setPendingKey] = useState(requestKey);
  if (pendingKey !== requestKey) {
    setPendingKey(requestKey);
    setLoading(true);
    setLoadError("");
  }

  useEffect(() => {
    let cancelled = false;
    fetchReviewsList({ cursor: cursorsByPage[page] ?? null, limit: PAGE_SIZE, q: debouncedQuery || undefined, kind: reviewKindParam(filter) })
      .then((response) => {
        if (cancelled) return;
        setItems(response.items);
        setTotal(response.total);
        setLoading(false);
        if (response.nextCursor) setCursorsByPage((current) => ({ ...current, [page + 1]: response.nextCursor }));
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(error instanceof Error ? error.message : "Could not load reviews.");
        setLoading(false);
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <ReviewsTablePanel
      pageRows={items}
      isEmpty={!loading && items.length === 0}
      loading={loading}
      loadError={loadError}
      footer={<div className="table-footer"><span>{loading ? "Loading…" : `Showing ${items.length} of ${total} records`}</span><Pagination page={page} pageCount={pageCount} onPageChange={setPage} /></div>}
      onOpen={(row) => router.push(`/students/${row.review.studentId}/reviews/${row.review.id}`)}
    />
  );
}

function ReviewsTablePanel({ pageRows, isEmpty, footer, onOpen, loading, loadError }: {
  pageRows: readonly ReviewRowModel[];
  isEmpty: boolean;
  footer: ReactNode;
  onOpen: (row: ReviewRowModel) => void;
  loading?: boolean;
  loadError?: string;
}) {
  return (
    <Panel className="table-panel">
      {loadError ? <div className="form-error" role="alert">{loadError}</div> : null}
      <div className="responsive-table-wrap"><table className="data-table reviews-table"><caption className="sr-only">Curriculum reviews and report status</caption><thead><tr><th>Student</th><th>Curriculum</th><th>Review type</th><th>Review point</th><th>Status</th><th>Report</th><th /></tr></thead><tbody>{!loading && pageRows.map((row) => (
        <tr className="clickable-row" key={row.review.id} tabIndex={0} role="button" aria-label={`Open ${REVIEW_KIND_LABELS[row.review.kind]} for Student ${row.studentInitial}`} onClick={() => onOpen(row)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onOpen(row); } }}>
          <td data-label="Student"><div className="student-cell"><div className="avatar avatar-tiny">{row.studentInitial}</div><div><strong>Student {row.studentInitial}</strong><span>{row.review.studentId}</span></div></div></td>
          <td data-label="Curriculum">{row.programme}</td>
          <td data-label="Review type">{REVIEW_KIND_LABELS[row.review.kind]}</td>
          <td data-label="Review point">{`Due after lesson ${row.review.dueAfterLessonOrder}${row.score !== null ? ` · scored ${row.score} / 100` : ""}`}</td>
          <td data-label="Status"><StatusPill tone={row.review.status === "completed" ? "teal" : row.review.status === "in_progress" ? "blue" : row.ready ? "amber" : "neutral"}>{row.review.status === "completed" ? "Completed" : row.review.status === "in_progress" ? "In progress" : row.ready ? "Ready" : "Not ready"}</StatusPill></td>
          <td data-label="Report"><StatusPill tone={row.report ? "teal" : "neutral"}>{row.report ? `Available · v${row.report.versionNumber}` : "Not finalized"}</StatusPill></td>
          <td className="row-action"><Button variant="ghost" size="compact" aria-label={`Open ${REVIEW_KIND_LABELS[row.review.kind]} for Student ${row.studentInitial}`} onClick={(event) => { event.stopPropagation(); onOpen(row); }}><Icon glyph="›" /></Button></td>
        </tr>
      ))}</tbody></table></div>
      {isEmpty ? <p className="table-secondary">No reviews match your filters.</p> : footer}
    </Panel>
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
  const enrolment = db.enrolments.find((item) => item.id === review.enrolmentId && item.studentId === studentId) ?? null;
  const progress = enrolment ? getEnrolmentProgress(db, enrolment) : null;
  const reviewReady = progress?.reviewProgress.find((item) => item.review.id === review.id)?.eligible ?? false;
  const report = review.reportVersionId ? db.reportVersions.find((item) => item.id === review.reportVersionId && item.reviewId === review.id) ?? null : null;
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
      <PageHeader eyebrow="Workspace / Reviews" title={`${REVIEW_KIND_LABELS[review.kind]} · Student ${student.initial}`} description={`${curriculumLabelFor(db, review.enrolmentId)} · pinned version ${progress?.curriculumVersion.versionNumber ?? "—"} · due after lesson ${review.dueAfterLessonOrder}`} />
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <Panel title="Reference / progress context" eyebrow="Read-only source records">
        <div className="record-grid">
          <div><span>Enrolment</span><strong>{enrolment ? enrolmentStatusLabel(enrolment.status) : "—"}</strong></div>
          <div><span>Lesson progress</span><strong>{progress ? `${progress.lessonsProgress.completed} / ${progress.lessonsProgress.total}` : "—"}</strong></div>
          <div><span>Review status</span><strong>{reviewStatusLabel(review.status)}</strong></div>
          <div><span>Report</span><strong>{report ? `Available · v${report.versionNumber}` : "Not finalized"}</strong></div>
          <div><span>Screening baseline</span><strong>{screening?.overallScore != null ? `${screening.overallScore} / 100` : "—"}</strong></div>
          <div><span>Take-home notes</span><strong>{progress ? progress.takeHomeNotesSummary.count : "—"}</strong></div>
        </div>
      </Panel>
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
            <Button variant="primary" disabled={!reviewReady} onClick={() => {
              setError(null);
              try {
                service.startReview(review.id, review.revision ?? 1);
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : "Could not start the review");
              }
            }}>Conduct this review <Icon glyph="→" /></Button>
            {!reviewReady ? <span className="field-helper">Not ready yet — due after lesson {review.dueAfterLessonOrder}.</span> : null}
          </div>
        ) : null}
        {draftSession && assessmentVersion && rubricVersion ? (
          <DraftReviewScoring
            reviewKind={review.kind}
            rawScoresInitial={assessmentVersion.criteria.map((_, index) => {
              const score = draftSession.draftScores?.[index];
              return score === null || score === undefined ? "" : String(score);
            })}
            observationsInitial={review.observations ?? draftSession.observations}
            outcomeInitial={review.outcome ?? null}
            recommendationInitial={review.recommendation ?? null}
            criteria={assessmentVersion.criteria.map((criterion) => ({ id: criterion.id, label: criterion.label, weight: criterion.weight }))}
            maxCriterionScore={assessmentVersion.maxCriterionScore}
            onSave={(scores, observations, outcome, recommendation) => {
              setError(null);
              try {
                const result = service.updateReview(review.id, { scores, observations, outcome, recommendation, expectedRevision: review.revision ?? 1 });
                if (result instanceof Promise) void result.then((acknowledged) => { if (!acknowledged) setError("The review draft could not be saved. Please try again."); }).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Could not save the review draft"));
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : "Could not save the review draft");
              }
            }}
            onComplete={(scores, observations, outcome, recommendation) => {
              setError(null);
              try {
                const result = service.completeReview(review.id, scores, observations, { outcome, recommendation, expectedRevision: review.revision ?? 1 });
                if (result instanceof Promise) void result.then((acknowledged) => { if (!acknowledged) setError("The review completion could not be saved. Please try again."); }).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Could not complete the review"));
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : "Could not complete the review");
              }
            }}
          />
        ) : null}
        {review.status === "completed" ? <CompletedReviewNote review={review} sessionId={review.sessionId} reportVersionId={review.reportVersionId ?? null} /> : null}
        {review.status === "completed" && review.kind === "mid_review" ? <ContinueLessonDeliveryAction studentId={studentId} enrolment={enrolment} /> : null}
        {review.status === "completed" ? <NextCurriculumAction studentId={studentId} review={review} enrolment={enrolment} report={report} /> : null}
      </Panel>
    </div>
  );
}

function CompletedReviewNote({ review, sessionId, reportVersionId }: { review: Review; sessionId: string | null; reportVersionId: string | null }) {
  const db = useEduTrackDatabase();
  const session = sessionId ? db.assessmentSessions.find((item) => item.id === sessionId) : null;
  const report = reportVersionId ? db.reportVersions.find((item) => item.id === reportVersionId) ?? null : session ? db.reportVersions.find((item) => item.sessionId === session.id && item.enrolmentId === session.enrolmentId && item.status === "current") ?? null : null;
  if (!session) return null;
  return (
    <div className="panel-footer-action">
      <StatusPill tone="teal">{`${session.overallScore ?? "—"} / 100 · ${session.tierResult ? TIER_PROFILES[session.tierResult].label : "—"}`}</StatusPill>
      {report ? <Link href={`/reports/${report.id}`} className="button button-primary button-compact">View report <Icon glyph="→" /></Link> : null}
      {report && review.kind === "final_review" ? <Link href={`/reports/${report.id}#share-record`} className="button button-secondary button-compact">Share report <Icon glyph="↗" /></Link> : null}
    </div>
  );
}

function ContinueLessonDeliveryAction({ studentId, enrolment }: { studentId: string; enrolment: Enrolment | null }) {
  const db = useEduTrackDatabase();
  if (!enrolment || enrolment.status !== "in_progress") return null;
  const currentLesson = db.lessonSessions.find((item) => item.enrolmentId === enrolment.id && item.status === "current");
  if (!currentLesson) return null;
  return (
    <div className="panel-footer-action">
      <Link href={`/students/${studentId}/enrolments/${enrolment.id}/lessons/${currentLesson.id}`} className="button button-primary button-compact">Continue lesson delivery <Icon glyph="→" /></Link>
    </div>
  );
}

function NextCurriculumAction({ studentId, review, enrolment, report }: { studentId: string; review: Review; enrolment: Enrolment | null; report: ReportVersion | null }) {
  const db = useEduTrackDatabase();
  const service = useEduTrackService();
  const router = useRouter();
  const canManageEnrolments = useTuition360Permission("enrolments.manage");
  const [selectedVersionId, setSelectedVersionId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  if (!enrolment || enrolment.status !== "completed" || !report || report.type !== "curriculum_completion" || report.status !== "current") return null;
  const existing = db.enrolments.find((item) => item.previousEnrolmentId === enrolment.id || item.sourceReviewId === review.id) ?? null;
  if (existing) {
    return (
      <div className="panel-footer-action next-curriculum-action">
        <span className="helper-text">Next curriculum already started</span>
        <Link href={`/students/${studentId}/enrolments/${existing.id}`} className="button button-secondary button-compact">Open next enrolment <Icon glyph="→" /></Link>
      </div>
    );
  }
  if (!canManageEnrolments) return null;
  const availableVersions = db.curriculumVersions.filter((version) => version.status === "published");
  const selectedVersion = availableVersions.find((version) => version.id === selectedVersionId) ?? null;
  const create = async () => {
    if (!selectedVersion || creating) return;
    setCreating(true);
    setError(null);
    try {
      const next = await service.createNextEnrolment(enrolment.id, review.id, { curriculumId: selectedVersion.definitionId, curriculumVersionId: selectedVersion.id });
      router.push(`/students/${studentId}/enrolments/${next.id}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Next curriculum could not be started");
    } finally {
      setCreating(false);
    }
  };
  return (
    <div className="panel-footer-action next-curriculum-action">
      <label className="field"><span>Next curriculum version</span><select value={selectedVersionId} onChange={(event) => setSelectedVersionId(event.target.value)} disabled={creating}><option value="">Select a published curriculum version</option>{availableVersions.map((version) => <option key={version.id} value={version.id}>{db.curriculumDefinitions.find((definition) => definition.id === version.definitionId)?.name ?? version.definitionId} · v{version.versionNumber}</option>)}</select></label>
      <Button variant="primary" onClick={create} disabled={!selectedVersion || creating}>Start next curriculum <Icon glyph="→" /></Button>
      {error ? <span className="form-error" role="alert">{error}</span> : null}
    </div>
  );
}

function DraftReviewScoring({
  reviewKind,
  rawScoresInitial,
  observationsInitial,
  outcomeInitial,
  recommendationInitial,
  criteria,
  maxCriterionScore,
  onSave,
  onComplete,
}: {
  reviewKind: "mid_review" | "final_review";
  rawScoresInitial: string[];
  observationsInitial: string;
  outcomeInitial: "progressing" | "needs_support" | "completed" | null;
  recommendationInitial: string | null;
  criteria: Array<{ id: string; label: string; weight: number }>;
  maxCriterionScore: number;
  onSave: (scores: string[], observations: string, outcome: "progressing" | "needs_support" | "completed" | null, recommendation: string | null) => void;
  onComplete: (scores: string[], observations: string, outcome: "progressing" | "needs_support" | "completed", recommendation: string | null) => void;
}) {
  const [rawScores, setRawScores] = useState(rawScoresInitial);
  const [observations, setObservations] = useState(observationsInitial);
  const [outcome, setOutcome] = useState(outcomeInitial);
  const [recommendation, setRecommendation] = useState(recommendationInitial ?? "");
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
      <label className="field field-wide"><span>Review observations</span><textarea value={observations} onChange={(event) => setObservations(event.target.value)} rows={4} maxLength={6000} /></label>
      <div className="form-grid">
        <label className="field"><span>Review outcome</span><select value={outcome ?? ""} onChange={(event) => setOutcome(event.target.value === "" ? null : event.target.value as "progressing" | "needs_support" | "completed")}><option value="">Select outcome</option><option value="progressing">Progressing</option><option value="needs_support">Needs support</option>{reviewKind === "final_review" || outcome === "completed" ? <option value="completed">Curriculum completed</option> : null}</select></label>
        <label className="field"><span>Recommended next step</span><input value={recommendation} maxLength={1200} onChange={(event) => setRecommendation(event.target.value)} placeholder="Optional teacher recommendation" /></label>
      </div>
    <div className="panel-footer-action next-curriculum-action">
        <Button variant="secondary" onClick={() => onSave(rawScores, observations, outcome, recommendation.trim() || null)}>Save draft</Button>
        <Button variant="primary" disabled={!allValid || outcome === null} onClick={() => allValid && outcome !== null && onComplete(rawScores, observations, outcome, recommendation.trim() || null)}>Complete review <Icon glyph="✓" /></Button>
        {!allValid ? <span className="helper-text">{`Every category needs a whole number between 0 and ${maxCriterionScore}.`}</span> : null}
        {outcome === null ? <span className="helper-text">Choose an outcome before completing the review.</span> : null}
      </div>
    </>
  );
}
