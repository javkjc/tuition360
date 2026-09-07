"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { buildStudentRows } from "../data/selectors";
import { useEduTrackDatabase, useTuition360Permission } from "../hooks/edu-track";
import { usePagination } from "../hooks/use-pagination";
import { PageHeader } from "./AppShell";
import { Button, Icon, Pagination, Panel, ProgressBar, StatusPill } from "./ui";
import { StudentProfileForm } from "./T1Management";

export function StudentsView() {
  const db = useEduTrackDatabase();
  const canManage = useTuition360Permission("students.manage");
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All students");
  const [curriculumFilter, setCurriculumFilter] = useState("All curricula");
  const [showCreate, setShowCreate] = useState(false);
  const rows = useMemo(() => buildStudentRows(db), [db]);
  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return rows.filter((row) => {
      const matchesQuery =
        !normalized ||
        row.student.id.toLowerCase().includes(normalized) ||
        row.student.initial.toLowerCase().includes(normalized) ||
        row.student.name.toLowerCase().includes(normalized);
      const matchesFilter =
        filter === "All students" || row.statusBucket === filter;
      const matchesCurriculum = curriculumFilter === "All curricula" || row.programmeLabel === curriculumFilter;
      return matchesQuery && matchesFilter && matchesCurriculum;
    });
  }, [curriculumFilter, filter, query, rows]);
  const { page, pageCount, pageRows, goToPage } = usePagination(filtered, `${query}|${filter}|${curriculumFilter}`);

  const openStudent = (studentId: string) => router.push(`/students/${studentId}`);

  return (
    <div className="page-stack">
      <PageHeader eyebrow="Workspace / Students" title="Students" description={`${rows.length} student${rows.length === 1 ? "" : "s"} · Find a profile, review the journey, and take the next appropriate action.`} action={canManage ? <Button variant="primary" onClick={() => setShowCreate((current) => !current)}>{showCreate ? "Close" : "Add student"} <Icon glyph={showCreate ? "×" : "+"} /></Button> : undefined} />
      {showCreate && canManage ? <Panel title="Add student" eyebrow="New profile"><StudentProfileForm onComplete={() => setShowCreate(false)} onCancel={() => setShowCreate(false)} /></Panel> : null}
      <Panel className="table-panel">
        <div className="filter-bar">
          <label className="search-field"><Icon glyph="⌕" /><span className="sr-only">Search students</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name or student ID" /></label>
          <label className="select-field"><span className="sr-only">Filter students</span><select value={filter} onChange={(event) => setFilter(event.target.value)}><option>All students</option><option>Awaiting action</option><option>Active</option><option>Completed</option></select><Icon glyph="⌄" /></label>
          <label className="select-field"><span className="sr-only">Filter by curriculum</span><select value={curriculumFilter} onChange={(event) => setCurriculumFilter(event.target.value)}><option>All curricula</option>{[...new Set(rows.map((row) => row.programmeLabel))].filter((label) => label !== "Not assigned" && label !== "Recommendation ready").map((label) => <option key={label}>{label}</option>)}</select><Icon glyph="⌄" /></label>
        </div>
        <div className="table-meta"><span>Showing {filtered.length} of {rows.length} students</span></div>
        {filtered.length > 0 ? (
          <div className="responsive-table-wrap">
            <table className="data-table">
              <caption className="sr-only">Students and current curriculum progress</caption>
              <thead><tr><th>Student</th><th>Age</th><th>Programme</th><th>Stage</th><th>Progress</th><th>Latest activity</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>{pageRows.map((row) => <StudentRow key={row.student.id} row={row} onOpen={() => openStudent(row.student.id)} />)}</tbody>
            </table>
          </div>
        ) : <EmptyRows hasFilters={Boolean(query.trim()) || filter !== "All students" || curriculumFilter !== "All curricula"} />}
        {filtered.length > 0 ? <div className="table-footer"><span>Showing {pageRows.length} of {filtered.length} records</span><Pagination page={page} pageCount={pageCount} onPageChange={goToPage} /></div> : null}
      </Panel>
    </div>
  );
}

function StudentRow({ row, onOpen }: { row: ReturnType<typeof buildStudentRows>[number]; onOpen: () => void }) {
  return <tr className="clickable-row" onClick={onOpen} tabIndex={0} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") onOpen(); }}>
    <td data-label="Student"><div className="student-cell"><div className="avatar avatar-small">{row.student.initial}</div><div><strong>{row.student.name}</strong><span>Student {row.student.initial} · {row.student.id}</span></div></div></td>
    <td data-label="Age">{row.ageLabel}</td>
    <td data-label="Programme"><span className="table-primary">{row.programmeLabel}</span>{row.programmeCode ? <span className="table-secondary">{row.programmeCode}</span> : null}</td>
    <td data-label="Stage"><StatusPill tone={row.stageTone}>{row.stageLabel}</StatusPill></td>
    <td data-label="Progress"><div className="table-progress"><ProgressBar value={row.progressPercent} label={`${row.progressPercent}%`} /></div></td>
    <td data-label="Latest activity"><span className="table-secondary">{row.latestActivitySummary}</span></td>
    <td className="row-action"><Button variant="ghost" size="compact" aria-label={`Open Student ${row.student.initial}`} onClick={(event) => { event.stopPropagation(); onOpen(); }}><Icon glyph="›" /></Button></td>
  </tr>;
}

function EmptyRows({ hasFilters }: { hasFilters: boolean }) {
  return <div className="empty-table"><div className="empty-mark">—</div><strong>{hasFilters ? "No students match your filters." : "No students yet."}</strong><span>{hasFilters ? "Try a different name, ID, curriculum, or status." : "Add a student to begin building the centre's learner records."}</span></div>;
}
