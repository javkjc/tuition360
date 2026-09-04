"use client";

import Link from "next/link";
import { useState } from "react";
import type { EduTrackDatabase } from "../data/storage";
import { useEduTrackDatabase, useEduTrackService, useTuition360Permission } from "../hooks/edu-track";
import type { TakeHomeAssignment } from "../lib/domain/types";
import { Button, Icon, Panel, StatusPill } from "./ui";

export function takeHomeContext(database: EduTrackDatabase, assignment: TakeHomeAssignment) {
  const student = database.students.find((item) => item.id === assignment.studentId);
  const enrolment = database.enrolments.find((item) => item.id === assignment.enrolmentId);
  const version = enrolment ? database.curriculumVersions.find((item) => item.id === enrolment.curriculumVersionId) : null;
  const curriculum = version ? database.curriculumDefinitions.find((item) => item.id === version.definitionId) : null;
  const lesson = database.lessonSessions.find((item) => item.id === assignment.lessonSessionId);
  return {
    student,
    enrolment,
    curriculum,
    version,
    lesson,
  };
}

function dateLabel(value: string | null): string {
  return value ? value.slice(0, 10) : "—";
}

function statusTone(status: TakeHomeAssignment["status"]): "teal" | "blue" {
  return status === "completed" ? "teal" : "blue";
}

export function LessonTakeHomePanel({ lessonSessionId }: { lessonSessionId: string }) {
  const database = useEduTrackDatabase();
  const service = useEduTrackService();
  const canManage = useTuition360Permission("assignments.manage");
  const lesson = database.lessonSessions.find((item) => item.id === lessonSessionId) ?? null;
  const assignment = database.takeHomeAssignments.find((item) => item.lessonSessionId === lessonSessionId) ?? null;
  const enrolment = lesson ? database.enrolments.find((item) => item.id === lesson.enrolmentId) ?? null : null;
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const editable = canManage && enrolment?.status !== "completed" && enrolment?.status !== "cancelled";

  const openCreate = () => {
    const suggestion = lesson?.takeHome;
    setTitle(suggestion?.templateTitle ?? "");
    setInstructions(suggestion?.instructions.join("\n") ?? "");
    setSummary(suggestion?.objective ?? "");
    setError(null);
    setFeedback(null);
    setEditing(true);
  };

  const openEdit = () => {
    if (!assignment) return;
    setTitle(assignment.title ?? "");
    setInstructions(assignment.instructions);
    setSummary(assignment.summary ?? "");
    setError(null);
    setFeedback(null);
    setEditing(true);
  };

  const save = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const result = assignment
        ? await service.updateTakeHomeAssignment(assignment.id, { title, instructions, summary, expectedRevision: assignment.revision })
        : lesson ? await service.createTakeHomeAssignment(lesson.id, { title, instructions, summary }) : null;
      if (!result) {
        setError("Take-home work was not acknowledged by production storage");
        return;
      }
      setEditing(false);
      setFeedback("Take-home work saved");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save take-home work");
    } finally {
      setBusy(false);
    }
  };

  const complete = async () => {
    if (!assignment || busy) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      if (!(await service.completeTakeHomeAssignment(assignment.id, assignment.revision))) {
        setError("Take-home completion was not acknowledged by production storage");
        return;
      }
      setFeedback("Take-home work completed");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not complete take-home work");
    } finally {
      setBusy(false);
    }
  };

  if (!lesson) return null;
  return (
    <Panel title="Take-home support" eyebrow="Optional work after this lesson" action={assignment ? <Link href={`/assignments/${assignment.id}`} className="button button-ghost button-compact">Open assignment <Icon glyph="→" /></Link> : undefined}>
      {assignment ? (
        <div className="takehome-summary">
          <div className="takehome-heading"><div><span className="overline">{assignment.title || "Take-home assignment"}</span><strong>{assignment.status === "completed" ? "Completed" : "Assigned"}</strong></div><StatusPill tone={statusTone(assignment.status)}>{assignment.status}</StatusPill></div>
          <p className="takehome-instructions">{assignment.instructions}</p>
          {assignment.summary ? <p className="field-helper">{assignment.summary}</p> : null}
          <div className="takehome-footer"><span>Assigned {dateLabel(assignment.assignedAt)}</span><div className="header-actions">{editable && assignment.status === "assigned" ? <Button variant="secondary" size="compact" onClick={openEdit}>Edit</Button> : null}{editable && assignment.status === "assigned" ? <Button variant="primary" size="compact" onClick={complete} disabled={busy}>Mark complete</Button> : null}</div></div>
        </div>
      ) : (
        <div className="empty-inline"><strong>No take-home work recorded</strong><p>Lesson delivery and take-home support are separate. Add work only when it is useful for this student.</p>{editable && lesson.status !== "upcoming" ? <Button variant="secondary" size="compact" onClick={openCreate}>Add take-home work</Button> : <span className="table-secondary">Take-home work can be added after the lesson is delivered.</span>}</div>
      )}
      {editing ? <div className="takehome-editor"><label className="field"><span>Title <small>(optional)</small></span><input value={title} maxLength={160} onChange={(event) => setTitle(event.target.value)} /></label><label className="field"><span>Instructions</span><textarea value={instructions} maxLength={6000} onChange={(event) => setInstructions(event.target.value)} rows={6} required /></label><label className="field"><span>Summary <small>(optional)</small></span><textarea value={summary} maxLength={1200} onChange={(event) => setSummary(event.target.value)} rows={3} /></label><div className="header-actions"><Button variant="ghost" onClick={() => setEditing(false)} disabled={busy}>Cancel</Button><Button variant="primary" onClick={save} disabled={busy || !instructions.trim()}>{busy ? "Saving…" : "Save take-home"}</Button></div></div> : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {feedback ? <p className="form-success" role="status" aria-live="polite">{feedback}</p> : null}
    </Panel>
  );
}

export function StudentTakeHomePanel({ studentId }: { studentId: string }) {
  const database = useEduTrackDatabase();
  const assignments = database.takeHomeAssignments.filter((assignment) => assignment.studentId === studentId).sort((left, right) => right.assignedAt.localeCompare(left.assignedAt));
  const active = assignments.filter((assignment) => assignment.status === "assigned");
  const recent = assignments.slice(0, 4);
  return (
    <Panel title="Take-home support" action={<Link href="/assignments" className="button button-ghost button-compact">View all <Icon glyph="→" /></Link>}>
      <div className="takehome-stat-strip"><div><span>Active</span><strong>{active.length}</strong></div><div><span>Completed</span><strong>{assignments.filter((assignment) => assignment.status === "completed").length}</strong></div></div>
      {recent.length === 0 ? <div className="empty-inline"><strong>No take-home work yet</strong><p>Assignments issued after lessons will appear here.</p></div> : <div className="takehome-history">{recent.map((assignment) => <TakeHomeHistoryRow key={assignment.id} assignment={assignment} />)}</div>}
    </Panel>
  );
}

export function EnrolmentTakeHomePanel({ enrolmentId, studentId }: { enrolmentId: string; studentId?: string }) {
  const database = useEduTrackDatabase();
  const assignments = database.takeHomeAssignments.filter((assignment) => assignment.enrolmentId === enrolmentId && (!studentId || assignment.studentId === studentId)).sort((left, right) => right.assignedAt.localeCompare(left.assignedAt));
  return (
    <Panel title="Take-home history" eyebrow={`${assignments.length} assignment${assignments.length === 1 ? "" : "s"}`}>
      {assignments.length === 0 ? <div className="empty-inline"><strong>No take-home work recorded</strong><p>Optional teacher-issued work for this curriculum will appear here.</p></div> : <div className="takehome-history">{assignments.map((assignment) => <TakeHomeHistoryRow key={assignment.id} assignment={assignment} />)}</div>}
    </Panel>
  );
}

function TakeHomeHistoryRow({ assignment }: { assignment: TakeHomeAssignment }) {
  const database = useEduTrackDatabase();
  const context = takeHomeContext(database, assignment);
  return <Link href={`/assignments/${assignment.id}`} className="takehome-history-row"><div className="review-icon">▧</div><div className="row-copy"><strong>{assignment.title || "Take-home assignment"}</strong><span>{context.lesson ? `Lesson ${context.lesson.lessonOrder}: ${context.lesson.title}` : "Lesson context unavailable"} · {dateLabel(assignment.assignedAt)}</span></div><StatusPill tone={statusTone(assignment.status)}>{assignment.status}</StatusPill><Icon glyph="›" /></Link>;
}
