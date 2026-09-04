"use client";

import Link from "next/link";
import { useState } from "react";
import { takeHomeContext } from "./TakeHomeSupport";
import { useEduTrackDatabase } from "../hooks/edu-track";
import { ContextualNavigation, PageHeader } from "./AppShell";
import { Panel, StatusPill } from "./ui";
import type { TakeHomeAssignment } from "../lib/domain/types";

type AssignmentFilter = "all" | TakeHomeAssignment["status"];

function statusTone(status: TakeHomeAssignment["status"]): "teal" | "blue" {
  return status === "completed" ? "teal" : "blue";
}

export function AssignmentsView() {
  const database = useEduTrackDatabase();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<AssignmentFilter>("all");
  const normalizedQuery = query.trim().toLowerCase();
  const assignments = database.takeHomeAssignments
    .filter((assignment) => filter === "all" || assignment.status === filter)
    .filter((assignment) => {
      if (!normalizedQuery) return true;
      const context = takeHomeContext(database, assignment);
      return [context.student?.name, context.student?.id, context.curriculum?.name, context.lesson?.title, assignment.title, assignment.instructions]
        .some((value) => value?.toLowerCase().includes(normalizedQuery));
    })
    .sort((left, right) => right.assignedAt.localeCompare(left.assignedAt));
  const activeCount = database.takeHomeAssignments.filter((assignment) => assignment.status === "assigned").length;
  const completedCount = database.takeHomeAssignments.filter((assignment) => assignment.status === "completed").length;
  return (
    <div className="page-stack">
      <ContextualNavigation items={[{ label: "Take-home" }]} backHref="/dashboard" backLabel="Back to dashboard" />
      <PageHeader eyebrow="Workspace / Take-home" title="Take-home support" description="Optional teacher-issued work connected to delivered lessons." />
      <div className="student-summary-strip"><div className="summary-item"><span>Active work</span><strong>{activeCount}</strong><small>Awaiting completion</small></div><div className="summary-item"><span>Completed work</span><strong>{completedCount}</strong><small>Historical records</small></div><div className="summary-item"><span>Total assignments</span><strong>{database.takeHomeAssignments.length}</strong><small>Across all curricula</small></div></div>
      <Panel title="Assignments" eyebrow="Teacher-managed operational support">
        <div className="list-toolbar"><label className="field search-field"><span className="sr-only">Search take-home work</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search student, lesson or assignment" /></label><div className="filter-group" aria-label="Filter take-home work"><button type="button" className={filter === "all" ? "is-active" : ""} onClick={() => setFilter("all")}>All</button><button type="button" className={filter === "assigned" ? "is-active" : ""} onClick={() => setFilter("assigned")}>Active</button><button type="button" className={filter === "completed" ? "is-active" : ""} onClick={() => setFilter("completed")}>Completed</button></div></div>
        {assignments.length === 0 ? <div className="empty-inline"><strong>{database.takeHomeAssignments.length === 0 ? "No take-home work yet" : "No assignments match this view"}</strong><p>{database.takeHomeAssignments.length === 0 ? "Open a delivered lesson to add optional student-specific work." : "Try a different search or status filter."}</p></div> : <div className="data-table-wrap"><table className="data-table"><thead><tr><th scope="col">Student</th><th scope="col">Assignment</th><th scope="col">Lesson context</th><th scope="col">Curriculum</th><th scope="col">Status</th><th scope="col">Assigned</th><th scope="col"><span className="sr-only">Open</span></th></tr></thead><tbody>{assignments.map((assignment) => <AssignmentRow key={assignment.id} assignment={assignment} />)}</tbody></table></div>}
      </Panel>
    </div>
  );
}

function AssignmentRow({ assignment }: { assignment: TakeHomeAssignment }) {
  const database = useEduTrackDatabase();
  const context = takeHomeContext(database, assignment);
  return <tr><td data-label="Student"><strong>{context.student?.name ?? assignment.studentId}</strong><span className="table-secondary">{assignment.studentId}</span></td><td data-label="Assignment"><Link href={`/assignments/${assignment.id}`} className="table-link">{assignment.title || "Take-home assignment"}</Link><span className="table-secondary">{assignment.instructions.slice(0, 90)}{assignment.instructions.length > 90 ? "…" : ""}</span></td><td data-label="Lesson">{context.lesson ? `Lesson ${context.lesson.lessonOrder}: ${context.lesson.title}` : "—"}</td><td data-label="Curriculum">{context.curriculum ? `${context.curriculum.name} · v${context.version?.versionNumber ?? "?"}` : "—"}</td><td data-label="Status"><StatusPill tone={statusTone(assignment.status)}>{assignment.status}</StatusPill></td><td data-label="Assigned">{assignment.assignedAt.slice(0, 10)}</td><td className="row-action"><Link href={`/assignments/${assignment.id}`} className="icon-button" aria-label={`Open ${assignment.title || "take-home assignment"}`}><span aria-hidden="true">›</span></Link></td></tr>;
}
