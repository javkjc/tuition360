"use client";

import { useState } from "react";
import { useTuition360Permission } from "../hooks/edu-track";
import { Button, Icon, Panel } from "./ui";

const EXPORTS: ReadonlyArray<{ readonly resource: string; readonly label: string; readonly permission: string; readonly description: string }> = [
  { resource: "students", label: "Students & guardians", permission: "students.read", description: "Roster, contact details, and primary guardian." },
  { resource: "curriculum", label: "Curriculum catalogue", permission: "curricula.read", description: "Definitions, versions, and lesson counts." },
  { resource: "enrolments", label: "Enrolments", permission: "enrolments.read", description: "Every student enrolment and its status." },
  { resource: "lessons", label: "Lesson delivery history", permission: "lessons.read", description: "Delivered and scheduled lesson sessions." },
  { resource: "reviews", label: "Reviews", permission: "reviews.read", description: "Mid/final review status and outcomes." },
  { resource: "reports", label: "Reports (metadata)", permission: "reports.read", description: "Report versions — no share links or tokens." },
];

async function downloadCsv(resource: string, onError: (message: string) => void) {
  try {
    const response = await fetch(`/api/export/${resource}`);
    if (!response.ok) {
      onError(`Could not export ${resource} (status ${response.status}).`);
      return;
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `tuition360-${resource}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  } catch {
    onError(`Could not export ${resource}.`);
  }
}

function ExportRow({ resource, label, permission, description }: { resource: string; label: string; permission: string; description: string }) {
  const canRead = useTuition360Permission(permission);
  const [error, setError] = useState("");
  if (!canRead) return null;
  return (
    <div className="export-panel-row">
      <div>
        <strong>{label}</strong>
        <span className="table-secondary">{description}</span>
        {error ? <span className="table-secondary" role="alert">{error}</span> : null}
      </div>
      <Button variant="secondary" onClick={() => void downloadCsv(resource, setError)}>
        <Icon glyph="↓" /> Export CSV
      </Button>
    </div>
  );
}

export function ExportDataPanel() {
  return (
    <Panel title="Export data" eyebrow="Portability" action={<span className="settings-status">CSV, centre-owned data only</span>}>
      <div className="export-panel-list">
        {EXPORTS.map((item) => <ExportRow key={item.resource} {...item} />)}
      </div>
    </Panel>
  );
}
