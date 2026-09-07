"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useEduTrackDatabase } from "../hooks/edu-track";
import { isActiveParentShare } from "../lib/domain/parent-share";
import { ContextualNavigation, PageHeader } from "./AppShell";
import { NotFoundView } from "./not-found-view";
import { Button, Icon, Panel, ScoreBar, StatusPill } from "./ui";

export function ReportsIndexView() {
  const db = useEduTrackDatabase();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [reportType, setReportType] = useState("All report types");
  const normalized = query.trim().toLowerCase();

  const rows = useMemo(
    () =>
      [...db.reportVersions]
        .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
        .map((report) => {
          const student = db.students.find((item) => item.id === report.studentId);
          const decision = db.parentDecisions.find((item) => item.reportVersionId === report.id);
          return {
            report,
            studentInitial: student?.initial ?? "—",
            decisionLabel: decision
              ? decision.decision === "accepted"
                ? "Accepted"
                : "Discussion requested"
              : "Awaiting response",
          };
        }),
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

  return (
    <div className="page-stack">
      <PageHeader eyebrow="Workspace / Reports" title="Reports" description="Published reports are immutable snapshots of a student's record at that moment." />
      <div className="filter-bar filter-bar-panel"><label className="search-field"><Icon glyph="⌕" /><span className="sr-only">Search reports</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search student or report" /></label><label className="select-field"><span className="sr-only">Report type</span><select value={reportType} onChange={(event) => setReportType(event.target.value)}><option>All report types</option><option>Screening Evaluation</option><option>Mid-Curriculum Progress</option><option>Curriculum Completion</option></select><Icon glyph="⌄" /></label></div>
      <Panel className="table-panel"><div className="responsive-table-wrap"><table className="data-table"><caption className="sr-only">Reports and parent decisions</caption><thead><tr><th>Student</th><th>Report type</th><th>Date</th><th>Status</th><th>Parent decision</th><th /></tr></thead><tbody>{visibleRows.map(({ report, studentInitial, decisionLabel }) => (
        <tr className={`clickable-row`} key={report.id} tabIndex={0} onClick={() => router.push(`/reports/${report.id}`)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); router.push(`/reports/${report.id}`); } }}>
          <td data-label="Student"><div className="student-cell"><div className="avatar avatar-tiny">{studentInitial}</div><div><strong>Student {studentInitial}</strong><span>{`${report.id} · v${report.versionNumber}`}</span></div></div></td>
          <td data-label="Report type">{report.displayType}</td>
          <td data-label="Date">{report.publishedAt.slice(0, 10)}</td>
          <td data-label="Status"><StatusPill tone={report.status === "current" ? "teal" : "neutral"}>{report.status === "current" ? "Current" : "Superseded"}</StatusPill></td>
          <td data-label="Parent decision">{decisionLabel}</td>
          <td className="row-action"><Button variant="ghost" size="compact" aria-label={`Open ${report.displayType} for Student ${studentInitial}`} onClick={(event) => { event.stopPropagation(); router.push(`/reports/${report.id}`); }}><Icon glyph="›" /></Button></td>
        </tr>
      ))}</tbody></table></div></Panel>
      {visibleRows.length === 0 ? <p className="table-secondary">No reports match your filters.</p> : null}
    </div>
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
  const guardian = share ? db.guardians.find((item) => item.id === share.guardianId) : null;

  return (
    <div className="page-stack">
      <ContextualNavigation
        items={[{ label: "Reports", href: "/reports" }, { label: report.displayType }]}
        backHref="/reports"
        backLabel="Back to reports"
      />
      <PageHeader
        eyebrow="Workspace / Reports"
        title={`${report.displayType} · Student ${student.initial}`}
        description={`${report.id} · v${report.versionNumber}`}
        action={
          share ? (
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
              <span>{`Curriculum: ${report.curriculumVersionId ?? "Screening baseline"} · Review: ${report.reviewId ?? "Not review-linked"}`}</span>
              <span>{`Guardian access: ${share ? share.status : report.status === "current" ? "Not shared" : "Unavailable for superseded version"}`}</span>
            </div>
          </div>
          <div className="report-breakdown">
            {report.criterionBreakdown.map((item) => (
              <ScoreBar key={item.label} label={item.label} value={item.score} />
            ))}
          </div>
          <div className="record-grid"><div><span>Lessons</span><strong>{report.lessonsCompleted !== undefined ? `${report.lessonsCompleted} / ${report.lessonsTotal ?? "—"}` : "—"}</strong></div><div><span>Take-home</span><strong>{report.takeHomeCompleted !== undefined ? `${report.takeHomeCompleted} / ${report.takeHomeAssigned ?? "—"}` : "—"}</strong></div><div><span>Review outcome</span><strong>{report.reviewOutcome ?? "—"}</strong></div><div><span>Recommendation</span><strong>{report.recommendation ?? recommendation?.name ?? "—"}</strong></div></div>
          <div className="report-comment"><span className="overline">Teacher summary</span><p>{report.teacherSummary || "—"}</p></div>
        </Panel>
        <div id="share-record">
          <Panel title="Share record" eyebrow="Parent access">
            <div className="share-record">
              <div className="share-record-row"><span>Guardian</span><strong>{guardian?.email ?? "—"}</strong></div>
              <div className="share-record-row"><span>Sent</span><strong>{share ? share.createdAt.slice(0, 10) : "—"}</strong></div>
              <div className="share-record-row"><span>First viewed</span><strong>{share?.firstViewedAt ? share.firstViewedAt.slice(0, 10) : "Not yet viewed"}</strong></div>
              <div className="share-record-row"><span>Last viewed</span><strong>{share?.lastViewedAt ? share.lastViewedAt.slice(0, 10) : "—"}</strong></div>
              <div className="share-record-row"><span>Share status</span><StatusPill tone={share ? (share.status === "viewed" ? "teal" : "amber") : "neutral"}>{share ? share.status : "not shared"}</StatusPill></div>
            </div>
            {share ? (
              <div className="panel-footer-action">
                <Link href={`/parent/report/${share.token}`} className="button button-secondary">Simulate parent access</Link>
              </div>
            ) : null}
          </Panel>
        </div>
      </div>
    </div>
  );
}
