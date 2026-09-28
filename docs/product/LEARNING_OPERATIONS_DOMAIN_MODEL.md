# P6B — Learning Operations Domain Model

Status: **analysis only. No production code, schema, or migration was
changed to produce this document.** This is a read-evidence exercise: every
non-trivial claim below cites the actual file/line it was verified against
in this repository at commit `58e7589` (branch
`claude/learning-ops-domain-model-8uvjvn`). Where evidence was ambiguous or
could not be directly verified, that is stated explicitly rather than
inferred.

This document does not replace `docs/DOMAIN_INVARIANTS.md`,
`docs/ARCHITECTURE.md`, or `docs/product/PRODUCT.md` — it builds on them and
links to them rather than repeating their content. Where this document and
those disagree, treat this document as the newer, narrower-scope one; those
three remain the authoritative description of the *current* product.

## Why this exists

Tuition360's implemented, tested (742/742 passing at the time of this
session) lifecycle is: Learner → Curriculum → Enrolment → Lesson Delivery →
Review → Report → Progression. It was built for one implicit shape: one
student, one curriculum at a time, one teacher. Product review asked whether
that shape is an accident of the current implementation or a considered
boundary, and what a broader learning-operations model (multiple concurrent
curricula, sequential vs. independent curricula, multiple educators, group
delivery, multiple provider types) would actually require. This document
answers that with evidence, not speculation, and recommends nothing be
implemented from it yet.

---

## A. Current domain model

Grounded in `db/schema.ts`, `app/lib/domain/types.ts`, and
`app/services/edu-track-service.ts`. Cardinalities below are what the
**schema and service code actually enforce**, not what the UI happens to
render.

| Entity | Identity / key fields | Cardinality (as enforced) | Ownership / lifecycle authority | Historical behavior |
|---|---|---|---|---|
| `School` | `id` | Exactly one row is actually used (see §H, "single-school assumption") despite a plural table. | n/a | n/a |
| `StaffUser` | `id`, `schoolId` FK | Many per school; `role` is `administrator \| teacher` (`app/lib/domain/types.ts:20`). | Provisioned via `@zeren/reusable-auth`; row itself owned by Tuition360. | Status `active \| invited` (`db/schema.ts:39`). |
| `Student` | `id`, `schoolId` FK, **`teacherId` NOT NULL FK** (`db/schema.ts:53`) | One school; **exactly one `assignedTeacherId`** — a hard column, not a join table. | `students.manage`; reassignment additionally requires `administration.manage` (`docs/product/PRODUCT.md` §2). | Status `active \| awaiting_action \| completed`. |
| `Guardian` | `id` | Many-to-many with Student via `student_guardians` (`db/schema.ts:304-316`); legacy 1:1 `guardians.student_id` column retained but inert (`docs/ARCHITECTURE.md` "student_guardians is the only active relationship source of truth"). | Shared contact identity — one edit updates every linked student's view. | Status `active \| pending_verification \| revoked`; one `isPrimary` guardian per student (unique index, `db/schema.ts:311`). |
| `AssessmentSession` (kind=`screening`) | `id`, `studentId`, `enrolmentId: null` for screenings | One per screening event; many per student over time (no cap). | `screenings.manage`. | `draft → completed`; completion freezes `criterionResults`, `overallScore`, `tierResult`, pinned `assessmentVersionId`/`rubricVersionId` (`app/lib/domain/types.ts:209-227`). |
| `Recommendation` | Not a table — it is `AssessmentSession.recommendationCurriculumVersionId` plus the `recommended`-status `Enrolment` it spawns | One recommendation enrolment per completed screening, enforced by a **unique index on `sourceScreeningId`** where not null (`db/schema.ts:166`). | Created by `completeScreening` (`app/services/edu-track-service.ts:950-984`), not user-invoked directly. | Immutable once the screening completes. |
| `ParentDecision` | `id`, scoped to `(reportVersionId, guardianId)` unique (`db/schema.ts:293`) | One decision row per guardian per report version; a guardian can decide on the same report only once (idempotent — `recordRecommendationDecision`). | `parent_reports.manage` server-side write, or the public token-bound parent route. | Immutable; never edited, only re-created against a new report version. |
| `Enrolment` | `id`, `studentId` FK, **`curriculumVersionId` FK pinned for life**, **`teacherId` FK** | **Many enrolments per student are structurally permitted** — see §H. No DB constraint, unique index, or service check limits a student to one active enrolment. | `enrolments.manage`. Status machine (`canTransition`, `app/services/edu-track-service.ts:2135-2141`): `recommended → parent_accepted → cancelled`; `parent_accepted → enrolled\|in_progress\|cancelled`; `enrolled → in_progress\|cancelled`; `in_progress → completed\|cancelled`. Direct skips rejected. | `curriculumVersionId` cannot be changed by any update command (`docs/DOMAIN_INVARIANTS.md`). Provenance columns `sourceScreeningId` / `previousEnrolmentId` + `sourceReviewId` are each unique-indexed and mutually gated by a CHECK (`db/schema.ts:180`: both null, or both set together). |
| `CurriculumDefinition` / `CurriculumVersion` | `id`; version `(definitionId, versionNumber)` unique | One definition → many versions, `draft \| published \| archived`. | `curricula.manage`. | Only a draft is editable; publish freezes it; archive blocked while any enrolment still pins that version (`activeEnrolmentsBlockingArchive`, `app/services/edu-track-service.ts:612`). |
| `LessonTemplate` | `id`, `curriculumVersionId` FK, `order` | Many per curriculum version, strictly ordered (`order: number`, resequenced by `resequenceTemplates`). | Immutable once its curriculum version is published; a new version gets new template IDs. | Never mutated in place. |
| `LessonSession` | `id`, **`studentId` FK, `enrolmentId` FK, `lessonTemplateId` FK — all singular** (`db/schema.ts:182-197`) | One session per (enrolment, lessonOrder); one student per session — no group/shared-session shape exists at all. | `lessons.manage`; only the enrolment's current lesson (lowest-order unfinished) can be edited (`assertOpenLessonContext`, `app/services/edu-track-service.ts:2143-2151`). | Completed sessions are read-only; planned activities are snapshotted at creation so later template edits cannot rewrite history. |
| `TakeHomeNote` | `id`, `studentId`, `enrolmentId`, `lessonSessionId` — all required FKs | Many per lesson session; free text only. | `take_home_notes.manage`. | Independent of lesson/enrolment status. |
| `Review` | `id`, `enrolmentId`, `studentId`, `reviewerId` FK (defaults to `enrolment.teacherId` — see §H) | Scaffolded automatically at enrolment creation/start: 0-or-1 `mid_review` (skipped for single-lesson curricula) + exactly 1 `final_review` per enrolment; `final_review` is unique per enrolment (`db/schema.ts:237`). | `reviews.manage`. Only Final Review completion transitions the enrolment to `completed` (`docs/product/DECISIONS.md`, "Final-review authority"). | `scheduled → due → in_progress → completed`; `completedAt` set iff status is `completed` (CHECK, `db/schema.ts:241`). |
| `ReportVersion` | `id`, `studentId`, `enrolmentId` nullable (screening reports have none) | Versioned per `reviewId` where set (unique `(reviewId, versionNumber)`); at most one `current` per `reviewId` (`db/schema.ts:260-261`). | `reports.manage` / `reports.publish`. | Immutable snapshot; correction supersedes, never edits. |
| `ReportShare` (`tuition360_parent_report_access`) | `id`, `studentId`, `guardianId`, `reportVersionId` | Many shares per report/guardian over time (resend = revoke + new share). | `parent_reports.manage`. | Mandatory `expiresAt` (NOT NULL as of migration 0012); status `sent \| viewed \| expired \| revoked`. |
| `User`/`Staff` identity | `tuition360_staff_identities.identityUserId` PK, unique on `staffId` | **Exactly one identity user per staff row and vice versa** (unique index, `db/schema.ts:41-48`) — a 1:1 link, not many-to-many. | Owned by `@zeren/reusable-auth` linking; Tuition360 stores only the link row. | n/a |

The two-actor RBAC surface (`CENTRE_ADMIN`, `TEACHER`) is flat: permission
grants are centre-wide, not row-scoped
(`worker/integration/access-control/application-manifest.ts:32-77`; see §D
and the existing "current teacher row-scope assumption" decision in
`docs/product/DECISIONS.md`, which this document does not reopen).

---

## B. Variability dimensions

Comparing the spec's candidate framing ("one student → one curriculum →
one teacher" is a narrowing of a more general learning-operations shape)
against what is actually implemented, the product's *core* — the part every
provider stress-test scenario in §F still needs — is:

**Core product concepts (retained under any broadening):**
- A **Learner** record independent of any one engagement.
- A **Curriculum/Programme**, versioned, with an immutable published form.
- An **Enrolment**: one learner's pinned engagement with one exact
  curriculum version, carrying its own status lifecycle.
- **Delivery** as a sequence of planned, then delivered, session records
  bound to one enrolment.
- **Review** as a judgment-bearing checkpoint distinct from delivery
  completion.
- **Report** as an immutable, versioned, shareable snapshot.
- **Guardian/decision-maker** access that is scoped and read-only unless
  explicitly elevated.

**Context-specific implementation assumptions (candidates for
generalization, not structural requirements of the above):**
- Exactly one `assignedTeacherId`/`teacherId` per student/enrolment/review
  (§D, §H).
- Exactly one active school (§H).
- One enrolment implicitly treated as "the" current one in every read
  projection, even though the write model does not enforce that singularity
  (§C, §H).
- Delivery is always one learner per session (§E).
- Curriculum structure is a single strictly-ordered lesson list with at
  most one mid-review point (§C, §J).

This separation is the basis for every other section below: §A–H establish
what exists; §I–P decide what, if anything, should change and when.

---

## C. Curriculum/enrolment relationship taxonomy

**Today:** an `Enrolment` has exactly two possible provenance shapes,
mutually exclusive and DB-enforced by the CHECK on
`(previousEnrolmentId, sourceReviewId)` (`db/schema.ts:180`):

1. **Independent** — both null. Either the very first enrolment for a
   student, or (structurally, though not exercised by any current UI flow —
   see §H) an unrelated second enrolment a staff member creates directly via
   `createEnrolment`, which performs no check against the student's other
   enrolments at all (`app/services/edu-track-service.ts:654-684`).
2. **Progression/successor** — both set, and only reachable through
   `createNextEnrolment`, which requires the *exact* completed final review
   and its *exact* finalized `curriculum_completion` report for the
   *specific* previous enrolment (`app/services/edu-track-service.ts:686-717`
   — five separate identity/consistency checks). This is a strict successor
   relationship: one previous enrolment can have at most one next enrolment
   (unique index on `previousEnrolmentId`, `db/schema.ts:167`).

**Not modelled at all, anywhere in schema or service code:**
supplementary/support, replacement/alternative, prerequisite, co-requisite,
repeat, elective, short-course, or bridging relationships between
enrolments. There is no `EnrolmentRelationship` table or field of any kind
beyond the two provenance columns above.

**Smallest taxonomy that would produce meaningfully different behavior**
(discipline: only add a category if it changes what the system actually
does, per the task's instruction not to invent types without behavioral
difference):

| Category | Behavioral difference it would need to drive | Currently distinguishable? |
|---|---|---|
| Independent/parallel | No ordering constraint; reviews/reports/progress computed per-enrolment with no cross-enrolment gating. | Yes, today, by omission (both provenance columns null) — but only reachable by direct staff-initiated `createEnrolment`, not by any UI flow this repo implements end-to-end. |
| Progression/successor | Cannot start until the predecessor's final review + report exist; carries provenance for audit/traceability. | Yes — this is the only relationship type with real enforcement (`createNextEnrolment`). |
| Supplementary/support | Would need to *not* count toward the "one current enrolment" projection the same way a primary programme does (§H), and would need a "parent" enrolment reference distinct from progression provenance. | No — would require a new relationship kind, not reachable by reusing `previousEnrolmentId`/`sourceReviewId` (those are provenance-of-completion, not concurrency-linkage). |
| Replacement/alternative | Would need to supersede (not complete) a still-open enrolment — a transition `canTransition` does not have (only `in_progress → completed\|cancelled`). | No — `cancelled` exists but there is no "replaced-by" pointer from a cancelled enrolment to whatever replaced it. |
| Prerequisite/co-requisite/repeat/elective/short-course/bridging | Evaluated against the four above: every one of these is describable as either (a) a progression/successor relationship with different *metadata* about why (repeat = successor where the curriculum definition happens to be the same one), or (b) an independent/parallel relationship with a *labeling* difference only (elective vs. core is a curriculum-definition attribute, not an enrolment-relationship type), or (c) not yet reachable in the current single-teacher-single-path product at all (co-requisite implies scheduling coordination the product has no concept of — see "Non-goals," `docs/product/DECISIONS.md`). | No behavioral fork was found that these need beyond the four above. |

**Conclusion:** the smallest taxonomy that earns its keep is **four**
relationship kinds — independent/parallel, progression/successor,
supplementary/support, replacement/alternative — with prerequisite/
co-requisite/repeat/elective/short-course/bridging treated as *curriculum
metadata or a report-time label*, not separate enrolment-relationship types,
unless a real scheduling/co-requisite requirement (out of current scope)
appears later.

---

## D. Educator model

**Today, "teacher" is a single ownership slot reused at every layer, not a
capability or assignment concept:**

- `Student.assignedTeacherId` — one required FK (`db/schema.ts:53`).
- `Enrolment.teacherId` — defaults from `student.assignedTeacherId` when not
  explicitly passed (`app/services/edu-track-service.ts:660`,
  `:708`), but is itself a single required FK — an enrolment cannot have two
  teachers.
- `AssessmentSession.teacherId` (screenings/reviews) — single required FK.
- `Review.reviewerId` — defaults to `enrolment.teacherId` when unset
  (`app/services/edu-track-service.ts:1993`,
  `assertReviewOwnership` at `:2005-2013` only checks the reviewer is *some*
  staff user, not that they are the enrolment's teacher — so a different
  reviewer *can* be recorded, but nothing in the domain distinguishes "the
  delivering teacher" from "the reviewing assessor" as separate concepts;
  it is the same `teacherId`/`reviewerId` field reused).
- `ReportVersion.authorTeacherId` — single required field.
- `TakeHomeNote.authorStaffId` — single required field, but this one is
  genuinely just "who wrote this note," not an ownership/authority claim,
  so it does not carry the same coupling risk as the others.

**RBAC is flat and centre-wide**, not assignment-scoped: two roles only
(`CENTRE_ADMIN`, `TEACHER`), twenty permissions, all centre-wide
(`worker/integration/access-control/application-manifest.ts`). There is no
concept of "assigned to this student" vs. "not assigned" in the
authorization layer at all — this is already documented as an explicit open
product decision in `docs/product/DECISIONS.md` ("current teacher row-scope
assumption") and `docs/product/RISKS.md`; this analysis does not reopen or
re-litigate it, only confirms it is the same underlying single-owner
assumption visible in the data model.

**"Staff Assignment" vs. "Teacher ownership" as the durable concept:**
today's model *is* teacher-ownership: one FK, reused as default author,
default reviewer, and (via `assignedTeacherId`) default assignee for every
new enrolment. Nothing currently distinguishes:
- **who delivers** a lesson (would be a session-level assignment),
- **who administers/enrols** a student (today: the same `teacherId`),
- **who reviews/assesses** a student's progress (today: defaults to the
  same `teacherId`, though `reviewerId` is technically a free FK to any
  staff user, untested for that use), and
- **who owns/is accountable for** the student relationship overall (today:
  `assignedTeacherId`).

The evidence supports "Staff Assignment" (an explicit, possibly
multi-row, scoped relationship between a staff member and a
learner/enrolment/session, carrying a functional role) as the more durable
future concept, because the domain already half-distinguishes delivery
authorship (`Review.reviewerId` is a separate, independently-settable field
from `Enrolment.teacherId`, even though every current write path defaults
it to the same value) — the seam is already there, just unused.

---

## E. Individual vs. group delivery

**Today: delivery is architecturally single-learner, all the way down.**
`LessonSession` has `studentId` and `enrolmentId` as required, singular FKs
(`db/schema.ts:182-197`); there is a **composite FK**
`(enrolmentId, studentId) → (Enrolment.id, Enrolment.studentId)`
(`db/schema.ts:194`) that makes it schema-impossible for one lesson session
to serve more than one student, because an enrolment itself belongs to
exactly one student. `assertOpenLessonContext` further requires the
session's enrolment to be `in_progress` and the session to be the single
`current` one for that enrolment (`app/services/edu-track-service.ts:2143-
2151`); "current" itself is a per-enrolment invariant maintained by
`startEnrolment`'s session-repair logic (`docs/DOMAIN_INVARIANTS.md`, T3:
"exactly one session is `current`").

**Would this block future group delivery?** Evaluated against the framing
"delivery may be shared; learning records remain individual":

- **Blocking, structurally:** `LessonSession` cannot represent "one delivery
  event, many learners" without a new join concept — there is no
  `DeliverySession` distinct from the per-learner record today; they are the
  same row. Introducing shared delivery would require splitting today's
  `LessonSession` into (a) a delivery event (who taught what, when, to
  which group) and (b) a per-learner participation/record row — a genuine
  schema change (new table + FK reshape), not a compatible extension.
- **Not blocking:** the fact that each learner's *record* (observations,
  `resultSummary`, take-home notes, reviews, reports) is already
  learner-scoped and never shared across students is exactly the "learning
  records remain individual" half of the framing, and needs no change —
  reviews, reports, and take-home notes are already per-student/per-
  enrolment, never per-group.

**Conclusion:** the *recording* side of the model (reviews/reports/notes
being strictly per-learner) already matches the "shared delivery, individual
records" target shape and would not need to change. The *delivery event*
side (`LessonSession` conflating "the lesson that happened" with "this
learner's record of it") would need a real schema extension — this is a
REQUIRES SCHEMA CHANGE item in §G, not a REQUIRES DOMAIN EXTENSION-only one.

---

## F. Provider-type stress test

For each provider type: what maps onto the current model today without any
change, what's structurally missing, and whether the gap is core (would
require a domain change) or an optional extension (configuration/labeling
only).

| Provider type | Maps naturally today | Missing | Core gap or optional extension |
|---|---|---|---|
| 1-to-1 tuition (Tuition360's actual current shape) | Everything — this is the shape the product was built for. | Nothing. | n/a |
| Group tuition centre (many students, same class/session) | Learner, curriculum, review, report per student. | Shared delivery event (§E); a `LessonSession` is one-student-only. | Core gap — schema change. |
| Specialist/intervention (screening-led placement, individualized pathway) | Screening → tiered recommendation → pinned curriculum is exactly this shape already. | Nothing structural; possibly finer-grained tier/pathway branching, but the existing 3-tier deterministic mapping already generalizes to N tiers without a schema change (`PlacementTier` is a closed union today — a config/type change, not a domain change). | Optional extension. |
| Language school (multiple concurrent skill tracks — e.g. speaking + writing — per learner) | A learner can in principle hold multiple enrolments (write model permits it, §H) each against a different curriculum definition. | The read model (`getStudentProgress`) collapses to one `currentEnrolment` (§H) — would misrepresent "two tracks in parallel" as one current + N pending. | Core gap for correct product behavior, though not for raw data capture. |
| Music school (individual lessons, occasional group ensembles/recitals) | Individual lesson delivery. | Group/ensemble delivery, same gap as group tuition. | Core gap for the ensemble/recital case; optional for the individual-lesson case (already core). |
| Coding/enrichment academy (cohort-based classes, rolling enrolment) | Curriculum versioning already supports amend without breaking in-progress learners. | Cohort as a first-class delivery/scheduling unit; rolling/staggered starts within one cohort. | Core gap — no cohort concept exists at all (confirmed: no `cohort` table, column, or type anywhere in `db/schema.ts` or `app/lib/domain/types.ts`). |
| Exam-prep programme (fixed curriculum, single assessed outcome) | Maps almost exactly onto today's single-enrolment, final-review-gated completion model. | Nothing structural. | Optional extension (possibly a report-type label only). |
| Private tutor with multiple learners (one educator, many independent students, no shared sessions) | Maps directly — `assignedTeacherId` already supports one teacher serving many students, each with their own independent enrolment. | Nothing structural. | n/a |

**Pattern across the stress test:** every gap traces back to exactly two
structural absences — (1) no shared/group delivery event, and (2) no
concept of more than one *concurrently meaningful* enrolment per learner in
the read model. Both are already identified independently in §E and §H;
the stress test does not surface a third, previously-unseen structural gap.

---

## G. Capability matrix

Columns: **SUPPORTED TODAY** (works, exercised) / **MODEL-ONLY** (schema
permits it but no UX/flow reaches it) / **DOMAIN EXTENSION** (new
concept/relationship, same tables) / **SCHEMA CHANGE** (new table or FK
reshape) / **NEW MODULE** (a capability area the product does not touch at
all today) / **OUT OF SCOPE** (deliberately excluded per
`docs/product/DECISIONS.md`, not a gap).

| Capability | Classification | Evidence |
|---|---|---|
| One learner, one curriculum at a time | SUPPORTED TODAY | The only flow any test/UI path exercises end to end. |
| One learner, sequential curricula (progression) | SUPPORTED TODAY | `createNextEnrolment`, `tests/t7-next-curriculum.test.mjs` per `docs/product/DECISIONS.md`. |
| One learner, two independent concurrent curricula | MODEL-ONLY | `createEnrolment` has no exclusivity check (`app/services/edu-track-service.ts:654-684`); but `getStudentProgress` collapses to one `currentEnrolment` (§H) — data can exist, no UI/reporting path represents it correctly. |
| Supplementary/support enrolment alongside a primary one | DOMAIN EXTENSION | No relationship kind exists for "supplementary" (§C); would reuse existing tables with a new relationship column. |
| Replacing/superseding an open enrolment (not via completion) | DOMAIN EXTENSION | No "replaced-by" transition exists (`canTransition`, §C). |
| Multiple educators with distinct functional roles (deliver vs. assess vs. own) | DOMAIN EXTENSION | Single `teacherId`/`reviewerId` fields, reused as defaults (§D) — the `reviewerId` seam already exists, unused. |
| Assignment-scoped (row-level) staff authorization | DOMAIN EXTENSION (auth layer) | Confirmed open product decision, not new to this analysis — `docs/product/DECISIONS.md`, "current teacher row-scope assumption." Realizing it needs `route-guard.ts`/repository changes, which this session does not make. |
| Group/shared lesson delivery, individual learning records | SCHEMA CHANGE | `LessonSession` is single-student by composite FK (§E). |
| Cohort as a scheduling/delivery unit | NEW MODULE | No cohort concept exists anywhere in the schema (§F). |
| Subject/Learning-Area as a grouping distinct from Curriculum | NOT NEEDED TODAY (see §J discussion) — closest to OUT OF SCOPE pending real need | No such concept exists; `CurriculumDefinition.targetTier` and `.code` are the only groupings, and nothing in the current product needs a broader grouping than "curriculum" already provides. |
| Multi-branch / multi-organisation | SCHEMA CHANGE + DOMAIN EXTENSION | `database.schools[0]?.id` hardcodes single-school assumption in `createCurriculum` (`app/services/edu-track-service.ts:386`); curriculum-code uniqueness is checked globally, not per school (`:383`) — see §H. |
| Timetable/scheduling | OUT OF SCOPE | `docs/product/DECISIONS.md`, "Intentionally out of scope." |
| Attendance tracking | OUT OF SCOPE | Same source. |
| Billing/payments | OUT OF SCOPE | Same source. |
| Messaging | OUT OF SCOPE | Same source. |
| Parent account / multi-child portal | OUT OF SCOPE (deliberate) | Same source — this is a considered boundary, not a gap. |

---

## H. Assumptions found

Classification key: **SAFE CURRENT INVARIANT** (correct and should stay as
is for the current single-provider shape) / **FUTURE COMPATIBILITY LIMIT**
(correct today, would block a future shape, not a bug) / **ACCIDENTAL
COUPLING** (a place two unrelated concerns got fused into one field/table
for convenience, more likely to cause friction than the others) / **REQUIRES
DECISION** (genuinely open, not decidable from evidence alone).

This is classification only, per the task's explicit instruction — nothing
here was fixed, no matter how small the apparent fix.

| # | Assumption found | Where verified | Classification |
|---|---|---|---|
| 1 | Exactly one active `School` row is used; `createCurriculum` reads `database.schools[0]?.id` | `app/services/edu-track-service.ts:386` | ACCIDENTAL COUPLING — the schema is already plural (`tuition360_schools` is a real table with many possible rows), but the service layer hardcodes "the first one," which is a shortcut, not a modelling choice. |
| 2 | Curriculum `code` uniqueness is checked globally across all schools, not per school | `app/services/edu-track-service.ts:383` (`database.curriculumDefinitions.some((item) => item.code... )`, no `schoolId` filter) | ACCIDENTAL COUPLING — compounds #1; if a second school/branch were ever added, this check would incorrectly block a second branch from reusing a curriculum code. |
| 3 | One `assignedTeacherId` per student; one `teacherId` per enrolment/screening; `Review.reviewerId` defaults to the same value | `db/schema.ts:53`, `:160`, `:141`; `app/services/edu-track-service.ts:660,708,1952,1972,1993` | FUTURE COMPATIBILITY LIMIT — correct and simple for a single-tutor-per-student shape; would block any multi-educator functional-role model without a real domain extension (§D). Not accidental: it is applied consistently everywhere, which is the mark of a deliberate (if narrow) design, not a fused-by-accident field. |
| 4 | `LessonSession` is single-student by a composite FK to `(Enrolment.id, Enrolment.studentId)` | `db/schema.ts:182-197` | FUTURE COMPATIBILITY LIMIT — deliberate and consistent (delivery-history integrity depends on it today), blocks group delivery (§E), not a bug. |
| 5 | No DB or service-level check prevents a student from having more than one non-historical (`recommended`/`parent_accepted`/`enrolled`/`in_progress`) enrolment at a time | `app/services/edu-track-service.ts:654-684` (`createEnrolment` performs no cross-enrolment check); confirmed absent by search across `worker/` and `app/services/` | REQUIRES DECISION — see the detailed discussion below. This is the single most load-bearing finding in this document for §N. |
| 6 | The read/projection layer (`getStudentProgress`) already anticipates more than one non-historical enrolment can exist, and partitions them into `currentEnrolment` (one, by rank+recency) and `pendingEnrolments` (the rest) rather than assuming exactly one | `app/data/progress.ts:86-135, 393-403` | Evidence that #5 is **not an oversight** — the projection layer was written defensively for a case the write layer already structurally allows, even though no current UI flow deliberately creates that case. This tips #5 toward "known narrowness, partially anticipated" rather than "accidental." |
| 7 | Enrolment relationship taxonomy is binary (independent vs. progression-successor only) via two provenance columns gated by one CHECK | `db/schema.ts:180` | SAFE CURRENT INVARIANT for what the product actually does today (§C); would need a domain extension, not a fix, to grow. |
| 8 | Two-role, centre-wide, non-row-scoped RBAC | `worker/integration/access-control/application-manifest.ts` | Already an OPEN PRODUCT DECISION per `docs/product/DECISIONS.md` and `docs/product/RISKS.md` — this analysis confirms it corresponds to the same single-owner data-model shape (#3) but does not reclassify or reopen it. |
| 9 | No cohort, timetable, or group-scheduling concept anywhere | Absence confirmed by search across `db/schema.ts`, `app/lib/domain/types.ts` | SAFE CURRENT INVARIANT / explicit non-goal — `docs/product/DECISIONS.md` "Intentionally out of scope" already covers timetable/scheduling; cohort is the same category. |
| 10 | Curriculum structure is a single strictly-ordered lesson list with at most one mid-review point (`midReviewLessonNumber: number`, singular) | `app/lib/domain/types.ts:163-176`; `scaffoldReviewsForEnrolment`, `app/services/edu-track-service.ts:1943-1985` | FUTURE COMPATIBILITY LIMIT — blocks track/pathway or component-programme structures (§ "Programme structures" discussion below) without a domain extension; not accidental, consistently applied. |

### On finding #5/#6 specifically (load-bearing for §N)

The write model (`createEnrolment`) genuinely permits a second, third, etc.
non-historical enrolment for the same student with no guard at all — this
was independently verified by reading the full function body, not inferred.
Whether this is a latent correctness bug or intentional narrowness is
addressed directly in §N, because it is the single fact in this analysis
closest to crossing that line, and the task explicitly calls for a
conservative judgment on it.

---

## I. Canonical future model (concepts only, no SQL)

Only concepts this analysis actually justifies are retained; the task's
candidate list is trimmed rather than reproduced wholesale.

| Concept | Purpose | Identity | Key relationships | Cardinality | Lifecycle ownership | Current vs. future |
|---|---|---|---|---|---|---|
| **Organisation** | The tenant/branch boundary. | New. | Owns Staff, Learners (indirectly, via centre membership), Curricula. | One organisation can have many branches (future); today exactly one is used in practice (§H #1). | New — would need real multi-tenant scoping, not just a schema row. | Future; today's `School` table is its unrealized placeholder. |
| **Learner** | The person receiving the programme (renamed from `Student` only if the product ever serves non-"student" learner types — no evidence found that it needs to). | Same as today's `Student`. | Guardians (many-to-many), Enrolments (one-to-many). | Unchanged from today. | Unchanged. | Current — no change justified. |
| **Guardian** | Independent contact identity, shareable across learners. | Same as today. | Many-to-many with Learner via `student_guardians`. | Unchanged. | Unchanged. | Current. |
| **Staff** | A person who can deliver, assess, or administer. | Same as today's `StaffUser`. | Today: one FK slot reused everywhere (§D). Future: subject of `StaffAssignment`. | Unchanged identity; relationship to learners/enrolments changes (below). | Unchanged. | Current identity, future relationship shape. |
| **Programme/Curriculum, CurriculumVersion** | A named, versioned unit of instructional content. | Same as today. | LessonTemplate (one-to-many), Enrolment (one-to-many, pinned version). | Unchanged. | Unchanged. | Current — already generalizes well (§F). |
| **LearningArea/Subject** | A grouping above Curriculum. | — | — | — | — | **Not retained.** No evidence in this codebase or product journey justifies a layer above `CurriculumDefinition` today; every stress-test case in §F was satisfiable with curriculum-level grouping alone (`targetTier`, `code`). This concept is explicitly dropped from the canonical model pending real product need — see §M/non-goals discussion. |
| **Enrolment** | A learner's pinned engagement with one curriculum version. | Same as today. | Learner (many-to-one), CurriculumVersion (many-to-one, pinned), EnrolmentRelationship (see below). | **Future: many concurrent non-historical enrolments per learner**, each independently tracked — this is the one cardinality change this analysis actually recommends encoding explicitly (see E1, §L). | Unchanged status-machine ownership. | Current shape retained; cardinality assumption in the *read model* needs to catch up to what the *write model* already allows (§H #5/#6). |
| **EnrolmentRelationship** | The four-kind taxonomy from §C (independent, progression/successor, supplementary/support, replacement/alternative). | New. | Enrolment ↔ Enrolment. | One relationship row per related pair; today only progression/successor is realized via the two dedicated columns. | New — would formalize what `previousEnrolmentId`/`sourceReviewId` already do for one kind, generalized to four. | Future (E1). |
| **StaffAssignment** | A scoped, functional-role relationship between Staff and Learner/Enrolment/Session. | New. | Staff ↔ (Learner \| Enrolment \| DeliverySession), tagged with a functional role (deliver / assess / administer / own). | Many per learner/enrolment, replacing the single reused `teacherId`/`reviewerId` field. | New (E2). | Future. |
| **DeliverySession** | The delivery *event* — what happened, when, to whom (possibly a group). | New, split out of today's `LessonSession`. | LessonTemplate (many-to-one), Enrolment(s) (one-to-many, for group delivery), IndividualLearningRecord (one-to-many). | One event, many participants (future); today collapsed 1:1 with the learner record. | New (part of any group-delivery work, not E1/E2). | Future, and explicitly **not** part of E1 or E2's scope (§L, §M). |
| **IndividualLearningRecord** | The per-learner record of a delivery event — today's `LessonSession` content fields (observations, result, take-home). | Split out of today's `LessonSession`. | DeliverySession (many-to-one), Learner (many-to-one). | Unchanged cardinality vs. today's `LessonSession` per learner. | Unchanged. | Future, paired with DeliverySession. |
| **Cohort** | A scheduling/delivery grouping of learners. | — | — | — | — | **Not retained in E1/E2.** Justified by §F as a real gap for some provider types, but it is a NEW MODULE (§G), not a domain-model refinement — explicitly out of scope for this document's roadmap recommendations (§L, §M) and left as a distinct, later initiative if the product ever takes on group-delivery providers. |
| **Screening, Recommendation, Review, Report** | Unchanged. | Same as today. | Same as today. | Same as today. | Same as today. | Current — see §M for why these should stay Tuition360-opinionated rather than generalize. |

---

## J. Invariants

### Enrolment invariants (reconciled against actual implementation)

| Candidate invariant | Actually enforced today? | Evidence |
|---|---|---|
| An enrolment pins an exact curriculum version for its lifetime | Yes | No update path touches `curriculumVersionId`; `docs/DOMAIN_INVARIANTS.md`. |
| An enrolment's status only moves forward through the defined machine, no skips | Yes | `canTransition`, `app/services/edu-track-service.ts:2135-2141`. |
| A student can have at most one active/current enrolment at a time | **No — not enforced by data model or service.** | §H #5. Only the *read projection* enforces a singular "current" pick; the *write* model does not. |
| A progression enrolment requires the exact completed predecessor's final review and report | Yes | `createNextEnrolment`, five chained identity checks. |
| A previous enrolment has at most one successor | Yes | Unique index on `previousEnrolmentId`. |
| A screening produces at most one recommendation enrolment | Yes | Unique index on `sourceScreeningId`. |

### Educator invariants (analysis only — none of these are currently modelled as distinct concepts)

| Candidate invariant | Currently modelled? | Note |
|---|---|---|
| Every enrolment has exactly one accountable teacher | Yes, as a single FK, not as an "accountable-role" assignment concept | §D. |
| The delivering teacher and the reviewing assessor can differ | **Structurally possible, never exercised** | `Review.reviewerId` is independently settable but every current write path defaults it to `enrolment.teacherId` (§D). |
| Reassigning a student's teacher requires elevated permission | Yes | `administration.manage` in addition to `students.manage` (`docs/product/PRODUCT.md` §2). |
| Staff access is scoped to only their assigned learners | **No — explicit open decision, not reopened here** | `docs/product/DECISIONS.md`. |

### Curriculum invariants

| Candidate invariant | Currently modelled? | Note |
|---|---|---|
| Published curriculum versions are immutable | Yes | `docs/DOMAIN_INVARIANTS.md`, mutation-tested (`docs/M3_MUTATION_TESTING_REPORT.md` M1/M2). |
| A curriculum version has exactly one linear lesson sequence and at most one mid-review point | Yes, and this is a real structural limit (§H #10), not just an unused option | `midReviewLessonNumber: number` is singular; `scaffoldReviewsForEnrolment` only ever produces 0–1 mid-reviews + exactly 1 final review. |
| Archiving requires no active enrolments still pinned to that version | Yes | `activeEnrolmentsBlockingArchive`. |

### Historical-data invariants

| Candidate invariant | Currently modelled? | Note |
|---|---|---|
| Publishing a new curriculum/rubric version never rewrites past enrolments, sessions, or scores | Yes | `docs/DOMAIN_INVARIANTS.md`. |
| Completed lesson sessions snapshot planned activities at creation time | Yes | `plannedActivitiesSnapshot`. |
| Report versions are immutable; corrections supersede, never edit | Yes | Mutation-tested M7. |

---

## K. Gap priorities

Evidence-derived, not uniformly P1 as the task warns against.

- **P0 (correctness-adjacent, needs a decision before anything else in this
  area proceeds):** none. §N explains why the closest candidate (§H #5) is
  resolved as narrowness, not a P0 correctness fix, in this document.
- **P1 (blocks the two roadmap items this document actually proposes, E1
  and E2):**
  - Formalizing the "current enrolment" read-model assumption (§H #5/#6) so
    that a future multi-concurrent-enrolment product decision does not have
    to silently reinterpret an already-ambiguous projection.
  - The `Review.reviewerId` vs. `Enrolment.teacherId` seam (§D) as the
    starting point for any StaffAssignment work — it already exists and is
    unused, so extending it is lower-risk than inventing a new field.
- **P2 (real gaps, not currently blocking any near-term roadmap item):**
  - EnrolmentRelationship taxonomy beyond progression/successor (§C).
  - Single-school hardcoding (§H #1/#2) — real, but no multi-branch
    requirement has been raised; fixing it speculatively would be exactly
    the kind of premature generalization this session is told to avoid.
- **P3 (real but distant):**
  - Group delivery / DeliverySession split (§E) — a genuine schema change,
    only needed if the product ever takes on a group-delivery provider
    type (§F).
  - Cohort as a scheduling unit (§F, §I) — a new module, not a refinement.
- **OUT (should not be pursued as part of this domain-model line of work at
  all):**
  - LearningArea/Subject as a layer above Curriculum (§I) — no evidence of
    need.
  - Anything already listed as "Intentionally out of scope" in
    `docs/product/DECISIONS.md` (timetable, attendance, billing, messaging,
    parent portal) — this analysis found no new evidence that changes any
    of those boundaries.

---

## L. E1 — Flexible Enrolment Relationships (roadmap definition only)

- **Problem:** the write model already permits more than one non-historical
  enrolment per learner (§H #5); the read model already anticipates it
  (§H #6, `pendingEnrolments`); but there is no way to say *why* two
  concurrent enrolments coexist (independent programmes? one waiting behind
  the other? a support enrolment alongside a primary one?), and no UI flow
  today deliberately creates the case at all.
- **User value:** lets a centre correctly represent a learner in two
  genuinely independent programmes at once (e.g. a language-school-style
  dual-track learner, §F) without the current model either forcing a
  misleading single "current" pick or requiring staff to work around the
  gap outside the system.
- **Minimum viable scope:** add the `EnrolmentRelationship` concept (§C, §I)
  with exactly the four kinds already justified — independent/parallel,
  progression/successor (already implemented, would be reclassified into
  the new taxonomy without behavior change), supplementary/support,
  replacement/alternative. Update `getStudentProgress` to represent more
  than one "current" enrolment when the relationship kind says they are
  genuinely concurrent, rather than always picking exactly one.
- **Explicit non-goals:** no cohort/group delivery (§I, §M); no scheduling/
  timetable; no change to the progression/successor enforcement rules that
  already work; no multi-organisation work (§H #1/#2 stays a separate,
  lower-priority item, §K).
- **Domain changes:** new `EnrolmentRelationship` concept; `Enrolment`
  gains a relationship-kind-aware link (generalizing today's
  `previousEnrolmentId`/`sourceReviewId` pair rather than replacing it).
- **Likely schema changes:** a new table or a generalized relationship
  column pair on `tuition360_enrolments`; the existing provenance unique
  indexes would need to be re-examined for whether "at most one successor"
  still holds for progression specifically while other kinds allow many.
- **UX changes:** Student 360 / progress views need to render "N concurrent
  programmes" instead of one current + N pending, when relationship kind
  says they are independent rather than queued.
- **Migration implications:** additive only if done as a new relationship
  table; if instead the existing provenance columns are repurposed, this
  would need the same forward-migration caution already documented for
  migration 0011 (`docs/M1_MIGRATION_0011_FORENSICS.md`) — not because it
  is the same bug, but because any migration touching
  `tuition360_enrolments`'s FK-heavy shape inherits the same class of risk
  and should be forensically reviewed with equal care, not assumed safe by
  analogy.
- **Acceptance criteria (illustrative, not implemented):** two independent
  enrolments for one learner render correctly as two concurrent programmes,
  not one current + one pending; progression/successor behavior is
  byte-for-byte unchanged; existing 742 tests continue to pass unmodified
  except where they directly assert the old single-`currentEnrolment`
  projection shape.
- **Risks:** the biggest risk is under-scoping the read-model change and
  leaving reporting/insights views (`app/data/insights.ts`,
  `app/components/InsightsView.tsx`) still assuming singular current
  enrolment per student, producing silently wrong aggregate counts rather
  than an obvious break.

## M. E2 — Educator/Staff Assignment (roadmap definition only)

- **Problem:** every educator-facing field (`assignedTeacherId`,
  `Enrolment.teacherId`, default `Review.reviewerId`, `authorTeacherId`) is
  the same single-owner concept reused everywhere (§D); nothing
  distinguishes deliver/assess/administer/own as separate functional roles,
  even though `Review.reviewerId` already shows the seam is viable.
- **User value:** lets a centre with more than one educator per learner
  (e.g. a specialist doing screening, a different teacher delivering
  lessons, a third reviewing) represent that honestly instead of forcing
  one name into every slot.
- **Minimum viable scope for E2 (what to implement first):** generalize the
  *existing, already-separately-settable* `reviewerId` seam into a real
  `StaffAssignment` concept scoped to (Learner, functional role), starting
  with exactly two roles — "delivering educator" and "reviewing
  assessor" — since those are the only two the domain already
  distinguishes structurally today. **Later** (not E2's first cut):
  session-level delivery assignment (needed only once/if group delivery,
  §E/§I, is ever pursued) and administrative-ownership assignment (would
  need to interact with the existing `administration.manage` permission
  boundary, §D — a bigger, auth-layer-touching change than the other two).
- **Explicit non-goals:** does not touch RBAC/permission-grant logic itself
  (`@zeren/reusable-auth` stays untouched per standing project constraint,
  `docs/product/DECISIONS.md`); does not resolve the existing "current
  teacher row-scope assumption" open decision (`docs/product/RISKS.md`) —
  that is an authorization-layer decision, not a domain-model one, and
  stays explicitly out of this document's scope.
- **Domain changes:** new `StaffAssignment` concept; `Enrolment.teacherId`
  becomes the default/primary assignment rather than the only one;
  `Review.reviewerId` becomes an explicit assignment lookup rather than a
  same-field default.
- **Likely schema changes:** a new assignment table
  (`staffId`, `subjectType: 'student'|'enrolment'`, `subjectId`,
  `functionalRole`), additive; existing `teacherId`/`reviewerId` columns
  retained for backward compatibility and as the default-assignment source
  during a transition, mirroring how `guardians.student_id` was kept
  legacy-only rather than dropped (`docs/ARCHITECTURE.md`, T2.6).
- **UX changes:** student/enrolment views need a "team" concept instead of
  a single teacher name; review start needs to resolve the assigned
  reviewer rather than always defaulting to the enrolment's teacher.
- **Migration implications:** additive table, low risk; no rebuild of
  `tuition360_students`/`tuition360_enrolments` themselves is implied, so
  this does not inherit migration 0011's specific FK-rebuild failure mode
  (`docs/M1_MIGRATION_0011_FORENSICS.md`) — worth stating explicitly since
  that failure mode is about rebuilding heavily-referenced parent tables,
  which E2 as scoped here does not require.
- **Acceptance criteria (illustrative):** a review can be assigned to a
  staff member other than the enrolment's teacher and that assignment is
  what `assertReviewOwnership` validates against, not a same-field default;
  existing single-teacher enrolments behave identically when no additional
  assignment is ever created.
- **Risks:** scope creep into row-level authorization (the open teacher
  row-scope decision) is the main risk — E2 as scoped here is a *data
  model* for who is assigned what, not a change to who is *authorized* to
  see what; conflating the two would reopen a decision this document does
  not have the mandate to resolve.

---

## N. Release impact

**P6 RC REMAINS VALID.**

Reasoning, applying the task's explicit conservative bias ("if genuinely
unsure whether something is a bug vs. a narrowness gap, say so explicitly
and lean toward NO/narrowness"):

The one finding that came close to a correctness call is §H #5: the write
model does not prevent a student from accumulating more than one
non-historical enrolment. This was checked against every documented product
rule in `docs/DOMAIN_INVARIANTS.md` and `docs/product/PRODUCT.md`, and
**no existing documented invariant claims a student has at most one active
enrolment.** `docs/product/PRODUCT.md` §3 describes the journey in singular,
linear prose ("Enrolment... Lesson Delivery... Next Curriculum... New
Enrolment"), but a linear *narrative description of the common case* is not
the same as a stated *invariant* — and `docs/DOMAIN_INVARIANTS.md`, which is
this repository's actual invariant register, contains no such rule to
violate.

Two further pieces of evidence support treating this as narrowness rather
than a bug:
1. **No current UI flow reaches this state.** Every enrolment-creation path
   this repository actually exercises (screening → recommendation →
   acceptance → single enrolment; or completed enrolment → next
   curriculum → single successor enrolment) produces at most one
   non-historical enrolment per student in practice. The theoretical second
   path (`createEnrolment` called a second time for the same student while
   an enrolment is already active) is reachable in code but not reachable
   through any documented or tested product journey.
2. **The read/projection layer already anticipated this case rather than
   assuming it away** (§H #6) — `getStudentProgress` partitions enrolments
   into `currentEnrolment`/`pendingEnrolments`/`historicalEnrolments` with a
   defined precedence rule, rather than crashing, returning ambiguous data,
   or silently picking an arbitrary one. That is the signature of a
   deliberately permissive write model paired with a defensively-written
   read model — not an oversight that produces invalid state. Nothing in
   the product currently *claims* "a student has one enrolment"; it merely
   *usually behaves that way*, and behaves sensibly in the one case tested
   for where it wouldn't.

Because no documented invariant is violated, no UI flow produces the
questionable state today, and the read model handles the theoretical case
gracefully rather than corrupting or misrepresenting data, this is
classified as **expected narrowness relative to a possible future
direction (multiple concurrent programmes), not a correctness bug in the
currently documented model** — exactly the "what not to generalise
prematurely" framing this task itself warns against overcorrecting on.

This document does **not** reopen or restate the two items already in
`docs/product/RISKS.md`'s release-status section (the published historical
0011 state, now reconciled from product-owner-supplied 2026-09-26 staging
evidence, and unverified live Cloudflare/D1 infrastructure) — those are
pre-existing, unrelated release-gate items outside this analysis's scope,
and this document changes nothing about their status. E1 migration 0016 is
locally implemented but remains unapplied remotely pending its final local
pre-publication gate.

## O. Next step

**P7 — LOCAL RELEASE GATE.**

Reasoning: this analysis found no product misrepresentation and no
correctness issue (§N), so there is nothing that requires a narrow
correctness-repair session before proceeding. E1 and E2 (§L, §M) are real,
evidence-backed roadmap candidates, but nothing in this analysis found them
urgent enough to gate the next release step on — the current product
remains internally consistent and truthful about what it does; it is
simply narrower than the future direction this analysis maps out. The
The existing release limitations recorded in `docs/product/RISKS.md`
(unverified live Cloudflare/D1 infrastructure and the unapplied E1 migration
0016) are unaffected by this analysis and remain outside its scope — this
document does not change, resolve, or add to them. The 0011 historical
reconciliation is complete according to the supplied staging evidence.
E1/E2 design refinement can proceed in parallel with, or after, P7;
it does not need to precede it.

---

## P. Confirmation checklist

- [x] No production code changed (`app/`, `worker/`, `db/index.ts`
      untouched).
- [x] No schema changed (`db/schema.ts` untouched).
- [x] No migrations created or modified (`migrations/` untouched).
- [x] No Cloudflare or live D1 access performed.
- [x] No deployment performed.
- [x] `migrations/0011_student_guardian_field_limits.sql` untouched.
- [x] `@zeren/reusable-auth` / reusable-auth code untouched.
- [x] No `packages/` (foundation package) changes.
- [x] No feature implementation of E1, E2, cohort, group delivery,
      multi-organisation, or any other capability discussed above.
- [x] No commit created by this session — this file is left as an
      untracked, uncommitted change in the working tree for the
      orchestrating session to review and commit.

## Related documents

- `docs/DOMAIN_INVARIANTS.md` — the current invariant register this
  document reconciles against (§J).
- `docs/ARCHITECTURE.md` — current technical architecture (§A, §D).
- `docs/product/PRODUCT.md` — current authoritative product definition
  (§A glossary, §B core-vs-context framing).
- `docs/product/DECISIONS.md` — decision register, including the
  already-open "current teacher row-scope assumption" this document builds
  on but does not reopen (§D, §M).
- `docs/product/RISKS.md` — existing release blockers and open product
  decisions, unaffected by this analysis (§N).
- `docs/M1_MIGRATION_0011_FORENSICS.md` — referenced for migration-risk
  framing in §L only; this document's subject matter is otherwise unrelated
  to migration 0011.
