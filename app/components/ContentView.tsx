"use client";

import Link from "next/link";
import { useState } from "react";
import type { ActivityType } from "../lib/domain/types";
import { activityDisplayDate } from "../data/selectors";
import { useEduTrackDatabase } from "../hooks/edu-track";
import { PageHeader } from "./AppShell";
import { EmptyState, Icon, Panel } from "./ui";

const CONTENT_TABS = ["Curricula", "Assessments", "Rubrics", "Lesson templates", "Take-home templates", "Report templates"] as const;
type ContentTab = (typeof CONTENT_TABS)[number];

const CURRICULUM_ACTIVITY_TYPES: ReadonlySet<ActivityType> = new Set([
  "curriculum_draft_created",
  "curriculum_amended",
  "curriculum_draft_updated",
  "curriculum_published",
  "curriculum_archived",
  "curriculum_draft_discarded",
]);

const NOT_YET_AVAILABLE_COPY: Record<Exclude<ContentTab, "Curricula">, string> = {
  "Assessments": "Assessment library management isn't available yet — assessment versions are configured during setup for now.",
  "Rubrics": "Rubric library management isn't available yet — rubric versions are configured during setup for now.",
  "Lesson templates": "A standalone lesson template library isn't available yet — lesson templates are managed inside each curriculum draft in Curriculum.",
  "Take-home templates": "Take-home templates aren't available yet — take-home notes are recorded directly on a lesson session.",
  "Report templates": "Report templates aren't available yet — report content is generated from the student's record at publish time.",
};

export function ContentView() {
  const db = useEduTrackDatabase();
  const [tab, setTab] = useState<ContentTab>("Curricula");

  const curriculumDefinitionCount = db.curriculumDefinitions.length;
  const publishedCurriculumVersionCount = db.curriculumVersions.filter((version) => version.status === "published").length;
  const draftCurriculumVersionCount = db.curriculumVersions.filter((version) => version.status === "draft").length;

  const curriculumActivity = [...db.activityRecords]
    .filter((record) => CURRICULUM_ACTIVITY_TYPES.has(record.type))
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
    .slice(0, 5);

  return (
    <div className="page-stack">
      <PageHeader eyebrow="Administration / Content library" title="Content library" description="Manage reusable versions without rewriting historical student records." />
      <div className="tab-bar content-tabs" role="tablist">
        {CONTENT_TABS.map((item) => (
          <button type="button" role="tab" aria-selected={tab === item} className={tab === item ? "is-active" : ""} key={item} onClick={() => setTab(item)}>{item}</button>
        ))}
      </div>
      <Panel title={tab}>
        {tab === "Curricula" ? (
          <div className="content-curricula-summary">
            <p>Curricula are created, amended, published, and archived in the Curriculum workspace — this tab doesn&apos;t duplicate that screen.</p>
            <div className="record-grid">
              <div><span>Curriculum definitions</span><strong>{curriculumDefinitionCount}</strong></div>
              <div><span>Published versions</span><strong>{publishedCurriculumVersionCount}</strong></div>
              <div><span>Drafts in progress</span><strong>{draftCurriculumVersionCount}</strong></div>
            </div>
            <Link href="/curriculum" className="button button-primary">Open curriculum library <Icon glyph="→" /></Link>
          </div>
        ) : (
          <EmptyState title={`${tab} not yet available`} description={NOT_YET_AVAILABLE_COPY[tab]} />
        )}
      </Panel>
      <div className="content-detail-grid">
        <Panel title="Version controls" eyebrow="Publishing rules">
          <div className="version-control-list">
            <div><div className="control-icon">v1</div><div><strong>Published versions are immutable</strong><span>Student records keep the version they were assessed against.</span></div></div>
            <div><div className="control-icon">+</div><div><strong>Create a new version</strong><span>Copy the current structure, then publish a new snapshot.</span></div></div>
            <div><div className="control-icon">×</div><div><strong>Archive without deleting</strong><span>Archived content remains visible in historical records.</span></div></div>
          </div>
        </Panel>
        <Panel title="Recent publishing activity" eyebrow="Audit trail">
          <div className="activity-list">
            {curriculumActivity.map((record) => (
              <div className="activity-row" key={record.id}>
                <span className={`activity-dot dot-${record.tone}`} />
                <div><strong>{record.summary}</strong><span>{activityDisplayDate(record)}</span></div>
              </div>
            ))}
            {curriculumActivity.length === 0 ? <p className="table-secondary">No publishing activity recorded yet.</p> : null}
          </div>
        </Panel>
      </div>
    </div>
  );
}
