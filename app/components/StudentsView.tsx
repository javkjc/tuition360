"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { buildStudentRows } from "../data/selectors";
import { useEduTrackDatabase } from "../hooks/edu-track";
import { PageHeader } from "./AppShell";
import { Button, Icon, Panel, ProgressBar, StatusPill } from "./ui";

export function StudentsView() {
  const db = useEduTrackDatabase();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All students");
  const rows = useMemo(() => buildStudentRows(db), [db]);
  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return rows.filter((row) => {
      const matchesQuery =
        !normalized ||
        row.student.id.toLowerCase().includes(normalized) ||
        row.student.initial.toLowerCase().includes(normalized);
      const matchesFilter =
        filter === "All students" || row.statusBucket === filter;
      return matchesQuery && matchesFilter;
    });
  }, [filter, query, rows]);

  const openStudent = (studentId: string) => router.push(`/students/${studentId}`);

  return (
    <div className="page-stack">
      <PageHeader eyebrow="Workspace / Students" title="Students" description="Find a student, review their full journey, and take the next appropriate action." />
      <Panel className="table-panel">
        <div className="filter-bar">
          <label className="search-field"><Icon glyph="⌕" /><span className="sr-only">Search students</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search student ID or initial" /></label>
          <label className="select-field"><span className="sr-only">Filter students</span><select value={filter} onChange={(event) => setFilter(event.target.value)}><option>All students</option><option>Awaiting action</option><option>Active</option><option>Completed</option></select><Icon glyph="⌄" /></label>
        </div>
        <div className="table-meta"><span>Showing {filtered.length} of {rows.length} students</span></div>
        {filtered.length > 0 ? (
          <div className="responsive-table-wrap">
            <table className="data-table">
              <caption className="sr-only">Students and current curriculum progress</caption>
              <thead><tr><th>Student</th><th>Age</th><th>Programme</th><th>Stage</th><th>Progress</th><th>Latest activity</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>{filtered.map((row) => <StudentRow key={row.student.id} row={row} onOpen={() => openStudent(row.student.id)} />)}</tbody>
            </table>
          </div>
        ) : <EmptyRows />}
        <div className="table-footer"><span>Showing {filtered.length} records</span><div className="pagination"><Button variant="secondary" size="compact" disabled aria-label="Previous page"><Icon glyph="‹" /></Button><span className="page-number is-current">1</span><Button variant="secondary" size="compact" disabled aria-label="Next page"><Icon glyph="›" /></Button></div></div>
      </Panel>
    </div>
  );
}

function StudentRow({ row, onOpen }: { row: ReturnType<typeof buildStudentRows>[number]; onOpen: () => void }) {
  return <tr className="clickable-row" onClick={onOpen} tabIndex={0} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") onOpen(); }}>
    <td data-label="Student"><div className="student-cell"><div className="avatar avatar-small">{row.student.initial}</div><div><strong>Student {row.student.initial}</strong><span>{row.student.id}</span></div></div></td>
    <td data-label="Age">{row.ageLabel}</td>
    <td data-label="Programme"><span className="table-primary">{row.programmeLabel}</span>{row.programmeCode ? <span className="table-secondary">{row.programmeCode}</span> : null}</td>
    <td data-label="Stage"><StatusPill tone={row.stageTone}>{row.stageLabel}</StatusPill></td>
    <td data-label="Progress"><div className="table-progress"><ProgressBar value={row.progressPercent} label={`${row.progressPercent}%`} /></div></td>
    <td data-label="Latest activity"><span className="table-secondary">{row.latestActivitySummary}</span></td>
    <td className="row-action"><Button variant="ghost" size="compact" aria-label={`Open Student ${row.student.initial}`} onClick={(event) => { event.stopPropagation(); onOpen(); }}><Icon glyph="›" /></Button></td>
  </tr>;
}

function EmptyRows() {
  return <div className="empty-table"><div className="empty-mark">—</div><strong>No students match your filters.</strong><span>Try a different initial, ID, or status.</span></div>;
}
