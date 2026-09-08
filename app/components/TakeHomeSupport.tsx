"use client";

import Link from "next/link";
import { useState } from "react";
import type { EduTrackDatabase } from "../data/storage";
import { useEduTrackDatabase, useEduTrackService, useTuition360Permission } from "../hooks/edu-track";
import type { TakeHomeNote } from "../lib/domain/types";
import { Button, Icon, Panel } from "./ui";

export function takeHomeNoteContext(database: EduTrackDatabase, note: TakeHomeNote) {
  const student = database.students.find((item) => item.id === note.studentId);
  const enrolment = database.enrolments.find((item) => item.id === note.enrolmentId);
  const version = enrolment ? database.curriculumVersions.find((item) => item.id === enrolment.curriculumVersionId) : null;
  const curriculum = version ? database.curriculumDefinitions.find((item) => item.id === version.definitionId) : null;
  const lesson = database.lessonSessions.find((item) => item.id === note.lessonSessionId);
  return {
    student,
    enrolment,
    curriculum,
    version,
    lesson,
  };
}

function dateLabel(value: string): string {
  return value.slice(0, 10);
}

export function LessonTakeHomePanel({ lessonSessionId }: { lessonSessionId: string }) {
  const database = useEduTrackDatabase();
  const service = useEduTrackService();
  const canManage = useTuition360Permission("take_home_notes.manage");
  const lesson = database.lessonSessions.find((item) => item.id === lessonSessionId) ?? null;
  const notes = database.takeHomeNotes
    .filter((item) => item.lessonSessionId === lessonSessionId)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  const enrolment = lesson ? database.enrolments.find((item) => item.id === lesson.enrolmentId) ?? null : null;
  const [draft, setDraft] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const editable = canManage && enrolment?.status !== "completed" && enrolment?.status !== "cancelled";

  const addNote = async () => {
    if (busy || !lesson || !draft.trim()) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const result = await service.addTakeHomeNote(lesson.id, { note: draft });
      if (!result) {
        setError("The take-home note could not be saved. Please try again.");
        return;
      }
      setDraft("");
      setFeedback("Take-home note added");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not add take-home note");
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (note: TakeHomeNote) => {
    setEditingId(note.id);
    setEditingText(note.note);
    setError(null);
    setFeedback(null);
  };

  const saveEdit = async () => {
    if (busy || !editingId || !editingText.trim()) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const result = await service.editTakeHomeNote(editingId, { note: editingText });
      if (!result) {
        setError("The take-home note edit could not be saved. Please try again.");
        return;
      }
      setEditingId(null);
      setFeedback("Take-home note updated");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update take-home note");
    } finally {
      setBusy(false);
    }
  };

  if (!lesson) return null;
  return (
    <Panel title="Take-home notes" eyebrow="Optional notes after this lesson">
      {notes.length === 0 ? <div className="empty-inline"><strong>No take-home notes recorded</strong><p>Lesson delivery and take-home notes are separate. Add a note only when it is useful for this student.</p></div> : (
        <div className="takehome-history">
          {notes.map((note) => editingId === note.id ? (
            <div key={note.id} className="takehome-editor">
              <label className="field"><span>Note</span><textarea value={editingText} maxLength={4000} onChange={(event) => setEditingText(event.target.value)} rows={4} required /></label>
              <div className="header-actions"><Button variant="ghost" onClick={() => setEditingId(null)} disabled={busy}>Cancel</Button><Button variant="primary" onClick={saveEdit} disabled={busy || !editingText.trim()}>{busy ? "Saving…" : "Save note"}</Button></div>
            </div>
          ) : (
            <div key={note.id} className="takehome-summary">
              <p className="takehome-instructions">{note.note}</p>
              <div className="takehome-footer"><span>Added {dateLabel(note.createdAt)}{note.updatedAt !== note.createdAt ? ` · Edited ${dateLabel(note.updatedAt)}` : ""}</span>{editable ? <Button variant="secondary" size="compact" onClick={() => startEdit(note)}>Edit</Button> : null}</div>
            </div>
          ))}
        </div>
      )}
      {editable && lesson.status !== "upcoming" ? (
        <div className="takehome-editor">
          <label className="field"><span>Add a note</span><textarea value={draft} maxLength={4000} onChange={(event) => setDraft(event.target.value)} rows={4} placeholder="What should the student practise at home?" /></label>
          <div className="header-actions"><Button variant="primary" onClick={addNote} disabled={busy || !draft.trim()}>{busy ? "Saving…" : "Add note"}</Button></div>
        </div>
      ) : !editable ? null : <span className="table-secondary">Take-home notes can be added after the lesson is delivered.</span>}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {feedback ? <p className="field-helper" role="status" aria-live="polite">{feedback}</p> : null}
    </Panel>
  );
}

export function StudentTakeHomePanel({ studentId }: { studentId: string }) {
  const database = useEduTrackDatabase();
  const notes = database.takeHomeNotes.filter((note) => note.studentId === studentId).sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  const recent = notes.slice(0, 4);
  return (
    <Panel title="Take-home notes" eyebrow={`${notes.length} note${notes.length === 1 ? "" : "s"}`}>
      {recent.length === 0 ? <div className="empty-inline"><strong>No take-home notes yet</strong><p>Notes added after lessons will appear here.</p></div> : <div className="takehome-history">{recent.map((note) => <TakeHomeHistoryRow key={note.id} note={note} />)}</div>}
    </Panel>
  );
}

export function EnrolmentTakeHomePanel({ enrolmentId, studentId }: { enrolmentId: string; studentId?: string }) {
  const database = useEduTrackDatabase();
  const notes = database.takeHomeNotes.filter((note) => note.enrolmentId === enrolmentId && (!studentId || note.studentId === studentId)).sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  return (
    <Panel title="Take-home history" eyebrow={`${notes.length} note${notes.length === 1 ? "" : "s"}`}>
      {notes.length === 0 ? <div className="empty-inline"><strong>No take-home notes recorded</strong><p>Optional teacher notes for this curriculum will appear here.</p></div> : <div className="takehome-history">{notes.map((note) => <TakeHomeHistoryRow key={note.id} note={note} />)}</div>}
    </Panel>
  );
}

function TakeHomeHistoryRow({ note }: { note: TakeHomeNote }) {
  const database = useEduTrackDatabase();
  const context = takeHomeNoteContext(database, note);
  const lessonHref = context.lesson && context.enrolment
    ? `/students/${note.studentId}/enrolments/${note.enrolmentId}/lessons/${context.lesson.id}`
    : null;
  const row = <div className="row-copy"><strong>{note.note.slice(0, 90)}{note.note.length > 90 ? "…" : ""}</strong><span>{context.lesson ? `Lesson ${context.lesson.lessonOrder}: ${context.lesson.title}` : "Lesson context unavailable"} · {dateLabel(note.createdAt)}</span></div>;
  return lessonHref
    ? <Link href={lessonHref} className="takehome-history-row"><div className="review-icon">▧</div>{row}<Icon glyph="›" /></Link>
    : <div className="takehome-history-row"><div className="review-icon">▧</div>{row}</div>;
}
