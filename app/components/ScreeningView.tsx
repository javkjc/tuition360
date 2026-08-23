"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { CriterionResult } from "../lib/domain/types";
import { TIER_PROFILES, type PlacementTier } from "../lib/domain/types";
import { TIER_CURRICULUM_RECOMMENDATION } from "../lib/domain/config";
import { computeOverallScore, parseScore, resolveTier } from "../lib/domain/scoring";
import { completedScreening, draftScreening, staffName } from "../data/selectors";
import { useEduTrackDatabase, useEduTrackService } from "../hooks/edu-track";
import { ContextualNavigation, PageHeader } from "./AppShell";
import { NotFoundView } from "./not-found-view";
import { Button, Icon, Panel, ScoreBar, StatusPill } from "./ui";

const steps = ["Select assessment", "Conduct assessment", "Enter scores", "Review result", "Recommendation", "Parent report"];

export function ScreeningsIndexView() {
  const db = useEduTrackDatabase();
  const service = useEduTrackService();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  const openOrStart = (studentId: string) => {
    setError(null);
    const draft = draftScreening(db, studentId);
    if (draft) {
      router.push(`/students/${studentId}/screenings/${draft.id}`);
      return;
    }
    const student = db.students.find((item) => item.id === studentId);
    if (!student) return;
    try {
      const sessionId = service.startScreening(studentId, student.assignedTeacherId);
      router.push(`/students/${studentId}/screenings/${sessionId}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not start screening");
    }
  };

  return (
    <div className="page-stack">
      <PageHeader eyebrow="Screening / Assessment workflow" title="Screening" description="Start or continue a structured screening record for any student." />
      {error ? <p role="alert" className="table-secondary">{error}</p> : null}
      <Panel title="Students" eyebrow="Screening records" className="screening-queue">
        <div className="queue-list">
          {db.students.map((student) => {
            const completed = completedScreening(db, student.id);
            const draft = draftScreening(db, student.id);
            const detail = !completed && draft ? "Draft in progress" : completed ? "Completed" : "Not started";
            return (
              <button type="button" className="queue-row" key={student.id} onClick={() => openOrStart(student.id)}>
                <div className="avatar avatar-tiny">{student.initial}</div>
                <div><strong>Student {student.initial}</strong><span>{student.id} · {detail}</span></div>
                {draft && !completed ? (
                  <StatusPill tone="blue">Continue</StatusPill>
                ) : (
                  <StatusPill tone={completed ? "teal" : "amber"}>
                    {completed ? `${completed.overallScore} / 100` : "Start screening"}
                  </StatusPill>
                )}
                <Icon glyph="›" />
              </button>
            );
          })}
        </div>
      </Panel>
    </div>
  );
}

export function ScreeningSessionView({ studentId, screeningId }: { studentId: string; screeningId: string }) {
  const db = useEduTrackDatabase();
  const session = db.assessmentSessions.find((item) => item.id === screeningId);
  if (!session || session.studentId !== studentId || session.kind !== "screening") {
    return <NotFoundView title="Screening not found" description={`No screening ${screeningId} exists for this student.`} backHref={`/students/${studentId}`} backLabel="Back to student" />;
  }
  const assessmentVersion = db.assessmentVersions.find((version) => version.id === session.assessmentVersionId);
  const rubricVersion = db.rubricVersions.find((version) => version.id === session.rubricVersionId);
  if (!assessmentVersion || !rubricVersion) {
    return <NotFoundView title="Screening unavailable" description="The pinned assessment or rubric version is missing." backHref={`/students/${studentId}`} backLabel="Back to student" />;
  }

  if (session.status === "completed") {
    const report = db.reportVersions.find((item) => item.sessionId === session.id && item.type === "screening_evaluation");
    const share = report ? db.reportShares.find((item) => item.reportVersionId === report.id && item.status !== "revoked") : undefined;
    const studentInitial = db.students.find((item) => item.id === studentId)?.initial ?? "?";
    return (
      <div className="page-stack">
        <SessionHeader studentInitial={studentInitial} studentId={studentId} assessmentName={`Communication Assessment v${assessmentVersion.versionNumber}`} />
        <FrozenResult overall={session.overallScore} tier={session.tierResult} results={session.criterionResults} observations={session.observations} maxCriterionScore={assessmentVersion.maxCriterionScore} rubricVersionNumber={rubricVersion.versionNumber} />
        <Panel title="Published record" eyebrow="Historical artifact">
          {report ? (
            <div className="panel-footer-action">
              <StatusPill tone="teal">Report published</StatusPill>
              <Link href={`/reports/${report.id}`} className="button button-secondary">View report <Icon glyph="→" /></Link>
              {share ? <Link href={`/parent/report/${share.token}`} className="button button-primary">Open parent preview <Icon glyph="→" /></Link> : null}
            </div>
          ) : (
            <p className="table-secondary">No published report references this screening yet.</p>
          )}
        </Panel>
      </div>
    );
  }
  return <DraftWizard studentId={studentId} screeningId={screeningId} />;
}

function SessionHeader({ studentInitial, studentId, assessmentName }: { studentInitial: string; studentId: string; assessmentName: string }) {
  return (
    <>
      <ContextualNavigation
        items={[{ label: "Students", href: "/students" }, { label: `Student ${studentInitial}`, href: `/students/${studentId}` }, { label: "Screening" }]}
        backHref={`/students/${studentId}`}
        backLabel="Back to student"
      />
      <PageHeader
        eyebrow="Screening / Assessment workflow"
        title="Communication Assessment"
        description={`A structured screening record for Student ${studentInitial}. Historical versions are pinned per session.`}
      />
      <div className="workflow-bar">
        <div className="workflow-context"><div className="avatar avatar-small">{studentInitial}</div><div><strong>Student {studentInitial}</strong><span>{studentId}</span></div></div>
        <div className="workflow-version"><span>Assessment version</span><strong>{assessmentName || "Pinned version"}</strong></div>
      </div>
    </>
  );
}

function FrozenResult({ overall, tier, results, observations, maxCriterionScore, rubricVersionNumber }: { overall: number | null; tier: PlacementTier | null; results: Array<CriterionResult>; observations: string; maxCriterionScore: number; rubricVersionNumber: number }) {
  return (
    <Panel title="Recorded result" eyebrow="Frozen at completion">
      <div className="result-hero">
        <div><span>Overall score</span><strong>{overall ?? "—"}<small>/ 100</small></strong></div>
        <div><span>Calculated tier</span><StatusPill tone="blue">{tier ? TIER_PROFILES[tier].label : "—"}</StatusPill><small>{`Rubric v${rubricVersionNumber} thresholds`}</small></div>
      </div>
      <div className="score-list score-list-result">
        {results.map((result) => (
          <ScoreBar key={result.criterionId} label={`${result.label} · ${Math.round(result.weight * 100)}%`} value={result.score} delta={`of ${maxCriterionScore}`} />
        ))}
        {results.length === 0 ? <p className="table-secondary">No criterion scores recorded.</p> : null}
      </div>
      <div className="observation-callout"><span className="overline">Teacher observations</span><p>{observations || "—"}</p></div>
    </Panel>
  );
}

function DraftWizard({ studentId, screeningId }: { studentId: string; screeningId: string }) {
  const db = useEduTrackDatabase();
  const service = useEduTrackService();
  const router = useRouter();
  const [step, setStep] = useState(2);
  const [rawScores, setRawScores] = useState<string[]>([]);
  const [observation, setObservation] = useState("Student engaged well with familiar objects and followed two-step instructions with occasional prompting.");
  const [error, setError] = useState<string | null>(null);

  const session = db.assessmentSessions.find((item) => item.id === screeningId);
  const assessmentVersion = session
    ? db.assessmentVersions.find((version) => version.id === session.assessmentVersionId)
    : undefined;
  const rubricVersion = session ? db.rubricVersions.find((version) => version.id === session.rubricVersionId) : undefined;
  const criteria = assessmentVersion?.criteria ?? [];
  const seededResults = session?.criterionResults ?? [];
  const scores = useMemo(
    () =>
      criteria.map((criterion, index) => {
        const existing = rawScores[index];
        if (existing !== undefined) return existing;
        const seeded = seededResults.find((result) => result.criterionId === criterion.id);
        return seeded ? String(seeded.score) : "";
      }),
    [criteria, rawScores, seededResults],
  );
  if (!session || !assessmentVersion || !rubricVersion) {
    return <NotFoundView title="Screening not found" description={`No screening ${screeningId} exists.`} backHref={`/students/${studentId}`} backLabel="Back to student" />;
  }
  const parsedScores = scores.map((raw) => parseScore(raw, assessmentVersion.maxCriterionScore));
  const allValid = parsedScores.every((score) => score !== null);
  const criterionResults: Array<CriterionResult> = allValid
    ? criteria.map((criterion, index) => ({
        criterionId: criterion.id,
        label: criterion.label,
        weight: criterion.weight,
        score: parsedScores[index] as number,
      }))
    : [];
  const overall = allValid ? computeOverallScore(assessmentVersion, criterionResults) : null;
  const tier = overall !== null ? resolveTier(overall, rubricVersion) : null;
  const recommendedDefinitionId = tier ? TIER_CURRICULUM_RECOMMENDATION[tier] : null;
  const recommendedProgramme = recommendedDefinitionId
    ? db.curriculumDefinitions.find((definition) => definition.id === recommendedDefinitionId)?.name ?? null
    : null;

  const setScore = (index: number, value: string) =>
    setRawScores((current) => {
      const next = [...current];
      next[index] = value;
      return next;
    });

  const publish = () => {
    if (!allValid || overall === null) {
      setError("Enter a valid score for every category before publishing.");
      return;
    }
    try {
      service.completeScreening(screeningId, scores, observation);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Publishing failed");
      return;
    }
    router.push(`/students/${studentId}/screenings/${screeningId}`);
  };

  const student = db.students.find((item) => item.id === studentId);

  return (
    <>
      <SessionHeader studentInitial={student?.initial ?? "?"} studentId={studentId} assessmentName={`Communication Assessment v${assessmentVersion.versionNumber}`} />
      <ol className="stepper" aria-label="Screening progress">{steps.map((label, index) => <li className={`${index < step ? "is-complete" : ""} ${index === step ? "is-current" : ""}`} key={label}><span>{index < step ? "✓" : index + 1}</span><strong>{label}</strong></li>)}</ol>
      {step === 0 ? (
        <Panel title="Select assessment" eyebrow="Step 1 of 6"><div className="selection-grid"><button type="button" className="assessment-option is-selected" onClick={() => setStep(1)}><div className="option-check">✓</div><div><strong>Communication Assessment</strong><span>Baseline screening · {criteria.length} weighted categories · 1–{assessmentVersion.maxCriterionScore} scoring</span></div><StatusPill tone="teal">{`v${assessmentVersion.versionNumber} Published`}</StatusPill></button></div><div className="panel-footer-action"><Button variant="primary" onClick={() => setStep(1)}>Use this assessment <Icon glyph="→" /></Button></div></Panel>
      ) : null}
      {step === 1 ? (
        <Panel title="Conduct assessment" eyebrow="Step 2 of 6"><div className="assessment-instructions"><div className="instruction-index">01</div><div><h3>Set up a quiet baseline session</h3><p>Use the same assessment version for all categories. Record what the student can do independently before offering prompts.</p><ul><li>Have five familiar objects available.</li><li>Allow up to 10 minutes per category.</li><li>Note prompts and observations as they occur.</li></ul></div></div><div className="session-fields"><label className="field"><span>Session teacher</span><input value={staffName(db, session.teacherId)} readOnly /></label></div><div className="panel-footer-action"><Button variant="primary" onClick={() => setStep(2)}>Start scoring <Icon glyph="→" /></Button></div></Panel>
      ) : null}
      {step === 2 ? (
        <Panel title="Enter scores and observations" eyebrow="Step 3 of 6">
          {error ? <p role="alert" className="table-secondary">{error}</p> : null}
          <div className="score-entry-list">
            {criteria.map((criterion, index) => {
              const invalid = scores[index].trim() !== "" && parsedScores[index] === null;
              return (
                <div className="score-entry" key={criterion.id}>
                  <div><strong>{criterion.label}</strong><span>{criterion.guidance}</span></div>
                  <div className="score-input-wrap">
                    <label><span className="sr-only">{`${criterion.label} score out of ${assessmentVersion.maxCriterionScore}`}</span><input type="number" min={0} max={assessmentVersion.maxCriterionScore} value={scores[index]} aria-invalid={invalid || undefined} onChange={(event) => setScore(index, event.target.value)} /></label>
                    <span>/ {assessmentVersion.maxCriterionScore}</span>
                  </div>
                  <span className="weight">{Math.round(criterion.weight * 100)}%</span>
                </div>
              );
            })}
          </div>
          <label className="field field-wide"><span>Teacher observations</span><textarea value={observation} onChange={(event) => setObservation(event.target.value)} rows={4} /></label>
          <div className="panel-footer-action"><Button variant="primary" disabled={!allValid} onClick={() => setStep(3)}>Review calculated result <Icon glyph="→" /></Button>{!allValid ? <span className="helper-text">Every category needs a whole number between 0 and {assessmentVersion.maxCriterionScore}.</span> : null}</div>
        </Panel>
      ) : null}
      {step === 3 ? (
        <Panel title="Review calculated result" eyebrow="Step 4 of 6">
          <div className="result-hero"><div><span>Overall score</span><strong>{overall ?? "—"}<small>/ 100</small></strong></div><div><span>Calculated tier</span><StatusPill tone="blue">{tier ? TIER_PROFILES[tier].label : "—"}</StatusPill><small>Placement tier calculated from weighted category scores</small></div></div>
          <div className="score-list score-list-result">{criterionResults.map((result) => <ScoreBar key={result.criterionId} label={`${result.label} · ${Math.round(result.weight * 100)}%`} value={result.score} delta={`of ${assessmentVersion.maxCriterionScore}`} />)}</div>
          <div className="observation-callout"><span className="overline">Teacher observations</span><p>{observation}</p></div>
          <div className="panel-footer-action"><Button variant="secondary" onClick={() => setStep(2)}>Edit scores</Button><Button variant="primary" onClick={() => setStep(4)}>Review recommendation <Icon glyph="→" /></Button></div>
        </Panel>
      ) : null}
      {step === 4 ? (
        <Panel title="Curriculum recommendation" eyebrow="Step 5 of 6">
          <div className="recommendation-layout"><div className="recommendation-score"><span>Result</span><strong>{overall}<small>/100</small></strong><StatusPill tone="blue">{tier ? TIER_PROFILES[tier].label : "—"}</StatusPill></div><div className="recommendation-copy"><span className="overline">Recommended programme</span><h3>{recommendedProgramme ?? "—"}</h3><p>The placement follows the shared tier-to-curriculum rule for the calculated result.</p><div className="why-recommended"><strong>Why this was recommended</strong><p>{`The weighted result falls within the ${tier ? TIER_PROFILES[tier].label : "—"} threshold of the pinned rubric v${rubricVersion.versionNumber}.`}</p></div></div></div>
          <div className="panel-footer-action"><Button variant="secondary" onClick={() => setStep(3)}>Back to result</Button><Button variant="primary" onClick={() => setStep(5)}>Generate parent report <Icon glyph="→" /></Button></div>
        </Panel>
      ) : null}
      {step === 5 ? (
        <Panel title="Generate parent report" eyebrow="Step 6 of 6">
          {error ? <p role="alert" className="table-secondary">{error}</p> : null}
          <div className="report-preview-mini"><div className="report-mini-header"><div className="report-mini-mark">ET</div><div><strong>Screening Evaluation</strong><span>Draft snapshot · publishes as an immutable record</span></div><StatusPill tone="blue">Draft v1</StatusPill></div><div className="report-mini-score"><div><span>Overall score</span><strong>{overall} <small>/ 100</small></strong></div><div><span>Recommended programme</span><strong>{recommendedProgramme ?? "—"}</strong></div></div><div className="report-mini-grid">{criterionResults.map((result) => <ScoreBar key={result.criterionId} label={result.label} value={result.score} />)}</div><div className="report-mini-tier"><span>Calculated placement</span><strong>{tier ? TIER_PROFILES[tier].label : "—"}{recommendedProgramme ? ` · ${recommendedProgramme}` : ""}</strong></div></div>
          <div className="panel-footer-action"><Button variant="primary" onClick={publish}>Publish and share report <Icon glyph="→" /></Button></div>
        </Panel>
      ) : null}
      <div className="workflow-footer"><span>Draft screening · stored in this browser session</span><Link href={`/students/${studentId}`} className="button button-ghost button-compact">Exit workflow</Link></div>
    </>
  );
}
