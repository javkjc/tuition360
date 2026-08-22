import { useState } from "react";
import type { ReportSnapshot, ReportType, StudentRecord } from "../lib/demoData";
import { Button, Icon, Panel, ScoreBar, StatusPill } from "./ui";

export function ParentReportView({ student, reportType, reportDate, reportSnapshot, onBack, onDecision }: {
  student: StudentRecord;
  reportType: ReportType;
  reportDate: string;
  reportSnapshot: ReportSnapshot | null;
  onBack: () => void;
  onDecision: (decision: "Accepted" | "Discussion requested") => void;
}) {
  const [submitted, setSubmitted] = useState(student.parentDecision === "Accepted" || student.parentDecision === "Discussion requested");
  const [decision, setDecision] = useState(student.parentDecision);
  const handleDecision = (next: "Accepted" | "Discussion requested") => { setDecision(next); setSubmitted(true); onDecision(next); };
  const reportCategories = reportSnapshot?.categories ?? (reportType === "Screening Evaluation" ? student.screeningCategories : student.latestReviewCategories ?? student.screeningCategories);
  const reportScore = reportSnapshot?.overall ?? (reportType === "Screening Evaluation" ? student.screeningScore : reportType === "Mid-Curriculum Progress" ? student.midReviewScore : student.finalReviewScore);
  const reportDescription = reportType === "Screening Evaluation" ? "A clear view of the screening results and the recommended next step for your child." : reportType === "Mid-Curriculum Progress" ? "A clear view of progress since the last review and the next focus for your child." : "A clear view of the completed programme and the next recommended step for your child.";
  const reportSource = reportType === "Screening Evaluation" ? "Based on Communication Assessment v1" : reportType === "Mid-Curriculum Progress" ? "Based on the mid-curriculum review" : "Based on the final curriculum review";
  const reportStatus = reportType === "Curriculum Completion" ? "Completed" : student.tier ?? "Not recorded";
  const reportProgramme = reportSnapshot?.curriculum ?? student.curriculum;
  const reportLessons = reportSnapshot?.lessons ?? student.lessons.length;
  const recommendation = reportProgramme === "Not assigned" ? "Recommendation pending" : reportProgramme;

  return <div className="parent-shell">
    <header className="parent-header"><div className="parent-brand"><div className="brand-mark">ET</div><div><strong>EduTrack</strong><span>Foundation Learning Centre</span></div></div><div className="parent-header-meta"><span>Secure report preview</span><Button variant="ghost" size="compact" onClick={onBack}><Icon glyph="×" /> Close preview</Button></div></header>
    <main className="parent-report">
      <div className="parent-report-intro"><span className="overline">{reportType} · {reportDate}</span><h1>Student {student.initial}</h1><p>{reportDescription}</p></div>
      <div className="parent-report-grid">
        <Panel className="parent-score-panel"><span className="overline">Overall result</span><div className="parent-score">{reportScore ?? "—"}<small>/ 100</small></div><StatusPill tone={student.tier ? "teal" : "neutral"}>{reportStatus}</StatusPill><p>{reportSource}</p></Panel>
        <Panel title="Category breakdown"><div className="score-list"><ScoreBar label="Communication" value={reportCategories?.communication ?? null} /><ScoreBar label="Recognition" value={reportCategories?.recognition ?? null} /><ScoreBar label="Attention" value={reportCategories?.attention ?? null} /><ScoreBar label="Motor skills" value={reportCategories?.motorSkills ?? null} /></div></Panel>
      </div>
      <Panel title="Teacher summary" className="parent-wide-panel"><p className="parent-copy">Student demonstrates steady progress in following instructions and recognizing familiar objects. The next stage should build confidence in verbal response and support longer sentence construction.</p><div className="parent-columns"><div><span className="overline">Strengths</span><ul><li>Follows two-step instructions</li><li>Recognizes familiar objects confidently</li><li>Engages well with guided activities</li></ul></div><div><span className="overline">Development areas</span><ul><li>Vocabulary usage in new contexts</li><li>Independent sentence formation</li><li>Response without prompting</li></ul></div></div></Panel>
      <Panel title={reportType === "Screening Evaluation" ? "Recommended programme" : "Programme context"} className="parent-recommendation"><div className="recommendation-card"><div className="recommendation-number">01</div><div><span className="overline">{reportType === "Screening Evaluation" ? "Next step" : "Report context"}</span><h2>{recommendation}</h2><p>{reportLessons} lessons · approximately {reportLessons} weeks</p></div><StatusPill tone={student.tier ? "blue" : "neutral"}>{reportStatus}</StatusPill></div><p className="parent-copy">This programme starts with recognition and guided response before moving toward independent sentence development. The teacher will share progress at the mid-programme review.</p>{submitted ? <div className="decision-confirmation"><div className="confirmation-mark">✓</div><div><strong>{decision === "Accepted" ? "Recommendation accepted" : "Discussion requested"}</strong><span>{decision === "Accepted" ? "The teacher can now proceed with curriculum enrolment." : "The centre will contact you to discuss the recommendation."}</span></div></div> : <div className="parent-actions"><Button variant="primary" onClick={() => handleDecision("Accepted")}>Accept recommendation <Icon glyph="→" /></Button><Button variant="secondary" onClick={() => handleDecision("Discussion requested")}>Request discussion</Button></div>}</Panel>
      <footer className="parent-footer"><span>Shared by Ms. Tan · Foundation Learning Centre</span><span>This demo preview represents the future parent access boundary.</span></footer>
    </main>
  </div>;
}
