"use client";

import Link from "next/link";
import { useState } from "react";
import type { LessonCompletionInput, LessonProgressInput } from "../services/edu-track-service";
import type { LessonSessionStatus } from "../lib/domain/types";
import { useEduTrackDatabase, useEduTrackService, useTuition360Permission } from "../hooks/edu-track";
import { ContextualNavigation, PageHeader } from "./AppShell";
import { NotFoundView } from "./not-found-view";
import { Button, Icon, Panel, StatusPill } from "./ui";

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
      backHref={`/students/${studentId}/enrolments/${enrolmentId}`}
      onSave={(input) => {
        setError(null);
        try {
          service.saveLessonProgress(lessonSessionId, input);
          return true;
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : "Could not save lesson progress");
          return false;
        }
      }}
      onComplete={(input) => {
        setError(null);
        try {
          service.completeLesson(lessonSessionId, input);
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
  backHref: string;
  onSave: (input: LessonProgressInput) => boolean;
  onComplete: (input: LessonCompletionInput) => boolean;
  error: string | null;
}) {
  const [conducted, setConducted] = useState(activitiesConductedInitial);
  const [observation, setObservation] = useState(observationsInitial);
  const [result, setResult] = useState(resultSummary ?? "");
  const [completed, setCompleted] = useState(status === "completed");
  const [saved, setSaved] = useState(false);
  const isCompleted = completed || status === "completed";
  const editable = canEdit && !isCompleted;
  const save = () => {
    if (onSave({ activitiesConducted: conducted, teacherObservations: observation, resultSummary: result || null })) setSaved(true);
  };
  const complete = () => {
    if (onComplete({ activitiesConducted: conducted, teacherObservations: observation, resultSummary: result || null, issueTakeHome: false })) {
      setCompleted(true);
      setSaved(true);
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
      <PageHeader eyebrow={`${programmeCode} / Lesson ${lessonOrder} of ${totalLessons}`} title={`Lesson ${lessonOrder}: ${title}`} description={`Student ${initial} · ${programmeName}`} action={<div className="header-actions">{isCompleted && nextLessonHref ? <Link href={nextLessonHref} className="button button-secondary">Continue to next lesson <Icon glyph="→" /></Link> : null}{editable ? <Button variant="secondary" onClick={save}>Save progress</Button> : null}{editable ? <Button variant="primary" onClick={complete}>Complete lesson <Icon glyph="✓" /></Button> : null}</div>} />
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
      {error ? <p role="alert" className="table-secondary">{error}</p> : null}
      <div className="lesson-save-bar"><span>{isCompleted ? `Lesson completed${saved ? " · Record saved" : ""}` : saved ? "Progress saved · Lesson remains in progress" : "Save progress as you work, then complete the lesson when delivery is finished."}</span><div>{isCompleted && nextLessonHref ? <Link href={nextLessonHref} className="button button-primary">Continue to next lesson <Icon glyph="→" /></Link> : editable ? <><Button variant="secondary" onClick={save}>Save progress</Button><Button variant="primary" onClick={complete}>Complete lesson</Button></> : <StatusPill tone={isCompleted ? "teal" : "neutral"}>{isCompleted ? "History preserved" : "View only"}</StatusPill>}</div></div>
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
