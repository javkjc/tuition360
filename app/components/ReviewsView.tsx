import { useState } from "react";
import { getScoreDeltas, type ScoreProfile, type StudentRecord } from "../lib/demoData";
import { PageHeader } from "./AppShell";
import { Button, Icon, Panel, ScoreBar, StatusPill } from "./ui";

export function ReviewsView({ selectedStudent, onOpenStudent, onPublishReport }: { selectedStudent: StudentRecord; onOpenStudent: (id: string) => void; onPublishReport: () => void }) {
  const [reviewType, setReviewType] = useState("All review types");
  const reviewRows = [{ student: "J", id: "STU-0001", curriculum: "Curriculum B", type: "Mid Review", due: "21 Aug 2026", status: "Due", tone: "blue" as const }, { student: "K", id: "STU-0004", curriculum: "Advanced Communication", type: "Final Review", due: "26 Aug 2026", status: "Scheduled", tone: "teal" as const }, { student: "M", id: "STU-0002", curriculum: "Screening follow-up", type: "Parent decision", due: "28 Aug 2026", status: "Waiting", tone: "amber" as const }];
  const comparisonPoints = getComparisonPoints(selectedStudent);
  const comparisonScores = getComparisonScores(selectedStudent);
  const reviewContext = getReviewContext(selectedStudent);
  const pointX = [48, 300, 552];
  const pointLeft = [8, 50, 92];
  const scoreY = (value: number) => 180 - value * 1.8;
  const segments = comparisonPoints.flatMap((value, index) => {
    const previousValue = index > 0 ? comparisonPoints[index - 1] : null;
    if (value === null || previousValue === null) return [];
    return [{ x1: pointX[index - 1], y1: scoreY(previousValue), x2: pointX[index], y2: scoreY(value) }];
  });
  return <div className="page-stack">
    <PageHeader eyebrow="Workspace / Reviews" title="Reviews" description="Compare measurable progress at the moments that matter in each curriculum." action={<Button variant="primary"><Icon glyph="+" /> Schedule review</Button>} />
    <div className="filter-bar filter-bar-panel"><label className="search-field"><Icon glyph="⌕" /><span className="sr-only">Search reviews</span><input placeholder="Search student or review" /></label><label className="select-field"><span className="sr-only">Review type</span><select value={reviewType} onChange={(event) => setReviewType(event.target.value)}><option>All review types</option><option>Mid Review</option><option>Final Review</option><option>Parent decision</option></select><Icon glyph="⌄" /></label><Button variant="secondary"><Icon glyph="≡" /> Filters</Button></div>
    <Panel className="table-panel"><div className="responsive-table-wrap"><table className="data-table reviews-table"><caption className="sr-only">Upcoming reviews and decisions</caption><thead><tr><th>Student</th><th>Curriculum</th><th>Review type</th><th>Due date</th><th>Status</th><th /></tr></thead><tbody>{reviewRows.map((row) => <tr className="clickable-row" key={row.id} tabIndex={0} onClick={() => onOpenStudent(row.id)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onOpenStudent(row.id); } }}><td data-label="Student"><div className="student-cell"><div className="avatar avatar-tiny">{row.student}</div><div><strong>Student {row.student}</strong><span>{row.id}</span></div></div></td><td data-label="Curriculum">{row.curriculum}</td><td data-label="Review type">{row.type}</td><td data-label="Due date">{row.due}</td><td data-label="Status"><StatusPill tone={row.tone}>{row.status}</StatusPill></td><td className="row-action"><Button variant="ghost" size="compact" aria-label={`Open review for Student ${row.student}`} onClick={(event) => { event.stopPropagation(); onOpenStudent(row.id); }}><Icon glyph="›" /></Button></td></tr>)}</tbody></table></div></Panel>
    <Panel title={`Progress comparison · Student ${selectedStudent.initial}`} eyebrow="Selected review">
      <div className="review-context"><div><span>Curriculum</span><strong>{selectedStudent.curriculum}</strong></div><div><span>Review point</span><strong>{reviewContext.label}</strong></div><StatusPill tone={reviewContext.tone}>{reviewContext.status}</StatusPill></div>
      <div className="comparison-grid"><div className="comparison-chart" role="img" aria-label={`Progress comparison for Student ${selectedStudent.initial}: screening ${comparisonPoints[0] ?? "not recorded"}, mid review ${comparisonPoints[1] ?? "not recorded"}, final review ${comparisonPoints[2] ?? "not recorded"}.`}><div className="chart-grid-lines"><span /><span /><span /><span /></div><svg className="comparison-chart-svg" viewBox="0 0 600 180" preserveAspectRatio="none" aria-hidden="true">{segments.map((segment) => <line key={`${segment.x1}-${segment.x2}`} x1={segment.x1} y1={segment.y1} x2={segment.x2} y2={segment.y2} />)}</svg><div className="chart-points">{comparisonPoints.map((value, index) => <i className={`chart-point ${value === null ? "is-pending" : ""}`} key={`${pointLeft[index]}-${value ?? "pending"}`} style={{ left: `${pointLeft[index]}%`, top: `${value === null ? 50 : 100 - value}%` }}>{value ?? "—"}</i>)}</div><div className="chart-labels"><span>Screening</span><span>Mid review</span><span>Final review</span></div></div><div className="score-list"><ScoreBar label="Communication" value={comparisonScores.communication.value} delta={comparisonScores.communication.delta} /><ScoreBar label="Recognition" value={comparisonScores.recognition.value} delta={comparisonScores.recognition.delta} /><ScoreBar label="Attention" value={comparisonScores.attention.value} delta={comparisonScores.attention.delta} /><ScoreBar label="Motor skills" value={comparisonScores.motorSkills.value} delta={comparisonScores.motorSkills.delta} /></div></div>
      <label className="field field-wide"><span>Progress summary</span><textarea defaultValue="Student is progressing steadily. Continue focus on sentence sequencing and independent response in the remaining lessons." rows={3} /></label><div className="panel-footer-action"><Button variant="secondary">Save review</Button><Button variant="primary" onClick={onPublishReport}>Generate progress report <Icon glyph="→" /></Button></div>
    </Panel>
  </div>;
}

function getComparisonPoints(student: StudentRecord): Array<number | null> {
  return [student.screeningScore, student.midReviewScore, student.finalReviewScore];
}

function getReviewContext(student: StudentRecord) {
  if (student.initial === "J") return { label: "Mid Review · after Lesson 6", status: "Due 21 Aug", tone: "blue" as const };
  if (student.initial === "K") return { label: "Final Review · after programme completion", status: "Scheduled 26 Aug", tone: "teal" as const };
  if (student.initial === "M") return { label: "Parent decision", status: "Due 28 Aug", tone: "amber" as const };
  return { label: "Screening not recorded", status: "Pending", tone: "neutral" as const };
}

function getComparisonScores(student: StudentRecord) {
  const profile = student.latestReviewCategories ?? student.screeningCategories;
  const deltas = getScoreDeltas(student.screeningCategories, student.latestReviewCategories);
  const sourceLabel = student.latestReviewCategories && !student.screeningCategories ? "Latest review" : "Baseline";
  return {
    communication: comparisonScore(profile, deltas, "communication", sourceLabel),
    recognition: comparisonScore(profile, deltas, "recognition", sourceLabel),
    attention: comparisonScore(profile, deltas, "attention", sourceLabel),
    motorSkills: comparisonScore(profile, deltas, "motorSkills", sourceLabel),
  };
}

function comparisonScore(profile: ScoreProfile | null, deltas: ScoreProfile | null, key: keyof ScoreProfile, sourceLabel: string) {
  return {
    value: profile?.[key] ?? null,
    delta: deltas ? `${deltas[key] > 0 ? "+" : ""}${deltas[key]}` : profile ? sourceLabel : "Not recorded",
  };
}
