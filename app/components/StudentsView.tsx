import { useMemo, useState } from "react";
import type { StudentRecord } from "../lib/demoData";
import { Button, Icon, Panel, ProgressBar, StatusPill } from "./ui";
import { PageHeader } from "./AppShell";

export function StudentsView({ students, onOpenStudent }: { students: StudentRecord[]; onOpenStudent: (id: string) => void }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All students");
  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return students.filter((student) => {
      const matchesQuery = !normalized || student.id.toLowerCase().includes(normalized) || student.initial.toLowerCase().includes(normalized);
      const matchesFilter = filter === "All students" || (filter === "Awaiting action" && student.status === "Awaiting action") || (filter === "Active journeys" && student.status === "Active") || (filter === "Completed" && student.status === "Completed");
      return matchesQuery && matchesFilter;
    });
  }, [filter, query, students]);

  return (
    <div className="page-stack">
      <PageHeader eyebrow="Workspace / Students" title="Students" description="Find a student, review their full journey, and take the next appropriate action." action={<Button variant="primary"><Icon glyph="+" /> Add student</Button>} />
      <Panel className="table-panel">
        <div className="filter-bar">
          <label className="search-field"><Icon glyph="⌕" /><span className="sr-only">Search students</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search student ID or initial" /></label>
          <label className="select-field"><span className="sr-only">Filter students</span><select value={filter} onChange={(event) => setFilter(event.target.value)}><option>All students</option><option>Awaiting action</option><option>Active journeys</option><option>Completed</option></select><Icon glyph="⌄" /></label>
          <Button variant="secondary"><Icon glyph="≡" /> More filters</Button>
        </div>
        <div className="table-meta"><span>Showing {filtered.length} of {students.length} students</span><span className="table-meta-right">Updated a few moments ago</span></div>
        {filtered.length > 0 ? (
          <div className="responsive-table-wrap">
            <table className="data-table">
              <caption className="sr-only">Students and current curriculum progress</caption>
              <thead><tr><th>Student</th><th>Age</th><th>Programme</th><th>Stage</th><th>Progress</th><th>Latest activity</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>{filtered.map((student) => <StudentRow key={student.id} student={student} onOpen={() => onOpenStudent(student.id)} />)}</tbody>
            </table>
          </div>
        ) : <EmptyRows />}
        <div className="table-footer"><span>Showing {filtered.length} records</span><div className="pagination"><Button variant="secondary" size="compact" disabled><Icon glyph="‹" /></Button><span className="page-number is-current">1</span><Button variant="secondary" size="compact" disabled><Icon glyph="›" /></Button></div></div>
      </Panel>
    </div>
  );
}

function StudentRow({ student, onOpen }: { student: StudentRecord; onOpen: () => void }) {
  return <tr className="clickable-row" onClick={onOpen} tabIndex={0} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") onOpen(); }}>
    <td data-label="Student"><div className="student-cell"><div className="avatar avatar-small">{student.initial}</div><div><strong>Student {student.initial}</strong><span>{student.id}</span></div></div></td>
    <td data-label="Age">{student.age}</td>
    <td data-label="Programme"><span className="table-primary">{student.curriculum}</span><span className="table-secondary">{student.curriculumCode}</span></td>
    <td data-label="Stage"><StatusPill tone={student.stageTone}>{student.stage}</StatusPill></td>
    <td data-label="Progress"><div className="table-progress"><ProgressBar value={student.progress} label={`${student.progress}%`} /></div></td>
    <td data-label="Latest activity"><span className="table-secondary">{student.latestActivity}</span></td>
    <td className="row-action"><Button variant="ghost" size="compact" aria-label={`Open Student ${student.initial}`} onClick={(event) => { event.stopPropagation(); onOpen(); }}><Icon glyph="›" /></Button></td>
  </tr>;
}

function EmptyRows() {
  return <div className="empty-table"><div className="empty-mark">—</div><strong>No students match your filters.</strong><span>Try a different initial, ID, or status.</span></div>;
}
