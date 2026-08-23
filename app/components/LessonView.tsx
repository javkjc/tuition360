"use client";

import { useState } from "react";
import { useEduTrackDatabase, useEduTrackService } from "../hooks/edu-track";
import { ContextualNavigation, PageHeader } from "./AppShell";
import { NotFoundView } from "./not-found-view";
import { Button, Icon, Panel, StatusPill } from "./ui";

const TAKE_HOME = {
  templateTitle: "Object Matching Exercise",
  objective: "Reinforce word-object association",
  instructions: [
    "Place five familiar objects on a table.",
    "Ask the child to identify each object.",
    "Repeat objects that were not identified correctly.",
    "Complete the activity on three separate days.",
  ],
  suggestedDuration: "10–15 minutes",
};

export function LessonSessionView({ studentId, enrolmentId, lessonSessionId }: { studentId: string; enrolmentId: string; lessonSessionId: string }) {
  const db = useEduTrackDatabase();
  const service = useEduTrackService();
  const [error, setError] = useState<string | null>(null);

  const session = db.lessonSessions.find((item) => item.id === lessonSessionId);
  if (!session || session.enrolmentId !== enrolmentId || session.studentId !== studentId) {
    return <NotFoundView title="Lesson not found" description={`No lesson ${lessonSessionId} exists for this student and enrolment.`} backHref={`/students/${studentId}`} backLabel="Back to student" />;
  }
  const template = db.lessonTemplates.find((item) => item.id === session.lessonTemplateId) ?? null;
  const version = db.curriculumVersions.find(
    (item) => item.id === db.enrolments.find((enrolment) => enrolment.id === enrolmentId)?.curriculumVersionId,
  );
  const definition = version
    ? db.curriculumDefinitions.find((item) => item.id === version.definitionId)
    : undefined;
  const isCompleted = session.status === "completed";

  return (
    <LessonSessionBody
      key={session.id}
      initial={db.students.find((item) => item.id === studentId)?.initial ?? "?"}
      programmeName={definition?.name ?? "Curriculum"}
      programmeCode={definition?.code ?? ""}
      studentId={studentId}
      versionNumber={version?.versionNumber ?? null}
      totalLessons={db.lessonSessions.filter((item) => item.enrolmentId === enrolmentId).length}
      title={session.title}
      lessonOrder={session.lessonOrder}
      status={session.status}
      objectives={template?.objectives ?? []}
      overview={template?.overview ?? null}
      plannedActivitiesSnapshot={session.plannedActivitiesSnapshot}
      activitiesConductedInitial={session.activitiesConducted}
      observationsInitial={session.teacherObservations}
      resultSummary={session.resultSummary}
      takeHomeIssuedInitial={session.takeHome !== null}
      backHref={`/students/${studentId}/enrolments/${enrolmentId}`}
      onComplete={(activitiesConducted, teacherObservations, issueTakeHome) => {
        setError(null);
        try {
          service.completeLesson(lessonSessionId, {
            activitiesConducted,
            teacherObservations,
            issueTakeHome,
          });
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : "Could not save the lesson record");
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
  objectives,
  overview,
  plannedActivitiesSnapshot,
  activitiesConductedInitial,
  observationsInitial,
  resultSummary,
  takeHomeIssuedInitial,
  backHref,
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
  status: string;
  objectives: string[];
  overview: string | null;
  plannedActivitiesSnapshot: string[];
  activitiesConductedInitial: string[];
  observationsInitial: string;
  resultSummary: string | null;
  takeHomeIssuedInitial: boolean;
  backHref: string;
  onComplete: (activitiesConducted: string[], teacherObservations: string, issueTakeHome: boolean) => void;
  error: string | null;
}) {
  const [conducted, setConducted] = useState(activitiesConductedInitial);
  const [observation, setObservation] = useState(observationsInitial);
  const [takeHome, setTakeHome] = useState(takeHomeIssuedInitial);
  const [saved, setSaved] = useState(status === "completed");
  const isCompleted = saved;
  const complete = () => {
    onComplete(conducted, observation, takeHome);
    setSaved(true);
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
      <PageHeader eyebrow={`${programmeCode} / Lesson ${lessonOrder} of ${totalLessons}`} title={`Lesson ${lessonOrder}: ${title}`} description={`Student ${initial} · ${programmeName}`} action={<Button variant="primary" onClick={complete}>{isCompleted ? "Save changes" : "Complete lesson"} <Icon glyph="✓" /></Button>} />
      <div className="lesson-meta-strip"><div><span>Lesson status</span><StatusPill tone={isCompleted ? "teal" : "blue"}>{isCompleted ? "Completed" : "In progress"}</StatusPill></div><div><span>Pinned curriculum</span><strong>{versionNumber ? `v${versionNumber}` : "—"}</strong></div></div>
      <div className="lesson-grid">
        <div className="lesson-main">
          <Panel title="Lesson overview">
            {overview ? <p>{overview}</p> : <p>Template details for this lesson were not recorded.</p>}
            <div className="content-divider" />
            <div className="lesson-section"><div className="panel-subheading"><h3>Learning objectives</h3><span>By the end of this lesson</span></div><ul className="check-list">{objectives.map((objective) => <li key={objective}>{objective}</li>)}</ul></div>
          </Panel>
          <Panel title="Planned vs conducted" eyebrow="Lesson record"><div className="planned-conducted"><div><div className="panel-subheading"><h3>Planned</h3><span>{versionNumber ? `From template v${versionNumber}` : "Frozen at session creation"}</span></div><ul className="activity-checklist">{plannedActivitiesSnapshot.map((item) => <li key={item}><span className="check-outline">✓</span>{item}</li>)}</ul></div><div><div className="panel-subheading"><h3>Conducted</h3><span>Actual session</span></div><div className="editable-checklist">{conducted.length ? conducted.map((item, index) => <label className="check-input" key={`${item}-${index}`}><input type="checkbox" checked readOnly /><span>{item}</span><button type="button" aria-label={`Remove ${item}`} onClick={() => setConducted((current) => current.filter((_, itemIndex) => itemIndex !== index))}>×</button></label>) : <span className="table-secondary">Not recorded</span>}<button type="button" className="add-inline" onClick={() => setConducted((current) => [...current, plannedActivitiesSnapshot[0] ?? "Guided practice activity"])}><Icon glyph="+" /> Add conducted activity</button></div></div></div></Panel>
          <Panel title="Lesson performance"><div className="lesson-performance-grid"><div><span>Measurable result</span><strong>{resultSummary ?? "Not recorded"}</strong><span className="table-secondary">Result entry UI arrives with the next milestone</span></div></div></Panel>
        </div>
        <div className="lesson-side">
          <Panel title="Teacher observations"><label className="field"><span>What did you observe?</span><textarea value={observation} onChange={(event) => setObservation(event.target.value)} rows={7} /></label><div className="field-helper">This note stays in the staff record and is not included in the parent report by default.</div></Panel>
          <Panel title="Take-home activity" action={<label htmlFor="takehome-toggle" className="toggle"><span className="sr-only">Issue take-home activity</span><input id="takehome-toggle" type="checkbox" checked={takeHome} onChange={(event) => setTakeHome(event.target.checked)} /><span aria-hidden="true" /></label>}><div className="takehome-heading"><div className="takehome-icon">▤</div><div><strong>{TAKE_HOME.templateTitle}</strong><span>{TAKE_HOME.objective}</span></div></div><ol className="instruction-list">{TAKE_HOME.instructions.map((instruction) => <li key={instruction}>{instruction}</li>)}</ol><div className="takehome-footer"><span>Suggested duration</span><strong>{TAKE_HOME.suggestedDuration}</strong></div></Panel>
        </div>
      </div>
      {error ? <p role="alert" className="table-secondary">{error}</p> : null}
      <div className="lesson-save-bar"><span>{isCompleted ? "Lesson record saved · Curriculum progress updated" : "Complete the lesson to save the actual session record"}</span><div>{isCompleted ? <StatusPill tone="teal">Next lesson available</StatusPill> : null}<Button variant="primary" onClick={complete}>{isCompleted ? "Save changes" : "Complete lesson"}</Button></div></div>
    </div>
  );
}
