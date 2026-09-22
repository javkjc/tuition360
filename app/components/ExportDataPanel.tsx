"use client";

import { useState } from "react";
import { useTuition360Permission } from "../hooks/edu-track";
import { enabledDataExchangeFormats, type DataExchangeFormatDescriptor } from "../lib/data-exchange/core";
import { Button, Icon, Panel } from "./ui";

const EXPORTS: ReadonlyArray<{ readonly resource: string; readonly label: string; readonly permission: string; readonly description: string }> = [
  { resource: "students", label: "Students & guardians", permission: "students.read", description: "Roster, contact details, and primary guardian." },
  { resource: "curriculum", label: "Curriculum catalogue", permission: "curricula.read", description: "Definitions, versions, and lesson counts." },
  { resource: "enrolments", label: "Enrolments", permission: "enrolments.read", description: "Every student enrolment and its status." },
  { resource: "lessons", label: "Lesson delivery history", permission: "lessons.read", description: "Delivered and scheduled lesson sessions." },
  { resource: "reviews", label: "Reviews", permission: "reviews.read", description: "Mid/final review status and outcomes." },
  { resource: "reports", label: "Reports (metadata)", permission: "reports.read", description: "Report versions — no share links or tokens." },
];

async function downloadExport(resource: string, format: DataExchangeFormatDescriptor, onError: (message: string) => void) {
  try {
    const response = await fetch(`/api/export/${resource}?format=${encodeURIComponent(format.id)}`);
    if (!response.ok) {
      onError(`Could not export ${resource} as ${format.label} (status ${response.status}).`);
      return;
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    // Extension comes from the same descriptor the worker used to pick the
    // serialiser and the Content-Type, so the file always opens correctly.
    anchor.download = `tuition360-${resource}${format.extensions[0]}`;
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
  // One button per format the capability registry enables for this resource —
  // the same table the worker validates `?format=` against.
  const formats = enabledDataExchangeFormats(resource, "export");
  if (!canRead) return null;
  return (
    <div className="export-panel-row">
      <div>
        <strong>{label}</strong>
        <span className="table-secondary">{description}</span>
        {error ? <span className="table-secondary" role="alert">{error}</span> : null}
      </div>
      <div className="export-panel-actions">
        {formats.map((format) => (
          <Button
            key={format.id}
            variant="secondary"
            aria-label={`Export ${label} as ${format.label}`}
            onClick={() => void downloadExport(resource, format, setError)}
          >
            <Icon glyph="↓" /> {format.label}
          </Button>
        ))}
      </div>
    </div>
  );
}

export function ExportDataPanel() {
  return (
    <Panel title="Export data" eyebrow="Portability" action={<span className="settings-status">CSV, Excel or JSON — centre-owned data only</span>}>
      <div className="export-panel-list">
        {EXPORTS.map((item) => <ExportRow key={item.resource} {...item} />)}
      </div>
    </Panel>
  );
}
