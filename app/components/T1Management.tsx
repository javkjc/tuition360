"use client";

import Link from "next/link";
import { useState } from "react";
import type { FormEvent } from "react";
import { enrolmentsForStudent, guardiansForStudent, staffName } from "../data/selectors";
import { curriculumDefinitions } from "../data/selectors";
import { contentVersionStatusLabel, enrolmentStatusLabel, enrolmentStatusTone } from "../lib/domain/status-labels";
import { useEduTrackDatabase, useEduTrackService, useTuition360Mode, useTuition360Permission } from "../hooks/edu-track";
import type { EnrolmentStatus, Student } from "../lib/domain/types";
import type { CreateStudentInput } from "../services/edu-track-service";
import { checkStudentExists } from "../data/students-list";
import { Button, Icon, Panel, StatusPill } from "./ui";

type StudentFormValues = CreateStudentInput;

const EMPTY_STUDENT: StudentFormValues = {
  name: "",
  dateOfBirth: "",
  schoolLevel: "",
  assignedTeacherId: "",
  notes: "",
};

export function StudentProfileForm({ student, onComplete, onCancel }: { student?: Student; onComplete?: () => void; onCancel?: () => void }) {
  const db = useEduTrackDatabase();
  const service = useEduTrackService();
  const mode = useTuition360Mode();
  const [values, setValues] = useState<StudentFormValues>(() => student ? {
    name: student.name,
    dateOfBirth: student.dateOfBirth,
    schoolLevel: student.schoolLevel,
    assignedTeacherId: student.assignedTeacherId,
    notes: student.notes,
  } : { ...EMPTY_STUDENT, assignedTeacherId: db.staffUsers[0]?.id ?? "" });
  const [errors, setErrors] = useState<Partial<Record<keyof StudentFormValues, string>>>({});
  const [submitError, setSubmitError] = useState("");
  const [saving, setSaving] = useState(false);

  const update = (field: keyof StudentFormValues, value: string) => setValues((current) => ({ ...current, [field]: value }));

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors: Partial<Record<keyof StudentFormValues, string>> = {};
    if (!values.name.trim()) nextErrors.name = "Enter the student's name.";
    if (!values.dateOfBirth) nextErrors.dateOfBirth = "Enter a date of birth.";
    if (!values.assignedTeacherId) nextErrors.assignedTeacherId = "Select an assigned teacher.";
    setErrors(nextErrors);
    setSubmitError("");
    if (Object.keys(nextErrors).length > 0) return;
    setSaving(true);
    try {
      // Production mode no longer holds the full roster in memory, so the
      // best-effort duplicate check inside edu-track-service.ts only sees
      // whatever's currently loaded there. This authoritative server check
      // is additive — it doesn't change what edu-track-service.ts does.
      if (mode === "production") {
        const duplicate = await checkStudentExists(values.name.trim(), values.dateOfBirth, student?.id);
        if (duplicate) {
          setSubmitError("A student with this name and date of birth already exists.");
          setSaving(false);
          return;
        }
      }
      if (student) service.updateStudent(student.id, values);
      else service.createStudent(values);
      onComplete?.();
    } catch (error: unknown) {
      setSubmitError(error instanceof Error ? error.message : "Student could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="t1-form" onSubmit={submit} noValidate>
      {submitError ? <div className="form-error" role="alert">{submitError}</div> : null}
      <div className="session-fields">
        <label className="field"><span>Full name</span><input value={values.name} onChange={(event) => update("name", event.target.value)} aria-invalid={Boolean(errors.name)} />{errors.name ? <small className="field-error">{errors.name}</small> : null}</label>
        <label className="field"><span>Date of birth</span><input type="date" value={values.dateOfBirth} onChange={(event) => update("dateOfBirth", event.target.value)} aria-invalid={Boolean(errors.dateOfBirth)} />{errors.dateOfBirth ? <small className="field-error">{errors.dateOfBirth}</small> : null}</label>
        <label className="field"><span>School level</span><input value={values.schoolLevel} onChange={(event) => update("schoolLevel", event.target.value)} placeholder="e.g. Primary 1" /></label>
        <label className="field"><span>Assigned teacher</span><select value={values.assignedTeacherId} onChange={(event) => update("assignedTeacherId", event.target.value)} aria-invalid={Boolean(errors.assignedTeacherId)}><option value="">Select teacher</option>{db.staffUsers.map((staff) => <option key={staff.id} value={staff.id}>{staff.name}</option>)}</select>{errors.assignedTeacherId ? <small className="field-error">{errors.assignedTeacherId}</small> : null}</label>
      </div>
      <label className="field field-wide"><span>Notes</span><textarea rows={3} value={values.notes} onChange={(event) => update("notes", event.target.value)} placeholder="Optional profile context" /></label>
      <div className="t1-form-actions"><Button type="submit" variant="primary" disabled={saving}>{saving ? "Saving…" : student ? "Save changes" : "Create student"}</Button>{onCancel ? <Button type="button" onClick={onCancel}>Cancel</Button> : null}</div>
    </form>
  );
}

export function GuardianManager({ studentId }: { studentId: string }) {
  const db = useEduTrackDatabase();
  const service = useEduTrackService();
  const linked = guardiansForStudent(db, studentId);
  const canManage = useTuition360Permission("students.manage");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [existingId, setExistingId] = useState("");
  const [values, setValues] = useState({ name: "", relationship: "", email: "", phone: "", isPrimary: linked.length === 0 });
  const [error, setError] = useState("");
  const primaryGuardianId = db.studentGuardians.find((link) => link.studentId === studentId && link.isPrimary)?.guardianId;

  const openNew = () => {
    setEditingId(null);
    setValues({ name: "", relationship: "", email: "", phone: "", isPrimary: linked.length === 0 });
    setError("");
    setFormOpen(true);
  };

  const openEdit = (guardianId: string) => {
    const guardian = db.guardians.find((item) => item.id === guardianId);
    if (!guardian) return;
    setEditingId(guardianId);
    setValues({ name: guardian.name, relationship: guardian.relationship, email: guardian.email, phone: guardian.phone, isPrimary: false });
    setError("");
    setFormOpen(true);
  };

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      if (editingId) service.updateGuardian(studentId, editingId, values);
      else service.addGuardian(studentId, values);
      setFormOpen(false);
      setError("");
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : "Guardian could not be saved.");
    }
  };

  const linkExisting = () => {
    if (!existingId) return;
    try {
      service.linkExistingGuardian(studentId, existingId, linked.length === 0);
      setExistingId("");
      setError("");
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : "Guardian could not be linked.");
    }
  };

  const unlink = (guardianId: string) => {
    try {
      service.unlinkGuardian(studentId, guardianId);
      setError("");
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : "Guardian could not be unlinked.");
    }
  };

  const available = db.guardians.filter((guardian) => !linked.some((item) => item.id === guardian.id));
  return (
    <Panel title="Guardians and contacts" eyebrow={`${linked.length} associated`} action={canManage ? <Button variant="secondary" size="compact" onClick={openNew}>Add guardian <Icon glyph="+" /></Button> : undefined}>
      {error ? <div className="form-error t1-panel-message" role="alert">{error}</div> : null}
      {linked.length === 0 ? <div className="empty-inline"><strong>No guardians on file</strong><p>{canManage ? "Add a primary contact before sharing a report." : "No contact is associated with this student."}</p></div> : <div className="t1-record-list">{linked.map((guardian) => <div className="t1-record-row" key={guardian.id}><div className="avatar avatar-small">{guardian.name.slice(0, 1).toUpperCase()}</div><div className="row-copy"><strong>{guardian.name}</strong><span>{guardian.id === primaryGuardianId ? "Primary contact · " : ""}{guardian.relationship} · {guardian.email || "No email"} · {guardian.phone || "No phone"}</span></div>{canManage ? <div className="t1-inline-actions">{guardian.id !== primaryGuardianId ? <Button size="compact" variant="ghost" onClick={() => { try { service.linkExistingGuardian(studentId, guardian.id, true); setError(""); } catch (caught: unknown) { setError(caught instanceof Error ? caught.message : "Primary contact could not be updated."); } }}>Make primary</Button> : null}<Button size="compact" variant="ghost" onClick={() => openEdit(guardian.id)}>Edit</Button><Button size="compact" variant="ghost" onClick={() => unlink(guardian.id)}>Remove</Button></div> : null}</div>)}</div>}
      {canManage && available.length > 0 ? <div className="t1-link-row"><label className="field"><span>Link existing contact</span><select value={existingId} onChange={(event) => setExistingId(event.target.value)}><option value="">Select a contact</option>{available.map((guardian) => <option key={guardian.id} value={guardian.id}>{guardian.name} · {guardian.relationship}</option>)}</select></label><Button type="button" size="compact" onClick={linkExisting} disabled={!existingId}>Link</Button></div> : null}
      {canManage && formOpen ? <form className="t1-form t1-subform" onSubmit={save}><div className="overline">{editingId ? "Edit contact" : "New contact"}</div><div className="session-fields"><label className="field"><span>Name</span><input required value={values.name} onChange={(event) => setValues((current) => ({ ...current, name: event.target.value }))} /></label><label className="field"><span>Relationship</span><input required value={values.relationship} onChange={(event) => setValues((current) => ({ ...current, relationship: event.target.value }))} /></label><label className="field"><span>Email</span><input type="email" value={values.email} onChange={(event) => setValues((current) => ({ ...current, email: event.target.value }))} /></label><label className="field"><span>Phone</span><input value={values.phone} onChange={(event) => setValues((current) => ({ ...current, phone: event.target.value }))} /></label></div>{!editingId ? <label className="check-field"><input type="checkbox" checked={values.isPrimary} onChange={(event) => setValues((current) => ({ ...current, isPrimary: event.target.checked }))} /><span>Primary contact</span></label> : null}<div className="t1-form-actions"><Button type="submit" variant="primary">Save contact</Button><Button type="button" onClick={() => setFormOpen(false)}>Cancel</Button></div></form> : null}
    </Panel>
  );
}

export function EnrolmentManager({ studentId }: { studentId: string }) {
  const db = useEduTrackDatabase();
  const service = useEduTrackService();
  const canManage = useTuition360Permission("enrolments.manage");
  const definitions = curriculumDefinitions(db);
  const [curriculumId, setCurriculumId] = useState(definitions[0]?.id ?? "");
  const versions = db.curriculumVersions.filter((version) => version.definitionId === curriculumId && version.status === "published");
  const [versionId, setVersionId] = useState(versions[0]?.id ?? "");
  const [startDate, setStartDate] = useState("");
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const history = [...enrolmentsForStudent(db, studentId)].reverse();

  const changeCurriculum = (value: string) => {
    setCurriculumId(value);
    setVersionId(db.curriculumVersions.find((version) => version.definitionId === value && version.status === "published")?.id ?? "");
  };

  const create = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      service.createEnrolment({ studentId, curriculumId, curriculumVersionId: versionId, startDate: startDate || null });
      setOpen(false);
      setStartDate("");
      setError("");
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : "Enrolment could not be created.");
    }
  };

  return (
    <Panel title="Enrolment history" eyebrow={`${history.length} records`} action={canManage ? <Button variant="secondary" size="compact" onClick={() => setOpen((current) => !current)}>{open ? "Close" : "New enrolment"} <Icon glyph={open ? "×" : "+"} /></Button> : undefined}>
      {error ? <div className="form-error t1-panel-message" role="alert">{error}</div> : null}
      {history.length === 0 ? <div className="empty-inline"><strong>No enrolments yet</strong><p>Create the first enrolment and pin it to an exact curriculum version.</p></div> : <div className="t1-record-list">{history.map((detail) => <div className="t1-record-row t1-enrolment-row" key={detail.enrolment.id}><div className="row-copy"><strong>{detail.curriculumDefinition?.name ?? "Curriculum"} <span className="table-secondary">v{detail.curriculumVersion.versionNumber}</span></strong><span>{detail.enrolment.startDate ?? "No start date"} · {enrolmentStatusLabel(detail.enrolment.status)}{detail.enrolment.completedAt ? ` · completed ${detail.enrolment.completedAt.slice(0, 10)}` : ""}</span></div><StatusPill tone={enrolmentStatusTone(detail.enrolment.status)}>{enrolmentStatusLabel(detail.enrolment.status)}</StatusPill><Link className="button button-ghost button-compact" href={`/students/${studentId}/enrolments/${detail.enrolment.id}`} aria-label={`Open ${detail.curriculumDefinition?.name ?? "enrolment"} history`}>Open <Icon glyph="→" /></Link></div>)}</div>}
      {canManage && open ? <form className="t1-form t1-subform" onSubmit={create}><div className="overline">Pin a curriculum version</div><div className="session-fields"><label className="field"><span>Curriculum</span><select value={curriculumId} onChange={(event) => changeCurriculum(event.target.value)}>{definitions.map((definition) => <option key={definition.id} value={definition.id}>{definition.name}</option>)}</select></label><label className="field"><span>Curriculum version</span><select value={versionId} onChange={(event) => setVersionId(event.target.value)}>{versions.map((version) => <option key={version.id} value={version.id}>v{version.versionNumber} · {contentVersionStatusLabel(version.status)}</option>)}</select></label><label className="field"><span>Start date</span><input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} /></label></div><p className="field-helper">The selected version is retained even when a newer version becomes current.</p><div className="t1-form-actions"><Button type="submit" variant="primary" disabled={!versionId}>Create enrolment</Button></div></form> : null}
    </Panel>
  );
}

export function EnrolmentStatusEditor({ enrolmentId, initialStatus, startDate: initialStartDate, expectedCompletionDate: initialExpectedDate }: { enrolmentId: string; initialStatus: EnrolmentStatus; startDate: string | null; expectedCompletionDate: string | null }) {
  const service = useEduTrackService();
  const canManage = useTuition360Permission("enrolments.manage");
  const [status, setStatus] = useState(initialStatus);
  const [startDate, setStartDate] = useState(initialStartDate ?? "");
  const [expectedDate, setExpectedDate] = useState(initialExpectedDate ?? "");
  const [message, setMessage] = useState("");
  const save = () => {
    try {
      service.updateEnrolment(enrolmentId, { status, startDate: startDate || null, expectedCompletionDate: expectedDate || null });
      setMessage("Saved");
    } catch (caught: unknown) {
      setMessage(caught instanceof Error ? caught.message : "Enrolment could not be updated.");
    }
  };
  if (!canManage) return null;
  return <div className="t1-status-editor"><label className="field"><span>Status</span><select value={status} onChange={(event) => { const value = event.target.value; if (isEnrolmentStatus(value)) setStatus(value); }}><option value="recommended">Recommended</option><option value="parent_accepted">Parent accepted</option><option value="enrolled">Enrolled</option>{status === "in_progress" ? <option value="in_progress">In progress</option> : null}<option value="cancelled">Cancelled</option></select>{status !== "in_progress" ? <span className="field-helper">Use &quot;Start delivery&quot; on the enrolment to begin lesson delivery — it creates the lesson sessions and reviews.</span> : null}</label><label className="field"><span>Start date</span><input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} /></label><label className="field"><span>Expected completion</span><input type="date" value={expectedDate} onChange={(event) => setExpectedDate(event.target.value)} /></label><Button variant="secondary" onClick={save}>Save</Button>{message ? <span className="field-helper" role="status">{message}</span> : null}</div>;
}

export function StudentOperations({ student }: { student: Student }) {
  const db = useEduTrackDatabase();
  const canManage = useTuition360Permission("students.manage");
  const [editing, setEditing] = useState(false);
  return <><Panel title="Student profile" eyebrow="Identity and assignment" action={canManage ? <Button size="compact" variant="secondary" onClick={() => setEditing((current) => !current)}>{editing ? "Close" : "Edit profile"}</Button> : undefined}>{editing ? <StudentProfileForm student={student} onComplete={() => setEditing(false)} onCancel={() => setEditing(false)} /> : <div className="record-grid t1-profile-grid"><div><span>Full name</span><strong>{student.name}</strong></div><div><span>Date of birth</span><strong>{student.dateOfBirth}</strong></div><div><span>School level</span><strong>{student.schoolLevel || "—"}</strong></div><div><span>Assigned teacher</span><strong>{staffName(db, student.assignedTeacherId)}</strong></div><div className="t1-profile-notes"><span>Notes</span><strong>{student.notes || "No notes recorded"}</strong></div></div>}</Panel><GuardianManager studentId={student.id} /><EnrolmentManager studentId={student.id} /></>;
}

function isEnrolmentStatus(value: string): value is EnrolmentStatus {
  return value === "recommended" || value === "parent_accepted" || value === "enrolled" || value === "in_progress" || value === "completed" || value === "cancelled";
}
