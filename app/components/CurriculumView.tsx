"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import type { CurriculumDefinition, CurriculumVersion, LessonTemplate, PlacementTier } from "../lib/domain/types";
import { contentVersionStatusLabel, contentVersionStatusTone } from "../lib/domain/status-labels";
import { useEduTrackDatabase, useEduTrackService, useTuition360Permission } from "../hooks/edu-track";
import { NotFoundView } from "./not-found-view";
import { ContextualNavigation, PageHeader } from "./AppShell";
import { Button, Icon, Panel, StatusPill } from "./ui";

const TIER_OPTIONS: PlacementTier[] = ["tier_a", "tier_b", "tier_c"];

function tierLabel(tier: PlacementTier): string {
  return tier.replace("tier_", "Tier ").toUpperCase();
}

export function CurriculumIndexView() {
  const db = useEduTrackDatabase();
  const router = useRouter();
  const canManage = useTuition360Permission("curricula.manage");
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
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
      <PageHeader
        eyebrow="Content / Curriculum"
        title="Curriculum library"
        description="Manage published programme versions and the lesson sequences used in student journeys."
        action={canManage ? <Button variant="primary" onClick={() => setCreating((current) => !current)}>{creating ? "Cancel" : "New curriculum"} <Icon glyph={creating ? "×" : "+"} /></Button> : undefined}
      />
      {creating ? (
        <CreateCurriculumPanel
          onCreated={(definitionId) => {
            setCreating(false);
            router.push(`/curriculum/${definitionId}`);
          }}
        />
      ) : null}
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
              const hasDraft = db.curriculumVersions.some((item) => item.definitionId === definition.id && item.status === "draft");
              return (
                <Link href={`/curriculum/${definition.id}`} className={`library-row ${definitions.length === 1 ? "is-selected" : ""}`} key={definition.id}>
                  <div className="library-row-top"><strong>{definition.name}</strong><StatusPill tone={version?.status === "published" ? "teal" : "neutral"}>{version?.status === "published" ? "Published" : "Draft"}</StatusPill></div>
                  <span>{definition.code} · {definition.targetTier.replace("tier_", "Tier ")}</span>
                  <small>{version ? `v${version.versionNumber}` : "No published version"}{hasDraft ? " · draft in progress" : ""}</small>
                </Link>
              );
            })}
            {definitions.length === 0 ? <p className="table-secondary">{query.trim() ? "No curricula match your search." : "No curricula defined yet. Create one to get started."}</p> : null}
          </div>
        </Panel>
        <FirstDefinitionPreview />
      </div>
    </div>
  );
}

function CreateCurriculumPanel({ onCreated }: { onCreated: (definitionId: string) => void }) {
  const db = useEduTrackDatabase();
  const service = useEduTrackService();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [description, setDescription] = useState("");
  const [targetTier, setTargetTier] = useState<PlacementTier>("tier_b");
  const [relatedAssessmentDefinitionId, setRelatedAssessmentDefinitionId] = useState(db.assessmentDefinitions[0]?.id ?? "");
  const [midReviewLessonNumber, setMidReviewLessonNumber] = useState("6");
  const [expectedDurationWeeks, setExpectedDurationWeeks] = useState("12");
  const [finalReviewRequirements, setFinalReviewRequirements] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = service.createCurriculum({
        name,
        code,
        description,
        targetTier,
        relatedAssessmentDefinitionId,
        midReviewLessonNumber: Number(midReviewLessonNumber),
        expectedDurationWeeks: Number(expectedDurationWeeks),
        finalReviewRequirements,
      });
      onCreated(result.definition.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create the curriculum");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title="New curriculum" eyebrow="Starts as a v1 draft">
      <form className="t1-form" onSubmit={submit}>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <div className="session-fields">
          <label className="field"><span>Name</span><input required value={name} onChange={(event) => setName(event.target.value)} /></label>
          <label className="field"><span>Code</span><input required value={code} onChange={(event) => setCode(event.target.value)} /></label>
          <label className="field"><span>Target tier</span><select value={targetTier} onChange={(event) => setTargetTier(event.target.value as PlacementTier)}>{TIER_OPTIONS.map((tier) => <option key={tier} value={tier}>{tierLabel(tier)}</option>)}</select></label>
          <label className="field"><span>Assessment / scoring method</span><select required value={relatedAssessmentDefinitionId} onChange={(event) => setRelatedAssessmentDefinitionId(event.target.value)}><option value="">Select an assessment</option>{db.assessmentDefinitions.map((definition) => <option key={definition.id} value={definition.id}>{definition.name}</option>)}</select></label>
          <label className="field"><span>Mid-stage review point (after lesson)</span><input type="number" min={1} required value={midReviewLessonNumber} onChange={(event) => setMidReviewLessonNumber(event.target.value)} /></label>
          <label className="field"><span>Expected duration (weeks)</span><input type="number" min={1} required value={expectedDurationWeeks} onChange={(event) => setExpectedDurationWeeks(event.target.value)} /></label>
        </div>
        <label className="field field-wide"><span>Description</span><textarea rows={3} value={description} onChange={(event) => setDescription(event.target.value)} /></label>
        <label className="field field-wide"><span>Final review requirements</span><textarea rows={3} required value={finalReviewRequirements} onChange={(event) => setFinalReviewRequirements(event.target.value)} placeholder="What must be true for a student to complete this curriculum?" /></label>
        <div className="t1-form-actions"><Button type="submit" variant="primary" disabled={busy}>Create draft <Icon glyph="→" /></Button></div>
      </form>
    </Panel>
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
      <div className="curriculum-preview-pane">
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
          onVersionSelect={setSelectedVersionId}
          onDraftDiscarded={() => setSelectedVersionId(null)}
        />
      </div>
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
          onVersionSelect={setSelectedVersionId}
          onDraftDiscarded={() => setSelectedVersionId(null)}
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
    versions.find((item) => item.status === "draft") ??
    versions.find((item) => item.status === "published") ??
    versions[0];
  if (!version) return { notFound: true, message: "This curriculum has no versions yet." };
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
            <div className="library-row-top"><strong>{`v${version.versionNumber}`}</strong><StatusPill tone={contentVersionStatusTone(version.status)}>{contentVersionStatusLabel(version.status)}</StatusPill></div>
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
  onVersionSelect,
  onDraftDiscarded,
}: {
  definition: CurriculumDefinition;
  version: CurriculumVersion;
  templates: LessonTemplate[];
  enrolmentCount: number;
  allVersions: CurriculumVersion[];
  onVersionSelect: (id: string) => void;
  onDraftDiscarded: () => void;
}) {
  const canManage = useTuition360Permission("curricula.manage");
  const hasDraft = allVersions.some((item) => item.status === "draft");
  return (
    <Panel className="detail-panel" title={definition.name} eyebrow={`${definition.code} · v${version.versionNumber}`}>
      <div className="detail-summary">
        <StatusPill tone={contentVersionStatusTone(version.status)}>{contentVersionStatusLabel(version.status)}</StatusPill>
        <p>{definition.description}</p>
      </div>
      <div className="detail-grid">
        <div><span>Target tier</span><strong>{definition.targetTier.replace("tier_", "Tier ")}</strong></div>
        <div><span>Number of lessons</span><strong>{templates.length}</strong></div>
        <div><span>Mid-review point</span><strong>After lesson {version.midReviewLessonNumber}</strong></div>
        <div><span>Expected duration</span><strong>{version.expectedDurationWeeks} weeks</strong></div>
        <div><span>Student records</span><strong>{enrolmentCount} enrolments reference this curriculum</strong></div>
      </div>
      <div className="report-comment"><span className="overline">Final review requirements</span><p>{version.finalReviewRequirements || "Not yet recorded."}</p></div>
      {canManage ? (
        <div className="panel-footer-action">
          {version.status === "published" && !hasDraft ? <AmendAction definitionId={definition.id} onAmended={onVersionSelect} /> : null}
          {version.status === "published" ? <ArchiveAction versionId={version.id} /> : null}
        </div>
      ) : null}
      {canManage && version.status === "draft" ? (
        <DraftEditor version={version} templates={templates} onDiscarded={onDraftDiscarded} />
      ) : (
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
            </div>
          ))}
          {templates.length === 0 ? <p className="table-secondary">This version has no lesson templates.</p> : null}
        </div>
      )}
      <div className="version-history">
        <div className="panel-subheading"><h3>Version history</h3></div>
        {allVersions.map((item) => (
          <button type="button" className="version-row version-row-button" key={item.id} onClick={() => onVersionSelect(item.id)}>
            <span className="version-stamp">{`v${item.versionNumber}`}</span>
            <div>
              <strong>{definition.name}</strong>
              <span>
                {item.status === "published"
                  ? `Published ${item.publishedAt?.slice(0, 10) ?? "—"} · historical records remain unchanged`
                  : item.status === "draft"
                    ? "Draft · not yet published"
                    : "Archived · no longer offered for new enrolments"}
              </span>
            </div>
            <StatusPill tone={contentVersionStatusTone(item.status)}>{contentVersionStatusLabel(item.status)}</StatusPill>
          </button>
        ))}
      </div>
    </Panel>
  );
}

function AmendAction({ definitionId, onAmended }: { definitionId: string; onAmended: (versionId: string) => void }) {
  const service = useEduTrackService();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const amend = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const draft = service.amendCurriculum(definitionId);
      onAmended(draft.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not amend this curriculum");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button variant="primary" onClick={amend} disabled={busy}>Amend into new draft <Icon glyph="→" /></Button>
      {error ? <span className="form-error" role="alert">{error}</span> : null}
    </>
  );
}

function ArchiveAction({ versionId }: { versionId: string }) {
  const db = useEduTrackDatabase();
  const service = useEduTrackService();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [blockedCount, setBlockedCount] = useState<number | null>(null);

  const activeEnrolmentCount = db.enrolments.filter(
    (item) => item.curriculumVersionId === versionId && item.status !== "completed" && item.status !== "cancelled",
  ).length;

  const archive = async (force: boolean) => {
    if (busy) return;
    if (!force && !window.confirm("Archive this version? It will stop being offered for new enrolments; existing enrolments are unaffected.")) return;
    setBusy(true);
    setError(null);
    try {
      service.archiveCurriculumVersion(versionId, force ? { force: true } : undefined);
      setBlockedCount(null);
    } catch (cause) {
      if (!force && cause instanceof Error && cause.message.startsWith("Cannot archive:")) {
        setBlockedCount(activeEnrolmentCount);
      } else {
        setError(cause instanceof Error ? cause.message : "Could not archive this version");
      }
    } finally {
      setBusy(false);
    }
  };

  const forceArchive = () => {
    if (busy) return;
    const noun = blockedCount === 1 ? "enrolment is" : "enrolments are";
    if (!window.confirm(`${blockedCount} active ${noun} still pinned to this version. They will keep their pinned version, but no new enrolments will be able to select this version again. Archive anyway?`)) return;
    void archive(true);
  };

  return (
    <>
      {blockedCount !== null ? (
        <>
          <span className="form-error" role="alert">{`Cannot archive: ${blockedCount} active enrolment${blockedCount === 1 ? "" : "s"} still pinned to this version.`}</span>
          <Button variant="danger" onClick={forceArchive} disabled={busy}>Archive anyway ({blockedCount} active) <Icon glyph="!" /></Button>
        </>
      ) : (
        <Button variant="danger" onClick={() => archive(false)} disabled={busy}>Archive version</Button>
      )}
      {error ? <span className="form-error" role="alert">{error}</span> : null}
    </>
  );
}

function DraftEditor({ version, templates, onDiscarded }: { version: CurriculumVersion; templates: LessonTemplate[]; onDiscarded: () => void }) {
  const service = useEduTrackService();
  const [midReviewLessonNumber, setMidReviewLessonNumber] = useState(String(version.midReviewLessonNumber));
  const [expectedDurationWeeks, setExpectedDurationWeeks] = useState(String(version.expectedDurationWeeks));
  const [finalReviewRequirements, setFinalReviewRequirements] = useState(version.finalReviewRequirements);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [publishErrors, setPublishErrors] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);

  const saveSettings = () => {
    setSettingsError(null);
    try {
      service.updateCurriculumVersion(version.id, {
        midReviewLessonNumber: Number(midReviewLessonNumber),
        expectedDurationWeeks: Number(expectedDurationWeeks),
        finalReviewRequirements,
      });
    } catch (cause) {
      setSettingsError(cause instanceof Error ? cause.message : "Could not save draft settings");
    }
  };

  const publish = async () => {
    if (busy) return;
    setBusy(true);
    setPublishErrors([]);
    try {
      service.publishCurriculumVersion(version.id);
    } catch (cause) {
      setPublishErrors([cause instanceof Error ? cause.message : "Could not publish this draft"]);
    } finally {
      setBusy(false);
    }
  };

  const move = (templateId: string, direction: -1 | 1) => {
    const ordered = [...templates].sort((a, b) => a.order - b.order).map((item) => item.id);
    const index = ordered.indexOf(templateId);
    const swapWith = index + direction;
    if (swapWith < 0 || swapWith >= ordered.length) return;
    [ordered[index], ordered[swapWith]] = [ordered[swapWith], ordered[index]];
    try {
      service.reorderLessonTemplates(version.id, ordered);
    } catch {
      // Reorder is a pure permutation of already-known ids; failures here would indicate a
      // stale local view rather than user error, so there is nothing actionable to show.
    }
  };

  return (
    <div className="draft-editor">
      <div className="panel-subheading"><h3>Draft settings</h3><span>Editable while this version is a draft</span></div>
      {settingsError ? <p className="form-error" role="alert">{settingsError}</p> : null}
      <div className="session-fields">
        <label className="field"><span>Mid-stage review point (after lesson)</span><input type="number" min={1} value={midReviewLessonNumber} onChange={(event) => setMidReviewLessonNumber(event.target.value)} onBlur={saveSettings} /></label>
        <label className="field"><span>Expected duration (weeks)</span><input type="number" min={1} value={expectedDurationWeeks} onChange={(event) => setExpectedDurationWeeks(event.target.value)} onBlur={saveSettings} /></label>
      </div>
      <label className="field field-wide"><span>Final review requirements</span><textarea rows={3} value={finalReviewRequirements} onChange={(event) => setFinalReviewRequirements(event.target.value)} onBlur={saveSettings} /></label>

      <div className="panel-subheading"><h3>Lesson sequence</h3><span>{templates.length} lessons</span></div>
      <div className="lesson-sequence">
        {templates.map((template, index) => (
          <LessonTemplateRow
            key={template.id}
            template={template}
            isFirst={index === 0}
            isLast={index === templates.length - 1}
            isMidReview={template.order === version.midReviewLessonNumber}
            onMoveUp={() => move(template.id, -1)}
            onMoveDown={() => move(template.id, 1)}
          />
        ))}
        {templates.length === 0 ? <p className="table-secondary">No lesson templates yet — add the first one below.</p> : null}
      </div>
      <AddLessonTemplateForm versionId={version.id} />

      {publishErrors.length > 0 ? (
        <div className="form-error" role="alert">
          <strong>This draft is not ready to publish:</strong>
          <ul>{publishErrors.flatMap((message) => message.split("; ")).map((message) => <li key={message}>{message}</li>)}</ul>
        </div>
      ) : null}
      <div className="panel-footer-action">
        <DiscardDraftAction versionId={version.id} onDiscarded={onDiscarded} />
        <Button variant="primary" onClick={publish} disabled={busy}>Publish this draft <Icon glyph="✓" /></Button>
      </div>
    </div>
  );
}

function DiscardDraftAction({ versionId, onDiscarded }: { versionId: string; onDiscarded: () => void }) {
  const service = useEduTrackService();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const discard = async () => {
    if (busy) return;
    if (!window.confirm("Discard this draft? Its lesson templates will be deleted. This cannot be undone.")) return;
    setBusy(true);
    setError(null);
    try {
      service.discardCurriculumDraft(versionId);
      onDiscarded();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not discard this draft");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button variant="danger" onClick={discard} disabled={busy}>Discard draft</Button>
      {error ? <span className="form-error" role="alert">{error}</span> : null}
    </>
  );
}

function LessonTemplateRow({
  template,
  isFirst,
  isLast,
  isMidReview,
  onMoveUp,
  onMoveDown,
}: {
  template: LessonTemplate;
  isFirst: boolean;
  isLast: boolean;
  isMidReview: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
}) {
  const service = useEduTrackService();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(template.title);
  const [overview, setOverview] = useState(template.overview);
  const [objectives, setObjectives] = useState(template.objectives.join("\n"));
  const [plannedActivities, setPlannedActivities] = useState(template.plannedActivities.join("\n"));
  const [error, setError] = useState<string | null>(null);

  const save = () => {
    setError(null);
    try {
      service.updateLessonTemplate(template.id, {
        title,
        overview,
        objectives: objectives.split("\n").map((line) => line.trim()).filter((line) => line.length > 0),
        plannedActivities: plannedActivities.split("\n").map((line) => line.trim()).filter((line) => line.length > 0),
      });
      setEditing(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this lesson template");
    }
  };

  const remove = () => {
    setError(null);
    try {
      service.removeLessonTemplate(template.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not remove this lesson template");
    }
  };

  if (editing) {
    return (
      <div className="sequence-row sequence-row-editing">
        <span className="sequence-number">{String(template.order).padStart(2, "0")}</span>
        <div className="session-fields">
          {error ? <p className="form-error" role="alert">{error}</p> : null}
          <label className="field"><span>Title</span><input value={title} onChange={(event) => setTitle(event.target.value)} /></label>
          <label className="field field-wide"><span>Overview</span><textarea rows={2} value={overview} onChange={(event) => setOverview(event.target.value)} /></label>
          <label className="field field-wide"><span>Objectives (one per line)</span><textarea rows={3} value={objectives} onChange={(event) => setObjectives(event.target.value)} /></label>
          <label className="field field-wide"><span>Planned activities (one per line)</span><textarea rows={3} value={plannedActivities} onChange={(event) => setPlannedActivities(event.target.value)} /></label>
        </div>
        <div className="t1-form-actions"><Button size="compact" variant="primary" onClick={save}>Save</Button><Button size="compact" onClick={() => setEditing(false)}>Cancel</Button></div>
      </div>
    );
  }

  return (
    <div className="sequence-row">
      <span className="sequence-number">{String(template.order).padStart(2, "0")}</span>
      <div>
        <strong>{template.title}</strong>
        <span>{isMidReview ? "Mid-programme review point" : template.overview || "No overview recorded"}</span>
      </div>
      <div className="t1-inline-actions">
        <Button size="compact" variant="ghost" onClick={onMoveUp} disabled={isFirst} aria-label="Move earlier">↑</Button>
        <Button size="compact" variant="ghost" onClick={onMoveDown} disabled={isLast} aria-label="Move later">↓</Button>
        <Button size="compact" variant="ghost" onClick={() => setEditing(true)}>Edit</Button>
        <Button size="compact" variant="danger" onClick={remove}>Remove</Button>
      </div>
    </div>
  );
}

function AddLessonTemplateForm({ versionId }: { versionId: string }) {
  const service = useEduTrackService();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [overview, setOverview] = useState("");
  const [objectives, setObjectives] = useState("");
  const [plannedActivities, setPlannedActivities] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    try {
      service.addLessonTemplate(versionId, {
        title,
        overview,
        objectives: objectives.split("\n").map((line) => line.trim()).filter((line) => line.length > 0),
        plannedActivities: plannedActivities.split("\n").map((line) => line.trim()).filter((line) => line.length > 0),
      });
      setTitle("");
      setOverview("");
      setObjectives("");
      setPlannedActivities("");
      setOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not add this lesson template");
    }
  };

  if (!open) {
    return <div className="panel-footer-action"><Button variant="secondary" size="compact" onClick={() => setOpen(true)}>Add lesson <Icon glyph="+" /></Button></div>;
  }

  return (
    <form className="t1-form t1-subform" onSubmit={submit}>
      <div className="overline">New lesson</div>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <div className="session-fields">
        <label className="field"><span>Title</span><input required value={title} onChange={(event) => setTitle(event.target.value)} /></label>
        <label className="field field-wide"><span>Overview</span><textarea rows={2} value={overview} onChange={(event) => setOverview(event.target.value)} /></label>
        <label className="field field-wide"><span>Objectives (one per line)</span><textarea rows={3} value={objectives} onChange={(event) => setObjectives(event.target.value)} /></label>
        <label className="field field-wide"><span>Planned activities (one per line)</span><textarea rows={3} value={plannedActivities} onChange={(event) => setPlannedActivities(event.target.value)} /></label>
      </div>
      <div className="t1-form-actions"><Button type="submit" variant="primary">Add lesson</Button><Button type="button" onClick={() => setOpen(false)}>Cancel</Button></div>
    </form>
  );
}
