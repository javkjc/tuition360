"use client";

import Link from "next/link";
import { useState } from "react";
import type { LessonCompletionInput, LessonProgressInput } from "../services/edu-track-service";
import type { LessonSessionStatus } from "../lib/domain/types";
import { getEnrolmentProgress } from "../data/progress";
import { useEduTrackDatabase, useEduTrackService, useTuition360Permission } from "../hooks/edu-track";
import { ContextualNavigation, PageHeader } from "./AppShell";
import { NotFoundView } from "./not-found-view";
import { Button, Icon, Panel, StatusPill } from "./ui";
import { LessonTakeHomePanel } from "./TakeHomeSupport";

export function LessonSessionView({ studentId, enrolmentId, lessonSessionId }: { studentId: string; enrolmentId: string; lessonSessionId: string }) {
  const db = useEduTrackDatabase();
  const service = useEduTrackService();
  const canManageLessons = useTuition360Permission("lessons.manage");
  const [error, setError] = useState<string | null>(null);

  const session = db.lessonSessions.find((item) => item.id === lessonSessionId);
  if (!session || session.enrolmentId !== enrolmentId || session.studentId !== studentId) {
    return <NotFoundView title="Lesson not found" description={`No lesson ${lessonSessionId} exists for this student and enrolment.`} backHref={`/students/${studentId}`} backLabel="Back to student" />;
  }
  const template = db.lessonTemplates.find((item) => item.id === session.lessonTemplateId) ?? null;
  const enrolment = db.enrolments.find((item) => item.id === enrolmentId) ?? null;
  const version = db.curriculumVersions.find(
    (item) => item.id === enrolment?.curriculumVersionId,
  );
  const definition = version
    ? db.curriculumDefinitions.find((item) => item.id === version.definitionId)
    : undefined;
  const isTemplateBoundToEnrolment = Boolean(enrolment && template && template.curriculumVersionId === enrolment.curriculumVersionId && template.order === session.lessonOrder);
  const canEdit = canManageLessons && isTemplateBoundToEnrolment && enrolment?.status === "in_progress" && session.status === "current";
  const nextLesson = db.lessonSessions.find((item) => item.enrolmentId === enrolmentId && item.status === "current" && item.id !== session.id) ?? null;
  const completedCount = db.lessonSessions.filter((item) => item.enrolmentId === enrolmentId && item.status === "completed").length;
  const nextEligibleReview = !nextLesson && enrolment
    ? getEnrolmentProgress(db, enrolment).reviewProgress.find((item) => item.review.status !== "completed" && item.eligible) ?? null
    : null;
  return (
    <LessonSessionBody
      key={session.id}
      initial={db.students.find((item) => item.id === studentId)?.initial ?? "?"}
      programmeName={definition?.name ?? "Curriculum"}
      programmeCode={definition?.code ?? ""}
      studentId={studentId}
      versionNumber={version?.versionNumber ?? null}
      totalLessons={db.lessonSessions.filter((item) => item.enrolmentId === enrolmentId).length}
      completedCount={completedCount}
      title={session.title}
      lessonSessionId={session.id}
      lessonOrder={session.lessonOrder}
      status={session.status}
      objectives={template?.objectives ?? []}
      overview={template?.overview ?? null}
      plannedActivitiesSnapshot={session.plannedActivitiesSnapshot}
      activitiesConductedInitial={session.activitiesConducted}
      observationsInitial={session.teacherObservations}
      resultSummary={session.resultSummary}
      canEdit={canEdit}
      nextLessonHref={nextLesson ? `/students/${studentId}/enrolments/${enrolmentId}/lessons/${nextLesson.id}` : null}
      nextReviewHref={nextEligibleReview ? `/students/${studentId}/reviews/${nextEligibleReview.review.id}` : null}
      nextReviewLabel={nextEligibleReview?.review.kind === "final_review" ? "Start final review" : "Start mid review"}
      backHref={`/students/${studentId}/enrolments/${enrolmentId}`}
      onSave={async (input) => {
        setError(null);
        try {
          const saved = await service.saveLessonProgress(lessonSessionId, input);
          if (saved === null) {
            setError("Lesson progress was not acknowledged by production storage");
            return false;
          }
          return true;
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : "Could not save lesson progress");
          return false;
        }
      }}
      onComplete={async (input) => {
        setError(null);
        try {
          const completed = await service.completeLesson(lessonSessionId, input);
          if (!completed) {
            setError("Lesson completion was not acknowledged by production storage");
            return false;
          }
          return true;
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : "Could not complete the lesson");
          return false;
        }
      }}
      error={error}
    />
  );
}

function LessonSessionBody({
  initial,
  programmeName,
  programmeCode,
  studentId,
  versionNumber,
  totalLessons,
  title,
  lessonSessionId,
  lessonOrder,
  status,
  completedCount,
  objectives,
  overview,
  plannedActivitiesSnapshot,
  activitiesConductedInitial,
  observationsInitial,
  resultSummary,
  canEdit,
  nextLessonHref,
  nextReviewHref,
  nextReviewLabel,
  backHref,
  onSave,
  onComplete,
  error,
}: {
  initial: string;
  programmeName: string;
  programmeCode: string;
  studentId: string;
  versionNumber: number | null;
  totalLessons: number;
  title: string;
  lessonSessionId: string;
  lessonOrder: number;
  status: LessonSessionStatus;
  completedCount: number;
  objectives: string[];
  overview: string | null;
  plannedActivitiesSnapshot: string[];
  activitiesConductedInitial: string[];
  observationsInitial: string;
  resultSummary: string | null;
  canEdit: boolean;
  nextLessonHref: string | null;
  nextReviewHref: string | null;
  nextReviewLabel: string;
  backHref: string;
  onSave: (input: LessonProgressInput) => Promise<boolean>;
  onComplete: (input: LessonCompletionInput) => Promise<boolean>;
  error: string | null;
}) {
  const [conducted, setConducted] = useState(activitiesConductedInitial);
  const [observation, setObservation] = useState(observationsInitial);
  const [result, setResult] = useState(resultSummary ?? "");
  const [completed, setCompleted] = useState(status === "completed");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const isCompleted = completed || status === "completed";
  const editable = canEdit && !isCompleted;
  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (await onSave({ activitiesConducted: conducted, teacherObservations: observation, resultSummary: result || null })) setSaved(true);
    } finally {
      setBusy(false);
    }
  };
  const complete = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (await onComplete({ activitiesConducted: conducted, teacherObservations: observation, resultSummary: result || null, issueTakeHome: false })) {
        setCompleted(true);
        setSaved(true);
      }
    } finally {
      setBusy(false);
    }
  };
  const toggleActivity = (activity: string) => {
    setConducted((current) => current.includes(activity) ? current.filter((item) => item !== activity) : [...current, activity]);
    setSaved(false);
  };
  const removeActivity = (activity: string) => {
    setConducted((current) => current.filter((item) => item !== activity));
    setSaved(false);
  };

  return (
    <div className="page-stack">
      <ContextualNavigation
        items={[
          { label: "Students", href: "/students" },
          { label: `Student ${initial}`, href: `/students/${studentId}` },
          { label: programmeName, href: backHref },
          { label: `Lesson ${lessonOrder}` },
        ]}
        backHref={backHref}
        backLabel="Back to curriculum"
      />
      <PageHeader eyebrow={`${programmeCode} / Lesson ${lessonOrder} of ${totalLessons}`} title={`Lesson ${lessonOrder}: ${title}`} description={`Student ${initial} · ${programmeName}`} action={<div className="header-actions">{isCompleted && nextLessonHref ? <Link href={nextLessonHref} className="button button-secondary">Continue to next lesson <Icon glyph="→" /></Link> : isCompleted && nextReviewHref ? <Link href={nextReviewHref} className="button button-primary">{nextReviewLabel} <Icon glyph="→" /></Link> : null}{editable ? <Button variant="secondary" onClick={save} disabled={busy}>Save progress</Button> : null}{editable ? <Button variant="primary" onClick={complete} disabled={busy}>Complete lesson <Icon glyph="✓" /></Button> : null}</div>} />
      <div className="lesson-meta-strip"><div><span>Lesson status</span><StatusPill tone={isCompleted ? "teal" : status === "current" ? "blue" : "neutral"}>{isCompleted ? "Completed" : status === "current" ? "In progress" : "Not started"}</StatusPill></div><div><span>Pinned curriculum</span><strong>{versionNumber ? `v${versionNumber}` : "—"}</strong></div><div><span>Lesson progress</span><strong>{completedCount} of {totalLessons} completed</strong></div></div>
      <div className="lesson-grid">
        <div className="lesson-main">
          <Panel title="Reference content" eyebrow="From the pinned curriculum version">
            {overview ? <p>{overview}</p> : <p>Template details for this lesson were not recorded.</p>}
            <div className="content-divider" />
            <div className="lesson-section"><div className="panel-subheading"><h3>Learning objectives</h3><span>By the end of this lesson</span></div><ul className="check-list">{objectives.map((objective) => <li key={objective}>{objective}</li>)}</ul></div>
          </Panel>
          <Panel title="Delivery record" eyebrow={isCompleted ? "Completed history · read only" : "Teacher entry"}>
            <div className="planned-conducted">
              <div>
                <div className="panel-subheading"><h3>Planned activities</h3><span>Frozen at session creation</span></div>
                <ul className="activity-checklist">{plannedActivitiesSnapshot.map((item) => <li key={item}><span className="check-outline">✓</span>{item}</li>)}</ul>
              </div>
              <div>
                <div className="panel-subheading"><h3>Activities conducted</h3><span>Actual session</span></div>
                <fieldset className="editable-checklist" disabled={!editable}>
                  <legend className="sr-only">Activities conducted</legend>
                  {plannedActivitiesSnapshot.map((item) => <label className="check-input" key={item}><input type="checkbox" checked={conducted.includes(item)} onChange={() => toggleActivity(item)} /><span>{item}</span></label>)}
                  {conducted.filter((item) => !plannedActivitiesSnapshot.includes(item)).map((item) => <label className="check-input" key={item}><input type="checkbox" checked readOnly /><span>{item}</span><button type="button" aria-label={`Remove ${item}`} onClick={() => removeActivity(item)}>×</button></label>)}
                </fieldset>
                {editable ? <CustomActivity onAdd={(item) => { setConducted((current) => current.includes(item) ? current : [...current, item]); setSaved(false); }} /> : null}
                {!conducted.length ? <span className="table-secondary">No activities recorded yet.</span> : null}
              </div>
            </div>
            <div className="lesson-performance-grid"><label className="field"><span>Lesson result <small>(optional)</small></span><textarea value={result} onChange={(event) => { setResult(event.target.value); setSaved(false); }} disabled={!editable} rows={3} placeholder="Add a concise outcome, for example 8 / 10" /></label></div>
          </Panel>
        </div>
        <div className="lesson-side">
          <Panel title="Teacher observations"><label className="field"><span>What did you observe?</span><textarea value={observation} onChange={(event) => { setObservation(event.target.value); setSaved(false); }} disabled={!editable} rows={8} /></label><div className="field-helper">This note stays in the staff record and is not included in the parent report by default.</div></Panel>
          {!isCompleted && !canEdit ? <Panel title="Lesson unavailable"><p className="table-secondary">This lesson can be viewed, but delivery edits are only available for the current lesson in an active enrolment.</p></Panel> : null}
        </div>
      </div>
      <LessonTakeHomePanel lessonSessionId={lessonSessionId} />
      {error ? <p role="alert" className="form-error">{error}</p> : null}
      <div className="lesson-save-bar"><span role="status" aria-live="polite">{isCompleted ? `Lesson completed${saved ? " · Record saved" : ""}` : saved ? "Progress saved · Lesson remains in progress" : "Save progress as you work, then complete the lesson when delivery is finished."}</span><div>{isCompleted && nextLessonHref ? <Link href={nextLessonHref} className="button button-primary">Continue to next lesson <Icon glyph="→" /></Link> : isCompleted && nextReviewHref ? <Link href={nextReviewHref} className="button button-primary">{nextReviewLabel} <Icon glyph="→" /></Link> : editable ? <><Button variant="secondary" onClick={save} disabled={busy}>Save progress</Button><Button variant="primary" onClick={complete} disabled={busy}>Complete lesson</Button></> : <StatusPill tone={isCompleted ? "teal" : "neutral"}>{isCompleted ? "History preserved" : "View only"}</StatusPill>}</div></div>
    </div>
  );
}

function CustomActivity({ onAdd }: { onAdd: (item: string) => void }) {
  const [value, setValue] = useState("");
  const add = () => {
    const item = value.trim();
    if (!item) return;
    onAdd(item);
    setValue("");
  };
  return <div className="custom-activity"><label className="sr-only" htmlFor="custom-activity">Add another activity</label><input id="custom-activity" value={value} onChange={(event) => setValue(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); add(); } }} placeholder="Add another activity" /><Button variant="ghost" size="compact" type="button" onClick={add}>Add</Button></div>;
}
