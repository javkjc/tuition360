"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { CurriculumDefinition, CurriculumVersion, LessonTemplate } from "../lib/domain/types";
import { useEduTrackDatabase } from "../hooks/edu-track";
import { NotFoundView } from "./not-found-view";
import { ContextualNavigation, PageHeader } from "./AppShell";
import { Icon, Panel, StatusPill } from "./ui";

export function CurriculumIndexView() {
  const db = useEduTrackDatabase();
  const [query, setQuery] = useState("");
  const normalized = query.trim().toLowerCase();
  const definitions = useMemo(
    () =>
      db.curriculumDefinitions.filter(
        (definition) =>
          !normalized ||
          definition.name.toLowerCase().includes(normalized) ||
          definition.code.toLowerCase().includes(normalized),
      ),
    [db.curriculumDefinitions, normalized],
  );

  return (
    <div className="page-stack">
      <PageHeader eyebrow="Content / Curriculum" title="Curriculum library" description="Manage published programme versions and the lesson sequences used in student journeys." />
      <div className="split-layout">
        <Panel className="library-panel">
          <div className="filter-bar">
            <label className="search-field"><Icon glyph="⌕" /><span className="sr-only">Search curriculum</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search curriculum" /></label>
          </div>
          <div className="library-list">
            {definitions.map((definition) => {
              const version = definition.currentVersionId
                ? db.curriculumVersions.find((item) => item.id === definition.currentVersionId)
                : null;
              return (
                <Link href={`/curriculum/${definition.id}`} className={`library-row ${definitions.length === 1 ? "is-selected" : ""}`} key={definition.id}>
                  <div className="library-row-top"><strong>{definition.name}</strong><StatusPill tone={version?.status === "published" ? "teal" : "neutral"}>{version?.status === "published" ? "Published" : "Draft"}</StatusPill></div>
                  <span>{definition.code} · {definition.targetTier.replace("tier_", "Tier ")}</span>
                  <small>{version ? `v${version.versionNumber}` : "No published version"}</small>
                </Link>
              );
            })}
            {definitions.length === 0 ? <p className="table-secondary">No curricula match your search.</p> : null}
          </div>
        </Panel>
        <FirstDefinitionPreview />
      </div>
    </div>
  );
}

function FirstDefinitionPreview() {
  const db = useEduTrackDatabase();
  const first = db.curriculumDefinitions[0];
  if (!first) {
    return <Panel className="detail-panel"><p className="table-secondary">No curriculum definitions yet.</p></Panel>;
  }
  return <CurriculumDetailView definitionId={first.id} embedded />;
}

export function CurriculumDetailView({ definitionId, embedded = false }: { definitionId: string; embedded?: boolean }) {
  const db = useEduTrackDatabase();
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const detail = resolveDetail(db, definitionId, selectedVersionId);
  if (detail.notFound) {
    return <NotFoundView title="Curriculum not found" description={detail.message} backHref="/curriculum" backLabel="Back to curriculum" />;
  }
  if (embedded) {
    return (
      <>
        <VersionSelectorList
          versions={detail.versions}
          code={detail.definition.code}
          selectedVersionId={detail.version.id}
          onSelect={setSelectedVersionId}
        />
        <DetailPanel
          definition={detail.definition}
          version={detail.version}
          templates={detail.templates}
          enrolmentCount={detail.enrolmentCount}
          allVersions={detail.versions}
        />
      </>
    );
  }
  return (
    <div className="page-stack">
      <ContextualNavigation
        items={[{ label: "Curriculum", href: "/curriculum" }, { label: detail.definition.name }]}
        backHref="/curriculum"
        backLabel="Back to curriculum"
      />
      <PageHeader
        eyebrow="Content / Curriculum"
        title={detail.definition.name}
        description={`${detail.definition.code} · ${detail.definition.description}`}
      />
      <div className="split-layout">
        <VersionSelectorList
          versions={detail.versions}
          code={detail.definition.code}
          selectedVersionId={detail.version.id}
          onSelect={setSelectedVersionId}
        />
        <DetailPanel
          definition={detail.definition}
          version={detail.version}
          templates={detail.templates}
          enrolmentCount={detail.enrolmentCount}
          allVersions={detail.versions}
        />
      </div>
    </div>
  );
}

type DetailResult =
  | { notFound: true; message: string }
  | {
      notFound: false;
      definition: CurriculumDefinition;
      version: CurriculumVersion;
      versions: CurriculumVersion[];
      templates: LessonTemplate[];
      enrolmentCount: number;
    };

function resolveDetail(db: ReturnType<typeof useEduTrackDatabase>, definitionId: string, selectedVersionId: string | null): DetailResult {
  const definition = db.curriculumDefinitions.find((item) => item.id === definitionId);
  if (!definition) return { notFound: true, message: `No curriculum exists with id ${definitionId}.` };
  const versions = db.curriculumVersions
    .filter((version) => version.definitionId === definitionId)
    .sort((a, b) => b.versionNumber - a.versionNumber);
  const version =
    versions.find((item) => item.id === selectedVersionId) ??
    versions.find((item) => item.status === "published") ??
    versions[0];
  if (!version) return { notFound: true, message: "This curriculum has no published versions yet." };
  const templates = db.lessonTemplates
    .filter((template) => template.curriculumVersionId === version.id)
    .sort((a, b) => a.order - b.order);
  const enrolmentCount = db.enrolments.filter(
    (enrolment) =>
      db.curriculumVersions.find((candidate) => candidate.id === enrolment.curriculumVersionId)?.definitionId ===
      definitionId,
  ).length;
  return { notFound: false, definition, version, versions, templates, enrolmentCount };
}

function VersionSelectorList({
  versions,
  code,
  selectedVersionId,
  onSelect,
}: {
  versions: CurriculumVersion[];
  code: string;
  selectedVersionId: string;
  onSelect: (id: string) => void;
}) {
  const db = useEduTrackDatabase();
  return (
    <Panel className="library-panel" title="Versions" eyebrow={code}>
      <div className="library-list">
        {versions.map((version) => (
          <button
            type="button"
            key={version.id}
            className={`library-row ${version.id === selectedVersionId ? "is-selected" : ""}`}
            onClick={() => onSelect(version.id)}
          >
            <div className="library-row-top"><strong>{`v${version.versionNumber}`}</strong><StatusPill tone={version.status === "published" ? "teal" : "neutral"}>{version.status}</StatusPill></div>
            <span>{db.lessonTemplates.filter((template) => template.curriculumVersionId === version.id).length} lessons</span>
            <small>Mid review after lesson {version.midReviewLessonNumber}</small>
          </button>
        ))}
      </div>
    </Panel>
  );
}

function DetailPanel({
  definition,
  version,
  templates,
  enrolmentCount,
  allVersions,
}: {
  definition: CurriculumDefinition;
  version: CurriculumVersion;
  templates: LessonTemplate[];
  enrolmentCount: number;
  allVersions: CurriculumVersion[];
}) {
  return (
    <Panel className="detail-panel" title={definition.name} eyebrow={`${definition.code} · v${version.versionNumber}`}>
      <div className="detail-summary"><StatusPill tone={version.status === "published" ? "teal" : "neutral"}>{version.status}</StatusPill><p>{definition.description}</p></div>
      <div className="detail-grid">
        <div><span>Target tier</span><strong>{definition.targetTier.replace("tier_", "Tier ")}</strong></div>
        <div><span>Number of lessons</span><strong>{templates.length}</strong></div>
        <div><span>Mid-review point</span><strong>After lesson {version.midReviewLessonNumber}</strong></div>
        <div><span>Student records</span><strong>{enrolmentCount} enrolments reference this curriculum</strong></div>
      </div>
      <div className="lesson-sequence">
        <div className="panel-subheading"><h3>Lesson sequence</h3><span>{templates.length} lessons</span></div>
        {templates.map((template) => (
          <div className="sequence-row" key={template.id}>
            <span className="sequence-number">{String(template.order).padStart(2, "0")}</span>
            <div>
              <strong>{template.title}</strong>
              <span>
                {template.order === version.midReviewLessonNumber
                  ? "Mid-programme review point"
                  : `Lesson template · v${version.versionNumber}`}
              </span>
            </div>
            <Icon glyph="›" />
          </div>
        ))}
        {templates.length === 0 ? <p className="table-secondary">This version has no lesson templates.</p> : null}
      </div>
      <div className="version-history">
        <div className="panel-subheading"><h3>Version history</h3></div>
        {allVersions.map((item) => (
          <div className="version-row" key={item.id}>
            <span className="version-stamp">{`v${item.versionNumber}`}</span>
            <div>
              <strong>{definition.name}</strong>
              <span>
                {item.status === "published"
                  ? `Published ${item.publishedAt?.slice(0, 10) ?? "—"} · historical records remain unchanged`
                  : "Not published"}
              </span>
            </div>
            <StatusPill tone={item.status === "published" ? "teal" : "neutral"}>{item.status === "published" ? "Current" : "Archived"}</StatusPill>
          </div>
        ))}
      </div>
    </Panel>
  );
}
