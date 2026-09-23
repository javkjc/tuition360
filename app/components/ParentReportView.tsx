"use client";

import { useEffect, useState } from "react";
import { parseParentDecisionResponse, parseParentReportResponse, type ParentReportResponse } from "../data/parent-report-api";
import { useEduTrackDatabase, useEduTrackService, useTuition360Mode } from "../hooks/edu-track";
import { getCentreDisplayName } from "../lib/config/centre";
import { isActiveParentShare } from "../lib/domain/parent-share";
import { reviewOutcomeLabel } from "../lib/domain/status-labels";
import { Button, Icon, Panel, ScoreBar, StatusPill } from "./ui";

export function ParentReportView({ token }: { token: string }) {
  const db = useEduTrackDatabase();
  const service = useEduTrackService();
  const mode = useTuition360Mode();
  const [error, setError] = useState<string | null>(null);
  const [viewedAt, setViewedAt] = useState<string | null>(null);
  const [parentReport, setParentReport] = useState<ParentReportResponse | null>(null);
  const [parentReportLoading, setParentReportLoading] = useState(mode === "production");

  const share = mode === "demo" ? db.reportShares.find((item) => item.token === token && isActiveParentShare(item)) : null;
  const demoReport = share ? db.reportVersions.find((item) => item.id === share.reportVersionId) : undefined;
  const report = mode === "production" ? parentReport?.report : demoReport?.status === "current" ? demoReport : null;
  const student = mode === "production"
    ? parentReport?.student
    : report ? db.students.find((item) => item.id === report.studentId) : undefined;
  const guardian = mode === "production"
    ? parentReport?.guardian ?? null
    : share ? db.guardians.find((item) => item.id === share.guardianId) : null;
  const decision = mode === "production"
    ? parentReport?.decision
    : report && share ? db.parentDecisions.find((item) => item.reportVersionId === report.id && item.guardianId === share.guardianId) : undefined;
  const recommendation = mode === "production"
    ? parentReport?.recommendation ?? null
    : report?.recommendationCurriculumDefinitionId
      ? db.curriculumDefinitions.find((definition) => definition.id === report.recommendationCurriculumDefinitionId)
      : null;
  const author = mode === "demo" && report && "authorTeacherId" in report
    ? db.staffUsers.find((item) => item.id === report.authorTeacherId)
    : null;

  useEffect(() => {
    if (mode !== "production") return;
    const controller = new AbortController();
    void fetch(`/api/parent/report/${encodeURIComponent(token)}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return null;
        const value: unknown = await response.json();
        return parseParentReportResponse(value);
      })
      .then((value) => {
        setParentReport(value);
        setParentReportLoading(false);
        if (value) setViewedAt(new Date().toISOString());
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setParentReportLoading(false);
        setError("This report link is invalid or no longer active.");
      });
    return () => controller.abort();
  }, [mode, token]);

  useEffect(() => {
    if (mode === "production") return;
    let timer: number | undefined;
    try {
      service.markShareViewed(token);
      timer = window.setTimeout(() => setViewedAt(new Date().toISOString()), 0);
    } catch {
      // Unknown or revoked tokens are handled by the access-denied state below.
    }
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [mode, service, token]);

  if (mode === "production" && parentReportLoading) {
    return (
      <div className="parent-shell">
        <header className="parent-header"><div className="parent-brand"><div className="brand-mark">T3</div><div><strong>{getCentreDisplayName()}</strong><span>Portfolio Learning Studio</span></div></div></header>
        <main className="parent-report"><div className="empty-state" role="status"><div className="empty-mark">—</div><h1>Loading report</h1><p>Checking this secure report link.</p></div></main>
      </div>
    );
  }

  if (!report || !student || (mode === "demo" && !share)) {
    return (
      <div className="parent-shell">
        <header className="parent-header"><div className="parent-brand"><div className="brand-mark">T3</div><div><strong>{getCentreDisplayName()}</strong><span>Portfolio Learning Studio</span></div></div>{mode === "demo" ? <span className="portfolio-demo-label">Portfolio Demo — synthetic data</span> : null}</header>
        <main className="parent-report">
          <div className="empty-state" role="status">
            <div className="empty-mark">—</div>
            <h1>Report not available</h1>
            <p>This report link is invalid or no longer active. Please contact the learning centre for a new link.</p>
          </div>
        </main>
      </div>
    );
  }

  const actionableRecommendation = mode === "production"
    ? parentReport?.actionableRecommendation === true
    : report.type === "screening_evaluation"
      && recommendation !== null
      && report.recommendationCurriculumDefinitionId !== null
      && report.recommendationCurriculumVersionId !== null
      && report.recommendationCurriculumVersionId !== undefined
      && report.sessionId !== null
      && db.enrolments.some((enrolment) =>
        enrolment.status === "recommended"
        && enrolment.studentId === report.studentId
        && enrolment.curriculumVersionId === report.recommendationCurriculumVersionId
        && enrolment.sourceScreeningId === report.sessionId,
      );

  const recordDecision = async (choice: "accepted" | "discussion_requested") => {
    setError(null);
    try {
      if (mode === "production") {
        const response = await fetch(`/api/parent/report/${encodeURIComponent(token)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ decision: choice }),
        });
        const value: unknown = await response.json();
        const parsed = parseParentDecisionResponse(value);
        if (!response.ok || !parsed) throw new Error("Could not record the decision");
        setParentReport((current) => current ? { ...current, decision: parsed } : current);
        return;
      }
      if (!share) throw new Error("This report link is invalid or no longer active.");
      service.recordParentDecision(report.id, choice, share.guardianId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not record the decision");
    }
  };

  return (
    <div className="parent-shell">
      <header className="parent-header"><div className="parent-brand"><div className="brand-mark">T3</div><div><strong>{getCentreDisplayName()}</strong><span>Portfolio Learning Studio</span></div></div><div className="parent-header-meta">{mode === "demo" ? <span className="portfolio-demo-label">Portfolio Demo — synthetic data</span> : null}<span>Secure report preview</span>{viewedAt ? <StatusPill tone="teal">Opened</StatusPill> : null}</div></header>
      <main className="parent-report">
        <div className="parent-report-intro"><span className="overline">{`${report.displayType} · ${report.publishedAt.slice(0, 10)}`}</span><h1>Student {student.initial}</h1><p>A clear view of the recorded results and the recommended next step for your child.</p></div>
        <div className="parent-report-grid">
          <Panel className="parent-score-panel"><span className="overline">Overall result</span><div className="parent-score">{report.overallScore ?? "—"}<small>/ 100</small></div><StatusPill tone={report.tierLabel ? "teal" : "neutral"}>{report.tierLabel ?? "Not recorded"}</StatusPill><p>Values shown were published with this report and never change afterwards.</p></Panel>
          <Panel title="Category breakdown"><div className="score-list">{report.criterionBreakdown.map((item) => <ScoreBar key={item.label} label={item.label} value={item.score} />)}</div></Panel>
        </div>
        <Panel title="Teacher summary" className="parent-wide-panel"><p className="parent-copy">{report.teacherSummary || "No summary was recorded for this report."}</p><div className="parent-columns"><div><span className="overline">Strengths</span><ul>{report.strengths.map((strength) => <li key={strength}>{strength}</li>)}</ul></div><div><span className="overline">Development areas</span><ul>{report.developmentAreas.map((area) => <li key={area}>{area}</li>)}</ul></div></div></Panel>
        <Panel title={report.type === "screening_evaluation" ? "Recommended programme" : "Curriculum review outcome"} className="parent-recommendation">
          <div className="recommendation-card"><div className="recommendation-number">01</div><div><span className="overline">{report.type === "screening_evaluation" ? "Next step" : "Teacher recommendation"}</span><h2>{report.recommendation ?? recommendation?.name ?? "Curriculum review completed"}</h2><p>Recorded when this report was published.</p></div><StatusPill tone={report.status === "current" ? "blue" : "neutral"}>{report.status === "current" ? "Current" : "Superseded"}</StatusPill></div>
          {report.lessonsCompleted !== undefined ? <div className="record-grid"><div><span>Lessons</span><strong>{report.lessonsCompleted} / {report.lessonsTotal ?? "—"}</strong></div><div><span>Take-home notes</span><strong>{report.takeHomeNotesCount ?? 0}</strong></div><div><span>Review outcome</span><strong>{reviewOutcomeLabel(report.reviewOutcome)}</strong></div></div> : null}
          <p className="parent-copy">{report.type === "screening_evaluation" ? "You can respond to this recommendation below." : "This report records the teacher's review of the completed curriculum."}</p>
          {error ? <p className="form-error" role="alert">{error}</p> : null}
          {decision ? (
            <div className="decision-confirmation"><div className="confirmation-mark">✓</div><div><strong>{decision.decision === "accepted" ? "Recommendation accepted" : "Discussion requested"}</strong><span>{decision.decision === "accepted" ? "The teacher can now proceed with curriculum enrolment." : "The centre will contact you to discuss the recommendation."} This response has been recorded and can&apos;t be changed here — please contact the centre if anything needs to change.</span></div></div>
          ) : actionableRecommendation ? (
            <div className="parent-actions">
              <Button variant="primary" onClick={() => recordDecision("accepted")}>Accept recommendation <Icon glyph="→" /></Button>
              <Button variant="secondary" onClick={() => recordDecision("discussion_requested")}>Request discussion</Button>
            </div>
          ) : null}
        </Panel>
        <footer className="parent-footer">
          <span>{`Shared by ${author?.name ?? "the teaching team"} · ${getCentreDisplayName()}${guardian ? ` · for ${guardian.relationship.toLowerCase()}` : ""}`}</span>
          {mode === "demo" ? <span>This is a Portfolio Demo preview — no real guardian data is involved.</span> : null}
        </footer>
      </main>
    </div>
  );
}
