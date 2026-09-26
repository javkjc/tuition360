# E3A — Cohorts & Group Delivery: Product + Technical Design

Status: **design only. No production code, schema, or migration was changed
to produce this document.** Every non-trivial claim below cites the actual
file/line it was verified against in this repository on branch
`claude/e-series-design-session-la72m8`, off `main`. Citations were
independently re-verified against the current tree — `docs/product/
LEARNING_OPERATIONS_DOMAIN_MODEL.md` ("P6B") already did deep analysis of
group delivery specifically (§E "Individual vs. group delivery," §F
provider-type stress test, §I canonical future model's `DeliverySession`/
`IndividualLearningRecord` sketch) — this session confirmed those citations
still hold and extends them into a full E3 design, re-evaluating P6B's own
sketch against real behavioral need rather than adopting it wholesale (the
same discipline E1A and E2A each applied to P6B's roadmap notes).

This document builds on and narrows P6B §E/§F/§I, E1A (relationship model,
composed with in §27), and E2A (educator/staff assignment, composed with in
§28) — it does not restate their full analysis, only the parts load-bearing
for E3 itself.

**Checkpoint note:** per this session's brief, Tasks 1–11 (current-model
recovery, problem definition, and specifically the shared-delivery-model
decision in §6/Task 6) were completed and presented to the user for
confirmation before the remaining ~40 tasks — which build directly on
whatever Task 6 decides — were attempted. This is because E3 is the first
document in this project's E-series to propose evolving the shape of an
existing core entity (`LessonSession`) rather than purely additive
extension, and a wrong turn at Task 6 would invalidate a large fraction of
the document built on top of it.

---

## 1. Current lesson/delivery model (Task 1)

Recovered directly from code on the current branch (all citations
independently re-verified against the current tree, not inherited from
P6B/E1A/E2A without checking).

**1. Is every `LessonSession` currently tied to exactly one enrolment?**
Yes, structurally. `tuition360_lesson_sessions.enrolmentId` is a required FK
(`db/schema.ts:178-192`), and there is a **composite FK**
`(enrolmentId, studentId) → (Enrolment.id, Enrolment.studentId)`
(`enrolmentStudentForeignKey`, `db/schema.ts:187-190`) that makes it
schema-impossible for a session to reference an enrolment belonging to a
different student than the session's own `studentId`.

**2. Is every enrolment tied to exactly one learner?**
Yes. `tuition360_enrolments.studentId` is a required FK
(`db/schema.ts:157`), single-valued, unchanged by E1A (E1A added
`relationshipType`/`predecessorEnrolmentId` but did not touch `studentId`'s
cardinality).

**3. Does a `LessonSession` contain learner-specific outcome fields?**
Yes. `activitiesConducted: string[]`, `teacherObservations: string`,
`resultSummary: string | null`, `takeHome: LessonTakeHomeSuggestion | null`
(`app/lib/domain/types.ts:284-301`) are all written per-session, per-learner,
in `completeLesson` (`app/services/edu-track-service.ts:1437-1445`) and
`saveLessonProgress`.

**4. Does a `LessonSession` represent delivery event + learner result
together?**
Yes — this is the load-bearing finding for §6. A single row carries both
"what teaching event this is" (`lessonTemplateId`, `lessonOrder`,
`scheduledDate`, `conductedAt`, `plannedActivitiesSnapshot`) and "what
happened for this one learner" (`activitiesConducted`,
`teacherObservations`, `resultSummary`, `takeHome`) with no seam between
them anywhere in the schema or the domain type. `completeLesson`
(`edu-track-service.ts:1437-1525`) performs exactly one mutation on exactly
one row for both facts simultaneously — there is no code path that writes
"the lesson happened" independently of "this learner's result," because
they are the same write.

**5. Is `LessonTemplate` shared across learners?**
Yes, already, and unambiguously — `LessonTemplate` belongs to a
`CurriculumVersion` (`curriculumVersionId` FK, `db/schema.ts` lesson
templates table), not to any enrolment or student. Every enrolment pinned to
the same curriculum version reuses the identical template rows. This is
already the "shared curriculum design, individual delivery" half of E3's
target shape (§E of P6B already noted this) — no change is needed here.

**6. Can two learners currently reference the same `LessonTemplate`?**
Yes — routinely, today, whenever two students are both enrolled in the same
curriculum version. This is normal and unremarkable; it is a many-to-one
relationship that already works correctly (each student's own enrolment
gets its own `LessonSession` rows against the same template ids).

**7. Can two learners share the same `LessonSession`?**
**No — structurally impossible.** The composite FK in Q1 ties a session to
exactly one `(enrolmentId, studentId)` pair, and an enrolment belongs to
exactly one student (Q2). There is no join table, no array column, no
polymorphic reference — a `LessonSession` row is single-student by
construction, not by convention. This is the precise structural gap Task 2's
problem statement and §6 below exist to address.

**8. Where is completion state stored?**
`LessonSession.status: "upcoming" | "current" | "completed"`
(`db/schema.ts` lesson sessions `statusCheck`), mutated only by
`completeLesson` (to `"completed"`) and by `startEnrolment`'s session
materialization/advance-to-`"current"` logic. `assertOpenLessonContext`
(`edu-track-service.ts:2143-2151` per E2A's citation, re-verified) requires
`enrolment.status === "in_progress"` before any session in it may be
mutated, and only the enrolment's own single `"current"` session (a T3
domain invariant, per `docs/DOMAIN_INVARIANTS.md`) may be edited at a time.

**9. Where are scores / rubric outcomes stored?**
`LessonSession.resultSummary: string | null` — free-form text (e.g.
"7 / 10"), not a structured rubric. There is no separate rubric-outcome
table for lesson-level scoring (rubric-shaped structured scoring exists
elsewhere, for `AssessmentSession.criterionResults`, but that is the
screening/review surface, not the per-lesson surface — a genuinely different
mechanism, out of scope for E3 to touch).

**10. Where are observations stored?**
`LessonSession.teacherObservations: string` — a single free-text field per
session. Critically, **this field does not distinguish "what the class/
session covered" from "what this specific learner did"** — because today
there is only one learner per session, that distinction has never needed to
exist. This directly matters for Task 9.

**11. Where are take-home notes stored?**
Two places, and they are genuinely different mechanisms, not duplicates:
(a) `LessonSession.takeHome: LessonTakeHomeSuggestion | null` — a
single suggested activity attached at lesson completion
(`completeLesson`, `:1454-1466`); (b) `tuition360_take_home_notes`
(`db/schema.ts:196-211`) — a separate table, many rows per lesson session,
each with its own `authorStaffId` and free-text `note`, referenced via a
three-column composite FK to `(lessonSessionId, enrolmentId, studentId)`
(`lessonForeignKey`, `:203-205`) that — like the `LessonSession` FK itself —
already enforces single-student scoping structurally.

**12. How is progress derived from sessions?**
`exactLessonSetReadiness` (`app/lib/domain/lesson-set-integrity.ts:48-91`)
compares an enrolment's actual `LessonSession` rows against the curriculum
version's expected `lessonTemplateIds`, computing `completed` /
`expectedTotal` counts, gated on structural exactness (`valid`/
`structurallyValid`). `getEnrolmentProgress`
(`app/data/progress.ts`, cited by E1A §16) consumes this per-enrolment —
already fully independent per enrolment, confirmed by E1A's own
investigation and re-verified here: nothing in this computation reads any
other enrolment's or student's sessions.

**13. Does review readiness depend on lesson-session count/completion?**
Yes, directly and exclusively. `isReviewEligible`
(`lesson-set-integrity.ts:38-46`) — "the single source of truth for
review-readiness" per its own doc comment — takes `ReviewLessonCounts`
(`completed`/`total`, both computed only from `exactLessonSetReadiness`
above, i.e. only from this enrolment's own sessions) and a review's
`dueAfterLessonOrder`: a final review requires `completed === total`; a mid
review requires `completed >= dueAfterLessonOrder`. **This is already
per-enrolment, individual, and derived** — no cohort/group-level count of
any kind is involved anywhere in this function or its caller
(`progress.ts:359`, `readyForReview = enrolment.status === "in_progress" &&
(nextPendingReview?.eligible ?? false)`).

**14. Does any current UI assume one physical lesson event = one
learner?**
Yes, structurally (as a direct consequence of Q7, not as a separately
coded assumption). `EnrolmentDetailView.tsx:122-145` renders
`detail.lessons.map(...)` as a list of single-learner history cards, each
one `Lesson {lessonOrder}: {title}` with that one enrolment's own
`status`/`conductedAt` — there is no rendering path anywhere that shows one
lesson event serving multiple learners, because no such event can exist in
the data. `Student360View.tsx:237` similarly renders `nextLesson.lessonOrder`
as a single learner's next lesson.

**15. Is there already any notion of class/group/cohort?**
**No.** Confirmed by direct search: no `cohort`/`class`/`group` table,
column, or domain type exists anywhere in `db/schema.ts` or
`app/lib/domain/types.ts`. The one surface-level hit, `DashboardView.tsx:94`
("Current cohort" — a card label meaning "students across active stages"),
is plain English word choice for an unrelated dashboard metric, not a
domain concept — it does not reference any cohort entity because none
exists. This matches P6B §H #9's own finding exactly, re-verified.

---

## 2. The product problem (Task 2)

Not "add groups" — collapsing this to that framing would immediately invite
exactly the kind of speculative, everything-at-once modelling this session
is instructed against (scheduling, attendance, capacity, timetabling all
"come along for free" if the problem is stated that loosely). The actual
problem, kept in the four separate parts the task requires (a fifth,
**educator assignment**, is added here because §1 Q4's finding makes clear
that any change to who/what a delivery event references also touches who is
responsible for it — E2A already modelled this separately and E3 must
compose with it, not re-derive it):

| Concept | Question it answers | Where it lives today | Gap |
|---|---|---|---|
| **Group membership** | Who belongs to the learning group? | Nowhere — no concept exists (§1 Q15) | Full gap |
| **Delivery event** | What teaching session occurred? | Fused into `LessonSession` (§1 Q4) — not independently representable | Full gap for shared delivery specifically |
| **Individual learning record** | What happened for each learner in that session? | Also fused into `LessonSession` (§1 Q3/Q4) — already correctly *scoped* per learner, just not *separable* from the event | Structural, not behavioral — see §6 |
| **Curriculum/enrolment** | What programme is each learner actually enrolled in? | `Enrolment`, pinned `curriculumVersionId`, already fully correct today (§1 Q2, E1A §9) | None — must not be weakened |
| **Educator assignment** | Who is responsible for the group or session? | `StaffAssignment` (E2A), enrolment-scoped; `ActivityRecord.actorStaffId`, event-scoped (E2A §10) | Extension needed (§15/§16), not a new mechanism |

The actual problem, stated the way the task requires:

> How can Tuition360 represent a shared teaching event across multiple
> learners while preserving each learner's independent learning history,
> progress, observations, review readiness, and report provenance?

§1's evidence already answers half of this for free: **enrolment,
curriculum, review-readiness, and progress are already correctly
individual** (Q12/Q13, and E1A §16's own confirmation that per-enrolment
computation has "zero cross-contamination" today). The genuinely open part
is narrower than "group delivery" as a whole — it is specifically: **can
one teaching event be represented once, shared, while the four already-
correct individual mechanisms (Q12/Q13 above) keep reading from something
that is still, structurally, one row per learner?** §6 is where this gets
decided.

---

## 3. Terminology (Task 3)

Evaluated against the same provider range P6B's stress test (§F) already
covered — group tuition, enrichment, language schools, coding academies,
music theory, exam-prep groups, intervention groups, workshops:

| Term | Fit |
|---|---|
| Class | Familiar, but carries strong "scheduled, timetabled" connotation this session must not imply (§17's scheduling boundary) — risks silently pre-committing to a scheduling model before one is designed. |
| Section | Correct in some contexts (a "section" of a course) but reads as academic/institutional in a way that doesn't fit an enrichment centre or a language school. |
| Batch | Common in some training-provider markets, but reads as manufacturing/processing language in most others — not a safe default. |
| Learning Group | Descriptive and safe, but verbose for a UI label used constantly ("Add to Learning Group" vs. "Add to Group"). |
| **Cohort** | Already used informally in this very codebase's UI copy (`DashboardView.tsx:94`, §1 Q15) with roughly the right connotation (a group moving through something together) without implying a specific schedule shape. Generic enough to span tuition/enrichment/language/training. |
| **Group** | Plain, safe, generic — the least connotation-loaded option, understood identically across every provider type in P6B §F. |

**Recommendation:**
- **Domain term: `Cohort`.** It is unambiguous as a technical/domain noun
  (no risk of confusion with "student group" in a casual sense), already
  informally present in this codebase's own vocabulary, and does not
  collide with any existing entity name.
- **User-facing default term: `Group`.** Plainer, safer across provider
  types, and avoids "Cohort" reading as academic jargon to a parent-facing
  surface (report sharing, Student360) — mirroring E2A §3's own
  domain-vs-user-facing split (`Staff` domain / `Educator` user-facing).
- **Terminology configuration:** a real future need (a coding academy might
  prefer "Class," a language school "Group," a workshop provider "Batch")
  but **not built now**, per the hard constraint and per E2A §3's identical
  reasoning: if built, a display-label lookup keyed to a fixed internal
  vocabulary, never a per-tenant schema change.

---

## 4. Cohort vs. curriculum (Task 4)

Evaluated against E1A's existing enrolment-pinning invariant (§9 of that
document: `curriculumVersionId` pinned per enrolment, for life, no update
path touches it — re-verified still true, unchanged by E2A):

| Model | Description | Evaluation |
|---|---|---|
| A. Cohort belongs to exactly one curriculum/version | Rigid; every member must share the exact version | Fails immediately against E1A's own established pattern: a curriculum version publishes a new version while learners remain correctly pinned to old ones (E1A §26 already designed for this at the *enrolment* level). Forcing a cohort to one exact version would mean a routine version bump either strands the cohort or forces a mass-migration of pinned enrolments — exactly the "weaken enrolment pinning" outcome Task 25 forbids. |
| **B. Cohort is a delivery grouping; learners carry their own enrolments** | Cohort references at most a programme/curriculum *definition* (for display/filtering), never a specific version; each member's actual pin lives on their own enrolment, untouched | **Chosen.** Composes cleanly with E1A's per-enrolment pinning with zero weakening — a cohort is a grouping of already-independently-pinned enrolments, not a second source of curriculum truth. |
| C. Cohort references a programme while learner enrolments reference exact curriculum versions | Functionally identical to B, worded slightly differently | Same as B — not a distinct option once stated precisely; folded into B. |
| D. Other | — | Not needed — B/C already cover the space evidenced by E1A. |

**Answers to the task's specific questions, under Model B:**
- **Can cohort members be on different versions?** Yes — this is the
  expected case, not an edge case, the moment a curriculum version
  publishes mid-cohort (§26 mirrors this reasoning for the analogous E1A
  question).
- **Can a learner join late?** Yes — joining a cohort is a membership fact
  (§5), independent of when their own enrolment started.
- **Can a learner leave early?** Yes — same reasoning, membership ends,
  the enrolment is untouched.
- **Can a cohort continue across a curriculum version change?** Yes —
  because the cohort itself does not pin a version; only member enrolments
  do, each independently.
- **Can the same cohort take multiple programmes over time?** This is
  evaluated more carefully in §23 (cohort identity/lifecycle) — the minimum
  safe v1 answer is that a cohort is scoped to one programme at a time by
  convention (its name/identity implies one), but nothing in Model B's data
  shape *requires* single-programme-for-life; that is a v1 scope choice
  (§23), not a structural constraint.

**Recommendation: Model B — cohort is a delivery grouping; curriculum
pinning stays exactly where E1A already put it, on the enrolment.**

---

## 5. Cohort membership (Task 5)

**The task's own steer — membership should reference enrolment, not
learner — is confirmed correct by direct analogy to E2A's identical
decision for staff assignment (E2A §7):**

Evaluated against the task's own worked example (Student A: Maths
enrolment → Cohort M1; Science enrolment → Cohort S2):

- **Referencing learner directly** would mean a single membership row has
  to somehow also carry "which of this learner's several possible
  enrolments is this membership about" — at which point it has just
  reinvented an enrolment reference with extra indirection, identical to
  E2A §7's rejection of learner-level staff assignment for the same reason.
- **Referencing enrolment** is immediately correct: a learner with two
  concurrent enrolments (E1A's own core scenario) can be in two different
  cohorts, one per enrolment, with zero ambiguity about which programme
  each membership concerns. This also composes for free with E1A's
  progression model — a successor enrolment (not yet start-eligible) can
  have its *own* future cohort membership recorded independently of
  whether its predecessor's cohort membership has ended (§27 expands this).

**Decision: cohort membership references `Enrolment`, not `Student`.**

**Properties, evaluated rather than added by default** (mirroring E2A §8's
"evaluate cardinality/shape together" discipline):

- `cohort` (which cohort), `enrolment` (which enrolment) — the two
  load-bearing references.
- `joinedAt` — needed; without it, "who is currently in this cohort" cannot
  be distinguished from "who was ever in it" (identical reasoning to E2A
  §15's `assignedAt`).
- `leftAt` (nullable) — needed for the same reason, and because §12/§44
  require historical membership to remain traceable after a learner leaves.
- `status` — **not needed as a separate field.** `leftAt IS NULL` already
  and unambiguously means "currently a member"; a redundant `status` enum
  would be a second way to express the same fact, risking the two drifting
  apart — exactly the duplicated-authority risk E2A §9 flagged for role
  taxonomy and E1A §8 flagged for lifecycle status. `joinedAt`/`leftAt`
  alone are sufficient, mirroring E2A §15's assignment-row shape exactly.

**Cardinality:** at most one *active* membership per enrolment is evaluated
in §13 (a distinct question from the reference-shape decided here) — this
section fixes only what membership points at and its append-only shape, not
how many active memberships one enrolment may hold at once.

---

## 6. Shared delivery event — the core decision (Task 6)

**This is the decision the checkpoint is about.** P6B §E already analysed
this exact question in the abstract (concluding a `DeliverySession`/
`IndividualLearningRecord` split is "a REQUIRES SCHEMA CHANGE item," not a
compatible extension) — this section re-derives that conclusion from first
principles against the three options the task poses, rather than citing
P6B's conclusion as settled.

**OPTION A — duplicate one `LessonSession` per learner.**

A "group delivery" action would, under this option, create N ordinary
`LessonSession` rows (one per member), each independently completed with
its own `teacherObservations`/`resultSummary`/`takeHome` — exactly today's
shape, just invoked N times instead of once.

- *Advantages:* zero schema change; every existing mechanism (§1 Q12/Q13,
  progress, review readiness, reporting) works completely unmodified,
  because nothing about what a `LessonSession` *is* changes.
- *Disadvantages, evaluated concretely against §1's evidence:* the real-
  world delivery event is duplicated N times with no shared identity — there
  is no single row a teacher can point to as "the lesson I taught today,"
  which makes §16 (session educator vs. cohort educator), §17 (temporal
  identity of the event), and §31 (the group lesson workflow itself)
  structurally awkward: "mark this session's shared notes" becomes "write
  the same free-text sentence into N different `teacherObservations`
  fields," with the accompanying divergence risk the task explicitly warns
  about (one gets a typo-fixed edit, N-1 don't).

**OPTION B — shared `DeliverySession` + per-learner records.**

A new entity represents the event once (cohort, lesson template, temporal
identity, shared context); a second, per-learner entity (call it
`IndividualLearningRecord` here, naming decided in §35, not this section)
carries exactly what §1 already showed is genuinely learner-specific
(`activitiesConducted`, `teacherObservations`→split per §9,
`resultSummary`, `takeHome`), each referencing both the delivery session and
the learner's own enrolment.

- *Advantages:* models reality — one teaching event, N individual outcomes,
  exactly the shape §1's evidence says the real world has and today's model
  does not. Shared context (what was taught) is written once, not N times.
  A 1-to-1 lesson becomes the degenerate case (a `DeliverySession` with
  exactly one participant record) rather than a structurally different
  thing — directly answering Task 7's "avoid two completely separate
  execution models" concern (expanded in §7 below).
- *Disadvantages:* a genuine domain/schema change — a new table (or two),
  and (per §36's decision) a reshape of what `LessonSession` conceptually
  becomes going forward, though **not** a reshape of any existing row
  (§36's whole point).

**OPTION C — extend `LessonSession` with group membership (e.g. an
optional `cohortId` / a join-table of "sessions sharing one event," while
each row stays otherwise as-is).**

- Evaluated honestly: this does not actually solve the problem. §1 Q4/Q10
  already established that a `LessonSession` row's per-learner outcome
  fields and its "what happened" fields are the *same* fields with no seam.
  Tagging N independently-completable rows with a shared `cohortId` or a
  "delivered together" join id does not create a single point of shared
  truth for "what was taught today" — it is Option A with an extra label,
  not a structurally different model. It becomes overloaded exactly the way
  the task warns: `LessonSession` would need to simultaneously mean "a
  learner's individual record" (its current, correct meaning) and "one
  slice of a group event" (a new, different meaning) with no way to tell
  which any given row currently means without checking whether the
  `cohortId` is populated — the same "conflated concept, resolved only by
  checking a nullable field" pattern E1A §9 explicitly rejected for
  provenance columns.

**Comparison against §1's own evidence, directly:**

| Requirement (from §1/§2) | Option A | Option B | Option C |
|---|---|---|---|
| One row represents "the event," shared | No | Yes | No (labels, doesn't unify) |
| Individual outcomes stay individual | Yes (trivially — nothing shares) | Yes (by design) | Yes, but conflated with event semantics |
| Shared notes written once | No — N copies | Yes | No |
| 1-to-1 delivery stays simple | Yes (unchanged) | Yes, as degenerate case (§7) | Yes (unchanged) |
| Avoids divergence risk (task's explicit concern) | No | Yes | No |
| Schema change required | None | Real, but additive (§37) | Real, but produces a worse shape than B for the same cost |

**Recommendation: OPTION B.** It is the only option that actually
represents the real-world shared event once, and it is not meaningfully
more expensive than Option C's flawed version of the same idea — Option C
pays real schema-change cost without buying a genuinely unified event
concept. Option A is cheap but fails the problem statement outright (no
shared identity for the event at all, and actively invites divergence).

**This recommendation is presented for confirmation before §7 onward is
attempted**, because nearly every remaining task (7, 8, 10, 17, 18, 19, 20,
31–36, 41, 46, 49) is phrased in terms of whatever this decision produces.

---

## 7. Preserving 1-to-1 delivery (Task 7)

Evaluated under the Option B decision (§6), against the task's explicit
instruction to avoid two completely separate execution models unless
justified:

**Recommendation: 1-to-1 delivery becomes a `DeliverySession` with exactly
one participant record — not a second, parallel model.**

Reasoning:
- A `DeliverySession` with one member is not a special case requiring
  special-case code — "how many learners does this event have" is a
  question about the *membership* of the event, not about which of two
  code paths ran. `completeLesson`-equivalent logic (recording an
  individual outcome) is identical whether the event has one participant
  or twenty; only the "who else was in this session" question differs, and
  nothing in §1's evidence about individual outcomes (Q3/Q12/Q13) needs to
  know that answer.
- The alternative — keep today's `LessonSession` path for 1-to-1 and add a
  wholly separate `DeliverySession` path only for groups — would mean two
  independent implementations of "record what happened in a lesson," which
  is exactly the kind of duplicated authority this project's own prior
  sessions (E1A §6 rejecting a second "plan" aggregate; E2A §10/§11
  rejecting duplicate attribution mechanisms) have consistently rejected.
  It would also mean every future feature that touches lesson outcomes
  (reporting, insights, exports) needs to know about and handle two shapes
  forever, rather than one shape with a cardinality of one in the common
  case.
- **Consistency is chosen over migration-avoidance here deliberately**: the
  migration cost (§37) is paid once, and is explicitly acknowledged as
  real; the alternative's cost (two permanently parallel models) is paid
  forever, on every future change to lesson-outcome behavior.

**What this does *not* mean:** it does not mean every existing 1-to-1
`LessonSession` row is rewritten. §36 addresses legacy data explicitly and
separately — this section is about the *shape of new commands going
forward*, not about touching historical rows.

---

## 8. Individual learning record — what stays learner-specific (Task 8)

Directly enumerated against §1's evidence:

| Field/concept | Learner-specific? | Evidence |
|---|---|---|
| Completion (per learner) | Yes | §1 Q8 — today's `status`, unchanged in meaning, just relocated (§35) |
| Scores/rubric-shaped result | Yes | §1 Q9 — `resultSummary`, already free-text/individual |
| Observations | Yes, but see §9 — today's single field conflates two things | §1 Q10 |
| Take-home notes | Yes | §1 Q11 — already individually scoped even at the *table* level (`tuition360_take_home_notes`'s composite FK) |
| Progress | Yes, unchanged | §1 Q12 |
| Review readiness | Yes, unchanged | §1 Q13 |
| Report evidence | Yes, unchanged | §21 |
| Participation state (present/absent/not assessed) | **Evaluated, not assumed** | See below |

**On participation state specifically, per the task's explicit instruction
not to build an Attendance module:** the real question is narrower than
"does Tuition360 need attendance" — it is "can a `DeliverySession` exist
with a member who has no individual outcome recorded for it, and if so,
does the system need to say *why* (absent vs. simply not yet recorded)?"

Evaluated: yes, this is technically necessary for learner-outcome
integrity, for a reason distinct from attendance-taking as a workflow —
**without it, a missing individual record is ambiguous between "this
learner was absent" and "the teacher hasn't finished recording outcomes
yet" (§32's partial-recording case)**, and conflating those two would
corrupt progress/review-readiness derivation (§19/§20) the moment a teacher
closes the browser mid-recording. The minimum necessary representation is
not a persisted attendance status — it is simply: an `IndividualLearningRecord`
row either exists (with whatever completion/outcome state it has, including
possibly "not assessed this session") or it does not yet exist for a given
member, and a `DeliverySession` is not "complete" (§31/§33) while any
member lacks one. This is a **modelling minimum for correctness**, not an
attendance feature — no "present/absent" UI, no attendance history, no
reporting on attendance patterns is implied or proposed.

---

## 9. Shared vs. individual notes (Task 9)

§1 Q10 already found the defect-adjacent-but-not-a-defect finding this task
asks to check for: **today's single `teacherObservations` field already
conflates what a future shared/individual split would need to separate —
but only latently, because today there is exactly one learner per session,
so the conflation has never had an observable effect.** This is not a
correctness defect (per the standing rule, this session documents and does
not fix inline) — it is a **latent structural gap that group delivery would
turn into a real problem**, evaluated here rather than left unstated.

**Three genuinely distinct things, confirmed distinct against real
examples:**
- **Shared session notes** ("Covered fractions and equivalent
  denominators.") — belongs to the `DeliverySession` (§6), written once,
  read by everyone with access to that session.
- **Individual observation** ("Javier struggled with converting improper
  fractions.") — belongs to the `IndividualLearningRecord`, exactly where
  `teacherObservations` already lives today, just now unambiguously scoped
  to one learner because the record itself is single-learner by
  construction (mirroring §1's `LessonSession` shape, just relocated).
- **Individual take-home note** ("Practise questions 1–5.") — already its
  own mechanism today (§1 Q11, `tuition360_take_home_notes`), already
  correctly individual, no change needed beyond re-pointing its FK from
  `lessonSessionId` to whatever the new individual record is called (§35).

**Recommendation: split explicitly under Option B (§6) — shared notes live
on `DeliverySession`, individual observation and take-home stay exactly
where they conceptually already are, just structurally separated instead of
latently conflated.** This is additive clarity, not new behavior — a 1-to-1
`DeliverySession` (§7) simply has shared notes that happen to describe the
same single learner's lesson, which is indistinguishable in outcome from
today's single `teacherObservations` field for that case.

---

## 10. Lesson template relationship (Task 10)

Confirmed directly from §1 Q5/Q6: `LessonTemplate` is already
`CurriculumVersion`-scoped, not enrolment- or student-scoped, and is already
safely shared across any number of learners' independent enrolments. Under
Option B (§6):

```
CurriculumVersion → LessonTemplate           (unchanged, §1 Q5)
Cohort → DeliverySession → LessonTemplate    (new)
Learner Enrolment → IndividualLearningRecord (new, relocated from LessonSession)
```

**Must all cohort members be pinned to curriculum versions containing the
same `LessonTemplate`?**

Evaluated against §4's decision (cohort does not itself pin a version;
members carry their own pins): **not as a hard constraint, but as a
practical compatibility check at the point a `DeliverySession` is created
for a specific template.** A `DeliverySession` references one specific
`LessonTemplate`; an `IndividualLearningRecord` can only sensibly exist for
a member whose own enrolment's pinned curriculum version actually contains
that exact template id (mirroring `exactLessonSetReadiness`'s existing
per-enrolment exactness check, §1 Q12, applied per-member rather than
invented fresh). A member whose enrolment doesn't contain that template
(e.g. joined from a different version, or the template doesn't apply to
their specific pathway) simply does not get an individual record for that
particular `DeliverySession` — this is not an error condition requiring a
new rejection path, it is the natural consequence of §8's "a record may not
exist for a given member" already established there.

**Compatibility rule, stated once:** an `IndividualLearningRecord` may only
be created for a `(DeliverySession, member enrolment)` pair where the
member's own pinned curriculum version contains the `DeliverySession`'s
`LessonTemplate` at the same `order` — the exact same exactness check
`exactLessonSetReadiness` already performs today, applied per member instead
of once per enrolment.

---

## 11. Divergent learner progress in the same group (Task 11)

**Decision: FLEXIBLE MEMBERSHIP, not strict lockstep.**

Evaluated against the task's own example (A completed Lesson 5, B missed
it, C joined late; next class covers Lesson 6) and against §1's evidence
that progress/review-readiness are *already* fully per-enrolment (Q12/Q13):

- **Strict lockstep** would require the system to enforce that every cohort
  member is always at the identical lesson-order position before a shared
  `DeliverySession` for the next lesson can be created — this is a new
  invariant with no evidence behind it (no current mechanism enforces
  anything like it, and P6B's provider stress test §F found real classroom
  divergence — absence, late joiners — is the norm, not the exception, for
  every group-delivery provider type it examined).
- **Flexible membership** costs nothing new to implement beyond what §6/§8
  already establish: a `DeliverySession` for "Lesson 6" is shared regardless
  of each member's actual position; each member's own
  `IndividualLearningRecord` (or absence of one, §8) reflects their own
  true state; `exactLessonSetReadiness` keeps working exactly as it does
  today, per enrolment, oblivious to what any other member's state is.
  Student B, having missed Lesson 5, simply is not "ready" for whatever
  Lesson 5 would have gated (mid-review, if any) — exactly the same
  per-enrolment gating that already exists today for any single learner
  who falls behind, unchanged by anything in this document.

**Recommendation, stated as an explicit v1 constraint rather than an
attempt to solve every classroom edge case (per the task's own
instruction):** a cohort's members are not required to share lesson-order
position; a shared `DeliverySession` may be created for any
`LessonTemplate` regardless of individual members' progress; each member's
own progress/review-readiness/eligibility is derived exactly as it is today,
entirely independently of the cohort or the `DeliverySession`. This is the
direct, minimal consequence of §2's problem statement ("learning records
remain individual") — not a new design, just confirmation that nothing
about shared delivery is allowed to weaken it.

---

## Checkpoint summary (for user confirmation before Tasks 12–53)

**Core decision made in §6: Option B — a shared `DeliverySession` entity
plus per-learner `IndividualLearningRecord`s, evaluated against Options A
and C and chosen because it is the only one that gives the real-world
teaching event a single, shared point of truth without conflating it with
individual outcomes.**

Everything from Task 12 onward (membership lifecycle, atomicity, the full
data-model comparison in Task 35, the legacy-data question in Task 36, the
conceptual migration in Task 37, security, tests, phasing) is built as a
direct consequence of this decision. Tasks 1–11 also fixed, ahead of that
dependent work:
- Cohort membership references **enrolment**, not learner (§5).
- Cohort does not pin a curriculum version; members keep their existing
  E1A-pinned enrolments untouched (§4).
- Group delivery uses **flexible membership**, not lockstep (§11).
- 1-to-1 delivery becomes the one-participant degenerate case of the same
  model, not a second parallel model (§7).
- Today's single `teacherObservations` field is confirmed to (harmlessly,
  today) conflate shared and individual notes — flagged, not fixed, per the
  standing rule (§9).

No correctness defect was found in Tasks 1–11 (the `teacherObservations`
conflation in §9 is latent narrowness, exactly like E1A's own §H #5/§N
determination for a different field — not a defect, because no current
behavior is wrong; it only becomes relevant once group delivery exists).

**Checkpoint resolved: user confirmed Option B as the most future-proof
choice** — the only option giving the shared event a real seam from
individual outcomes, avoiding a permanent two-model fork for 1-to-1 vs.
group delivery, and composing without reopening E1A/E2A. Tasks 12–53
proceed below on that basis.

---

## 12. Joining / leaving a cohort (Task 12)

Directly mirroring E2A §15's identical reasoning for staff assignment
(itself modelled on E1A's append-only enrolment provenance):

**Rule, stated once and applied everywhere: cohort membership rows are
append-only historical records, exactly like every other provenance record
in this codebase.** A hypothetical `enrolment.cohortId = newCohort`-style
mutable pointer is explicitly rejected — it would silently erase the fact
that the enrolment was ever in the old cohort, the same failure mode E1A
§9 rejected for enrolment relationships and E2A §15 rejected for staff
assignment.

- **Joining after a cohort begins:** a new membership row,
  `joinedAt = now`. Nothing about §11's flexible-membership decision is
  disturbed — the member simply starts participating in future
  `DeliverySession`s from whatever `LessonTemplate` the group is currently
  on; their own enrolment's progress (§1 Q12) is unaffected by not having
  historical individual records for sessions that happened before they
  joined.
- **Leaving before the programme ends:** the existing membership row gets
  `leftAt = now` set on it (never deleted, mirroring E2A §15's
  `endedAt`). The enrolment itself is untouched — leaving a cohort is not
  an enrolment-lifecycle event (§8/E1A's `EnrolmentStatus` gains no new
  value or transition because of this).
- **Switching cohorts:** ends the old membership row, creates a new one —
  two rows, both permanently readable, exactly mirroring E2A's reassignment
  pattern.
- **Continuing the programme individually (leaving the cohort but not the
  enrolment):** exactly the "leave" case above — the enrolment continues
  exactly as any 1-to-1 enrolment does today; only cohort membership ends,
  nothing about the enrolment's own status machine is touched.

**Historical truth:** because rows are never mutated to change who is
assigned (only `leftAt` is ever set on an existing row), "was this enrolment
ever in Cohort M1, and for what period" remains answerable indefinitely —
identical to E2A §15's guarantee for staff assignment history.

---

## 13. Multiple cohorts (Task 13)

**Recommendation: at most one *active* (not-yet-ended) cohort membership
per enrolment, evaluated and chosen deliberately, not defaulted to.**

Evaluated against the task's own core-plus-breakout example: a remedial
breakout group alongside a primary class is **not** evidence that one
enrolment needs two *simultaneous primary* cohort memberships — it is
better modelled as supplementary delivery, the same category E1A §4/§21
already identified and deliberately deferred for enrolment relationships
("Supplementary... behavioral difference: identical to Independent once
built"). A breakout/support session an enrolment occasionally attends
alongside its primary cohort does not need a persisted, exclusive
many-to-many cohort-membership shape to be representable at all — at v1, it
can simply not be modelled as cohort membership (it can still exist as an
ad-hoc `DeliverySession` the enrolment's `IndividualLearningRecord`
attaches to, without that session needing to reference "the cohort" as a
membership fact).

**Avoiding unnecessary many-to-many, per the task's explicit instruction:**
a `(enrolment) → many active cohorts` shape would need its own conflict
rules (which cohort's `DeliverySession`s count toward this enrolment's
"current lesson" position?) with no current evidence forcing that
complexity. **Zero-or-one active cohort per enrolment** is the smallest
model that satisfies every scenario actually evidenced in this document
(§4, §11, §12) — a genuinely dual-primary-cohort need, if it ever surfaces
with real evidence, is a future extension, not a v1 default.

---

## 14. Cohort size (Task 14)

**No product-level hard maximum.** No evidence anywhere in this codebase or
its product docs (`docs/product/DECISIONS.md`, `docs/product/RISKS.md`)
suggests any existing entity has an artificial size cap that isn't a real
business rule (e.g. `Enrolment.teacherId` is singular because one enrolment
genuinely has one educator by default, not because of a performance
concern) — introducing an arbitrary cohort-size limit now would be
inventing a business rule with no evidence behind it, exactly what the task
warns against.

**What is bounded, and where:** operationally/by performance, not by
product rule — §46 addresses this directly (member-list loading, N+1 risk
in `DeliverySession` creation). If real deployments show a practical
ceiling, that is a performance finding to act on then, not a product
constraint to invent now.

---

## 15. Educator assignment composition (Task 15)

E2A already built `StaffAssignment` scoped to `Enrolment` (E2A §7, §20 —
Option 2, a concrete `enrolment_staff_assignments` join table) and
explicitly anticipated this exact question in its own §18: *"E3 will need
`Educator → Cohort` and `Session → Cohort → many learner records`...
extending to cohorts later would mean adding a new, structurally similar
table (`cohort_staff_assignments`) when cohorts themselves are eventually
built — not modifying `enrolment_staff_assignments`'s shape."* This
document confirms that prediction rather than re-deriving it from scratch.

**Decision: E3 adds a sibling table, `CohortAssignment` (staff ↔ cohort,
conceptually identical shape to `StaffAssignment`: append-only,
`assignedAt`/`endedAt`, no structural "lead" slot, optional descriptive
label) — it does not reuse, extend, or require `StaffAssignment` to exist
first.**

**Explicitly confirmed: E3 must not require E2 implementation to exist
first.** `CohortAssignment` references `Cohort` and `StaffUser`
(E2A §13's decision — auth user is the staff identity) directly; it has no
structural dependency on `enrolment_staff_assignments` existing as a table.
If E2 has not shipped when E3 ships, `CohortAssignment` still works exactly
as designed — the two tables are siblings, not a dependency chain, mirroring
E2A §18's own prediction.

**Composition, three coexisting facts, none of them derivable from the
others (mirroring E2A §1's own table of six genuinely different
concepts):**

| Fact | Answers | Mechanism |
|---|---|---|
| Cohort educator assignment | Who is generally responsible for this group? | New `CohortAssignment` (staff ↔ cohort) |
| Enrolment educator assignment | Who is responsible for this learner's specific programme? | Existing E2A `StaffAssignment` (staff ↔ enrolment), untouched |
| Actual session educator | Who actually delivered *this* `DeliverySession`? | §16 |

None of these grants authorization (E2A §20's decision extends unchanged,
confirmed in §38) and none is inferred from another — a `CohortAssignment`
change does not touch any `StaffAssignment` row, and vice versa, exactly
mirroring E2A §29's "system role change never mutates assignment"
invariant, applied here to a new pair of siblings instead of role vs.
assignment.

---

## 16. Session educator (Task 16)

Directly extending E2A §10's already-settled principle ("Assigned Educator
and Delivered By... must remain, two independent facts... E2 does not
touch, extend, or duplicate the existing delivery-attribution mechanism")
to the group case:

- **Cohort educator assignment** (§15) — "Teacher A is generally
  responsible for Cohort M1," a `CohortAssignment` fact, changes rarely.
- **Actual session educator** — "Teacher B covered today's `DeliverySession`
  because Teacher A was out" — this is **not a new mechanism**. E2A §10
  already established that `ActivityRecord.actorStaffId` correctly answers
  "who actually performed this action," independent of any assignment, and
  that this project must never infer assignment from actor or vice versa.
  A `DeliverySession`'s creation/completion emits an `ActivityRecord` (§39)
  exactly as `completeLesson` already does today (§1 Q4) — its
  `actorStaffId` is the authenticated caller for that specific action,
  which already, correctly, may differ from any `CohortAssignment` or
  `StaffAssignment`.

**Does `ActivityRecord.actorStaffId` need to become "guaranteed delivery
educator"?** No — same answer E2A §10 gave for the 1-to-1 case, unchanged
by the existence of cohorts: it records who triggered the completion, which
may be a substitute, a covering colleague, or an admin correction, never
inferred as "the cohort's assigned educator."

**No new field is added to `DeliverySession` for this** — the existing
actor mechanism already answers it, exactly as E2A §10 concluded no new
`LessonSession` field was needed for the 1-to-1 case.

---

## 17. Scheduling boundary (Task 17)

**No timetable/scheduling implementation, confirmed as a hard non-goal**
(matching `docs/product/DECISIONS.md`'s existing "Intentionally out of
scope" list, re-confirmed unaffected by P6B §G, and re-confirmed here).

**Minimum temporal identity a `DeliverySession` needs:** a single
`occurredAt`-shaped timestamp — mirroring exactly what `LessonSession`
already has today for the 1-to-1 case (`conductedAt`, §1 Q4) — is
sufficient. No `startedAt`/duration/room/recurrence field is added; those
belong to a scheduling module this session does not build.

**Delivery record vs. future schedule, kept explicitly separate:** a
`DeliverySession` records *that* a specific teaching event happened (or is
being recorded as happening now) for a specific cohort against a specific
`LessonTemplate` — it is a delivery/outcome record, not a calendar entry.
A future scheduling module, if built, would *produce* the trigger for
creating a `DeliverySession` (e.g. "today's scheduled Tuesday 4pm class"),
but `DeliverySession` itself has no dependency on that module existing —
exactly as today's `LessonSession.conductedAt` has no dependency on any
calendar concept.

---

## 18. Attendance boundary (Task 18)

**No attendance module, confirmed as a hard non-goal.** Directly answering
the task's specific question, already anticipated in §8:

**"Can a learner have a `DeliverySession` but no individual completed
record because they were absent?"** Yes — and §8 already established why
this must be representable: without it, a missing individual record is
ambiguous between "absent" and "not yet recorded" (§32's partial-recording
case), which would corrupt progress/review-readiness derivation the moment
recording is interrupted.

**Minimum representation, restated precisely:** no persisted attendance
status field (no `present`/`absent`/`excused` enum) is added anywhere.
**"No learner record generated/completed for this member" already is the
minimal representation** — it costs nothing beyond what §8 already
requires for correctness, and adds no attendance semantics, no attendance
UI, no attendance reporting, no attendance history. The trade-off,
evaluated honestly: this means the system cannot yet distinguish "known
absent" from "an admin never got around to recording this learner's
outcome for a session two years ago" — that distinction is exactly what an
actual attendance module would add, and is explicitly not needed for any
capability in this document's v1 scope (§47).

---

## 19. Review readiness (Task 19)

**Confirmed preserved, unchanged from §1 Q13's finding — this is the
central non-negotiable the task calls out, and nothing in §6-§18 touches
it.**

`isReviewEligible`/`exactLessonSetReadiness` (§1 Q13,
`lesson-set-integrity.ts`) read only from **this enrolment's own**
individual records — under Option B, that means reading from this
enrolment's own `IndividualLearningRecord`s (the direct successor to
today's per-enrolment `LessonSession` filter, §35), never from
`DeliverySession` or cohort membership. The task's own example (same
cohort: Student A ready, Student B not) is not a new capability this
document builds — it is the **direct, automatic consequence** of keeping
readiness computation scoped to the individual record, exactly as it
already is today for two students who happen to share nothing (§1 Q13's
existing behavior, unchanged by cohorts existing).

**Explicit invariant, stated once because the task requires it stated
explicitly: no review becomes ready merely because the cohort delivered
enough classes.** A `DeliverySession` being marked complete (§31/§33) is
not, and must never become, an input to `isReviewEligible` — only a
member's own accumulated `IndividualLearningRecord`s are. This mirrors
E2A §10's discipline exactly (never let an event-level fact substitute for
an individual-record fact) applied to a new pair of concepts.

---

## 20. Progress (Task 20)

**Confirmed: progress stays learner-specific and derived, unchanged in
mechanism from §1 Q12 — no cohort-to-learner copy of any kind.**

`getEnrolmentProgress`'s existing per-enrolment computation continues to
read only the enrolment's own individual records under Option B; nothing
about `DeliverySession` existing changes what that function reads from.

**Cohort-level aggregate progress ("Cohort M1 is 60% through Lesson 6"):**
evaluated and explicitly deferred as **future analytics only, not part of
E3 v1**, mirroring E2A §24's identical reasoning for staff workload metrics
(a metric that looks authoritative but would misrepresent something —
here, individual divergence per §11 — is worse than no metric). If built
later, it must be computed *from* individual records (never stored as a
separate "cohort progress" fact that could drift from the underlying
per-learner truth), and must never feed back into any individual learner's
own progress/readiness computation.

---

## 21. Reporting (Task 21)

**Confirmed unchanged in principle, extended for the new cross-learner
risk this section exists to name explicitly.**

`ReportVersion` remains immutable, versioned, and scoped to a specific
enrolment (§1's evidence, E1A §18's confirmation this needs no change).
Two implications, direct analogues of E2A §25's identical reasoning for
staff assignment:

- A report may reasonably **display** that a lesson was delivered as part
  of a named group (e.g. "Group session, 25 Sep" per Task 29's own example)
  as descriptive context — a live-at-generation-time fact, not a mutable
  live reference.
- **A report must never embed, reference, or make resolvable any other
  cohort member's identity, record, or outcome.** This is the direct
  product-correctness form of §45's security requirement: a report's
  provenance may say "this was a group session" without saying "...with
  Javier, Mei, and Daniel" — report generation must read only the subject
  enrolment's own `IndividualLearningRecord` and, if displayed, the shared
  `DeliverySession` context fields (§9's shared notes) — **never** the
  membership list of who else was in the session.

**Report provenance should reference the individual learning record
directly** (mirroring how it already references `enrolmentId`/`reviewId`
today), with the `DeliverySession` reachable only indirectly through that
individual record — never the other direction (a report must not enumerate
"all learners in this `DeliverySession`" as part of building any one
learner's report). **No change to report generation logic is proposed in
this design-only session** — this section states the constraint any future
implementation must satisfy, exactly as E2A §25 did for its own domain.

---

## 22. Take-home notes (Task 22)

Evaluated against §1 Q11's finding that take-home notes are *already* a
genuinely individual mechanism today (own table, own composite FK, already
correctly scoped), and against the task's three options:

- **A. One shared note copied/read by all learners** — rejected. This
  would be the first genuinely shared, editable, per-learner-visible
  artifact in the whole design and reintroduces exactly the divergence risk
  §6 rejected Option A over (one learner's copy could be "corrected" while
  N-1 others silently keep the stale version, if "copied" is taken
  literally; if instead it means "one row, read by all," it is actually a
  `DeliverySession`-level shared note, i.e. §9's shared session notes
  concept already covers this need without inventing a second one).
- **B. Individual take-home note per learner** — **this is already exactly
  how it works today** (§1 Q11) and requires zero behavior change under
  Option B: `TakeHomeNote`'s existing FK simply re-points from
  `lessonSessionId` to whatever the individual record is called post-§35,
  with no change to its own shape, author field, or per-learner scoping.
- **C. Shared default + individual override** — evaluated and **not
  adopted for v1**: this is a real, plausible future convenience (a teacher
  issuing the same practice sheet to most of a cohort, with per-learner
  tweaks) but is not required to solve any problem this document's evidence
  identifies, and would require exactly the kind of new default-inheritance
  logic (§9's shared-notes concept plus an "unless individually overridden"
  rule) that adds real complexity for a need not yet evidenced.

**Recommendation: Option B — individual take-home notes, unchanged from
today's mechanism.** If a "suggest the same note for the whole cohort"
convenience is wanted later, it is a UI-level authoring convenience (pre-
filling N individual notes with the same starting text, still N independent
rows) — not a data-model change, and not part of this document's scope.

---

## 23. Cohort status (Task 23)

Evaluated against the task's own caution not to duplicate enrolment
lifecycle or build a "major workflow engine":

**Recommendation: minimal `active`/`archived`, not a richer status
machine.** A cohort needs exactly enough lifecycle to answer "should this
still show up as a place to add new members / create new
`DeliverySession`s" — `active` vs. `archived` answers that completely.
Evaluated and rejected: a richer machine (planning/running/
completed/cancelled, mirroring `EnrolmentStatus`) would duplicate
enrolment's own lifecycle semantics for a concept (delivery grouping) that
does not have the same completion-authority questions an enrolment has (no
"final review" analogue gates a cohort's completion — individual members'
own enrolments already own that, per §19/§20). **No persisted status field
beyond this simple flag is added.**

**Ending a cohort does not end its members' enrolments or their
programmes** — archiving is purely about whether the cohort itself remains
a live grouping construct; exactly as ending a `StaffAssignment` (E2A §15)
never touches the enrolment it was attached to.

---

## 24. Cohort identity (Task 24)

Conceptual fields only, evaluated against the task's explicit instruction
to avoid scheduling metadata as identity:

- `name` — required, free text (e.g. "Primary Maths P4"), the primary
  human-facing identifier.
- A programme/curriculum-definition reference (§4) — for filtering/display
  ("which programme is this cohort generally for"), not a version pin.
- `active`/`archived` (§23).
- Cohort educator(s) via `CohortAssignment` (§15) — not stored inline on the
  cohort row itself, mirroring how `StaffAssignment` is a separate table
  rather than a denormalized field on `Enrolment`.

**Explicitly not part of identity:** weekday/time, room, recurring
schedule pattern — the task's own example ("Primary Maths P4 — Tue Group A")
shows a *display convention* some centres might adopt (embedding a day-name
into the cohort's own `name` field, as free text), not a structured
scheduling field the domain models. If a centre wants "Tue Group A" as
their cohort's name, that's just what they typed into `name` — the domain
attaches no meaning to it.

---

## 25. Curriculum version pinning (Task 25)

**Confirmed, restating §4's decision explicitly against this specific
task's framing: Cohort does not pin `curriculumVersionId`.** Only member
enrolments do, exactly as E1A already established and as this document's
§4 chose Model B specifically to preserve. This is not weakened anywhere in
this document — no section between here and §53 introduces a version
reference on `Cohort` itself.

**Consequence, stated for clarity:** all cohort enrolments are **not**
required to be on a compatible version as a structural rule — §10 already
established the compatibility check happens at the point a specific
`DeliverySession`/`IndividualLearningRecord` pair is created for a specific
`LessonTemplate`, per member, not as a cohort-wide gate.

---

## 26. Curriculum version change mid-cohort (Task 26)

Directly mirroring E1A §26's own reasoning for the analogous per-enrolment
question, applied here to the cohort case:

**Recommendation: existing enrolments remain pinned to v1 (unchanged,
non-negotiable per E1A); new joiners may be pinned to v2 at the point they
join (an ordinary new-enrolment decision, unrelated to cohort machinery);
the cohort itself does not "have" a version to drift, because it never had
one (§4/§25).**

**Avoiding silent version drift, concretely:** because `Cohort` carries no
version reference, there is no cohort-level field that could silently
"drift" in the first place — the only place version pinning lives is the
enrolment, and E1A's existing invariant (no update path ever touches
`curriculumVersionId`) already prevents drift there. What this section adds
beyond restating §4/§25: a `DeliverySession` created against a v2
`LessonTemplate` simply produces no `IndividualLearningRecord` for a
still-v1-pinned member (§10's compatibility rule) — this is the honest,
non-silent consequence, visible as "this member has no record for this
session" rather than a hidden data problem.

**Split/recreate cohort:** evaluated and not recommended as a v1
mechanism — nothing forces it; a cohort with a mix of v1 and v2 pinned
members simply has some `DeliverySession`s that don't produce a record for
every member (already true generally per §11's flexible-membership
decision) — this is not a new problem cohort version-mixing introduces, it
is the same flexible-membership consequence already accepted.

---

## 27. E1 interaction (Task 27)

Evaluated directly against E1A's `canStartDelivery`/progression model
(E1A §6/§7), which this document must not weaken:

- **Can an upcoming (not-yet-start-eligible) progression enrolment be
  assigned to a future cohort?** Yes — mirroring E2A §39's identical
  finding for staff assignment ("assigning an educator to a known successor
  before it starts is a legitimate operational need"), cohort membership
  (§5, scoped to enrolment) has no dependency on `canStartDelivery`. A
  NEXT-card successor (E1A §17) can be added to a cohort exactly like any
  other enrolment.
- **Does cohort membership imply delivery eligibility? NO — confirmed as a
  hard invariant.** `canStartDelivery` (E1A §7) is derived purely from
  `relationshipType` + `predecessorEnrolmentId` + predecessor `status`;
  cohort membership is not, and must never become, a term in that function,
  exactly as E2A §39 already established for `StaffAssignment`.
- **Can `DeliverySession`/`IndividualLearningRecord`s be created before
  eligibility? No, for the same reason `LessonSession`s cannot be created
  before eligibility today** (§1 Q4's `assertOpenLessonContext`,
  `enrolment.status === "in_progress"` required). A cohort member whose
  enrolment is not yet `in_progress` may be listed as a member, but no
  `IndividualLearningRecord` can be created for them until their own
  enrolment independently reaches start-eligibility and is started — E1A's
  guard remains the sole authority, untouched and unbypassed by cohort
  membership existing.

---

## 28. E2 interaction (Task 28)

Already substantially addressed in §15 (composition) and §16 (session
educator vs. cohort educator). Restated here per the task's own numbering,
focusing specifically on redundancy risk:

**Where duplication becomes confusing, evaluated explicitly:** a learner
whose enrolment has a `StaffAssignment` to Teacher A, whose cohort has a
`CohortAssignment` to Teacher B, and whose specific `DeliverySession` was
actually delivered by Teacher C (via `actorStaffId`) is not a contradiction
or a data-quality problem — it is three genuinely different facts (E2A §1's
own six-concept table already established this discipline): "who is
responsible for this learner's programme," "who is generally responsible
for this group," and "who actually ran today's session." **The risk is UI
confusion, not data-model confusion** — a Cohort Detail screen (§30) or
Student360 (§29) that shows all three without labeling which is which would
be genuinely confusing; the fix is in how the UI (§29/§30) labels each one
distinctly, not in collapsing the concepts.

**E2 does not become redundant:** `StaffAssignment` answers a question
`CohortAssignment` cannot (who is responsible for *this specific learner's
programme*, independent of which cohort, if any, they're currently in) —
this stays true even for a learner in a cohort, per §5/§15.

---

## 29. Student360 (Task 29)

Conceptual future display, extending E1A §17's Past/Now/Next model and
E2A §21's per-enrolment educator-list model with cohort context, without
turning Student360 into cohort administration (per the task's explicit
instruction):

```
NOW
  Maths Level 1
    In progress
    Educators: Mei Lin — Lead                  (E2A StaffAssignment)
    Group: P4 Maths A                          (Cohort, this section)
      Group educator: Daniel Tan               (E2A/E3 CohortAssignment)

    Recent lesson:
      Fractions — Group session, 25 Sep        (DeliverySession context)
      Individual outcome: Completed            (IndividualLearningRecord,
                                                  this enrolment's own)
```

**Kept strictly learner-centric:** the card shows *this learner's*
membership and *this learner's* outcome for a shared session — never a
member list, never another learner's outcome (§45 makes this a hard
security boundary, not just a UX preference). A 1-to-1 enrolment (§7's
degenerate case) renders identically to today's existing Student360 lesson
display, minus the "Group:" line, which simply doesn't appear for a
single-participant `DeliverySession`.

---

## 30. Cohort view (Task 30)

Minimum useful operational screen, evaluated against the task's explicit
non-goals (no calendar, attendance dashboard, billing, messaging):

```
Cohort: P4 Maths A
  Programme: Primary Maths                    (§4/§24, definition-level only)
  Educators: Daniel Tan                        (§15 CohortAssignment)
  Active members (N)                           (§5, enrolment-scoped list)
    Javier Tan — Maths Level 1 — in progress
    Mei Lin — Maths Level 1 — in progress
    ...
  Recent delivery sessions
    Fractions (Lesson 6) — 25 Sep — 8/9 recorded   (§32's partial state)
  [Start next lesson]                          (§31's workflow entry point)
  History
    Sarah Koh — left 3 Sep                     (§12's append-only history)
```

**What makes this operationally useful, stated explicitly:** it must answer
"who is in this group right now," "who's responsible for it," "what did we
last cover," and "what's the next action" — nothing more. Per-member
learner *outcome detail* (individual observations, scores) is deliberately
**not** shown here — that is Student360's/EnrolmentDetail's job (§29,
mirroring E2A §21's own "enrolment card, not learner header" placement
discipline), and showing it here would risk exactly the cross-learner
visibility problem §45 exists to prevent (an admin viewing the Cohort
screen for operational purposes should not incidentally see every member's
private observations laid out side by side unless they specifically
navigate to look at a given learner's own record with the appropriate
scope check applied per learner, per §45).

---

## 31. Group lesson workflow (Task 31)

Concrete future journey, evaluated against the task's specific questions:

1. Teacher opens Cohort A, selects "Lesson 6 — Fractions."
2. Teacher starts/creates a `DeliverySession` (cohort, `LessonTemplate`,
   `occurredAt`, shared notes field empty initially).
3. System shows current members (§5's enrolment-scoped, `leftAt IS NULL`
   list) — each with a per-member outcome-entry row: completion,
   score/rubric where applicable, observation, take-home note (§8/§9).
4. Teacher records outcomes per member — each write is its **own**
   `IndividualLearningRecord` mutation (§33 addresses whether this is one
   big transaction or many small ones).
5. Teacher completes the session.

**When is a `DeliverySession` considered complete?** Evaluated: **not**
"when every member has a recorded outcome" as a hard gate — §32's own
scenario (4 of 5 recorded, browser closes) must remain a valid, resumable
state, not a blocked one. Recommendation: `DeliverySession` completion is
an explicit teacher action (mirroring `startEnrolment`/`completeReview`'s
existing pattern of explicit, never-automatic, state transitions,
E1A §13/§15), which the teacher may take once they consider recording
"done enough" for this event — a member with no
`IndividualLearningRecord` at completion time simply has none (§18's
absent-or-not-yet-recorded case), permanently, for that session; this can
still be corrected later via an ordinary, audited edit if it was a mistake,
exactly like any other correctable record in this codebase.

**What happens if one learner record is incomplete?** Nothing blocks the
others — recording is per-member, per §33/§34's atomicity/idempotence
design below, not an all-or-nothing group transaction.

**Partial completion semantics:** a `DeliverySession` has its own
completion state (§33), independent of how many members have individual
records — this mirrors §19's hard rule that `DeliverySession` completion
must never substitute for or gate any individual member's own review
readiness.

**Session completion and learner-record completion are separate,
confirmed:** a `DeliverySession` being marked complete is a fact about the
*event* ("this class happened, recording is closed for it"); an
`IndividualLearningRecord`'s own completion is a fact about *that
learner's* outcome for it. Neither implies the other structurally, though
in the ordinary case they happen close together in time.

---

## 32. Failure / partial recording (Task 32)

Directly addressing the operational case the task poses (4 of 5 recorded,
browser closes):

**Recommendation: individual records are saved independently and
immediately as each one is recorded — not held in an unsaved batch pending
a final "submit" action.** This is the direct consequence of §33's
transactional-scope decision below: each `IndividualLearningRecord` write
is its own durable mutation, so a browser closing after 4 of 5 lose nothing
already recorded — the 5th member simply has no record yet, indistinguishable
(correctly, per §8/§18) from "not yet recorded" until someone returns to
finish it.

**Does the shared `DeliverySession` need a draft/completed status?**
Evaluated: **yes, minimally** — `draft` (recording in progress, or not yet
explicitly closed) vs. `completed` (teacher explicitly closed it, §31) is
the smallest useful signal for the Cohort Detail screen (§30) to show
"8/9 recorded" as an actionable, resumable state rather than an ambiguous
one. This is not persisted workflow state invented without evidence — it
directly answers this task's own operational scenario, which is real and
evidenced by the task specification itself (teacher interruption is named
explicitly as a case to design for).

---

## 33. Atomicity (Task 33)

Evaluated against this codebase's existing mutation+audit atomicity
pattern (every `edu-track-service.ts` mutation today wraps its
domain-write + audit-emission in one `repo.mutate` call, §1's evidence for
`completeLesson`) and against the task's own posed alternative:

**Recommendation: `DeliverySession` creation is one small, atomic
mutation; each individual member's outcome recording is its own,
separate, atomic mutation — not one large transaction covering the
session plus N member records.**

Reasoning:
- A single mutation writing a `DeliverySession` plus 20 member records
  atomically would mean **any single validation failure on member 17
  rolls back all 20** — directly contradicting §32's requirement that
  partial recording survive an interruption gracefully. Bundling
  correctness with recovery this way is strictly worse than the
  alternative for the exact scenario the task cares most about.
- Splitting into per-member mutations matches this codebase's existing
  granularity discipline: `completeLesson` mutates exactly one
  `LessonSession` per call today (§1 Q4) — recording N individual outcomes
  as N calls to an equivalently-scoped command is not new complexity, it
  is the same pattern applied N times, exactly as §7 already established
  a `DeliverySession` with one participant behaves identically to today's
  single `completeLesson` call.
- Each individual mutation still gets its own audit record (§39), exactly
  matching today's pattern — no batch-audit mechanism is introduced.

**Recommend E3 v1 approach:** `createDeliverySession` (one atomic write) →
N independent `recordIndividualOutcome` calls (§34 addresses their
idempotence) → one atomic `completeDeliverySession` call (§31/§32's
draft→completed transition, touching only the `DeliverySession`'s own
status, not any member record).

---

## 34. Idempotence (Task 34)

Directly mirroring E2A §33's identical command design discipline
(idempotent-by-existing-lookup, not idempotent-by-error):

- **Creating a `DeliverySession`:** idempotent by natural key — a retried
  create for the same `(cohort, lessonTemplate, occurredAt)` (or an
  explicit client-supplied idempotency token, if `occurredAt` alone proves
  too coarse in practice) returns the existing session rather than creating
  a duplicate, mirroring `createProgressionEnrolment`'s existing
  `existingBySource` dedup pattern (E1A §22, re-used here rather than
  reinvented).
- **Recording a learner outcome:** idempotent by `(DeliverySession,
  member enrolment)` — a retried record-outcome call updates the existing
  `IndividualLearningRecord` for that pair rather than creating a second
  one; this mirrors `completeLesson`'s own existing idempotence ("completing
  an already-completed session is a no-op," §1's `completeLesson` doc
  comment) applied to the new, relocated record shape.
- **Completing a session:** idempotent — completing an already-completed
  `DeliverySession` is a no-op returning the existing state, exactly
  mirroring `endStaffAssignment`'s idempotent-no-op pattern (E2A §33).
- **Retrying after network failure, generally:** every command above is
  designed so a client-side retry (the browser-closed scenario of §32,
  resumed) never produces a duplicate row — this is the direct purpose of
  scoping idempotence to `(DeliverySession, enrolment)` rather than to a
  bare insert.

**Avoiding duplicate learner learning records, stated as the hard
invariant this section exists to protect:** at most one
`IndividualLearningRecord` per `(DeliverySession, enrolment)` pair, ever —
enforceable as a uniqueness constraint (§37), not merely a service-layer
convention.

---

## 35. Data model options (Task 35)

**Recommendation, restating and formalizing §6's decision under this
task's own three-option framing:**

**OPTION 1 — Cohort + existing LessonSession per learner.** This is §6's
Option A restated. Rejected for the same reasons: no first-class shared
event, real duplication risk, harder shared-teacher/session attribution,
difficult group editing (§31's per-member recording would have no single
session to anchor "close this class" against).

**OPTION 2 — Cohort + DeliverySession + LearnerSessionRecord.** This is
§6's Option B, with a concrete naming choice made here: **`DeliverySession`**
for the shared event, **`IndividualLearningRecord`** for the per-learner
record (chosen over "LearnerSessionRecord" because it names the actual
content — observations, results, take-home — rather than merely "a record
of the session," and reads consistently with P6B §I's own naming, which
this document confirms rather than diverging from). **Recommended.**

**OPTION 3 — DeliverySession as a full evolution of LessonSession (refactor
`LessonSession` itself into the event+participant model).** Evaluated
carefully, because this is the option with the highest migration impact and
the one most likely to be mistaken for what Option 2 actually requires:

- **What Option 3 would mean, precisely:** every existing `LessonSession`
  row would need to be reinterpreted as (or physically split into) a
  `DeliverySession` + one `IndividualLearningRecord`, for every historical
  row that has ever existed.
- **Why this is rejected as the *legacy-data* strategy, even though it is
  accepted as the *conceptual* target shape for new data:** this is
  exactly what §36 exists to separate out. The *new* command surface going
  forward should produce the Option 2 shape (this is not in dispute — it's
  the same shape §6/§7 already chose). Whether *existing* rows are
  physically rewritten into that shape is a completely different, much
  higher-risk decision, addressed on its own in §36, and the answer there
  is no.

**Recommendation: Option 2, conceptually — `Cohort` + `DeliverySession` +
`IndividualLearningRecord` — is the smallest model that remains truthful.**
It is smaller than Option 3 because it does not require deciding what to do
with every historical row as part of the same decision; it is more truthful
than Option 1 because it gives the shared event real, singular identity.

---

## 36. Legacy 1-to-1 data (Task 36)

**This section receives the elevated rigor the checkpoint brief calls
for, because it is the point where a wrong turn would mean reinterpreting
or rewriting data this project has treated as immutable, historical truth
everywhere else (immutable published curriculum versions, immutable
`ReportVersion`s, append-only enrolment/assignment provenance).**

**The question, stated precisely:** once `DeliverySession` +
`IndividualLearningRecord` exist as the *going-forward* shape (§6/§7/§35),
what happens to every `LessonSession` row that already exists in the
frozen, verified Local RC?

**Two options, evaluated exactly as the task frames them:**

**A. Existing `LessonSession` rows are reinterpreted, in place or by
migration, as "an individual delivery event with one participant"** — i.e.
each historical row is treated (or physically rewritten) as if it were
itself both a one-member `DeliverySession` and its own single
`IndividualLearningRecord`.

**B. Retain the old model, unmodified, for historical records; the new
model applies only to enrolments/lessons going forward.**

**Decision: B, unambiguously — with a precise definition of what "retain
the old model unmodified" means, because that phrase alone is not
specific enough to prevent scope-creep toward A.**

**What "retain unmodified" means for historical data specifically, stated
with maximum precision, per the checkpoint brief's explicit instruction to
separate this from what "refactor" means for new data:**

1. **No existing `LessonSession` row is altered, deleted, split, or
   re-typed by this design or any migration derived from it.** Every
   column value that exists today (`status`, `conductedAt`,
   `activitiesConducted`, `teacherObservations`, `resultSummary`,
   `takeHome`, its FKs) remains exactly as it is, forever, unless some
   future, wholly separate correction workflow (unrelated to E3) touches an
   individual row the way any data-correction workflow always could.
2. **No existing `LessonSession` row is retroactively assigned a
   `DeliverySession` id, a cohort membership, or any other new-model
   construct.** A historical 1-to-1 lesson was not delivered as part of any
   cohort (none existed) and must not be *represented*, even implicitly, as
   having been one. This is the same principle E1A §37/§10 already applied
   to enrolment relationships ("no backfill of any kind... pre-E1 enrolments
   simply have zero relationship metadata, honestly, forever") and E2A §37
   applied to staff assignment ("no backfill of assignment from audit
   actors... this would fabricate a fact the data never actually
   recorded") — applied here to a structurally larger surface (an entire
   entity's shape, not just two columns), with exactly the same
   conclusion.
3. **No read path is introduced that transforms a historical
   `LessonSession` row into a synthesized `DeliverySession`/
   `IndividualLearningRecord` pair, even for display purposes, even
   labeled as "legacy."** The moment a read-model function synthesizes "as
   if this had been a `DeliverySession`," it has created an interpretation
   that did not exist when the row was written — exactly the "zero implied
   transformation" the checkpoint brief requires. Existing UI (§1 Q14,
   `EnrolmentDetailView.tsx:122-145`) continues to read `LessonSession`
   rows exactly as it does today, unmodified, for any enrolment whose
   lessons predate E3.
4. **Every mechanism that already reads `LessonSession` correctly today —
   `exactLessonSetReadiness`, `isReviewEligible`, progress derivation,
   report generation — continues to read the legacy table, for legacy
   rows, exactly as it does today,** with zero new interpretation layered
   on top. §35's new entities are additive; they do not replace
   `LessonSession` as the thing these functions read for enrolments whose
   delivery predates this design.

**What changes going forward, stated with equal precision, to make the
separation the checkpoint brief asks for unambiguous:** *new* lesson
delivery — for any enrolment, 1-to-1 or cohort-member, created via the
*new* command surface (§7's decision that 1-to-1 becomes a one-participant
`DeliverySession`, not a second parallel path) — produces `DeliverySession`
+ `IndividualLearningRecord` rows. This is a statement about **new writes**
only. It does not require, and this document does not propose, migrating
any enrolment's in-flight delivery mid-stream from the old shape to the new
one — an enrolment already mid-way through a `LessonSession`-shaped
delivery when E3 ships continues in that shape for the rest of its own
lifecycle (this is the honest, conservative reading of "existing... rows
must remain exactly as they are... zero implied transformation," applied
not just to fully historical/completed enrolments but to any enrolment
whose delivery mechanism was already chosen before this design existed).
Exactly when a *new* enrolment starts being created against the new
mechanism instead of the old one is an implementation-phasing decision
(§50), not a data question — and is explicitly not decided in this
design-only document.

**Comparing migration burden, per the task's request, having already
rejected A on principle rather than on cost alone:** Option A's burden is
not merely "large" — it is the wrong shape of risk entirely for this
project's own standing rule ("do not design a destructive rewrite of
historical lesson data unless absolutely necessary," which this task
repeats verbatim, and which nothing in this document's evidence makes
necessary). Option B's burden is exactly zero for existing data: every
mechanism in §36 point 4 already correctly reads `LessonSession` rows
today; nothing forces those functions to also learn to read
`DeliverySession`/`IndividualLearningRecord` for the *same* (already-
existing) enrolments — they only ever need to read one shape per row,
determined by which shape that row was actually written in.

**Do NOT design a destructive rewrite — confirmed, explicitly, as this
section's own conclusion, not merely as a constraint repeated from the
task.**

---

## 37. Migration complexity (Task 37)

**Conceptual only. No SQL is written below, and no migration number is
chosen** — per the task's own instruction and mirroring E1A §23/E2A §38's
identical framing that this constraint is about substance, not file
extension.

**New tables (conceptual shape):**
- **Cohort** — identifies: a name, a programme/curriculum-definition
  reference (not a version, §4/§25), an active/archived flag (§23). No
  reference to any specific enrolment, member, or version.
- **CohortMembership** — identifies: which cohort, which enrolment
  (composite with the enrolment's own student reference, mirroring the
  same `(enrolmentId, studentId)` composite-FK pattern E1A §11 and E2A §38
  both already used for their own new tables), when membership began, and
  (nullable) when it ended. A uniqueness rule scoped to "at most one active
  membership per enrolment" (§13), not per `(cohort, enrolment)` pair — the
  same "active-only uniqueness, not pair uniqueness" shape E2A §38 already
  used for `enrolment_staff_assignments`.
- **CohortAssignment** — identifies: which cohort, which staff member, an
  optional descriptive label, assigned-at, ended-at — structurally
  identical in shape to E2A's existing `enrolment_staff_assignments`
  (§15), a sibling table, not a modification of it.
- **DeliverySession** — identifies: which cohort, which lesson template, a
  single temporal marker (§17), a draft/completed status (§32), shared
  session notes (§9). No reference to any specific member — membership is
  derived by joining through `CohortMembership` at read time, not
  denormalized onto the session.
- **IndividualLearningRecord** — identifies: which delivery session, which
  enrolment (again composite with the enrolment's own student reference,
  same integrity pattern), completion state, result/score, individual
  observation, take-home reference. A uniqueness rule on `(deliverySession,
  enrolment)` — at most one record per pair (§34's idempotence invariant).

**Does existing `LessonSession` change?** **No — confirmed, restating
§36's conclusion in schema terms: zero columns added, removed, or
reinterpreted on `tuition360_lesson_sessions`.** This is additive-only
work, in the same category as E1A's and E2A's own additive migrations, not
a rebuild of any existing table.

**Does `TakeHomeNote` change?** Its FK conceptually re-points from
"lesson session" to "individual learning record" **for new rows only**
(§22/§36) — existing rows, whose `lessonSessionId` already correctly
references an existing `LessonSession`, are untouched; this would need
either a nullable second reference or a conceptual union, evaluated as
implementation detail for whichever session actually builds this, not
resolved further here.

**FKs, indexes, uniqueness — conceptual, not exhaustive schema text:**
composite `(id, studentId)`-shaped identity FKs throughout, mirroring every
existing pattern in this schema (E1A §11, E2A §38 both already used this
exact idiom for their own new tables); indexes on every foreign-key column
a read path needs (cohort→memberships, cohort→deliverySessions,
deliverySession→individualRecords); uniqueness as stated above.

**Historical migration implications:** **none required, by design** — §36
already established that no historical `LessonSession` row needs any new
column, backfill, or reinterpretation. This is the direct payoff of §36's
decision: because legacy data is untouched, this migration's *historical*
burden is zero, and its *additive* burden (new tables only) is the same
category of risk E1A's and E2A's own additive migrations already accepted.

**Additive vs. rebuild risk, evaluated explicitly per the task's own
framing:** this is unambiguously additive — no existing table's shape,
constraint, or index changes. It is a **larger number of new tables** than
either E1A (one table, conceptually) or E2A (one table) — five new
concepts against zero existing-table changes — which is why this document
independently confirms (rather than merely repeating) the checkpoint
brief's characterization that E3 is structurally the largest of the three,
even though each individual piece is additive-only and low-risk in the same
way E1A's/E2A's additions were.

**Is E3 implementation migration-gated?** **Yes, unconditionally, for the
identical reason E1A §23 and E2A §38 both are:** migration 0011's
authoritative hosted state remains unverified
(`docs/product/RISKS.md`, RELEASE BLOCKER register); any new migration —
however purely additive — would apply after 0011 in the ledger on any real
database that has it. Until that gate clears, there is no confirmed
"current" migration state to append E3's migration(s) after. Migration
0011 itself remains completely untouched by this document.

---

## 38. Permissions (Task 38)

Conceptual only, extending E2A §20's already-settled RBAC philosophy
(assignment/membership is descriptive/operational, never itself an access-
control mechanism) rather than introducing a new authorization model:

| Action | Permission (existing grant, no new permission needed) |
|---|---|
| Manage cohorts (create/archive) | `enrolments.manage`-equivalent scope — conceptually a peer of existing centre-management permissions; no new permission key is strictly required, but if one is added for clarity it should read exactly like the existing `enrolments.manage` pattern, not introduce a new authorization *mechanism* |
| Manage membership (add/end) | Same as above |
| Create group delivery (`DeliverySession`) | `lessons.manage` (existing) — creating a `DeliverySession` is conceptually the same authority as today's "start/record a lesson" |
| Record learner outcomes | `lessons.manage` (existing) — identical authority to today's `completeLesson`/`saveLessonProgress` |
| Complete a delivery session | `lessons.manage` (existing) |

**Assignment-based authorization is explicitly not introduced, confirmed
against E2A §20's central decision, extended rather than reopened:**
neither `CohortAssignment` nor `CohortMembership` ever appears in any
authorization predicate. A staff member without a `CohortAssignment` to a
given cohort, but holding `lessons.manage` centre-wide, can still record
outcomes for that cohort's members — exactly as, today, a `TEACHER` without
a `StaffAssignment` to a given enrolment can still act on it (E2A §20's
existing, deliberately-not-reopened finding). E3 does not prejudge the same
still-open "current teacher row-scope assumption" (`docs/product/
DECISIONS.md`) that E2A already declined to resolve — extending that
restraint to cohorts is a direct, mechanical consequence of E2A's own
decision, not a new judgment call this document makes independently.

---

## 39. Audit (Task 39)

Minimum audit evidence, mirroring E1A §22's and E2A §27's identical
"answer the real questions without event explosion" discipline:

- `cohort_created` — a new cohort exists.
- `cohort_membership_added` / `cohort_membership_ended` — mirroring E2A's
  `staff_assigned`/`staff_assignment_ended` pair exactly.
- `cohort_educator_assigned` / `cohort_educator_assignment_ended` — the
  `CohortAssignment` analogue of the two events above (not merged with
  them, because staff-vs-enrolment and staff-vs-cohort are genuinely
  different subjects, mirroring why E2A kept its own two events distinct
  from enrolment-relationship events).
- `delivery_session_created` / `delivery_session_completed` — the
  `DeliverySession` lifecycle, reusing the existing `ActivityRecord` shape.
- **Individual outcome recording reuses the existing `lesson_completed`/
  `take_home_issued` event types** (§1 Q4's existing types), not a new
  event per learner per group session — an `IndividualLearningRecord`
  completion is conceptually the same fact `completeLesson` already
  audits today; giving it a different event name only because the session
  happens to be shared would be the same unjustified event-explosion risk
  E1A §22 and E2A §27 both explicitly declined.

**All of these reuse the existing `ActivityRecord` shape and
`actorStaffId` mechanism** (§16) — no new audit table or mechanism, only
new `type` values, exactly matching both prior E-series documents' own
conclusion for their respective domains.

---

## 40. Search (Task 40)

**Likely yes, cohorts should eventually be searchable** — but, mirroring
E2A §23's identical caution about assignment-aware search, **not built in
this design-only session**, and the same security discipline must apply
when it is:

- **Searchable fields:** cohort name (§24), programme reference — mirroring
  today's curriculum search shape (`app/data/search.ts`'s existing
  `SearchStudentResult`/`SearchGuardianResult`-style result shapes, cited
  directly, `app/data/search.ts:15-30`).
- **Destination:** the future Cohort Detail screen (§30).
- **Permission behavior, stated as the hard requirement any future
  implementation must satisfy:** a cohort search result must never surface
  member identities to a searcher who lacks visibility into those specific
  students — mirroring E2A §23's own conclusion ("a user without permission
  to see a student must not be able to discover them merely because a
  search index happens to be assignment-aware"), extended here because a
  cohort, by definition, spans multiple students at once (§45 develops this
  as the core new privacy risk). Concretely: searching for a cohort by name
  and landing on its detail screen must apply the same per-student
  visibility filtering to its member list that any other multi-student view
  would need (§45/§30).

---

## 41. Work Queue (Task 41)

Directly applying the task's own stated principle ("queue reflects
operational action at the right granularity") against E1A §18's existing
Work Queue analysis (each item already carries specific enrolment context,
not just student):

**Learner-specific blockers remain learner-specific, unchanged:** a
member's own review-due/report-pending items (E1A §18's existing
per-enrolment item generation) are completely unaffected by cohort
existing — they continue to read only that enrolment's own state
(§19/§20's non-negotiable individual-derivation rule).

**Group lesson delivery should not create N duplicated generic work
items — confirmed, and given a concrete resolution:** rather than "Javier ·
Maths · Lesson 6 due," "Mei · Maths · Lesson 6 due," ... N times for the
same cohort, the recommended item is cohort-scoped: **"Cohort A — Lesson 6
ready"** (exactly the task's own example), generated once per cohort per
next-appropriate-`LessonTemplate`, linking to the group-delivery workflow
entry point (§31), not to any individual enrolment's page.

**Preserving learner-specific blockers within that same item, per the
task's caution:** if some cohort members are individually blocked (e.g. one
member's enrolment isn't yet `in_progress`, §27), the cohort-level item
should not silently claim "ready" for a member who structurally cannot
receive an `IndividualLearningRecord` yet — but this is a display-detail
concern for whichever session actually implements the Work Queue change,
not a data-model question this document needs to resolve further; the
underlying invariant (§27: no individual record without eligibility) makes
it impossible for the implementation to get this wrong at the data layer,
only at the presentation layer.

---

## 42. Insights (Task 42)

**No cohort analytics added in E3 v1, confirmed, mirroring E2A §24's
identical reasoning for staff-workload metrics for the identical
underlying reason:** without scheduling/attendance (§17/§18, both
deliberately deferred), a metric like "cohort completion rate" or "average
sessions per cohort" would misrepresent reality — a cohort that meets
weekly and one that meets monthly would look identical in any count-based
metric, exactly the workload-metric problem E2A §24 already identified for
a different pairing of concepts. **Recommendation: E3 v1 analytics scope is
minimal/no change** — `buildInsightsSummary` (`app/data/insights.ts:199`)
gains no new cohort-aware computation.

---

## 43. Import / export (Task 43)

Evaluated against E2A §26's identical caution for staff-assignment
export/import:

- **Cohort export:** a natural, low-risk future addition, structurally
  similar to existing row-per-record CSV/XLSX exports (E2A §26's own
  reasoning applies unchanged) — cohorts and memberships are just more
  historical rows.
- **Membership export:** same reasoning.
- **Bulk membership import:** evaluated and **not recommended for E3 v1**,
  for the identical reason E2A §26 declined bulk staff-assignment import —
  bulk-adding members via import could silently create membership rows at
  scale without the one-at-a-time review an admin UI gives each change, and
  additionally (a risk E2A's version of this question didn't have) a
  cohort's membership spans multiple students at once, meaning a bad bulk
  import could misassign membership across students in a single operation —
  a materially larger blast radius than a bad bulk staff-assignment import.

**Recommendation: E3 v1 needs neither.** If export is added later, it
follows the existing row-per-record pattern; import, if ever pursued,
needs its own session with explicit consideration of the cross-student
blast-radius risk just described, not a default assumption that it's a
safe analogue of assignment import.

---

## 44. Cohort history (Task 44)

Directly answered by §12's append-only membership design — restated here
per the task's own numbering because it asks the question from the report
side rather than the membership side:

**"Which group/session context produced a learner's records" must remain
answerable after they leave a cohort — confirmed, by construction:** a
`CohortMembership` row with `leftAt` set is never deleted (§12); every
`IndividualLearningRecord` the learner accumulated while a member continues
to reference its `DeliverySession`, which continues to reference its
`Cohort` — none of these links are severed by ending membership. "Which
cohort was Javier in when this lesson happened" remains answerable
indefinitely, exactly mirroring E1A's own historical-traceability guarantee
for enrolment relationships and E2A's for staff assignment.

**Append-only/end-date semantics — confirmed as the mechanism, already
fixed in §5/§12, not a new decision.**

---

## 45. Privacy / cross-learner leakage (Task 45)

**This is the section the checkpoint brief specifically calls out for
elevated rigor, and it is treated as a first-class security-boundary
design, not an afterthought — because it names a genuinely new risk
category this project has not faced before.**

**Why this is structurally new, stated precisely rather than asserted:**
every prior security boundary in this project — the C1 fix
("enforce row-level access scoping at the repository layer," commit
`c73497c`), and every access-control question E1A/E2A evaluated — is built
on the assumption that **one row belongs to exactly one student**, and
that scoping a caller's visibility means filtering rows by that one
student id. `scopeCondition` (`worker/repositories/d1-edutrack-repository.ts:654-671`)
makes this assumption explicit and load-bearing: `STUDENT_ID_SCOPED_
COLLECTIONS` filters every scoped table with `student_id IN
${STUDENT_SCOPE_SUBQUERY}` — **a single-column, single-student-per-row
filter.** `Cohort`, `DeliverySession`, and (critically) any read that joins
a `DeliverySession` to its full membership list has **no single
`student_id` column to filter by** — a `DeliverySession` legitimately
belongs to *many* students at once. This is the first entity in this
project's schema for which "which students can see this row" is not a
single value.

**Concrete leakage scenarios, evaluated against the task's own list:**

1. **Student A seeing Student B's observations.** Prevented by §8/§21's
   design decision, not by an access-control filter alone: an
   `IndividualLearningRecord` is single-enrolment by construction (its
   composite FK, mirroring `LessonSession`'s existing
   `(enrolmentId, studentId)` pattern, §37) — there is no query shape that
   returns "all individual records for a `DeliverySession`" as a single,
   undifferentiated collection to any caller; every read of an individual
   record must be scoped to one enrolment/student, exactly like every
   other student-scoped table today. **The design must never introduce a
   "get all outcomes for this session" endpoint that returns multiple
   students' `IndividualLearningRecord`s in one unscoped response** — any
   legitimate multi-member view (Cohort Detail, §30) must apply the *same*
   `STUDENT_ID_SCOPED_COLLECTIONS`-style per-student filter to each member
   row it assembles, not fetch unfiltered and trust the UI to hide the
   rest.
2. **A parent report leaking group member names.** Prevented by §21's
   explicit rule: report generation reads only the subject enrolment's own
   individual record and the `DeliverySession`'s shared context fields
   (§9) — **never** the `DeliverySession`'s membership list. This must be
   enforced at the report-generation query itself (never joining to
   `CohortMembership` when building a `ReportVersion`), not merely by a UI
   convention that could be bypassed by a different future report
   template.
3. **Shared lesson APIs returning individual records without permission.**
   This is exactly why `scopeCondition`'s single-student-filter assumption
   must be extended, not worked around: any new API surface reading
   `IndividualLearningRecord`s in bulk (e.g. "give me every record for
   `DeliverySession` X," which a Cohort Detail screen's teacher-facing use
   case legitimately needs) must apply the existing per-student scope
   condition **to each individual record independently** — a
   `DeliverySession`-scoped bulk read is not exempt from per-student
   scoping merely because it's convenient; it must return the *set* of
   individual records the caller's own scope would separately permit for
   each member, which for a `full`-scope caller (centre admin) is
   everyone, and for a `teacher`-scoped caller (per the existing
   `STUDENT_SCOPE_SUBQUERY`, `d1-edutrack-repository.ts:621-633`) is only
   the subset of members that caller's existing student-visibility rules
   already cover — silently narrowing the roster for a scoped caller
   rather than either over-exposing the rest or crashing.
4. **Cohort operations accidentally exposing guardian/contact data.**
   Evaluated: `Cohort`/`CohortMembership`/`DeliverySession` reference
   enrolments, never guardians directly — there is no code path by which
   assembling a cohort's roster would need to join to
   `tuition360_guardians` at all (guardian data is reached only via
   `student_guardians`, an entirely separate relationship, per P6B §A).
   **No new guardian-exposure surface is introduced structurally** — this
   is confirmed by construction (no guardian FK anywhere in §37's new
   tables), not merely asserted.

**The concrete extension to `scopeCondition` this design requires, stated
as a requirement for whichever session implements this, not implemented
here:** `Cohort`/`CohortMembership`/`DeliverySession` cannot be added to
`STUDENT_ID_SCOPED_COLLECTIONS` as-is, because none of them has a single
`student_id` column (`Cohort` has none at all; `CohortMembership`/
`DeliverySession` relate to *many* students via their membership). The
scoping mechanism needs a **new scoping shape for multi-student
collections** — conceptually, "a caller may see a `Cohort`/
`DeliverySession` row if and only if at least one member is within their
existing student-scope, and any member-list or per-member data returned
alongside it is independently filtered by that same existing per-student
scope" — this is additive to `scopeCondition`'s existing switch statement
(a new branch, not a rewrite of the existing single-student branches), but
it is a **genuinely new scoping primitive**, not a reuse of the existing
one, and must be designed and tested with the same rigor the original C1
fix received (`c73497c`'s own commit message: "Add a Tuition360AccessScope
... resolved once per request... threaded into D1EduTrackRepository as a
required constructor argument so no construction site can silently default
to unrestricted access" — the same non-optional, structurally-enforced
posture is required for whatever extends this to multi-student rows).

**Explicit boundary this document draws, per its own design-only mandate:**
this section identifies the risk and the required shape of the fix with the
same rigor the original C1 IDOR work received; it does not implement the
extended `scopeCondition` branch, does not touch
`worker/repositories/d1-edutrack-repository.ts`, and does not weaken,
modify, or reinterpret any of C1's existing single-student scoping code in
any way — exactly the same non-negotiable boundary E1A/E2A both already
committed to for the same file.

**Cross-reference (added by C2A, documentation-only — no other content in
this section was altered):** the scoping primitive this section specifies as
a requirement has since been designed in
`docs/security/C2_MULTI_LEARNER_ACCESS_SCOPING.md`. That document is a
prerequisite gate, restated from this section, not a relaxation of it: no
group-delivery read path may ship until it is implemented and its
independent authorization tests pass (see that document's own rollout-order
section).

---

## 46. Transaction size / performance (Task 46)

Evaluated against E1A §18's and E2A §36's identical performance-impact
discipline (describe the shape, don't optimize in a design session):

- **Loading cohort members:** one query per cohort (join
  `CohortMembership` → `Enrolment`), the same shape as any existing
  one-to-many load in this codebase; likely index on
  `CohortMembership.cohortId` (mirroring every existing enrolment-scoped
  index pattern, E1A §18/E2A §36's identical citation style).
- **Creating learner records:** §33 already establishes these as N
  independent mutations, not one giant transaction — this is itself the
  performance-safe shape, not merely a correctness one; N independent
  small writes scale the same way N independent `completeLesson` calls
  already do today.
- **Completing outcomes:** same reasoning.
- **Student360 reads:** one member's own cohort membership + most recent
  `DeliverySession` context — no fan-out across other members, because
  Student360 (§29) never reads another member's data.
- **Work Queue:** one cohort-level item per cohort (§41), not N — this is
  actually a performance *improvement* over the naive N-duplicated-items
  approach the task warns against, not merely neutral.

**Avoiding N+1, the one concrete risk worth naming:** a Cohort Detail
screen (§30) rendering a member list alongside each member's latest
individual-record summary is the classic N+1 shape (identical to E1A §18's
own flagged risk for student lists) — batch-load individual records for the
page's enrolment ids in one query, not per-row. **Do not assume giant
cohorts, but do not hardcode tiny limits** — confirmed, consistent with
§14's decision not to impose an artificial size cap.

No optimization work is implemented in this design-only session.

---

## 47. E3 v1 minimum scope (Task 47)

Chosen from this document's own evidence, not by uniformly accepting the
task's sketch verbatim (matching E1A's and E2A's identical discipline of
re-evaluating P6B's/the task's own sketch rather than copying it):

**In scope:**
- `Cohort` entity (§24), `CohortMembership` referencing enrolment (§5),
  zero-or-one active membership per enrolment (§13).
- `DeliverySession` (§6/§17/§32) and `IndividualLearningRecord` (§6/§8/§9)
  as the going-forward shared-delivery mechanism.
- 1-to-1 delivery as the one-participant degenerate case of the same new
  mechanism (§7), for *new* enrolments only (§36's precise boundary) —
  existing `LessonSession`-shaped delivery is completely untouched.
- `CohortAssignment` (§15), composing with but not depending on E2's
  `StaffAssignment`.
- Individual progress/review/report unchanged (§19/§20/§21) — the
  non-negotiable core this whole document protects.
- Student360 cohort context (§29), minimal Cohort Detail screen (§30).
- The extended, multi-student-aware scoping requirement (§45) — named and
  designed here as a requirement, though not implemented in this
  design-only session; any actual E3 implementation must not ship group
  delivery without it.
- No scheduling (§17), no attendance module (§18), no rooms, no messaging,
  no billing, no capacity management (§14) — all confirmed non-goals.

**What this document declines to add beyond the task's own sketch, with
reasoning already given in the relevant section:** bulk membership import
(§43), cohort analytics (§42), cohort-aware search (§40, deferred to
implementation-time, not v1), a richer cohort status machine (§23),
shared-default take-home notes (§22's Option C).

---

## 48. E4 boundary (Task 48)

**Confirmed, as a hard boundary, not merely restated:** nested programme
components, tracks/pathways, rolling entry models, and complex prerequisite
graphs are not addressed anywhere in this document. Checked directly
against every section above for accidental encroachment: §4/§25/§26
(curriculum/cohort relationship) deliberately keep the cohort↔curriculum
link at the *definition* level only (§4), specifically to avoid needing any
programme-structure concept beyond what already exists — if E3 had instead
needed cohorts to model tracks or pathways, that would have been an E4
encroachment; it does not, because §4's Model B was chosen partly for this
reason. **E3 requires none of E4's scope directly**, and this document does
not solve any of it.

---

## 49. Test strategy (Task 49)

Real-path throughout: HTTP → identity → validation → service → repository
→ migrated SQLite → reload/read-back, matching this repository's existing
style (E1A §35/E2A §35's identical citation of `tests/t7-next-curriculum.
test.mjs`, `tests/t2-integrity-sqlite.test.mjs`).

**COHORT**
1. Create a cohort.
2. Add an enrolment as a member.
3. A member's curriculum-version compatibility is checked at
   `DeliverySession`/`IndividualLearningRecord` creation time, not as a
   cohort-membership gate (§10) — explicitly test that membership succeeds
   even for an incompatible version, and that only record creation is
   where incompatibility surfaces.
4. Remove/end a membership without destroying its history (§12) — the
   ended row remains readable afterward.
5. A learner can exist with zero cohort memberships (the default,
   unaffected, 1-to-1 case).

**GROUP DELIVERY**
6. Create a shared `DeliverySession`.
7. Generate/record individual outcomes for multiple members.
8. One member's outcome recording does not affect another member's record
   (cross-member isolation within the same session — the direct group-
   delivery analogue of E1A §16's "zero cross-contamination" finding).
9. Learner progress derives correctly from only that learner's own
   individual records (§20).
10. Review readiness remains individual — Student A ready, Student B not,
    same cohort, same `DeliverySession` history (§19's explicit example).
11. A report remains individual — generating Student A's report never
    references Student B's data, even though both were in the same
    `DeliverySession` (§21).

**PARTIAL**
12. A member missing an individual record for one `DeliverySession`
    remains behind (no readiness/progress corruption) without corrupting
    the cohort or any other member's state (§11/§18).
13. A late joiner works under §12's defined rule — joining mid-cohort
    produces no retroactive individual records for sessions before they
    joined.
14. Retrying a `DeliverySession`/individual-record creation is idempotent —
    no duplicate rows (§34).

**SECURITY**
15. A caller scoped to a different set of students cannot read another
    student's `IndividualLearningRecord` via any `DeliverySession`-scoped
    read (§45's core requirement — this is the test that would have caught
    a naive "return everyone in this session" endpoint).
16. A parent share for one student's report contains no other cohort
    member's data, name, or record — even when the shared report describes
    a group session (§21/§45).
17. An unauthorized cohort mutation (create/end membership, create/
    complete a `DeliverySession`) is rejected by the existing permission
    gates (§38), unaffected by whether the caller has any
    `CohortAssignment`/`StaffAssignment` to the relevant cohort/enrolment
    (§38's explicit non-goal: assignment never grants access).

**E1/E2 COMPOSITION**
18. A progression enrolment that is not yet start-eligible cannot receive
    an `IndividualLearningRecord`, even if it is already a cohort member
    (§27) — direct test of E1A's guard remaining authoritative.
19. `CohortAssignment`/`StaffAssignment` presence does not grant
    permission to act on a cohort/enrolment beyond what RBAC already
    grants (§38's restatement of E2A §20, extended to cohorts).
20. The actual delivery educator (`ActivityRecord.actorStaffId`) for a
    `DeliverySession` remains separately attributable from both the
    `CohortAssignment` and any member's own `StaffAssignment` (§16).

**HISTORY**
21. Old cohort membership remains traceable after a member leaves — which
    cohort a now-historical `IndividualLearningRecord` was produced under
    remains answerable (§44).
22. A completed `DeliverySession` remains immutable/historical after
    completion, mirroring today's completed-`LessonSession` immutability
    (§1's evidence, §32's draft→completed transition).

**UI (conceptual — asserted against projection output, not implemented
components)**
23. Student360's projection shows this learner's own group context and
    outcome only — never another member's data (§29, direct regression
    check against §45's boundary).
24. Cohort Detail's member list applies the same per-student visibility
    scoping as every other multi-student view — no unscoped member/outcome
    data leaks through it (§30/§45).

---

## 50. Implementation phasing (Task 50)

Safety-ordered by actual dependency, not by the task's own suggested split
taken uncritically (matching E1A §25's/E2A §40's identical discipline):

- **E3.1 — Schema/domain foundation.** `Cohort`, `CohortMembership`,
  `CohortAssignment`, `DeliverySession`, `IndividualLearningRecord` and
  their constraints/indexes (§37); the domain types. **Blocked until the
  migration-0011 gate clears (§37) — cannot start before then, regardless
  of design readiness**, identical to E1A §25/E2A §40's own blocking
  condition.
- **E3.2 — Membership lifecycle.** Create/end cohort membership commands,
  the append-only history rules (§12), audit events (§39's membership
  pair). No delivery mechanism yet.
- **E3.3 — Shared delivery + individual outcomes.** `createDeliverySession`
  / `recordIndividualOutcome` / `completeDeliverySession` (§33's atomicity
  design), idempotence (§34), the compatibility check (§10). **This phase
  must ship the §45 multi-student scoping extension before any read path
  in this phase is exposed** — group delivery must not go live with the
  single-student `scopeCondition` assumption still in place for these new
  tables; this ordering constraint is stated here explicitly because it is
  the one place in this phasing where getting the order wrong has a real
  security consequence, not just a UX one.
- **E3.4 — Cohort Detail + Student360.** The read-model/display changes
  (§29/§30), built only once E3.3's scoping is in place, per the ordering
  constraint just stated.
- **E3.5 — Work Queue/Search compatibility.** The cohort-level work-queue
  item (§41), cohort-aware search (§40), both explicitly deferred past the
  foundational phases.
- **E3.6 — Security/performance/acceptance.** §49's full test suite
  against real HTTP+SQLite, including the §45 cross-student leakage tests
  specifically, and §46's fan-out check at representative cohort size.

---

## 51. Decision register (Task 51)

| # | Context | Decision | Rationale | Trade-off |
|---|---|---|---|---|
| 1 | Terminology (§3) | Domain: `Cohort`; user-facing: `Group` | Matches existing informal codebase usage; "Group" is safer/plainer across provider types than "Cohort" for parent-facing surfaces | Configurability deferred |
| 2 | Membership scope (§5) | Membership references `Enrolment`, not `Student` | Mirrors E2A §7's identical reasoning; composes with multi-enrolment learners (E1A) without ambiguity | A learner-level "which cohorts is this person in overall" view needs a join through enrolments, not a direct lookup |
| 3 | Cohort↔curriculum relation (§4) | Cohort pins a programme/definition, never a version; members keep their own E1A pins | Zero weakening of E1A's enrolment-pinning invariant; a version bump never strands or forces-migrates a cohort | Members can be on divergent versions within one cohort — accepted, not solved further |
| 4 | Shared session model (§6) | Option B — shared `DeliverySession` + per-learner `IndividualLearningRecord` | Only option giving the real event a single point of shared truth without conflating it with individual outcomes; avoids permanent parallel-model fork | Real, additive schema change (§37), migration-gated |
| 5 | Individual outcome model (§8/§9) | Split shared session notes from individual observation/take-home | Directly resolves the latent conflation §1 found in today's single `teacherObservations` field | None — purely clarifying |
| 6 | 1-to-1 compatibility (§7) | 1-to-1 becomes the one-participant degenerate case of the same model, for new deliveries only | Avoids a permanently duplicated "record what happened" implementation | Existing in-flight `LessonSession`-shaped deliveries are not migrated mid-stream (deliberate, §36) |
| 7 | Late joiners / divergence (§11) | Flexible membership, not lockstep | Matches P6B's own provider stress test finding that divergence is the norm, not the exception; costs nothing beyond what §8 already requires | No enforced "everyone at the same lesson" guarantee — accepted |
| 8 | Cohort educator vs. session educator (§15/§16) | Sibling `CohortAssignment` table; session actor stays the existing `ActivityRecord` mechanism | Mirrors E2A §10's already-settled principle exactly; no new duplicated attribution mechanism | Three coexisting facts (enrolment/cohort/session-actor) require careful UI labeling to avoid confusion (§28) |
| 9 | Schedule boundary (§17) | A single `occurredAt`-shaped timestamp only, no scheduling module | Matches today's existing `LessonSession.conductedAt` shape exactly; avoids building a calendar system | No recurrence/room/duration representable — deliberate |
| 10 | Attendance boundary (§18) | No attendance module; absence of a record is the minimal representation | Solves the real correctness need (§8, disambiguating absent vs. not-yet-recorded) without building attendance semantics | Cannot distinguish "known absent" from "never recorded" historically |
| 11 | Completion/atomicity (§31-§34) | Small per-command mutations, not one giant transaction; explicit draft/completed session status | Survives interruption gracefully (§32's real scenario); matches this codebase's existing per-mutation granularity | A `DeliverySession` can sit in `draft` indefinitely if never explicitly completed — acceptable, mirrors other explicit-transition patterns in this codebase |
| 12 | History (§12/§44) | Append-only membership, never mutated in place | Matches every other provenance pattern in this codebase (E1A, E2A) | Slightly more implementation surface than a mutable pointer |
| 13 | Privacy (§45) | A new, explicitly-named multi-student scoping requirement extending `scopeCondition`, treated with C1-level rigor | This is a structurally new risk category (multi-student rows) the existing single-student scoping mechanism cannot cover as-is | Real implementation work required before E3.3/E3.4 can safely ship (§50's explicit ordering constraint) |
| 14 | E1 interaction (§27) | Cohort membership never implies start eligibility; `canStartDelivery` remains untouched and authoritative | Direct extension of E1A's own hard invariant, already proven correct for `StaffAssignment` by E2A §39 | None |
| 15 | E2 interaction (§15/§28) | `CohortAssignment` is a sibling table, not a dependency on `StaffAssignment`; E3 does not require E2 to ship first | Matches E2A §18's own prediction exactly; keeps the two E-series efforts independently shippable | Three coexisting educator-facing facts need distinct UI labels to avoid user confusion |
| 16 | E4 boundary (§48) | No programme-structure work of any kind | Cohort↔curriculum link deliberately kept at definition-level (§4) specifically to avoid needing it | None |
| 17 | E3 v1 scope (§47) | Cohort + membership + `CohortAssignment` + `DeliverySession` + `IndividualLearningRecord`, no scheduling/attendance/rooms/messaging/billing/capacity | Smallest model that actually solves Task 2's stated problem, evidenced section by section rather than adopting the task's sketch uniformly | Real, larger-than-E1A/E2A schema surface (5 new concepts) — acknowledged as the largest of the three E-series sessions, consistent with the checkpoint brief's own framing |

---

## 52. Documentation (Task 52)

This document — `docs/product/E3_COHORTS_GROUP_DELIVERY.md` — is the
deliverable for Task 52, referencing rather than duplicating
`LEARNING_OPERATIONS_DOMAIN_MODEL.md` (P6B), `E1_FLEXIBLE_ENROLMENT_
RELATIONSHIPS.md` (E1A), and `E2_EDUCATOR_STAFF_ASSIGNMENT.md` (E2A)
throughout, per the task's own instruction. Every one of the task's 24
requested subsections is covered by the sections above: problem (§2),
current delivery model (§1), terminology (§3), cohort model (§4),
membership (§5), shared delivery (§6), learner outcomes (§8/§9), 1-to-1
compatibility (§7), educator composition (§15/§16/§28), review/progress/
report implications (§19/§20/§21), user journeys (§29-§31), partial/failure
behavior (§32/§33), data-model decision (§35), conceptual migration (§37),
security/privacy (§45), commands (§33/§34), audit (§39), performance
(§46), test strategy (§49), E1/E2 interaction (§27/§28), E4 boundary (§48),
implementation phases (§50), non-goals (throughout — §14/§17/§18/§20/§23/
§40/§42/§43 each name an explicit non-goal with reasoning), decision
register (§51).

---

## 53. Release impact (Task 53)

**Does E3A reveal any problem that invalidates the frozen Local RC?**

**No.**

Applying the same conservative bias P6B §N and E1A/E2A's own release-impact
sections already established for this project: the current RC implements a
narrower, fully self-consistent model — every `LessonSession` is honestly
single-student, every current UI label that implies "one lesson, one
learner" (§1 Q14) is telling the truth about what it shows, and no current
code path claims group-delivery support it doesn't have. §1's evidence
found the same shape P6B §E already characterized precisely: this is a
**scope boundary** (the product has not yet built shared/group delivery),
**not a defect** (the product doesn't falsely claim to have it anywhere —
`DashboardView.tsx:94`'s "Current cohort" label, the one surface-level hit
for cohort-shaped language, is confirmed in §1 Q15 to refer to an unrelated
dashboard metric, not a false claim of cohort functionality).

**The one latent finding from this document worth restating precisely
here, because it is the closest thing to a correctness-adjacent
observation:** §9 found that today's single `teacherObservations` field
already conflates what a future shared/individual note split would need to
separate. This is **not a defect** — no current behavior is wrong, because
today there is exactly one learner per session and the conflation has zero
observable effect. It is recorded here, as the standing rule requires,
exactly the way E1A §H #5/§N and E2A §42 each recorded their own borderline
findings — for completeness, not because it requires a stop.

**FROZEN LOCAL RC REMAINS VALID.**

---

## Confirmation checklist (Task W)

- [x] No production code changed (`app/`, `worker/`, `db/index.ts`
      untouched).
- [x] No schema changed (`db/schema.ts` untouched).
- [x] No migrations created or modified (`migrations/` untouched).
- [x] No Cloudflare or live D1 access performed.
- [x] No Wrangler authentication performed.
- [x] No deployment performed.
- [x] `migrations/0011_student_guardian_field_limits.sql` untouched.
- [x] `@zeren/reusable-auth` untouched.
- [x] No `packages/zeren-*` Foundation package changes.
- [x] No E1 implementation.
- [x] No E2 implementation.
- [x] No cohort/group implementation — this document is design/planning
      text only.
- [x] `worker/repositories/d1-edutrack-repository.ts`'s existing C1
      row-level scoping code not touched, weakened, or reinterpreted — §45
      names a required extension to it but does not implement, modify, or
      touch that file in any way.
- [x] No parent/student accounts created.
- [x] No scheduling/timetabling, attendance, rooms, branches, billing/
      payments, or messaging implemented.
- [x] No commit created by this session — this file is left as an
      untracked, uncommitted change in the working tree for the user to
      review and commit.

---

## Related documents

- `docs/product/LEARNING_OPERATIONS_DOMAIN_MODEL.md` — the domain-model
  survey this document narrows (§E, §F, §I's `DeliverySession`/
  `IndividualLearningRecord` sketch, confirmed rather than adopted
  uncritically — this document re-derived the same conclusion from §1's
  fresh evidence before treating P6B's naming as settled).
- `docs/product/E1_FLEXIBLE_ENROLMENT_RELATIONSHIPS.md` — composed with in
  §27; its append-only relationship/history pattern is reused directly for
  cohort membership (§5/§12).
- `docs/product/E2_EDUCATOR_STAFF_ASSIGNMENT.md` — composed with in §15/
  §16/§28; its `StaffAssignment` shape, its actor/assignment independence
  principle, and its authorization-boundary decision are all extended,
  never reopened, by this document.
- `docs/product/DECISIONS.md` — the "current teacher row-scope assumption"
  this document, like E2A, relies on and does not reopen (§38).
- `docs/product/RISKS.md` — the RELEASE BLOCKER register (migration 0011,
  unverified hosted Cloudflare/D1) gating E3's schema work (§37).
- `docs/ARCHITECTURE.md` — cited for the T2.6-style legacy-column
  retention pattern this document's own migration section (§37) follows.
- `docs/security/C2_MULTI_LEARNER_ACCESS_SCOPING.md` — the multi-learner
  scoping primitive this document's §45 specified as a requirement and
  §47 named as a hard gate; designed there, not here.
