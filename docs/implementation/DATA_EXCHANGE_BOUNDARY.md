# Data-exchange boundary (Z4)

Written after proving the CSV import/export pipeline against a second,
materially different dataset (curriculum draft content) alongside the
original Student/Guardian consumer. Records the layering so a future change
doesn't accidentally blur it back together.

## Layers

| Piece | Layer | Where |
|---|---|---|
| RFC 4180 parse/serialize, size/row/column/cell limits, formula-injection neutralisation | GENERIC CORE | `app/lib/domain/csv.ts` |
| Format adapter wrapper + row-count limit + summary counting | GENERIC CORE | `app/lib/data-exchange/core.ts` |
| Student/Guardian row shape, structural validation | DATASET DEFINITION | `app/lib/domain/student-import.ts` |
| Curriculum draft content row/group shape, structural validation | DATASET DEFINITION | `app/lib/domain/curriculum-import.ts` |
| Auth, D1 repository, revision/audit plumbing, synthetic-request execution against the real route handler, HTTP response envelope | TUITION360 ORCHESTRATION | `worker/import-export-api.ts`, `worker/curriculum-import-api.ts`, `worker/export-api.ts` |
| Import/export panels | UI-SPECIFIC | `app/components/ImportStudentsPanel.tsx`, `app/components/ExportDataPanel.tsx` |

`app/lib/data-exchange/core.ts` has zero imports of any Tuition360 entity —
enforced by `tests/data-exchange-boundary.test.mjs`, mirroring
`packages/zeren-pagination/test/no-domain-import.test.mjs`. It does not know
"student" or "curriculum" exist.

## Why curriculum draft content, and what was deliberately left out

Curriculum was investigated per the Z4 brief rather than assumed suitable.
The existing domain commands (`EduTrackService.createCurriculum` /
`addLessonTemplate`) already support exactly the shape needed — create a
brand-new v1 draft and append lesson templates to it — with no schema
change and no bypass of domain rules. So curriculum import is scoped to
**draft creation only**:

- imported: curriculum identifier/name/description/target tier/related
  assessment definition, version metadata already supported by
  `createCurriculum`, and lesson template title/overview/objectives/planned
  activities via `addLessonTemplate`.
- never imported: published-version mutations, enrolments, student
  progress, completed sessions, or historical report data. Published
  `CurriculumVersion` immutability is untouched — import never writes to a
  published version, and every write goes through `handleCurriculumRequest`
  (the same handler `/api/curriculum/*` uses), never a direct repository
  write.

### Merge semantics: create-new-only, never merge

A `curriculum_code` that matches an existing `CurriculumDefinition` is
reported as a **duplicate** in preview and **skipped** in commit — its rows
are never applied. The importer does not attempt to add lessons to an
existing draft, amend a published version, or otherwise merge imported
content into existing state. This was a deliberate choice, not an oversight:
curriculum's draft/publish/amend/archive model already has careful guards
around what can enter a draft and when (publish-readiness validation, the
discard-draft path, amend/archive guards), and CSV row order/grouping gives
no reliable signal for "the operator meant this row to edit lesson template
X" versus "add a new lesson." Inventing that inference would risk silently
corrupting a draft an operator is editing by hand. Re-running the same
import twice is therefore idempotent by skipping, not by merging.

## Cardinality: why curriculum import is grouped, not row-per-entity

Student import is one CSV row = one entity. Curriculum content is
genuinely different: many rows (one per lesson) describe one curriculum,
grouped by `curriculum_code` — the first row for a code carries the
curriculum-level fields, later rows for the same code carry only lesson
fields. This grouping/ungrouping logic lives in
`app/lib/domain/curriculum-import.ts` (`groupCurriculumImportRows`), not in
the generic core, because it is not something a third, cardinality-different
dataset could reuse as-is — it is honestly dataset-specific.

## Capability registry and format adapters

CSV is the only real format. `app/lib/data-exchange/core.ts` defines
`DataExchangeFormatAdapter` and `CSV_FORMAT_ADAPTER` so dataset validation,
preview, execution, and result handling are written against the adapter
interface, not against CSV specifically — proving that a second format
(XLSX/JSON) would slot in at the format-adapter boundary without touching
those layers. No second format is implemented in this session; adding one
speculatively was explicitly out of scope.

## Decision

**DATA EXCHANGE: INTERNAL MODULE ONLY.** Two real, materially different
consumers now share the generic core honestly (no `if (dataset === ...)`
branching inside `app/lib/data-exchange/core.ts`), which is real evidence
the boundary holds. It is not yet "proven reusable" in the stronger sense
the maturity model asks for (a second *application*, not just a second
dataset, hasn't exercised it) — that stays a `packages/@zeren/*` candidate
for a later session, once a second Zeren-family app exists to prove it
against. XLSX/JSON remain deferred; nothing here forced their addition to
make the design look more generic than the evidence supports.
