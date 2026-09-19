"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { Guardian, ReportVersion } from "../lib/domain/types";
import { buildReportRows, guardiansForStudent, type ReportRowModel } from "../data/selectors";
import { fetchReportsList } from "../data/reports-list";
import { useEduTrackDatabase, useEduTrackService, useTuition360Mode, useTuition360Permission } from "../hooks/edu-track";
import { effectiveParentShareStatus, isActiveParentShare } from "../lib/domain/parent-share";
import { reportVersionStatusLabel, reportVersionStatusTone, reviewOutcomeLabel, shareStatusLabel, shareStatusTone } from "../lib/domain/status-labels";
import { usePagination } from "../hooks/use-pagination";
import { ContextualNavigation, PageHeader } from "./AppShell";
import { NotFoundView } from "./not-found-view";
import { Button, Icon, Pagination, Panel, ScoreBar, StatusPill } from "./ui";

const REPORT_DISPLAY_TYPES = ["Screening Evaluation", "Mid-Curriculum Progress", "Curriculum Completion"];
const PAGE_SIZE = 25;

export function ReportsIndexView() {
  const mode = useTuition360Mode();
  const [query, setQuery] = useState("");
  const [reportType, setReportType] = useState("All report types");

  return (
    <div className="page-stack">
      <PageHeader eyebrow="Workspace / Reports" title="Reports" description="Published reports are immutable snapshots of a student's record at that moment." />
      <div className="filter-bar filter-bar-panel"><label className="search-field"><Icon glyph="⌕" /><span className="sr-only">Search reports</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search student or report" /></label><label className="select-field"><span className="sr-only">Report type</span><select value={reportType} onChange={(event) => setReportType(event.target.value)}><option>All report types</option>{REPORT_DISPLAY_TYPES.map((label) => <option key={label}>{label}</option>)}</select><Icon glyph="⌄" /></label></div>
      {mode === "production"
        ? <ProductionReportsTable query={query} reportType={reportType} />
        : <DemoReportsTable query={query} reportType={reportType} />}
    </div>
  );
}

function DemoReportsTable({ query, reportType }: { query: string; reportType: string }) {
  const db = useEduTrackDatabase();
  const router = useRouter();
  const normalized = query.trim().toLowerCase();
  const rows = useMemo(
    () => buildReportRows(db, [...db.reportVersions].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))),
    [db],
  );
  const visibleRows = rows.filter(({ report, studentInitial }) => {
    const matchesQuery =
      !normalized ||
      studentInitial.toLowerCase().includes(normalized) ||
      report.studentId.toLowerCase().includes(normalized) ||
      report.displayType.toLowerCase().includes(normalized);
    const matchesFilter = reportType === "All report types" || report.displayType === reportType;
    return matchesQuery && matchesFilter;
  });
  const { page, pageCount, pageRows, goToPage } = usePagination(visibleRows, `${query}|${reportType}`);
  return (
    <ReportsTablePanel
      pageRows={pageRows}
      isEmpty={visibleRows.length === 0}
      footer={<div className="table-footer"><span>Showing {pageRows.length} of {visibleRows.length} records</span><Pagination page={page} pageCount={pageCount} onPageChange={goToPage} /></div>}
      onOpen={(row) => router.push(`/reports/${row.report.id}`)}
    />
  );
}

/** Production mode: server-searched, server-paginated (GET /api/reports/list) — see worker/reports-list-api.ts. */
function ProductionReportsTable({ query, reportType }: { query: string; reportType: string }) {
  const router = useRouter();
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [page, setPage] = useState(1);
  const [cursorsByPage, setCursorsByPage] = useState<Record<number, string | null>>({ 1: null });
  const [items, setItems] = useState<readonly ReportRowModel[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);

  const filterKey = `${debouncedQuery}|${reportType}`;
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
    fetchReportsList({ cursor: cursorsByPage[page] ?? null, limit: PAGE_SIZE, q: debouncedQuery || undefined, displayType: reportType === "All report types" ? undefined : reportType })
      .then((response) => {
        if (cancelled) return;
        setItems(response.items);
        setTotal(response.total);
        setLoading(false);
        if (response.nextCursor) setCursorsByPage((current) => ({ ...current, [page + 1]: response.nextCursor }));
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(error instanceof Error ? error.message : "Could not load reports.");
        setLoading(false);
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <ReportsTablePanel
      pageRows={items}
      isEmpty={!loading && items.length === 0}
      loading={loading}
      loadError={loadError}
      footer={<div className="table-footer"><span>{loading ? "Loading…" : `Showing ${items.length} of ${total} records`}</span><Pagination page={page} pageCount={pageCount} onPageChange={setPage} /></div>}
      onOpen={(row) => router.push(`/reports/${row.report.id}`)}
    />
  );
}

function ReportsTablePanel({ pageRows, isEmpty, footer, onOpen, loading, loadError }: {
  pageRows: readonly ReportRowModel[];
  isEmpty: boolean;
  footer: ReactNode;
  onOpen: (row: ReportRowModel) => void;
  loading?: boolean;
  loadError?: string;
}) {
  return (
    <Panel className="table-panel">
      {loadError ? <div className="form-error" role="alert">{loadError}</div> : null}
      <div className="responsive-table-wrap"><table className="data-table"><caption className="sr-only">Reports and parent decisions</caption><thead><tr><th>Student</th><th>Report type</th><th>Date</th><th>Status</th><th>Parent decision</th><th /></tr></thead><tbody>{!loading && pageRows.map(({ report, studentInitial, decisionLabel }) => (
        <tr className={`clickable-row`} key={report.id} tabIndex={0} role="button" aria-label={`Open ${report.displayType} for Student ${studentInitial}`} onClick={() => onOpen({ report, studentInitial, decisionLabel })} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onOpen({ report, studentInitial, decisionLabel }); } }}>
          <td data-label="Student"><div className="student-cell"><div className="avatar avatar-tiny">{studentInitial}</div><div><strong>Student {studentInitial}</strong><span>{`${report.id} · v${report.versionNumber}`}</span></div></div></td>
          <td data-label="Report type">{report.displayType}</td>
          <td data-label="Date">{report.publishedAt.slice(0, 10)}</td>
          <td data-label="Status"><StatusPill tone={reportVersionStatusTone(report.status)}>{reportVersionStatusLabel(report.status)}</StatusPill></td>
          <td data-label="Parent decision">{decisionLabel}</td>
          <td className="row-action"><Button variant="ghost" size="compact" aria-label={`Open ${report.displayType} for Student ${studentInitial}`} onClick={(event) => { event.stopPropagation(); onOpen({ report, studentInitial, decisionLabel }); }}><Icon glyph="›" /></Button></td>
        </tr>
      ))}</tbody></table></div>
      {isEmpty ? <p className="table-secondary">No reports match your filters.</p> : footer}
    </Panel>
  );
}

export function ReportVersionDetailView({ reportVersionId }: { reportVersionId: string }) {
  const db = useEduTrackDatabase();
  const report = db.reportVersions.find((item) => item.id === reportVersionId);
  if (!report) {
    return <NotFoundView title="Report not found" description={`No report version exists with id ${reportVersionId}.`} backHref="/reports" backLabel="Back to reports" />;
  }
  const student = db.students.find((item) => item.id === report.studentId);
  if (!student) {
    return <NotFoundView title="Student not found" description="This report references a missing student record." backHref="/reports" backLabel="Back to reports" />;
  }
  const recommendation = report.recommendationCurriculumDefinitionId
    ? db.curriculumDefinitions.find((definition) => definition.id === report.recommendationCurriculumDefinitionId)
    : null;
  const share = report.status === "current" ? db.reportShares.find(
    (item) => item.reportVersionId === report.id && isActiveParentShare(item),
  ) : undefined;

  // Provenance: what exactly this report is a snapshot of, in human-friendly terms — never
  // raw curriculumVersionId/reviewId/enrolmentId strings in the main presentation (3.2/3.3).
  const curriculumVersion = report.curriculumVersionId
    ? db.curriculumVersions.find((version) => version.id === report.curriculumVersionId) ?? null
    : null;
  const curriculumDefinition = curriculumVersion
    ? db.curriculumDefinitions.find((definition) => definition.id === curriculumVersion.definitionId) ?? null
    : null;
  const sourceReview = report.reviewId ? db.reviews.find((review) => review.id === report.reviewId) ?? null : null;
  const enrolment = report.enrolmentId ? db.enrolments.find((item) => item.id === report.enrolmentId) ?? null : null;

  // Historical version navigation (3.4): every version sharing this report's reviewId, oldest
  // first — a report with no reviewId (a screening-evaluation report) has no version chain.
  const versionHistory = report.reviewId
    ? [...db.reportVersions]
      .filter((item) => item.reviewId === report.reviewId)
      .sort((left, right) => left.versionNumber - right.versionNumber)
    : [report];

  return (
    <div className="page-stack">
      <ContextualNavigation
        items={[
          { label: "Students", href: "/students" },
          { label: `Student ${student.initial}`, href: `/students/${student.id}` },
          { label: report.displayType },
        ]}
        backHref={`/students/${student.id}`}
        backLabel="Back to student"
      />
      <PageHeader
        eyebrow="Workspace / Reports"
        title={`${report.displayType} · Student ${student.initial}`}
        description={`${report.id} · v${report.versionNumber}`}
        action={
          share?.token ? (
            <Link href={`/parent/report/${share.token}`} className="button button-secondary"><Icon glyph="↗" /> Parent preview</Link>
          ) : undefined
        }
      />
      <div className="report-detail-layout">
        <Panel title={`${report.displayType}`} eyebrow="Frozen snapshot">
          <div className="report-detail-header">
            <div className="report-detail-score">
              <span>Overall score</span>
              <strong>{report.overallScore ?? "—"}<small>/ 100</small></strong>
              <StatusPill tone={report.tierLabel ? "teal" : "neutral"}>{report.tierLabel ?? "Not recorded"}</StatusPill>
            </div>
            <div className="report-detail-copy">
              <h3>{recommendation?.name ?? "No recommendation recorded"}</h3>
              <p>{`Published ${report.publishedAt.slice(0, 10)} · values are frozen and never re-derived from live records`}</p>
              <span>{`Guardian access: ${share ? shareStatusLabel(share.status) : report.status === "current" ? "Not shared" : "Unavailable for superseded version"}`}</span>
            </div>
          </div>
          <div className="report-breakdown">
            {report.criterionBreakdown.map((item) => (
              <ScoreBar key={item.label} label={item.label} value={item.score} />
            ))}
          </div>
          <div className="record-grid"><div><span>Lessons</span><strong>{report.lessonsCompleted !== undefined ? `${report.lessonsCompleted} / ${report.lessonsTotal ?? "—"}` : "—"}</strong></div><div><span>Take-home notes</span><strong>{report.takeHomeNotesCount ?? "—"}</strong></div><div><span>Review outcome</span><strong>{reviewOutcomeLabel(report.reviewOutcome)}</strong></div><div><span>Recommendation</span><strong>{report.recommendation ?? recommendation?.name ?? "—"}</strong></div></div>
          <div className="report-comment"><span className="overline">Teacher summary</span><p>{report.teacherSummary || "—"}</p></div>
        </Panel>
        <div id="share-record">
          <ShareRecordPanel report={report} />
        </div>
      </div>
      <Panel title="What this report is a snapshot of" eyebrow="Provenance">
        <div className="record-grid">
          <div>
            <span>Curriculum</span>
            <strong>{curriculumDefinition ? `${curriculumDefinition.name} · v${curriculumVersion?.versionNumber}` : "Screening baseline"}</strong>
          </div>
          <div>
            <span>Enrolment</span>
            {enrolment ? <Link href={`/students/${student.id}/enrolments/${enrolment.id}`} className="table-link">Open enrolment <Icon glyph="→" /></Link> : <strong>—</strong>}
          </div>
          <div>
            <span>Source review</span>
            {sourceReview ? (
              <Link href={`/students/${student.id}/reviews/${sourceReview.id}`} className="table-link">
                {sourceReview.kind === "final_review" ? "Final review" : "Mid review"}{sourceReview.completedAt ? ` · completed ${sourceReview.completedAt.slice(0, 10)}` : ""} <Icon glyph="→" />
              </Link>
            ) : <strong>Not review-linked</strong>}
          </div>
          <div>
            <span>Report version</span>
            <strong>{`v${report.versionNumber} · ${report.status === "current" ? "current" : "superseded"}`}</strong>
          </div>
        </div>
        {versionHistory.length > 1 ? (
          <div className="version-history">
            <span className="overline">Version history</span>
            <div className="version-history-list">
              {versionHistory.map((version) => (
                <Link
                  key={version.id}
                  href={`/reports/${version.id}`}
                  className={`version-history-item ${version.id === report.id ? "is-current" : ""}`}
                  aria-current={version.id === report.id ? "page" : undefined}
                >
                  <span>{`v${version.versionNumber}`}</span>
                  <StatusPill tone={reportVersionStatusTone(version.status)}>{reportVersionStatusLabel(version.status)}</StatusPill>
                  <small>{version.publishedAt.slice(0, 10)}</small>
                </Link>
              ))}
            </div>
          </div>
        ) : null}
      </Panel>
    </div>
  );
}

function shareLink(token: string): string {
  return `${typeof window !== "undefined" ? window.location.origin : ""}/parent/report/${token}`;
}

function guardianLabel(guardians: readonly Guardian[], guardianId: string): string {
  const guardian = guardians.find((item) => item.id === guardianId);
  return guardian ? `${guardian.name} · ${guardian.relationship}` : guardianId;
}

function ShareRecordPanel({ report }: { report: ReportVersion }) {
  const db = useEduTrackDatabase();
  const service = useEduTrackService();
  const canManageShares = useTuition360Permission("parent_reports.manage");
  const [selectedGuardianId, setSelectedGuardianId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revealedUrl, setRevealedUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const guardians = guardiansForStudent(db, report.studentId);
  const shares = [...db.reportShares]
    .filter((item) => item.reportVersionId === report.id)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  const shareable = report.status === "current";
  const activeShare = shareable ? shares.find((item) => isActiveParentShare(item)) ?? null : null;

  const createShare = async () => {
    if (!selectedGuardianId || busy) return;
    setBusy(true);
    setError(null);
    setRevealedUrl(null);
    setCopied(false);
    try {
      const result = service.createReportShare(report.id, selectedGuardianId);
      const share = result instanceof Promise ? await result : result;
      if (!share) {
        setError("The share could not be created. Please try again.");
        return;
      }
      setRevealedUrl(shareLink(share.token));
      setSelectedGuardianId("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create the share");
    } finally {
      setBusy(false);
    }
  };

  const resendShare = async (shareId: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setRevealedUrl(null);
    setCopied(false);
    try {
      const result = service.revokeAndReplaceReportShare(shareId);
      const share = result instanceof Promise ? await result : result;
      if (!share) {
        setError("The link could not be resent. Please try again.");
        return;
      }
      setRevealedUrl(shareLink(share.token));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not resend the share");
    } finally {
      setBusy(false);
    }
  };

  const revokeShare = async (shareId: string) => {
    if (busy) return;
    if (!window.confirm("Revoke this share link? The guardian will no longer be able to open it.")) return;
    setBusy(true);
    setError(null);
    try {
      const result = service.revokeReportShare(shareId);
      const share = result instanceof Promise ? await result : result;
      if (!share) {
        setError("The link could not be revoked. Please try again.");
        return;
      }
      setRevealedUrl(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not revoke the share");
    } finally {
      setBusy(false);
    }
  };

  const copyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      // Clipboard access can be unavailable (permissions, insecure context); the
      // link remains selectable in the read-only field either way.
    }
  };

  return (
    <Panel title="Share record" eyebrow="Parent access">
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {revealedUrl ? (
        <div className="share-link-reveal">
          <span>Share link — copy it now, it will not be shown again</span>
          <div className="share-link-row">
            <input readOnly value={revealedUrl} onFocus={(event) => event.currentTarget.select()} aria-label="Guardian share link" />
            <Button variant="secondary" size="compact" onClick={() => copyLink(revealedUrl)}>{copied ? "Copied" : "Copy link"}</Button>
          </div>
        </div>
      ) : null}
      {activeShare ? (
        <div className="share-record">
          <div className="share-record-row"><span>Guardian</span><strong>{guardianLabel(guardians, activeShare.guardianId)}</strong></div>
          <div className="share-record-row"><span>Sent</span><strong>{activeShare.createdAt.slice(0, 10)}</strong></div>
          <div className="share-record-row"><span>Expires</span><strong>{activeShare.expiresAt ? activeShare.expiresAt.slice(0, 10) : "—"}</strong></div>
          <div className="share-record-row"><span>First viewed</span><strong>{activeShare.firstViewedAt ? activeShare.firstViewedAt.slice(0, 10) : "Not yet viewed"}</strong></div>
          <div className="share-record-row"><span>Last viewed</span><strong>{activeShare.lastViewedAt ? activeShare.lastViewedAt.slice(0, 10) : "—"}</strong></div>
          <div className="share-record-row"><span>Share status</span><StatusPill tone={shareStatusTone(activeShare.status)}>{shareStatusLabel(activeShare.status)}</StatusPill></div>
        </div>
      ) : (
        <p className="table-secondary">{!shareable ? "Superseded report versions cannot be shared." : "No active share for this report."}</p>
      )}
      {shareable && canManageShares ? (
        <div className="panel-footer-action next-curriculum-action">
          {activeShare ? (
            <>
              <Button variant="secondary" onClick={() => resendShare(activeShare.id)} disabled={busy}>Resend link <Icon glyph="↻" /></Button>
              <Button variant="ghost" onClick={() => revokeShare(activeShare.id)} disabled={busy}>Revoke</Button>
            </>
          ) : guardians.length === 0 ? (
            <span className="helper-text">Add a guardian to this student before sharing.</span>
          ) : (
            <>
              <label className="field">
                <span>Guardian</span>
                <select value={selectedGuardianId} onChange={(event) => setSelectedGuardianId(event.target.value)} disabled={busy}>
                  <option value="">Select a guardian</option>
                  {guardians.map((guardian) => <option key={guardian.id} value={guardian.id}>{guardian.name} · {guardian.relationship}</option>)}
                </select>
              </label>
              <Button variant="primary" onClick={createShare} disabled={!selectedGuardianId || busy}>Create share <Icon glyph="→" /></Button>
            </>
          )}
        </div>
      ) : null}
      {activeShare?.token ? (
        <div className="panel-footer-action">
          <Link href={`/parent/report/${activeShare.token}`} className="button button-secondary">Simulate parent access</Link>
        </div>
      ) : null}
      {shares.length > 0 ? (
        <div className="share-record">
          <span className="overline">Share history</span>
          {shares.map((share) => {
            const effectiveStatus = effectiveParentShareStatus(share);
            return (
              <div className="share-record-row" key={share.id}>
                <span>{guardianLabel(guardians, share.guardianId)}</span>
                <StatusPill tone={shareStatusTone(effectiveStatus)}>{shareStatusLabel(effectiveStatus)}</StatusPill>
                <small>{`${share.createdAt.slice(0, 10)}${share.expiresAt ? ` · expires ${share.expiresAt.slice(0, 10)}` : ""}`}</small>
                {share.token ? <Link href={`/parent/report/${share.token}`} className="button button-ghost button-compact">Open preview</Link> : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </Panel>
  );
}
