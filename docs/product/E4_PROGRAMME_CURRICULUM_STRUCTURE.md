# E4A — Programme / Curriculum Structure: Product + Technical Design

Status: **design only. No production code, schema, or migration was changed
to produce this document.** Every non-trivial claim below cites the actual
file/line it was verified against in this repository on branch
`claude/e4a-programme-curriculum-design-4tv5ov`, off `main` at commit
`142cfcb`. This document builds on and narrows:

- `docs/product/LEARNING_OPERATIONS_DOMAIN_MODEL.md` ("P6B")
- `docs/product/E1_FLEXIBLE_ENROLMENT_RELATIONSHIPS.md` ("E1A")
- `docs/product/E2_EDUCATOR_STAFF_ASSIGNMENT.md` ("E2A")
- `docs/product/E3_COHORTS_GROUP_DELIVERY.md` ("E3A")
- `docs/security/C2_MULTI_LEARNER_ACCESS_SCOPING.md` ("C2A")

It does not restate those documents' own evidence except where directly
load-bearing for E4's own decisions.

This session had one deliberate checkpoint after Task 10. That checkpoint
was reported and confirmed before continuing — see §1–§10 below, which are
the (lightly re-formatted, unchanged in substance) checkpoint findings, and
the confirmation is recorded in §Decision register.

---

## 1. Problem (Task 3)

Not "add programme hierarchy." The actual problem, evidenced by the
archetype stress test (§5) and the current model's structure (§Current
model below), has four distinct parts:

1. **WHAT a provider offers** — today: `CurriculumDefinition` +
   `CurriculumVersion`. Confirmed sufficient for every archetype tested
   (§5) with no new offering-shape needed.
2. **WHICH offering a learner is enrolled in** — today: `Enrolment.curriculumVersionId`,
   an exact, pinned, immutable-for-life reference (`db/schema.ts` enrolments
   table; unchanged by E1A). Confirmed this must not weaken (§8/Task 8).
3. **HOW an enrolment relates to another enrolment** — already fully owned
   by E1A's `relationshipType`/`predecessorEnrolmentId`. E4 must not
   duplicate or shadow this authority (§Progression boundary).
4. **HOW lessons are delivered** — already fully owned by E3A's cohort/
   delivery model. E4 must not touch it (§E3 interaction).

E4's actual scope, once these are separated out, is narrow: **does the
catalog itself need any new structure to represent what a provider offers,
beyond what `CurriculumDefinition`/`CurriculumVersion` already give?** The
checkpoint (§10) found the answer is "at most a thin, optional, descriptive
layer" — not a new hierarchy and not a new enrolable/executable entity.

## 2. Current Curriculum model (Task 1)

Recovered directly from code — `app/lib/domain/types.ts`, `db/schema.ts`,
`app/services/edu-track-service.ts`, `app/components/CurriculumView.tsx`,
`app/data/seed.ts`, `app/data/search.ts`, `app/data/insights.ts`,
`app/lib/domain/curriculum-import.ts`, `app/lib/domain/config.ts`.

| # | Question | Answer | Evidence |
|---|---|---|---|
| 1 | What does Curriculum represent? | `CurriculumDefinition`: `id`, `schoolId`, `name`, `code`, `description`, `targetTier` (`tier_a\|tier_b\|tier_c`), `relatedAssessmentDefinitionId`, `currentVersionId`. A named, coded, screening-tier-tagged offering identity. | `types.ts:152-161` |
| 2 | What does CurriculumVersion represent? | `id`, `definitionId`, `versionNumber`, `status` (`draft\|published\|archived`), `midReviewLessonNumber`, `expectedDurationWeeks`, `finalReviewRequirements`, `publishedAt`, `lessonTemplateIds`. The actual deliverable content snapshot. | `types.ts:163-176` |
| 3 | Is Curriculum mutable after creation? | Name/code/description/targetTier/relatedAssessmentDefinitionId are write-once (set only in `createCurriculum`); no `updateCurriculumDefinition` method exists anywhere. The only field that changes post-creation is the system-managed `currentVersionId` pointer, moved by `publishCurriculumVersion`/`archiveCurriculumVersion`. | `edu-track-service.ts:366-416, 592-597, 606-633` |
| 4 | Is a published CurriculumVersion immutable? | Yes. `requireDraftCurriculumVersion` (`:216-221`) gates every content-editing method; only a `draft` may be edited. `amendCurriculum` clones (not edits) a published version into a new draft, including deep-copied lesson templates with new ids. | `edu-track-service.ts:216-221, 424-461` |
| 5 | What does Enrolment pin? | The exact `curriculumVersionId` — never the definition. No update path ever touches it. | `types.ts:241-256`; `db/schema.ts` enrolments table |
| 6 | Are LessonTemplates version-specific? | Yes, strictly. `curriculumVersionId` NOT NULL FK; `amendCurriculum` deep-copies templates into new rows for the new draft rather than sharing them. | `types.ts:178-186`; `edu-track-service.ts:434-445` |
| 7 | Can one Curriculum have many Versions? | Yes, unique on `(definitionId, versionNumber)`; at most one `draft` at a time is enforced (`amendCurriculum`, `:431-433`), but many `published`/`archived` versions coexist as history. | `db/schema.ts:116-127` |
| 8 | Parent/child curriculum hierarchy? | **None.** No `parentCurriculumId`/`seriesId`/`programmeId` field anywhere in schema, types, or migrations. | Confirmed by direct grep, zero matches |
| 9 | Subject/learning-area field? | **None.** The only quasi-classification field is `relatedAssessmentDefinitionId` — a scoring-method link, not a subject taxonomy. | `types.ts:152-161`; grep, zero matches |
| 10 | Level/track/pathway field? | **None**, other than `targetTier` — a closed 3-value **screening-placement** enum shared with `RubricVersion`/`AssessmentSession.tierResult`, not a curriculum-level/pathway concept. | `types.ts:128, 158` |
| 11 | Prerequisite model? | **None.** Zero matches for `prerequisite` anywhere. | Grep, zero matches |
| 12 | Does next-curriculum provenance imply a global sequence? | No. Screening recommendation is **tier-driven**: `resolveTierCurriculumDefinition` matches *any* currently-published curriculum whose `targetTier` fits (`config.ts:32-51`), never a fixed curriculum-to-curriculum mapping. Final-review "next curriculum" is a **manual, free-choice staff selection** from every published version system-wide (`ReviewsView.tsx:362-394`); `completeReview` hardcodes the completion report's own recommendation fields to `null` (`edu-track-service.ts:1861-1862`). Neither mechanism reads or writes any curriculum-to-curriculum field. | `config.ts:32-51`; `ReviewsView.tsx:362-394`; `edu-track-service.ts:1861-1862` |
| 13 | Is any ordering between curricula persisted? | **None.** No `displayOrder`/`sortOrder` field on `CurriculumDefinition`; `CurriculumIndexView` has no sort control, only a name/code search filter. | Grep, zero matches; `CurriculumView.tsx:20-36` |
| 14 | Can curricula operate independently today? | Yes — the only mode that exists. Confirmed operationally: curriculum import (`curriculum-import.ts`) never merges into an existing curriculum, always creates a fresh, independent v1 draft with a unique code; a duplicate code is rejected, never merged. | `curriculum-import.ts:18-26, 103-205` |
| 15 | UI assumptions about "curriculum"? | Flat, filterable, ungrouped list (`CurriculumIndexView`, name/code substring filter only); detail page assumes one definition → many linearly-ordered versions → one linear, gapless 1..N lesson sequence with move-up/move-down only, no nesting. Creation form has no parent/subject/level/pathway field. | `CurriculumView.tsx:20-138, 149-357` |

**Seed data corroboration:** three independent curricula — *Foundation
Communication Programme* (`FCP-A`, `tier_c`), *Foundation Development
Programme* (`FDP-B`, `tier_b`), *Advanced Communication Programme* (`ACP-C`,
`tier_a`) — flat, no series, no field connecting them
(`app/data/seed.ts:238-256`). The seed's own narrated learner journey
(FCP-A → FDP-B → ACP-C) is carried **entirely by the enrolment chain**
(`ENR-j-1 → ENR-j-2 → ENR-j-3`, tier-recommendation + manual next-enrolment
selection, `seed.ts:33-36, 266-268`) — no field on the three
`CurriculumDefinition` rows themselves records this relationship. This is
the concrete, present-day instance of the exact hazard Task 6 warns about,
and it already resolves correctly today (the "relationship" a human reads
into the tier ordering has zero enforcement authority; only the enrolment
chain does).

**Search/Insights/Reports/Data-Exchange:** all operate on the flat
`curriculumDefinitions`/`curriculumVersions` collections with no grouping
construct anywhere (`app/data/search.ts:118`; `app/data/insights.ts:127-158`;
`app/lib/data-exchange/registry.ts:29-39`).

## 3. Terminology (Task 2)

| Term | User-facing? | Internal/schema? |
|---|---|---|
| **Curriculum** | Admin/authoring section name only: "Content / Curriculum" nav, "Curriculum library" page title (`CurriculumView.tsx:41-42`) | Dominant: `CurriculumDefinition`/`CurriculumVersion` types, all service methods, DB tables, route `/curriculum/[id]` |
| **Programme** | **The dominant day-to-day label** — column headers in `StudentsView.tsx`, `LessonsView.tsx`; "Current programme" in `Student360View.tsx`; "Recommended programme" in `ParentReportView.tsx`; "programme versions"/"Mid-programme review point" inside the Curriculum admin UI itself (`CurriculumView.tsx:43, 327, 620`) | Variable/prop names only (`programmeLabel`, `programmeCode`, `recommendedProgramme`) |
| **Lesson** | Fully user-facing throughout | `LessonTemplate`/`LessonSession` types, matching tables |
| **Course** | **Not found anywhere** | — |
| **Level** | Only as free-text `Student.schoolLevel` (e.g. "Primary 1") — the learner's external school grade, unrelated to curriculum leveling | Not a Curriculum field |
| **Stage** | "Stage" column in `StudentsView.tsx` — a **derived enrolment-journey status label** (`selectors.ts:436-512`, e.g. "Awaiting screening," "Curriculum completed"), not a curriculum property | Reused unrelated as a React wizard-step name in `ImportStudentsPanel.tsx` |
| **Track** | Not found as a domain concept (only CSS class names `progress-track`, purely visual) | — |
| **Subject** | **Not found anywhere** | — |

**Finding:** the terminology split Task 32 asks E4A to evaluate ("internal
`Curriculum`, user-facing `Programme`") **already exists organically in the
product**, with no entity split required to produce it — day-to-day
student/parent/teacher screens already say "Programme"; "Curriculum"
survives as the admin/internal name. This is a real, low-cost, already-
proven data point, not a hypothetical option.

**Suitability across provider types:** the word "Curriculum" (and its
already-established informal synonym "Programme") already stretches to
intervention in the seed data itself ("Foundation Communication
**Programme**"). Nothing in the archetype stress test (§5) or the codebase
surfaces evidence that either word breaks for language, music, coding,
exam-prep, or private tutoring — the tension the session anticipated is not
a terminology tension at all; it is a catalog-organization tension (§Catalog
structure).

## 4. Domain boundaries reasserted (Task 4)

Unchanged from P6B/E1A/E2A/E3A, restated only to confirm E4 does not
encroach on them:

- **Curriculum/Programme definition + CurriculumVersion** — E4's own
  subject matter; may gain optional descriptive metadata (§Catalog
  structure), never new enrolable/executable structure.
- **Enrolment** — pins exactly one `CurriculumVersion` (§Enrolable unit);
  unchanged by E4.
- **EnrolmentRelationship (E1)** — owns all learner-specific sequencing/
  concurrency semantics. E4 catalog structure must never become a second,
  competing source of progression truth (§Progression boundary).
- **StaffAssignment (E2)** — owns educator-functional-role assignment,
  scoped to learner/enrolment/session, never to catalog structure (§E2
  interaction).
- **DeliverySession / IndividualLearningRecord (E3)** — own delivery
  events and per-learner records. E4 does not touch either (§E3
  interaction).
- **C2 access scoping** — governs multi-learner read paths. Catalog
  entities are centre-scoped, not learner-specific, and are never routed
  through C2 (§C2 interaction).

## 5. Archetype stress test (Task 5)

| # | Archetype | Classification | Why |
|---|---|---|---|
| 1 | Linear Level 1→2→3 | D (E1) | Three independent `CurriculumDefinition` rows; sequencing is an E1 relationship fact, never a catalog fact (§Current model Q12). |
| 2 | Maths + Science independently | A (supported today) | Two unrelated curricula, two unrelated enrolments — the base case. |
| 3 | Core English + Phonics Support | A/D | Two curricula, two enrolments, `relationshipType: independent` (E1A); no E4 structure. |
| 4 | Foundation→Standard→Advanced track | D, same as #1 | "Track" is sequencing between offerings, not a new catalog concept (§Pathways/tracks). |
| 5 | Music Grade 3 (Theory/Practical/Aural) | C or D | Behavior-dependent — resolved in §Components below; no new entity either way. |
| 6 | 8-session Exam Prep, no successor | A | `CurriculumVersion` + templates + Enrolment + final review already represents this fully. |
| 7 | Rolling-entry language programme | F | Genuine execution-model gap — see §Rolling entry. Not a catalog-structure gap. |
| 8 | Assessment-led placement | A | Screening → tier-matched recommendation → Enrolment already implements this (`config.ts:32-51`). |
| 9 | Coding + optional Robotics extension | A/D | Independent curriculum + independent (optional) enrolment. |
| 10 | Private tutor, bespoke programme | A, with G at the edges | Ordinary authoring supports one-off definitions; true per-learner ad hoc customization is out of scope (§Bespoke programmes). |

## 6. Catalog structure vs. learner journey (Task 6)

**Confirmed boundary, evidenced concretely (not hypothetically) by the
seed data's own tier-ordered curricula (§Current model):** a human reading
`FCP-A → FDP-B → ACP-C` might assume a global sequence; no such sequence is
persisted, and the only real link is the per-student enrolment chain.

**Rule for everything below:** any future catalog-level grouping/level/order
metadata (§Catalog structure, §Level metadata, §Ordering) must remain
**strictly descriptive** — display and navigation only. It must never become
an implicit or fallback authority for learner progression. That authority
stays exactly where E1 already placed it: `relationshipType`/
`predecessorEnrolmentId` on `Enrolment`.

## 7. Programme vs. Curriculum (Task 7)

| Option | Evidence for | Evidence against |
|---|---|---|
| A — keep Curriculum as the offering | Matches all 10 archetypes (§5); matches the codebase's own UI copy already conflating the two words (§Terminology); zero behavioral gap found | — |
| B — Programme → Curriculum → CurriculumVersion (3-tier hierarchy) | None found | No archetype required a third tier; introduces ambiguity about which layer is enrolable (directly against Task 8's invariant) |
| C — lightweight, non-enrolable grouping | Direct evidence: the seed data's own tier-family (three related-but-unlinked curricula) is a real, present-day example a centre would plausibly want grouped for catalog navigation, with zero behavioral requirement beyond that | Only worth it if authoring/navigation value is confirmed (§Catalog grouping) |
| D — other | Not evidenced | — |

**Decision: Option A, with Option C (thin grouping, §Catalog structure) as
an optional additive layer.** Programme does not deserve a new domain/
execution entity. This holds the checkpoint's line and the pattern already
set by E1A and E2A, both of which concluded with additive extensions to
existing entities rather than new aggregates.

## 8. What is enrolable? (Task 8)

**Unchanged: `CurriculumVersion` is the sole enrolable unit**, pinned for
the enrolment's lifetime (§Current model Q5). No archetype in §5 requires
enrolling at a "Programme" layer above that. **This invariant is not
weakened by anything in this document.**

## 9. Component programmes (Task 9)

Applying the task's own rule — a component earns a new entity only if it
independently affects lifecycle, enrolment, versioning, delivery, or
reporting:

- **Shared lifecycle** (one enrolment, one final review, one completion
  event covers Theory + Practical + Aural together) → they are **content
  sections inside one `CurriculumVersion`** (e.g. grouped `LessonTemplate`s
  by a display label). No new entity. Matches the already-fully-supported
  "8-session exam prep" pattern (§5 #6).
- **Independent lifecycle** (each component has its own progress, review,
  completion, can be separately dropped) → each component **is simply a
  separate `CurriculumDefinition`**, and "Music Grade 3" is an informal
  grouping label three independent enrolments happen to share (§Catalog
  structure's Option C territory) — not a Module entity.
- No third pattern (a reusable, cross-curriculum shared "component" object)
  is evidenced anywhere in this codebase — no such reuse mechanism exists
  today, and no archetype requires one.

**Conclusion: no Module/Component entity is justified.** Both possible
answers are already fully expressible with the existing two-entity model;
which answer applies is a per-curriculum authoring choice, not a schema
question.

## 10. Checkpoint decision (Task 10) — CONFIRMED

Reported and confirmed before proceeding. Restated for the record:

**A.** Current Curriculum model: a flat, independent, versioned offering
with zero hierarchy, zero grouping, zero ordering, zero prerequisite
fields, tagged only with a closed screening-placement tier. "Programme" is
already the dominant informal/UI synonym for the same entity.

**B.** 7 of 10 archetypes fully supported today or by already-designed E1;
components resolve without a new entity once behavior is checked; only
rolling-entry (#7) is a genuine open gap, and it is an execution-model
question, not a catalog-structure one.

**C.** All sequencing/progression/concurrency gaps are E1 concerns,
already owned by `relationshipType`/`predecessorEnrolmentId`.

**D.** The one real, evidenced gap is organizing a recognizable family of
related offerings for catalog navigation (the seed data's tier-family) —
satisfiable with descriptive, non-enrolable grouping metadata.

**E.** Programme does not deserve a new domain entity. No archetype, no
codebase evidence, and no terminology tension produces a behavioral
requirement for it.

**F.** A grouping/series concept is *sufficient if* it earns its value
beyond a flat filterable list — evaluated with full rigor below (§Catalog
grouping), not assumed.

**G.** No new execution entity is necessary. Enrolment continues to pin
exactly one `CurriculumVersion`.

**Smallest candidate structural model:** current entities, optionally plus
a thin, non-enrolable, non-versioned grouping label and/or descriptive
level/order metadata directly on `Curriculum`. No Programme entity, no
Module entity, no prerequisite engine. **This is the ceiling for every task
below — nothing past this point may reintroduce structure this checkpoint
ruled out.**

---

# Post-checkpoint: Tasks 11–58

## 11. Subject / Learning Area (Task 11)

P6B already evaluated and explicitly declined this for E1's scope
("LearningArea/Subject as a layer above Curriculum — Not retained... no
evidence in this codebase or product journey justifies a layer above
`CurriculumDefinition`," P6B §I). E1A reconfirmed it (§19). This session
re-evaluates fresh for E4 and reaches the same answer, for the same
underlying reason: the codebase has zero subject/learning-area concept
today (§Current model Q9), and no archetype in §5 required one to be
*correctly represented* — at most, one would help *browsing*.

**Decision: Option B — optional free-text/category metadata**, not a
first-class `LearningArea` entity (Option C). A first-class entity would
need its own lifecycle, its own management UI, and its own referential
integrity story to earn the complexity — nothing in this evidence base
asks for that; a single optional descriptive field (e.g. `learningArea:
string | null` on `CurriculumDefinition`) fully serves catalog filtering,
search faceting, and reporting grouping (§Search, §Insights) without
inventing a taxonomy the product doesn't need yet. Per the task's explicit
constraint, subject/learning-area **must never** determine enrolment
overlap, progression, start eligibility, assignment, or completion — it is
presentational only, mirroring the §Catalog structure boundary.

## 12. Level / Stage metadata (Task 12)

**Decision: descriptive metadata only — `levelLabel: string | null`**, free
text (e.g. "Grade 3," "Foundation," "Level 1"), never numeric, never
globally ordered, never used to infer progression. This directly follows
the checkpoint's Task 6 boundary and the standing instruction not to infer
meaning from names/labels: a level label like "Maths Level 2" tells staff
and learners something human-readable; it must carry **zero** runtime
authority. If catalog ordering is ever added (§Ordering), it is a
*separate*, explicit, staff-set field — never derived by parsing
`levelLabel`.

## 13. Catalog grouping / series (Task 13)

**Is grouping worth adding at all?** Evidence for: the seed data's own
tier-family (three curricula that a centre would plausibly want to browse
together) is a real, present-day case with no behavioral requirement
attached — exactly the shape a lightweight, optional grouping serves.
Evidence against inflating it: no archetype requires more than a label; no
current UI pain (beyond an ungrouped flat list, §Current model Q15) was
found to be actively reported as broken, only foreseeable as the catalog
grows.

**Decision: yes, but minimal** — an optional `ProgrammeSeries` grouping
label:
- **Purpose:** catalog navigation, filtering, human understanding only.
- **Cardinality:** a `Curriculum` belongs to **zero or one** series
  (`seriesId: string | null` on `CurriculumDefinition`). **Not** many-to-many
  — no evidence anywhere in this codebase or the archetype stress test
  produced a case where one curriculum needed to appear under two
  different series; minimal cardinality is preferred per the task's own
  instruction, and a many-to-many join would be pure speculative
  generalization.
- **It is never itself enrolable** (§Enrolable unit is unchanged).
- Series membership **must never** create or imply learner progression
  (§Progression boundary) — two curricula in the same series remain exactly
  as independent, from a learner's perspective, as two curricula in
  different series.

## 14. Ordering (Task 14)

**Decision: an optional `displayOrder: number | null` on `Curriculum`,
scoped to its series (meaningless outside one), purely for catalog
presentation.** Rationale: if a series contains Level 1/2/3, staff
plausibly want them listed in a sensible order in the authoring UI and
catalog browse view — a real, low-cost convenience. **Explicit rule,
restated for emphasis given the danger the task itself flags:** catalog
order is descriptive only; it must never be read by any progression,
eligibility, or recommendation logic. E1's `relationshipType`/
`predecessorEnrolmentId` remains the only mechanism that can ever produce
an actual "successor" relationship. This is enforced not by a runtime
check but by **construction** — no design in this document proposes any
code path that reads `displayOrder` for anything other than a sort key in
list rendering.

## 15. Pathways / tracks (Task 15)

Stress-testing Foundation → Standard → Advanced: this is representable
today as three independent curricula, optionally grouped under one series
with ordering, with any actual learner's movement between them expressed
by E1's `relationshipType: progression`. **No distinct runtime behavior was
found that a "Track" entity would add** beyond what series + order +
E1-relationship already give — the task's own rejection rule applies
directly: reject labels that don't earn behavior. **Decision: do not create
Track.** "Track" is purely a naming convention a centre might apply to a
series (e.g. naming it "Foundation Track"), not a schema concept.

## 16. Prerequisites (Task 16)

**Decision: deferred, not modelled.** No current workflow in this codebase
enforces or even records a prerequisite relationship between two
curricula (§Current model Q11). E1 already handles explicit learner-level
progression gating (a successor cannot start until its specific
predecessor completes, E1A §7). A curriculum-level "Advanced Coding
requires Intro Coding" **enforcement** mechanism would need real workflow
evidence this session did not find (no staff-facing request, no existing
partial implementation, no archetype in §5 depending on enforcement rather
than staff judgment). Staff may recommend appropriately using existing
tools (screening tiers, free-text review recommendations, series grouping
for discoverability) without any new enforcement machinery.

## 17. Co-requisites (Task 17)

**Decision: not modelled, for the same reason as §16.** "Theory must
accompany Practical" is exactly the Music-Grade-3 component question
already resolved in §9: if the product truly wants that coupling enforced,
the correct representation is a **single `CurriculumVersion`** covering
both (shared lifecycle), not a co-requisite relationship type between two
separate curricula. No education-terminology concept is added just because
the terminology exists; the underlying behavior is already representable.

## 18. Optional / elective components (Task 18)

Coding Fundamentals + optional Robotics Extension: **decision — represent
as a separate, independent curriculum**, not a nested elective structure.
This is archetype #9 (§5), already classified A/D: an independent
`CurriculumDefinition` plus an independent (optional, staff/parent-chosen)
enrolment composes cleanly with zero new structure. Composition through
enrolments (E1's `independent` relationship) is preferred over a nested
elective concept, per the task's explicit preference and the checkpoint's
ceiling.

## 19. Short course model (Task 19)

Archetype #6 (§5), classified **A — fully supported today.** `CurriculumVersion`
+ `LessonTemplate`s + `Enrolment` + the existing single mandatory
`final_review` (E1A/P6B §J: "a curriculum version has exactly one linear
lesson sequence and at most one mid-review point," `types.ts:169`,
`scaffoldReviewsForEnrolment`) already represents an 8-session course with
no expected successor — "no successor" is simply the fact that no
progression enrolment is ever created for it, which requires no special
handling.

**Is a mandatory final review a deliberate product opinion or a
limitation?** Evidence points to **deliberate opinion, not a limitation for
short-course providers**: `docs/product/DECISIONS.md`'s "Final-review
authority" entry (cited by E1A §15) treats final review as the sole
completion authority across the entire product, with no carve-out
discussed anywhere for short courses. Nothing in this session's evidence
suggests short-course providers are currently unable to use the product —
only that they'd complete the same final-review step every other
provider type does. **Classified: existing deliberate product opinion,
unchanged by E4.** Not altered here.

## 20. Rolling entry (Task 20)

**Inspected directly: `EduTrackService.startEnrolment`
(`edu-track-service.ts:1325-1430`).** Every `CurriculumVersion`'s full set
of `LessonTemplate`s is materialized into `LessonSession` rows at
enrolment start (`newSessions`, filtering only templates that don't already
have a session — i.e., on first start, *all* of them); the first
incomplete session by `lessonOrder` becomes `"current"`, every other
becomes `"upcoming"` (`:1345-1375`). **There is no entry-point parameter,
no field anywhere in `Enrolment` or the creation commands that lets a
learner begin at template order 8 instead of order 1.**

**Classification: current lesson scaffolding assumes every enrolment
starts at the first template — confirmed by direct code inspection, not
inferred.** Supporting rolling entry for real would require one of:
selective lesson scaffolding (skip materializing templates before an entry
point — a `startEnrolment` behavior change), or a separately-created,
shorter `CurriculumVersion` starting at the desired point (usable today,
zero code change, but requires staff to author a distinct version per
entry point rather than one canonical version), or a fundamentally
different execution model (partial/resumable session sets). **This is a
real, F-classified execution-model gap (§5 #7), not a catalog-structure
gap** — it does not change the Programme-vs-Curriculum decision (§7) or
require any new catalog entity. Per the task's explicit instruction, no
implementation design is proposed here; this is a scoping-only finding for
a future session, should rolling-entry ever become a real product
priority.

## 21. Assessment-led placement (Task 21)

Archetype #8 (§5), classified **A.** Screening → `resolveTierCurriculumDefinition`
(tier-matched, any published curriculum for that tier, `config.ts:32-51`) →
recommendation-status Enrolment already fully implements this
(§Current model Q12). **No pathway machinery is added.** If a `learningArea`
metadata field is added (§11), it could optionally narrow tier-matching to
a specific area in a later session — not proposed or scoped here, since no
current screening flow distinguishes by area (only one assessment
definition exists in the seed data, §Current model).

## 22. Learner-specific / bespoke programmes (Task 22)

Archetype #10 (§5): private tutors creating highly customized paths.
Evidence found: ordinary curriculum authoring already supports creating a
one-off `CurriculumDefinition` + version for any bespoke need — nothing
prevents a tutor from authoring "Javier's Custom Maths Path" as a fully
independent curriculum today. **Decision: no expansion of scope.** Neither
"clone then customize per-learner" nor "learner-specific CurriculumVersion"
nor "ad hoc lessons outside curriculum" is evidenced as needed — each would
weaken the immutable-version-pinning invariant (§8) or introduce a
structure (per-learner curriculum forking) with no current workflow
requesting it. Fully bespoke, session-by-session improvisation without any
curriculum backing is judged **out of scope** — it would move the product
away from structured learning-operations territory, which is a considered
product-direction boundary, not a gap in this domain model.

## 23. Curriculum versioning (Task 23)

The most important existing invariant, reconfirmed unweakened: **published
`CurriculumVersion` is immutable; `Enrolment` pins the exact version for
life** (§Current model Q4/Q5). Every proposed E4 structure (series,
learning area, level label, display order) lives **only** on
`CurriculumDefinition`, never on `CurriculumVersion` or on `Enrolment` —
confirmed by construction, since none of §11–§18's decisions touch the
version or enrolment layer at all.

- **If series metadata changes** (e.g. a curriculum is moved to a
  different series): old enrolments do not care — an enrolment holds
  `curriculumVersionId` only, never a series reference.
- **If a LearningArea label changes:** historical reports do not change —
  reports snapshot at generation time (§Reports below), and no report
  field derives from live catalog metadata.
- **If catalog order changes:** history does not change, for the same
  reason — order is a `CurriculumDefinition`-level display field, entirely
  outside the enrolment/report chain.

**The boundary, stated plainly:** catalog metadata (series, learning area,
level label, order) is **presentational and mutable**; the **historical
executable learning definition** (`CurriculumVersion` + its
`LessonTemplate`s, plus everything an `Enrolment` snapshots) is **fixed and
immutable**. E4 introduces nothing that crosses this line.

## 24. Grouping versioning (Task 24)

**Decision: `ProgrammeSeries` (if implemented, §13) does not version.**
Its name/description are ordinary mutable presentational metadata — there
is no evidence any consumer needs to know "what the series looked like on
date X," unlike `CurriculumVersion`, which must answer "what did this
learner's programme actually contain" for as long as that enrolment
exists. Versioning a pure grouping container would be complexity with no
consumer, directly against the task's own default-to-no-versioning
guidance.

## 25. Curriculum retirement (Task 25)

**Inspected: `archiveCurriculumVersion`** (`edu-track-service.ts:606-633`).
A published version moves to `status: "archived"`, blocked by default if
any active enrolment is still pinned to it (`activeEnrolmentsBlockingArchive`),
overridable with an explicit `force` option. `createEnrolment` requires
`status === "published"` (§Current model Q5's citation), so an archived
version simply stops being offered for new enrolments while every existing
enrolment keeps pointing at it, completely untouched.

**This mechanism already fully handles retirement at the version level.**
There is **no separate status field on `CurriculumDefinition` itself** —
"the curriculum is retired" today is implicit (all its versions are
archived, `currentVersionId` recomputes to `null` on last-version archive,
`:619-633`). **Decision: E4 needs nothing new here.** This is not conflated
with version immutability (§23) — retirement is a **status transition**
(offered vs. not-offered-for-new-enrolment), immutability is a **content
freeze** (this version's content never changes); they are already correctly
distinct concepts in the existing code and E4 does not touch either.

## 26. Recommendations (Task 26)

Unchanged: screening recommends via tier-match to a **specific published
`CurriculumVersion`** (through its definition's `currentVersionId`
resolution, §Current model Q12); final-review "next curriculum" is a
manual staff pick of a **specific published version**. **Decision:
recommendation continues to target an executable curriculum/version**,
optionally displayed within its series context if one exists (a UI nicety
— "Maths Level 2, part of the Primary Mathematics series" — never a change
to what is actually referenced or pinned). Exact provenance is preserved:
nothing proposed in §11–§18 adds a second, competing notion of "what was
recommended."

## 27. E1 interaction (Task 27)

Restated as the load-bearing rule this entire document defers to: **catalog
structure (series/order/learning-area/level-label) never overrides or
substitutes for E1's `relationshipType`/`predecessorEnrolmentId`.** Two
learners can share a series-adjacent pair of curricula (Level 1, Level 2)
and have completely different actual relationships — one progresses,
one takes only Level 1, one enrols in Level 2 independently without ever
touching Level 1. Nothing in this document's proposed fields (§13/§14) is
readable by, or referenced from, any E1 code path — confirmed by
construction, since every field proposed here lives on
`CurriculumDefinition`, and E1A's own data model (§9 of that document) adds
its two new fields exclusively to `Enrolment`.

## 28. E2 interaction (Task 28)

No conflict. E2's `StaffAssignment` is scoped to (Learner | Enrolment |
Session), never to catalog structure (E2A §Domain changes). A staff member
may teach curricula across many series/learning-areas; nothing in this
document introduces or implies a "capability by learning area" assignment
concept. If `learningArea` metadata (§11) is ever used to assist staff
capability classification in a future session, that is **noted here only
as a future compatibility observation**, not part of E4A's scope — mirrors
exactly how E2A itself flagged the analogous curriculum/programme
capability question as "not needed for E2 v1" (E2A line 222, "Teacher A is
one of the educators who can teach Maths Level 1" — capability/resource
allocation, not learner-facing assignment).

## 29. E3 interaction (Task 29)

E3A's own decision is authoritative and is not redesigned here: "Cohort
references at most a programme/curriculum *definition* (for display/
filtering), never a specific version; each member's actual pin lives on
their own enrolment, untouched" (E3A, Option B, lines 256-257).
**Verification only:** every structure proposed in this document
(`ProgrammeSeries`, `learningArea`, `levelLabel`, `displayOrder`) lives on
`CurriculumDefinition`, exactly the layer E3A already expected a Cohort
might reference for display purposes — none of it creates ambiguity about
what is actually delivered, since delivery still resolves through the
member's own pinned `CurriculumVersion`, unchanged.

## 30. C2 security interaction (Task 30)

**Verified: `CurriculumDefinition.schoolId` is a required, non-null FK**
(`db/schema.ts:112-114`) — curriculum/catalog resources are already
centre-scoped today, before any E4 change. Every entity proposed in this
document (`ProgrammeSeries`) would be created the same way, scoped to a
school/centre, never to an individual learner. **None of it is
learner-specific, and none of it is routed through C2** — C2A's own
framing ("is this centre-scoped, plus does a [multi-learner check apply]",
C2A line 136) resolves to "centre-scoped, no multi-learner check needed"
for every structure in this document, by the same reasoning C2A itself
applied to existing curriculum data. C1/C2 are untouched.

## 31. Authoring UX (Task 31)

Minimum useful IA, conceptual only:

```
Curricula (existing "Curriculum library")
  optional filter: by Series
  optional filter: by Learning Area
  list shows: name, code, series (if any), level label (if any), status

Curriculum detail (existing page, unchanged)
  + optional: series picker (assign/remove)
  + optional: learning area field (free text/select)
  + optional: level label field (free text)
  + optional: display order (only meaningful within a series)

Series management (new, minimal)
  list: series name, description, member count
  create/rename/describe a series
  (assigning curricula to a series happens from the curriculum detail
   page, not a separate drag-and-drop builder)
```

**Explicitly not designed:** a curriculum-builder overhaul, a drag-and-drop
hierarchy editor, or any nested "programme structure" authoring screen —
none of that is needed for optional, flat, single-level grouping metadata.

## 32. Learner/staff-facing labels (Task 32)

Given §Terminology's finding — that "Programme" is *already* the dominant
user-facing word while "Curriculum" is *already* the internal/admin
name — **Option B is not a proposed change, it is the documented status
quo.** **Decision: keep it exactly as it is.** No terminology migration is
undertaken in E4A: the admin/authoring surface continues to say
"Curriculum" (matching its internal name, useful for staff who also touch
Data Exchange/import, which uses "curriculum" column headers), and
student/parent/teacher-facing surfaces continue to say "Programme," as
they already do. This costs nothing and changes nothing in code —
correctly recorded here as a decision (confirming the status quo is
intentional and adequate) rather than left unstated.

## 33. Student360 (Task 33)

Student360 already shows enrolments, not catalog abstractions (E1A §17's
Past/Now/Next, driven by `relationshipType`/`status`, unchanged by this
document). **Decision: no new catalog metadata is surfaced on Student360.**
A learner's card should continue to show the programme name (already
"Programme" per §32) and, at most, a level label if one exists on the
curriculum (e.g. "Maths — Level 2") — series/order/learning-area are
catalog-browsing aids with no learner-context value and are **not** added
to Student360 to avoid the "hierarchy noise" the task explicitly warns
against.

## 34. Search (Task 34)

**Decision: extend `SearchCurriculumResult`'s existing flat projection**
(`app/data/search.ts:118-122`, currently `{id, name, code, href}`) with the
new optional fields as filterable, not as new result types — search by
series name or learning area becomes possible, curriculum results
themselves remain a flat list of curricula (never series-as-a-result-type,
since series are not enrolable and not a page anyone navigates to as a
destination in the same sense a curriculum page is). Only fields E4 v1
actually adopts (§13/§11) are recommended for indexing — no speculative
fields.

## 35. Insights (Task 35)

`buildCurriculumInsights` (`insights.ts:127-158`) already aggregates
per-`CurriculumDefinition`. **Decision: E4 v1 requires no Insights change**
— it merely makes a future "learners by series" or "learners by learning
area" rollup possible by adding the underlying optional fields; building
that specific new dimension is deferred to whenever there's an actual
reporting request for it, avoiding metric duplication with the existing
per-curriculum breakdown that already answers most of the same question.

## 36. Reports (Task 36)

**Decision: `ReportVersion` continues to snapshot curriculum name/version
only, unchanged** — confirmed no existing report field derives from
series/learning-area/level-label, and none should be added. Published
`ReportVersion`s must remain historically stable (§23); series/learning-area
are mutable presentational metadata by design (§Mutability below), so
embedding them in a published report would violate the exact invariant §23
protects. If a report ever needs to display "part of the Primary
Mathematics series" contextually, that must be resolved by joining live
catalog data **for display of a live/current report only**, never baked
into the immutable snapshot itself — and this is explicitly **not** part of
E4 v1's scope, noted only to prevent a future session from getting this
wrong.

## 37. Data Exchange (Task 37)

Current Data Exchange operates on flat `curriculum`/`curriculumContent`
datasets (`registry.ts:29-39`; `tests/data-exchange-boundary.test.mjs:55`).
**Decision: no implementation now, but any future E4 grouping fields must
be added as additional optional columns on the existing `curriculum`
dataset**, never as a new dataset/entity requiring its own import/export
grammar — series/learning-area/level-label are simple scalar/nullable
fields, fully compatible with the existing CSV/XLSX row-per-curriculum
shape (`curriculum-import.ts`'s existing pattern of grouping import rows by
`curriculum_code` is unaffected).

## 38. Demo data (Task 38)

**No changes made in this session.** Noted for a future session: the
existing seed's three tier-tagged curricula could demonstrate a
`ProgrammeSeries` grouping without adding complexity (they already read as
a natural family); a fourth, ungrouped, short-course curriculum (matching
archetype #6) would demonstrate the "no series required" case cleanly.
This is a future seed-data enhancement suggestion, not a requirement — the
demo should stay as simple as it already is until E4 is actually
implemented.

## 39. Data model options (Task 39)

**MODEL 1 — current entities + optional metadata (no series entity):**
`Curriculum` gains `learningArea: string | null`, `levelLabel: string | null`.
No grouping entity at all — pure metadata, no cross-curriculum relationship
of any kind.

**MODEL 2 — optional series/group entity (recommended):**
```
ProgrammeSeries: id, schoolId, name, description
Curriculum: existing fields
  + seriesId: string | null
  + displayOrder: number | null   (meaningful only within a series)
  + learningArea: string | null
  + levelLabel: string | null
Enrolment: unchanged, continues pinning CurriculumVersion.
```

**MODEL 3 — first-class Programme (Programme → Curriculum → CurriculumVersion):**
Rejected (§7) — no behavioral distinction earns a third enrolable-adjacent
tier.

**MODEL 4 — composition/module graph:** Rejected (§9, §16, §17, §18) — no
archetype requires cross-curriculum composition beyond independent
enrolment.

**Recommendation: MODEL 2.** It is the smallest model that gives the one
real, evidenced value (organizing a family of related offerings for
catalog navigation, §13) without touching the enrolable unit, without
adding any progression authority, and without any entity that requires its
own versioning or complex lifecycle (§24, §Mutability). Model 1 remains a
valid, even smaller fallback if a future implementation session judges even
the series entity isn't worth building yet — both models share the
identical metadata fields on `Curriculum`, so choosing between them can be
deferred to that session without design risk now.

## 40. Cardinality (Task 40)

```
ProgrammeSeries
  1 → many Curricula   (a series groups many curricula)

Curriculum
  0/1 → ProgrammeSeries   (a curriculum belongs to zero or one series)

Curriculum
  1 → many CurriculumVersions   (unchanged, existing)

CurriculumVersion
  1 → many LessonTemplates   (unchanged, existing)

Enrolment
  → exactly one CurriculumVersion   (unchanged, existing invariant, §8)
```

No many-to-many relationship is introduced anywhere. This is deliberately
the minimal cardinality the evidence supports (§13) — no archetype or
current-code finding demonstrated a need for a curriculum to belong to
multiple series simultaneously.

## 41. Mutability (Task 41)

| Field/entity | Mutable? |
|---|---|
| `ProgrammeSeries.name`/`.description` | Mutable, freely, at any time — pure presentation |
| `Curriculum.seriesId`/`.displayOrder`/`.learningArea`/`.levelLabel` | Mutable, freely, at any time — pure presentation, never referenced by any historical record |
| `Curriculum.name`/`.code`/`.description`/`.targetTier`/`.relatedAssessmentDefinitionId` | Unchanged, already write-once (§Current model Q3) |
| Published `CurriculumVersion` content | Unchanged, already immutable (§Current model Q4) |
| `Enrolment.curriculumVersionId` | Unchanged, already immutable for life (§8) |

Historical display (a report, an old enrolment's context) never depends on
any of the newly-mutable fields — confirmed by §36's explicit decision not
to snapshot them into reports.

## 42. Delete / archive semantics (Task 42)

**Decision: `ProgrammeSeries` may be soft-removed (a status/active flag or
simple removal from the UI list) but a curriculum whose `seriesId` pointed
to a removed series simply reverts to `seriesId: null`** — it does not
become invalid, does not lose any historical meaning (series membership was
never historically load-bearing, §41), and does not need an archive
mechanism of its own beyond what already exists for `CurriculumVersion`
(§25). **No hard delete of a `Curriculum` or `CurriculumVersion` referenced
by any enrolment** — this is unchanged, existing behavior (§25's
`activeEnrolmentsBlockingArchive` already enforces exactly this for
versions); E4 invents nothing new here.

## 43. Conceptual migration design (Task 43)

**DESIGN ONLY. No SQL, no migration number, no schema edit.** Migration
0011 is published historical history and remains untouched. Its reconciliation
is complete according to the product owner's supplied 2026-09-26 staging
evidence, but E4 remains deferred and is not authorized to start in this
session. Any future implementation requires its own scoped audit.

**Conceptual delta, if Model 2 (§39) is chosen:**

- **New table concept, `ProgrammeSeries`:** an id, a required reference to
  the owning school (mirroring `CurriculumDefinition.schoolId`'s existing
  pattern), a name, a description. No versioning, no status lifecycle
  beyond simple presence/removal (§42).
- **New nullable, reference-shaped column on the existing curriculum-
  definitions table:** points at a `ProgrammeSeries` row; absent by default
  for every existing row.
- **New nullable integer column on the same table:** a display-order
  value, meaningful only when the series reference is also present;
  absent by default.
- **Two new nullable text columns on the same table:** a learning-area
  label and a level label, both free text, both absent by default.
- **No FK reshape, no rebuild of any existing table.** The curriculum-
  definitions table gains columns only; the series concept is an
  entirely new, small, independently-droppable table with a single
  outbound FK to the schools table (mirroring the existing
  `schoolForeignKey` pattern already on curriculum-definitions,
  `db/schema.ts:114`).
- **Indexes:** one on the new series-reference column (for "list curricula
  in this series" lookups); none needed on the two free-text label columns
  unless a future session's Search work specifically requires them.
- **Nullable/default strategy:** every new column defaults to null/absent;
  no column is ever required.
- **Existing-row interpretation / backfill:** every existing curriculum row
  gets all four new columns set to null/absent. This is not a judgment
  call — it is the honest statement that no historical curriculum was ever
  classified into a series, learning area, or level, because no such
  concept existed when those rows were created (§Legacy data below).
- **Deletion behavior:** the series table's rows may be removed when no
  longer wanted (§42); removing one clears (sets null) the reference column
  on any curriculum that pointed to it — never cascades to delete the
  curriculum itself.

This delta is additive-only, in the same spirit as E1A's own conceptual
migration design — it does not rebuild or touch `tuition360_students`,
`tuition360_guardians`, or `tuition360_enrolments`, and therefore does not
inherit migration 0011's specific FK-rebuild failure mode
(`docs/M1_MIGRATION_0011_FORENSICS.md`).

## 44. Legacy data (Task 44)

**Zero-assumption rule, stated explicitly per the task's own instruction:**
every existing curriculum keeps `seriesId = null`, `displayOrder = null`,
`learningArea = null`, `levelLabel = null` — **unconditionally, for every
row, with no exceptions.**

**Explicitly rejected: inferring anything from names.** The seed data
itself contains exactly the tempting case the task warns about — "Foundation
Communication Programme," "Foundation Development Programme," "Advanced
Communication Programme" all plausibly form a series, and "Foundation"/
"Advanced" plausibly suggest level labels. **None of this is backfilled.**
This mirrors the project's own prior finding (referenced by the standing
session instructions): the earlier seed-independence audit specifically
found and fixed real bugs caused by inferring meaning from data shape
rather than explicit fields. A human curator, not a heuristic, is who
decides which existing curricula belong to a series after this ships —
historical truth ("we never recorded this") is preferable to a clever
classification that might be wrong for a name that doesn't fit the pattern
(e.g. a differently-named intervention curriculum that a heuristic would
miss or miscategorize).

## 45. API / command design (Task 45)

Only commands actually earning their keep, no generic
`updateProgrammeStructure({...})` surface:

```
createProgrammeSeries({ name, description })
  → ProgrammeSeries. Permission: curricula.manage (existing, §46).

updateProgrammeSeriesMetadata(seriesId, { name?, description? })
  → ProgrammeSeries. Same permission.

assignCurriculumToSeries(curriculumId, seriesId)
  → Curriculum { seriesId }. Rejects if curriculum already has a
    different seriesId set (must remove first) — keeps the 0/1
    cardinality (§40) structurally clear rather than silently overwriting.

removeCurriculumFromSeries(curriculumId)
  → Curriculum { seriesId: null }.

reorderCurriculumWithinSeries(seriesId, orderedCurriculumIds)
  → updates displayOrder for each curriculum in the given series only;
    rejects a curriculum id not currently in that series.

setCurriculumClassification(curriculumId, { learningArea?, levelLabel? })
  → Curriculum. Separate from series commands because a curriculum can
    have a learning area/level label with no series at all (§40's
    independent cardinalities).
```

Deliberately **not** added: a generic bulk "update catalog structure"
command, a series-deletion command with cascading side effects beyond the
simple null-out already described (§42), or any command that writes to
`CurriculumVersion`/`Enrolment` — none of this document's fields ever
touch those layers (§23/§27).

## 46. Permissions (Task 46)

**Decision: reuse the existing `curricula.manage` permission** (the same
gate already governing `createCurriculum`/`amendCurriculum`/
`publishCurriculumVersion`, confirmed by `CurriculumView.tsx:23`'s
`useTuition360Permission("curricula.manage")` check). No new permission is
introduced. Rationale: series/learning-area/level-label are catalog
administration, exactly the same security surface and the same
centre-level authority as curriculum content management itself — there is
no evidence of a distinct security boundary between "who may create a
curriculum" and "who may group curricula," and inventing one would be
speculative generalization the task warns against.

## 47. Audit (Task 47)

**Decision: extend the existing `activityRecords` pattern minimally.**
Curriculum-version publishing remains the most important audited event
(unchanged). For catalog structure: one event type,
`programme_series_updated` (covers create/rename/describe, mirroring how
`curriculum_draft_created`/`curriculum_published` are already coarse-
grained single events per meaningful action, `edu-track-service.ts:413,
596`), and reuse of the existing curriculum-scoped activity stream for
series/classification assignment changes (no new event type needed for
`assignCurriculumToSeries`/`setCurriculumClassification` — these can log
under the existing curriculum entity's activity trail). **Explicitly not
audited as its own event:** cosmetic series renaming beyond the one
coarse-grained update event — no event explosion, matching the task's
explicit instruction and E1A's own precedent (§22 of that document).

## 48. Performance (Task 48)

- **Curriculum list:** adding four nullable columns to an already-loaded
  row has no new query cost; filtering by series/learning area is a simple
  indexed-or-not `WHERE`/in-memory filter, no N+1 risk since
  `CurriculumIndexView` already loads the full `curriculumDefinitions`
  collection into memory (`CurriculumView.tsx:27-36`, unchanged pattern).
- **Recommendation selection:** `resolveTierCurriculumDefinition` already
  scans all published curricula for a tier match (`config.ts:32-51`); an
  optional learning-area narrowing (§21) would be an additional in-memory
  filter on the same already-loaded collection, not a new query shape.
- **Search:** extending `SearchCurriculumResult`'s existing flat map with
  four more fields is free — no new join, no new query.
- **Student360/Insights:** no new per-student or per-enrolment fan-out is
  introduced (nothing in this document adds a field to `Enrolment` or
  changes anything about how those views compute today).
- **Likely index (conceptual only, no implementation):** an index on the
  new series-reference column, for "list all curricula in this series"
  lookups (§43). No other index is evidenced as needed.

## 49. Test strategy (Task 49)

Design-only, matching the task's own list, refined with this document's
specific field names:

**Versioning**
1. Enrolment continues to pin the exact `CurriculumVersion` regardless of
   any catalog metadata change.
2. A published `CurriculumVersion`'s content remains immutable after any
   series/classification change to its parent curriculum.
3. A later curriculum version does not alter any historical enrolment's
   pinned version.

**Catalog**
4. A legacy curriculum with `seriesId = null`, `learningArea = null`,
   `levelLabel = null`, `displayOrder = null` remains fully valid and
   functions identically to today.
5. Assigning/removing a series, or changing learning area/level label/
   display order, has zero effect on any enrolment's lifecycle, status,
   or eligibility.
6. Reordering curricula within a series (`reorderCurriculumWithinSeries`)
   does not change any learner's actual progression relationship.
7. Archiving/retiring a curriculum version (existing mechanism, §25) does
   not corrupt or alter any historical enrolment, regardless of that
   curriculum's series membership.

**E1 boundary**
8. Two curricula in the same series, with sequential `displayOrder`, do
   **not** automatically create an `EnrolmentRelationship` for any learner
   enrolled in both.
9. Progression remains only ever created by an explicit E1 command
   (`createProgressionEnrolment`/`createNextEnrolment`) — never inferred
   from series adjacency.
10. Two independent enrolments (`relationshipType: independent`) may
    belong to curricula in the same series with no behavioral difference
    from two independent enrolments in unrelated series.

**Recommendation**
11. Screening/review recommendation continues to pin an exact intended
    `CurriculumVersion`, unaffected by series/classification metadata
    changes made after the recommendation was created.
12. Catalog grouping cannot silently redirect a recommendation — the
    recommendation's target `curriculumVersionId` is set once, at
    creation, and never re-derived from series membership.

**Report history**
13. A published `ReportVersion` remains stable (same rendered curriculum
    name/version) after any subsequent series/learning-area/level-label
    change to the referenced curriculum.

**Permissions**
14. A user lacking `curricula.manage` is rejected from every new command
    in §45, exactly as they already are from `createCurriculum`.

## 50. Archetype acceptance matrix — final model (Task 50)

| Provider structure | Column |
|---|---|
| Linear tuition (Level 1→2→3) | SUPPORTED WITH E1 (sequencing) + E4 METADATA (optional series/order for navigation) |
| Independent subjects (Maths/Science/Coding) | SUPPORTED WITH CURRENT MODEL |
| Intervention/support (Core + Phonics) | SUPPORTED WITH E1 |
| Language (rolling entry) | REQUIRES FUTURE EXTENSION (§20 — execution model, not E4 structure) |
| Music (Theory/Practical/Aural components) | SUPPORTED WITH CURRENT MODEL (single version, content sections) *or* SUPPORTED WITH E1 (independent enrolments), per §9's behavioral test |
| Coding/enrichment (+ optional module) | SUPPORTED WITH E1 (independent enrolment) |
| Exam prep (short course) | SUPPORTED WITH CURRENT MODEL |
| Private tutor (bespoke) | SUPPORTED WITH CURRENT MODEL, edges INTENTIONALLY OUT OF SCOPE (§22) |
| Rolling-entry programme | REQUIRES FUTURE EXTENSION |
| Assessment-led placement | SUPPORTED WITH CURRENT MODEL |

**This matrix demonstrates E4's actual earned complexity is small:** of ten
provider structures, none require new E4 *structure* to function correctly
— the only two rows needing anything beyond current-model-plus-E1 are
optional navigation metadata (a convenience, not a requirement) and one
genuine future execution-model gap unrelated to catalog structure. This is
the evidence base for §52's minimum-scope recommendation.

## 51. What NOT to build (Task 51)

Explicitly rejected/deferred, with the evidence already established above:

- Generic curriculum/programme graph engine (§9, §16, §17, §18 — no
  cross-curriculum composition need evidenced).
- Prerequisite enforcement engine (§16 — no enforcement workflow
  evidenced, only recommendation via existing tools).
- Co-requisite engine (§17 — resolves to single-CurriculumVersion
  authoring when the coupling is real).
- Elective/module dependency graph (§9, §18).
- Syllabus standards framework / qualifications framework (never raised
  by any archetype in §5).
- Timetable, attendance, credits, certificates, academic terms/semesters
  (pre-existing non-goals, `docs/product/DECISIONS.md`, unaffected by E4).
- Course catalog marketplace / multi-provider LMS content engine (no
  evidence Tuition360 serves more than one provider per deployment;
  out of scope per the standing single-centre product framing, §58).
- A first-class `Programme` entity (§7).
- A `Module`/`Component` entity (§9).
- A `Track` entity (§15).
- Many-to-many series membership (§13/§40 — zero-to-one is sufficient).
- Series versioning (§24).

## 52. E4 v1 minimum scope (Task 52)

**E4 v1 does not need a new execution entity.** Confirmed by the
checkpoint (§10) and every task since. The smallest worthwhile E4
implementation, per the evidence assembled in §11–§50:

- Retain `Curriculum` (`CurriculumDefinition`) as the enrolable-adjacent
  programme definition, unchanged in its existing fields.
- Add optional `ProgrammeSeries` grouping (Model 2, §39) — or, if a future
  implementation session judges even that isn't worth building yet, Model
  1 (metadata fields with no grouping entity) remains a valid, smaller
  fallback with identical migration risk profile.
- Add optional descriptive `learningArea`/`levelLabel`/`displayOrder`
  metadata, all nullable, all presentational only.
- Preserve `CurriculumVersion` as the immutable executable definition,
  unchanged.
- Preserve `Enrolment → exactly one CurriculumVersion`, unchanged (§8).
- No global progression authority is added anywhere in the catalog layer
  (§27) — E1 remains the sole learner-journey authority.
- No enforcement mechanism (prerequisite, co-requisite, elective) is
  added (§16-§18).

## 53. Domain model finalization (Task 53)

Only what E4 changes, layered onto the existing conceptual model (P6B §I,
extended by E1A/E2A/E3A):

| Concept | E4A change |
|---|---|
| Learner, Guardian, Staff | Unchanged |
| Curriculum/Programme (`CurriculumDefinition`) | **+4 optional fields**: `seriesId`, `displayOrder`, `learningArea`, `levelLabel` — all nullable, presentational |
| **ProgrammeSeries** (new, optional) | Grouping label only; not enrolable; not versioned; 1→many curricula, curriculum 0/1→series |
| CurriculumVersion | Unchanged |
| Enrolment | Unchanged by E4 (E1's fields stand as already designed) |
| EnrolmentRelationship (E1) | Unchanged; remains sole progression authority |
| StaffAssignment (E2) | Unchanged |
| Cohort, DeliverySession, IndividualLearningRecord (E3) | Unchanged |
| Screening, Review, Report | Unchanged |

## 54. Implementation phasing (Task 54)

If E4 v1 (§52) is ever implemented, with migration 0011's sequencing gate now
complete according to supplied evidence:

- **E4.1** — catalog metadata/schema: the four new `Curriculum` fields +
  optional `ProgrammeSeries` table (§43). Migration-gated.
- **E4.2** — authoring UI: series management screen + curriculum detail
  fields (§31). No schema change.
- **E4.3** — recommendation/search integration: optional learning-area
  narrowing in screening tier-matching (§21); Search facets (§34). No
  schema change beyond E4.1.
- **E4.4** — historical/report compatibility verification: confirm (not
  just assert) that published reports remain unaffected by catalog
  metadata edits (§36) — a verification phase, not new functionality.
- **E4.5** — acceptance/performance: run the test plan (§49); confirm no
  new N+1 pattern in practice (§48).

This is illustrative, not a commitment — a future implementation session
scopes it for real, migration-gated throughout.

## 55. Decision register (Task 55)

| Decision | Context | Decision | Rationale | Trade-off |
|---|---|---|---|---|
| Curriculum vs Programme meaning | Session's own framing risked inventing hierarchy | Same entity; "Programme" is the existing informal/UI synonym | Zero behavioral gap found across 10 archetypes; terminology split already exists organically (§32) | None found — status quo already serves both audiences |
| Does Programme become an entity | Task 7/10 | No | No archetype produces a behavioral fork a 3rd tier would resolve | Loses nothing; a future genuine need can still add it later |
| Enrolable unit | Task 8 | `CurriculumVersion`, unchanged | Preserving version-pinning is a hard invariant across the whole system | None — this was never in question |
| Series/grouping decision | Task 13 | Optional, 0/1 cardinality, non-enrolable, non-versioned | Seed data itself shows a real family-grouping case with zero behavioral need | Adds one small optional table; smallest form that captures the real value |
| Subject/LearningArea decision | Task 11 | Optional free-text field, not an entity | P6B/E1A already declined an entity; nothing new changes that | Loses taxonomy validation; acceptable since no taxonomy need was found |
| Level metadata decision | Task 12 | Free-text `levelLabel`, no numeric/global ordering | Task 6's boundary — never infer progression from a label | Staff must set progression explicitly via E1 regardless of label |
| Catalog ordering semantics | Task 14 | Descriptive `displayOrder`, scoped to series, never read by progression logic | Same boundary as above | Order and actual progression can silently disagree — acceptable since they answer different questions |
| Global progression decision | Task 6/27 | Catalog never carries progression authority | Seed data's own tier-family shows the exact danger this avoids | None — this is a pure safety win |
| Prerequisite decision | Task 16 | Not modelled/enforced | No enforcement workflow evidenced | Staff must judge appropriateness manually, as they already effectively do |
| Component/module decision | Task 9/17/18 | No new entity; behavior test decides curriculum-vs-enrolment representation | Both existing patterns already cover every case found | Authoring judgment call per curriculum, not schema-enforced |
| Short-course compatibility | Task 19 | Fully supported today | Mandatory final review is deliberate product opinion, unaffected | None |
| Rolling-entry compatibility | Task 20 | Not supported; genuine execution-model gap | Direct code inspection of `startEnrolment` | Real gap, explicitly out of E4's scope to solve |
| Recommendation target | Task 26 | Exact curriculum/version, optionally displayed in series context | Matches existing tier-match + manual-pick mechanisms exactly | None |
| Versioning boundary | Task 23/41 | All new fields presentational/mutable; version+enrolment stay immutable | Directly protects the system's most important existing invariant | None |
| Legacy data behavior | Task 44 | All-null backfill, zero inference from names | Matches this project's own prior seed-independence-audit lesson | Requires manual curation later; correct over convenient |
| Terminology decision | Task 32 | No change — status quo (internal Curriculum, user-facing Programme) already correct | Confirmed by direct UI-copy audit | None — free win |
| E4 v1 scope | Task 52 | Metadata + optional thin grouping only | Full evidence trail §11-§50 | Ceiling explicitly held per checkpoint instruction |

## 56. Documentation

This document. References rather than duplicates P6B/E1A/E2A/E3A/C2A per
the task's own instruction. **P6B's conceptual model is updated only in
the sense of this document's own §53 table** — P6B's own file is not
edited, since nothing in P6B's substantive analysis is contradicted by
E4A (P6B's own explicit non-retention of LearningArea/Subject as a first-
class entity is reconfirmed, not reversed, by §11 above).

## 57. Release impact (Task 57)

**FROZEN LOCAL RC REMAINS VALID.**

The frozen Local RC implements the narrower, flat curriculum model
described in §Current model — this document's entire analysis confirms
that model is internally consistent and produces no misrepresentation for
any archetype tested (§5/§50). E4A proposes only optional, additive,
presentational metadata and one optional non-enrolable grouping entity —
none of it is implemented, none of it changes any RC-tested behavior, and
none of it contradicts any invariant the RC actually enforces. No
product-correctness issue was discovered in this session (the one
candidate finding, rolling-entry non-support, §20, is documented
narrowness against a hypothetical future archetype, not a defect against
any currently-claimed product invariant — no documented invariant claims
rolling entry is supported today).

## 58. Domain-design arc verdict (Task 58)

**DOMAIN MODEL SUFFICIENT FOR PLANNED NEXT VERSION.**

Evidence: P6B + E1A + E2A + E3A + C2A + E4A now form a coherent model
where:
- **Curriculum/Programme** (E4A): sufficient as-is, plus at most thin
  optional metadata — no open structural question remains (§7, §52).
- **Enrolment relationships** (E1A): scoped to independent + progression,
  with supplementary/replacement explicitly deferred pending real need,
  not because they were missed.
- **Educator assignment** (E2A): scoped to the two functionally-distinguished
  roles the domain already half-supports.
- **Group delivery** (E3A): scoped, with the C2 security gate explicitly
  required before any E3 shared-read path ships — a real, acknowledged,
  not-yet-cleared dependency, but a **known** one, not an unknown.
- **Access scoping** (C2A): scoped and gating E3, as designed.
- **E4A** (this document): confirms the catalog layer needs nothing more
  than optional metadata to support every provider archetype tested.

**Why not invent E5 (Organisation/Branch) now:** the task's own framing is
explicit that an old roadmap implying E5 is not evidence for building it.
Checked directly: the only concrete multi-organisation gaps found across
this entire arc are P6B's own findings — `database.schools[0]?.id`
hardcoding a single active school in `createCurriculum`
(`edu-track-service.ts:386`, reconfirmed present in this session's own
evidence-gathering) and globally-unique (not per-school) curriculum codes
(`edu-track-service.ts:383`). Both are already classified by P6B as **P2,
real but not currently blocking any near-term roadmap item** — and nothing
discovered in E1A, E2A, E3A, C2A, or this E4A session surfaces a *new*
multi-organisation requirement beyond what P6B already found and
deliberately deprioritized. A single-centre product deferring
multi-organisation work is a legitimate, evidence-supported choice, not an
oversight — the product today serves exactly one school row, correctly and
consistently, everywhere this session and its predecessors looked.

**No material domain decision was left open by this session either** — §52's
E4 v1 scope is fully specified, §39's model choice is fully specified (with
an explicit, low-risk fallback if a future session wants an even smaller
first cut), and no task in this document ends in an unresolved question
mark. The one genuine open item (rolling entry, §20) is an **execution-model**
question explicitly out of E4's domain-structure scope, not a domain-design
gap this arc is responsible for closing.

**Recommendation: freeze the domain-design arc here.** Migration 0011's
hosted reconciliation is now complete according to the product owner's
supplied 2026-09-26 staging evidence. E1's additive 0016 is locally
implemented and remains pending this final pre-publication audit; E2/C2/E3/E4
remain design-only and require their own scoped implementation and audit.

## 59. Confirmation checklist (Task V)

- [x] No production code changed (`app/`, `worker/`, `db/index.ts` untouched).
- [x] No schema changed (`db/schema.ts` untouched).
- [x] No migrations created or modified (`migrations/` untouched).
- [x] No Cloudflare or live D1 access performed.
- [x] No Wrangler authentication performed.
- [x] No deployment performed.
- [x] `migrations/0011_student_guardian_field_limits.sql` untouched.
- [x] No E1, E2, E3, or C2 implementation.
- [x] No curriculum/programme/subject/branch implementation.
- [x] No generic graph engine implementation.
- [x] `@zeren/reusable-auth` untouched.
- [x] No `packages/` (Foundation package) changes.
- [x] No commit created automatically by this session — left for the
      orchestrating session/user to review and commit.
