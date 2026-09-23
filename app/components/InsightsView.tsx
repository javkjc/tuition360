"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { InsightsSummary, ReportShareBucket } from "../data/insights";
import { buildInsightsSummary } from "../data/insights";
import { fetchInsightsSummary } from "../data/insights-list";
import { reviewOutcomeLabel } from "../lib/domain/status-labels";
import { useEduTrackDatabase, useTuition360Mode, useTuition360Permissions } from "../hooks/edu-track";
import { PageHeader } from "./AppShell";
import { Panel } from "./ui";

const REPORT_SHARE_LABEL: Record<ReportShareBucket, string> = {
  sent: "Sent, awaiting view",
  viewed: "Viewed",
  expired: "Expired",
  revoked: "Revoked",
  not_shared: "Not shared",
};

/**
 * Management insight / operational analytics — a read-only projection over
 * existing domain state (`buildInsightsSummary`, app/data/insights.ts).
 * Demo mode computes it client-side from the synced local snapshot (same
 * shape production returns); production mode fetches the bounded summary
 * from GET /api/insights rather than syncing the full database to compute
 * it in the browser.
 */
export function InsightsView() {
  const mode = useTuition360Mode();
  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Workspace / Insights"
        title="Insights"
        description="Where students are in the journey, where work is accumulating, and how curricula and reports are being used."
      />
      {mode === "production" ? <ProductionInsights /> : <DemoInsights />}
    </div>
  );
}

function DemoInsights() {
  const db = useEduTrackDatabase();
  const permissions = useTuition360Permissions();
  const summary = buildInsightsSummary(db, permissions ?? []);
  return <InsightsBody summary={summary} />;
}

function ProductionInsights() {
  const [summary, setSummary] = useState<InsightsSummary | null>(null);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetchInsightsSummary()
      .then((response) => { if (!cancelled) setSummary(response); })
      .catch((error: unknown) => { if (!cancelled) setLoadError(error instanceof Error ? error.message : "Could not load insights."); });
    return () => { cancelled = true; };
  }, []);

  if (loadError) return <Panel><p className="table-secondary" role="alert">{loadError}</p></Panel>;
  if (!summary) return <Panel><p className="table-secondary">Loading insights…</p></Panel>;
  return <InsightsBody summary={summary} />;
}

function InsightsBody({ summary }: { summary: InsightsSummary }) {
  return (
    <>
      <div className="metric-grid">
        <StatCard label="Total students" value={summary.totalStudents} href="/students" />
        <StatCard label="Active enrolments" value={summary.activeEnrolments} href="/students" />
        <StatCard label="Historical enrolments" value={summary.historicalEnrolments} href="/students?status=completed" />
        <StatCard label="Reports generated" value={summary.reportsGenerated} href="/reports" />
      </div>

      <Panel title="Student journey stages">
        <CountList
          rows={summary.journeyStages.map((stage) => ({ key: stage.stage, label: stage.label, count: stage.count, href: stage.href }))}
          emptyLabel="No students yet."
        />
      </Panel>

      <Panel title="Pending work by area" action={<Link href="/work" className="button button-ghost button-compact">Open work queue →</Link>}>
        <CountList
          rows={summary.workload.map((item) => ({ key: item.category, label: item.label, count: item.count, href: item.href }))}
          emptyLabel="Nothing currently needs attention."
        />
      </Panel>

      <Panel title="Curriculum usage" action={<Link href="/curriculum" className="button button-ghost button-compact">All curricula →</Link>}>
        {summary.curricula.length === 0 ? <p className="table-secondary">No curricula defined yet.</p> : (
          <table className="data-table">
            <thead>
              <tr><th>Curriculum</th><th>Active students</th><th>Completed cycles</th><th>Published versions</th><th>Draft versions</th></tr>
            </thead>
            <tbody>
              {summary.curricula.map((curriculum) => (
                <tr key={curriculum.definitionId}>
                  <td>{curriculum.name}</td>
                  <td>{curriculum.activeEnrolments}</td>
                  <td>{curriculum.completedCycles}</td>
                  <td>{curriculum.publishedVersions}</td>
                  <td>{curriculum.draftVersions}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>

      <div className="dashboard-grid dashboard-grid-bottom">
        <Panel title="Review outcomes" action={<Link href="/reviews" className="button button-ghost button-compact">All reviews →</Link>}>
          {summary.reviewOutcomes.length === 0 ? <p className="table-secondary">No completed reviews yet.</p> : (
            <CountList
              rows={summary.reviewOutcomes.map((item) => ({
                key: `${item.kind}:${item.outcome}`,
                label: `${item.kind === "final_review" ? "Final review" : "Mid review"} · ${outcomeLabel(item.outcome)}`,
                count: item.count,
                href: "/reviews",
              }))}
              emptyLabel="No completed reviews yet."
            />
          )}
        </Panel>
        <Panel title="Report share status" action={<Link href="/reports" className="button button-ghost button-compact">All reports →</Link>}>
          {summary.reportShares.length === 0 ? <p className="table-secondary">No reports generated yet.</p> : (
            <CountList
              rows={summary.reportShares.map((item) => ({ key: item.bucket, label: REPORT_SHARE_LABEL[item.bucket], count: item.count, href: "/reports" }))}
              emptyLabel="No reports generated yet."
            />
          )}
        </Panel>
      </div>
    </>
  );
}

function outcomeLabel(outcome: string): string {
  if (outcome === "not_recorded") return "Not recorded";
  return reviewOutcomeLabel(outcome as Parameters<typeof reviewOutcomeLabel>[0]);
}

function StatCard({ label, value, href }: { label: string; value: number; href: string }) {
  return (
    <Link href={href} className="metric-card metric-card-button" aria-label={`${label}: ${value}`}>
      <span>{label}</span><strong>{value}</strong>
    </Link>
  );
}

function CountList({ rows, emptyLabel }: { rows: ReadonlyArray<{ key: string; label: string; count: number; href: string }>; emptyLabel: string }) {
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  if (total === 0) return <p className="table-secondary">{emptyLabel}</p>;
  return (
    <div className="legend-list">
      {rows.map((row) => (
        <Link key={row.key} href={row.href} className="legend-row legend-row-link">
          <span>{row.label}</span><strong>{row.count}</strong>
        </Link>
      ))}
    </div>
  );
}
