"use client";

import { useRef, useState } from "react";
import { Button, Icon, Panel, StatusPill } from "./ui";

interface PreviewRow {
  readonly rowNumber: number;
  readonly status: "valid" | "invalid" | "duplicate";
  readonly studentName: string | null;
  readonly message: string | null;
}

interface CommitRow {
  readonly rowNumber: number;
  readonly status: "created" | "skipped" | "error";
  readonly studentName: string | null;
  readonly studentId: string | null;
  readonly message: string | null;
}

type Stage =
  | { readonly kind: "idle" }
  | { readonly kind: "validating" }
  | { readonly kind: "previewed"; readonly csv: string; readonly summary: Record<string, number>; readonly rows: PreviewRow[] }
  | { readonly kind: "committing"; readonly csv: string }
  | { readonly kind: "committed"; readonly summary: Record<string, number>; readonly rows: CommitRow[] }
  | { readonly kind: "error"; readonly message: string };

async function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the file"));
    reader.readAsText(file);
  });
}

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  const body = await response.json().catch(() => null);
  return body && typeof body === "object" && "message" in body && typeof body.message === "string" ? body.message : fallback;
}

export function ImportStudentsPanel({ onClose }: { onClose: () => void }) {
  const [stage, setStage] = useState<Stage>({ kind: "idle" });
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function handleFileSelected(file: File) {
    setStage({ kind: "validating" });
    try {
      const csv = await readFileAsText(file);
      const response = await fetch("/api/import/students/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csv }),
      });
      if (!response.ok) {
        setStage({ kind: "error", message: await readErrorMessage(response, "Could not validate the file.") });
        return;
      }
      const body = await response.json() as { summary: Record<string, number>; rows: PreviewRow[] };
      setStage({ kind: "previewed", csv, summary: body.summary, rows: body.rows });
    } catch {
      setStage({ kind: "error", message: "Could not read or validate the file." });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleConfirm(csv: string) {
    setStage({ kind: "committing", csv });
    try {
      const response = await fetch("/api/import/students/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csv }),
      });
      if (!response.ok) {
        setStage({ kind: "error", message: await readErrorMessage(response, "Import failed.") });
        return;
      }
      const body = await response.json() as { summary: Record<string, number>; rows: CommitRow[] };
      setStage({ kind: "committed", summary: body.summary, rows: body.rows });
    } catch {
      setStage({ kind: "error", message: "Import failed." });
    }
  }

  return (
    <Panel title="Import students" eyebrow="CSV import" action={<Button variant="ghost" onClick={onClose}>Close <Icon glyph="×" /></Button>}>
      <div className="import-steps">
        <p className="table-secondary">
          Upload a CSV of students (and optionally each student&apos;s primary guardian) to create them the same way
          the &quot;Add student&quot; form would — one row at a time, validated against the same rules.
        </p>
        <a href="/api/import/students/template" className="button button-secondary button-compact" download>
          <Icon glyph="↓" /> Download template
        </a>

        {stage.kind === "idle" || stage.kind === "error" ? (
          <div className="import-upload">
            {stage.kind === "error" ? <p className="table-secondary" role="alert">{stage.message}</p> : null}
            <label className="button button-primary button-compact">
              <Icon glyph="↑" /> Upload CSV
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void handleFileSelected(file);
                }}
              />
            </label>
          </div>
        ) : null}

        {stage.kind === "validating" ? <p className="table-secondary">Validating…</p> : null}

        {stage.kind === "previewed" ? (
          <>
            <div className="admin-metric-grid">
              <Metric label="Total rows" value={stage.summary.totalRows} />
              <Metric label="Valid" value={stage.summary.validRows} tone="teal" />
              <Metric label="Duplicates" value={stage.summary.duplicateRows} tone="amber" />
              <Metric label="Invalid" value={stage.summary.invalidRows} tone="red" />
            </div>
            <RowTable rows={stage.rows} />
            <div className="import-actions">
              <Button variant="secondary" onClick={() => setStage({ kind: "idle" })}>Cancel</Button>
              <Button
                variant="primary"
                disabled={stage.summary.validRows === 0}
                onClick={() => void handleConfirm(stage.csv)}
              >
                Confirm import ({stage.summary.validRows} row{stage.summary.validRows === 1 ? "" : "s"})
              </Button>
            </div>
          </>
        ) : null}

        {stage.kind === "committing" ? <p className="table-secondary">Importing…</p> : null}

        {stage.kind === "committed" ? (
          <>
            <div className="admin-metric-grid">
              <Metric label="Total rows" value={stage.summary.totalRows} />
              <Metric label="Created" value={stage.summary.created} tone="teal" />
              <Metric label="Skipped" value={stage.summary.skipped} tone="amber" />
              <Metric label="Errored" value={stage.summary.errored} tone="red" />
            </div>
            <RowTable rows={stage.rows} />
            <div className="import-actions">
              <Button variant="secondary" onClick={() => setStage({ kind: "idle" })}>Import another file</Button>
              <Button variant="primary" onClick={onClose}>Done</Button>
            </div>
          </>
        ) : null}
      </div>
    </Panel>
  );
}

function Metric({ label, value, tone }: { label: string; value: number; tone?: "teal" | "amber" | "red" }) {
  return (
    <div className="metric-card">
      <span>{label}</span>
      <strong>{value}</strong>
      {tone ? <small className={`metric-detail detail-${tone}`}>&nbsp;</small> : null}
    </div>
  );
}

const ROW_TONE: Record<string, "teal" | "amber" | "red" | "neutral"> = {
  valid: "teal", created: "teal",
  duplicate: "amber", skipped: "amber",
  invalid: "red", error: "red",
};

function RowTable({ rows }: { rows: readonly (PreviewRow | CommitRow)[] }) {
  return (
    <div className="admin-user-list">
      {rows.map((row) => (
        <div key={row.rowNumber} className="admin-user">
          <StatusPill tone={ROW_TONE[row.status] ?? "neutral"}>{row.status}</StatusPill>
          <div>
            <strong>Row {row.rowNumber}{row.studentName ? ` — ${row.studentName}` : ""}</strong>
            {row.message ? <span>{row.message}</span> : null}
          </div>
        </div>
      ))}
    </div>
  );
}
