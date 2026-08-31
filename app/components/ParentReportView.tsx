"use client";

import { useEffect, useState } from "react";
import { useEduTrackDatabase, useEduTrackService, useTuition360Mode } from "../hooks/edu-track";
import { Button, Icon, Panel, ScoreBar, StatusPill } from "./ui";

export function ParentReportView({ token }: { token: string }) {
  const db = useEduTrackDatabase();
  const service = useEduTrackService();
  const mode = useTuition360Mode();
  const [error, setError] = useState<string | null>(null);
  const [viewedAt, setViewedAt] = useState<string | null>(null);

  const share = db.reportShares.find((item) => item.token === token);
  const report = share ? db.reportVersions.find((item) => item.id === share.reportVersionId) : undefined;
  const student = report ? db.students.find((item) => item.id === report.studentId) : undefined;
  const guardian = share ? db.guardians.find((item) => item.id === share.guardianId) : null;
  const decision = report ? db.parentDecisions.find((item) => item.reportVersionId === report.id) : undefined;
  const recommendation = report?.recommendationCurriculumDefinitionId
    ? db.curriculumDefinitions.find((definition) => definition.id === report.recommendationCurriculumDefinitionId)
    : null;
  const author = report ? db.staffUsers.find((item) => item.id === report.authorTeacherId) : null;

  useEffect(() => {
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
  }, [service, token]);

  if (!share || !report || !student || share.status === "revoked" || share.status === "expired") {
    return (
      <div className="parent-shell">
        <header className="parent-header"><div className="parent-brand"><div className="brand-mark">T3</div><div><strong>Tuition360</strong><span>Portfolio Learning Studio</span></div></div>{mode === "demo" ? <span className="portfolio-demo-label">Portfolio Demo — synthetic data</span> : null}</header>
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

  const recordDecision = (choice: "accepted" | "discussion_requested") => {
    setError(null);
    try {
      service.recordParentDecision(report.id, choice);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not record the decision");
    }
  };

  return (
    <div className="parent-shell">
      <header className="parent-header"><div className="parent-brand"><div className="brand-mark">T3</div><div><strong>Tuition360</strong><span>Portfolio Learning Studio</span></div></div><div className="parent-header-meta">{mode === "demo" ? <span className="portfolio-demo-label">Portfolio Demo — synthetic data</span> : null}<span>Secure report preview</span>{viewedAt ? <StatusPill tone="teal">Opened</StatusPill> : null}</div></header>
      <main className="parent-report">
        <div className="parent-report-intro"><span className="overline">{`${report.displayType} · ${report.publishedAt.slice(0, 10)}`}</span><h1>Student {student.initial}</h1><p>A clear view of the recorded results and the recommended next step for your child.</p></div>
        <div className="parent-report-grid">
          <Panel className="parent-score-panel"><span className="overline">Overall result</span><div className="parent-score">{report.overallScore ?? "—"}<small>/ 100</small></div><StatusPill tone={report.tierLabel ? "teal" : "neutral"}>{report.tierLabel ?? "Not recorded"}</StatusPill><p>Values shown were published with this report and never change afterwards.</p></Panel>
          <Panel title="Category breakdown"><div className="score-list">{report.criterionBreakdown.map((item) => <ScoreBar key={item.label} label={item.label} value={item.score} />)}</div></Panel>
        </div>
        <Panel title="Teacher summary" className="parent-wide-panel"><p className="parent-copy">{report.teacherSummary || "No summary was recorded for this report."}</p><div className="parent-columns"><div><span className="overline">Strengths</span><ul>{report.strengths.map((strength) => <li key={strength}>{strength}</li>)}</ul></div><div><span className="overline">Development areas</span><ul>{report.developmentAreas.map((area) => <li key={area}>{area}</li>)}</ul></div></div></Panel>
        <Panel title={report.type === "screening_evaluation" ? "Recommended programme" : "Programme context"} className="parent-recommendation">
          <div className="recommendation-card"><div className="recommendation-number">01</div><div><span className="overline">{report.type === "screening_evaluation" ? "Next step" : "Report context"}</span><h2>{recommendation?.name ?? "—"}</h2><p>Recorded when this report was published.</p></div><StatusPill tone={report.status === "current" ? "blue" : "neutral"}>{report.status === "current" ? "Current" : "Superseded"}</StatusPill></div>
          <p className="parent-copy">The teacher will discuss progress at the next review point. You can respond to this recommendation below.</p>
          {error ? <p role="alert" className="table-secondary">{error}</p> : null}
          {decision ? (
            <div className="decision-confirmation"><div className="confirmation-mark">✓</div><div><strong>{decision.decision === "accepted" ? "Recommendation accepted" : "Discussion requested"}</strong><span>{decision.decision === "accepted" ? "The teacher can now proceed with curriculum enrolment." : "The centre will contact you to discuss the recommendation."}</span></div></div>
          ) : (
            <div className="parent-actions">
              <Button variant="primary" onClick={() => recordDecision("accepted")}>Accept recommendation <Icon glyph="→" /></Button>
              <Button variant="secondary" onClick={() => recordDecision("discussion_requested")}>Request discussion</Button>
            </div>
          )}
        </Panel>
        <footer className="parent-footer">
          <span>{`Shared by ${author?.name ?? "the teaching team"} · Portfolio Learning Studio${guardian ? ` · for ${guardian.relationship.toLowerCase()}` : ""}`}</span>
          <span>This preview is a prototype of the future parent access boundary.</span>
        </footer>
      </main>
    </div>
  );
}
