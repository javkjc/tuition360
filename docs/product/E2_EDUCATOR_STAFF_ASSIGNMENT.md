# E2A — Educator / Staff Assignment: Product + Technical Design

Status: **design only. No production code, schema, or migration was changed
to produce this document.** Every non-trivial claim below cites the actual
file/line it was verified against in this repository on branch
`claude/e2a-educator-staff-assignment-7v8v37`, off `main`. Citations were
independently re-verified against the current tree (not just inherited from
prior documents) — `docs/product/LEARNING_OPERATIONS_DOMAIN_MODEL.md` ("P6B")
and `docs/product/E1_FLEXIBLE_ENROLMENT_RELATIONSHIPS.md` ("E1A") already did
deep analysis of this exact surface; this session confirmed their citations
still hold (only line numbers in `edu-track-service.ts` drifted slightly) and
filled the gaps they left for E2 specifically.

This document builds on and narrows P6B §D/§M and E1A §28 — it does not
restate their full analysis, only the parts load-bearing for E2 itself.

---

## 1. Problem (Task 2)

Not "assign teachers to students" — that framing collapses six genuinely
different concepts into one. The actual problem has to keep these separate,
by construction, not just by convention:

| Concept | Question it answers | Where it lives today |
|---|---|---|
| **Identity** | Who is the authenticated system user? | `@zeren/reusable-auth` + `tuition360_staff_identities` (1:1 link to `tuition360_staff_users`) |
| **Authorization** | What is this user allowed to *do*, centre-wide? | `worker/integration/access-control/application-manifest.ts` — two roles, `CENTRE_ADMIN`/`TEACHER`, flat permission grants |
| **Educator capability** | What can this person teach/assess/review, in principle? | Not modelled at all today |
| **Assignment** | Which learner/enrolment are they responsible for, right now? | Collapsed into single FKs (`Student.teacherId`, `Enrolment.teacherId`) — not a distinct concept |
| **Delivery** | Who actually performed *this* session? | `ActivityRecord.actorStaffId` (the authenticated caller), independent of `teacherId` |
| **Assessment/review** | Who performed *this* screening/review? | `AssessmentSession.teacherId` / `Review.reviewerId` — single FKs, default from assignment but independently settable |

The evidence in §2 shows today's model already keeps *identity* and
*authorization* separate (that boundary is `@zeren/reusable-auth`'s and is
not reopened here), and already keeps *actor-of-record* (audit) separate
from *assignment* at the data layer (`actorStaffId` vs. `teacherId` are
different fields written by different code paths) — but the product/UI
layer collapses assignment, delivery-default, and review-default into one
reused FK, and has no concept of capability or multi-educator
responsibility at all. E2's job is to give assignment its own explicit,
historical, many-to-many shape without disturbing the identity/
authorization boundary or the actor-of-record mechanism that already work
correctly.

---

## 2. Current state (Task 1)

Recovered directly from code on the current branch, not from prior
documents (all citations independently re-verified).

**1. What represents a staff user today?**
`tuition360_staff_users` (`db/schema.ts:32-40`): `id`, `schoolId` NOT NULL
FK, `status` (`active|invited`), plus domain-layer `role: "administrator" |
"teacher"` and `name`/`initials` (`app/lib/domain/types.ts:20-30`). The
schema table itself has no `role` CHECK — role is enforced/typed at the
domain layer, not the DB layer.

**2. Is there a separate staff/person domain entity?**
No. `StaffUser` is the only entity. There is a `tuition360_staff_identities`
table (`db/schema.ts:41-48`) but it is a 1:1 link row (`identityUserId` PK,
unique `staffId`) between a `StaffUser` and its `@zeren/reusable-auth`
identity — not a separate person/profile concept with its own lifecycle.

**3. Are users currently only authentication/authorization identities?**
No — `StaffUser` already carries a business-relevant `role` used for UI
filtering (`AdminView.tsx:19-20`, filtering by `role === "teacher"`) and is
the target of every teacher/reviewer/author FK. It is a genuine (if thin)
domain entity, not a pure auth-passthrough row.

**4. Where is actor identity persisted on business events?**
`ActivityRecord.actorStaffId` (`app/lib/domain/types.ts:458-469`), populated
by `EduTrackService`'s constructor-injected `actorStaffId` parameter
(`edu-track-service.ts:204`), which every `worker/*-api.ts` route sets from
`authorization.staffId` — the authenticated caller resolved by
`@zeren/reusable-auth` for *this specific request*
(e.g. `worker/lesson-api.ts:150,231,298`, `worker/t1-api.ts:215,256`). This
is **structurally independent of `teacherId`** — see Q7 below.

**5. Does a lesson record who delivered it?**
Not on the `LessonSession` row itself — `LessonSession`
(`db/schema.ts:182-197`, `app/lib/domain/types.ts:284-301`) has no
staff/actor column at all, only `teacherObservations` (free text),
`activitiesConducted`, `resultSummary`. Delivery attribution exists only via
the `ActivityRecord` emitted by `completeLesson`/`saveLessonProgress`,
carrying `this.actorStaffId` — the caller, not `enrolment.teacherId`.

**6. Does a screening record who performed it?**
Yes, directly: `AssessmentSession.teacherId` NOT NULL FK
(`db/schema.ts:135-154`).

**7. Does a review record who completed it?**
Yes: `Review.reviewerId` NOT NULL FK (`db/schema.ts:225,236`), defaulting to
`enrolment.teacherId` when not explicitly supplied
(`edu-track-service.ts:1993` per P6B, current-tree line ~1993-2005), but
independently settable and validated only for "is some staff user"
(`assertReviewOwnership`, `edu-track-service.ts:2005`) — the seam P6B/E1A
already flagged as viable-but-unused.

**8. Does a report record authorship/reviewer identity?**
Yes, but via the shared generic `teacherId` column
(`db/schema.ts:18`, part of `domainColumns()`), surfaced in the domain type
as `authorTeacherId` (set at `edu-track-service.ts:1008,1857`) — there is no
dedicated `author_teacher_id` schema column; it reuses the same generic slot
every other table's provenance uses.

**9. Is any educator currently assigned to a Student?**
Yes — `Student.teacherId` NOT NULL FK (`db/schema.ts:53,58`), UI-labeled
"Assigned teacher" (`T1Management.tsx:82`, `Student360View.tsx:134`).
Exactly one.

**10. Is any educator currently assigned to an Enrolment?**
Yes — `Enrolment.teacherId` NOT NULL FK (`db/schema.ts:160,177`), defaulting
from `student.assignedTeacherId` at creation
(`edu-track-service.ts:660`) but independently overridable per enrolment.
Exactly one per enrolment.

**11. Does any current query/UI assume one teacher per student?**
Yes, structurally (by the FK being singular and the UI rendering it as a
single value), in at least: `EnrolmentDetailView.tsx:74` ("Assigned teacher
· {single name}"), `Student360View.tsx:134` ("Assigned teacher" / "Lead
teacher"), `T1Management.tsx:21,33,35,47,82` (single-select, required
dropdown), `ParentReportView.tsx:37-38` (single `authorTeacherId` lookup).
No code was found that additionally, defensively, *rejects* a hypothetical
second teacher — the singularity is a structural consequence of the FK and
the single-select UI, not a separately enforced business rule anywhere
else.

**12. Do current permissions imply educational ownership anywhere?**
No. RBAC (`application-manifest.ts:33-77`) is flat and centre-wide: a
`TEACHER` holding `lessons.manage`/`enrolments.manage` can act on any
student's lessons/enrolments, not only ones where `teacherId` matches them.
This is the pre-existing, already-documented "current teacher row-scope
assumption" (`docs/product/DECISIONS.md`, `docs/product/RISKS.md`) — **an
open product decision, explicitly not reopened by this session** (see §11
below). It is distinct from the row-level *security* fix already closed by
commit `c73497c` ("Fix C1: enforce row-level access scoping at the
repository layer"), which prevents cross-student IDOR leaks; C1's fix is a
data-isolation boundary (a caller can only ever see rows belonging to
records they are otherwise authorized to read), not an assignment-based
authorization boundary. **This document does not touch, weaken, or
reinterpret C1's scoping code in any way.**

---

## 3. Terminology (Task 3)

Evaluated against Tuition360's actual and plausible provider range
(1-to-1 tuition today; specialist/intervention, language, music,
coding/enrichment, coaching per P6B §F):

| Term | Fit |
|---|---|
| Teacher | Accurate for today's actual shape, but narrows prematurely — a "screening specialist" or "reviewing assessor" role reads oddly as "teacher." |
| Tutor / Instructor | Same narrowing problem, plus regionally connotation-loaded. |
| Practitioner / Facilitator | Generic enough, but unfamiliar/clinical for a UI default. |
| **Staff** | Correct as the *domain* term for the person entity — already the codebase's own term (`StaffUser`, `staffId` everywhere). |
| **Educator** | Correct as the *functional-role* term for someone in an assignment — broad enough to cover deliver/assess/review without implying "classroom teacher." |

**Recommendation:**
- **Domain term:** `Staff` (unchanged — already the codebase's term, no
  reason to rename `StaffUser`).
- **User-facing default term:** `Educator` for the assignment relationship
  ("Educators" on an enrolment card), `Teacher` retained where the current
  UI already says it and no assignment concept is yet involved (e.g. the
  existing `role: "teacher"` badge is unaffected by this document).
- **Configurability:** worth flagging as a legitimate future need (a music
  school might prefer "Instructor," a coaching provider "Coach") but **not
  built now** — this session does not implement terminology configuration,
  per the hard constraint. Recommendation: if built, it should be a display
  label lookup keyed by a fixed internal vocabulary, never a per-tenant
  schema change.

---

## 4. System role vs. educational role (Task 4)

**Hard principle, stated explicitly because E2's whole safety depends on
it holding:**

> RBAC (`CENTRE_ADMIN`/`TEACHER`) determines what operations a user may
> perform. Staff Assignment determines which educational contexts they are
> associated with. **Neither implies the other.** A system-role change never
> mutates an assignment; an assignment never grants a permission.

Concretely, per the task's own example: User A (system role `Admin`) can be
the Lead Educator for Student X and a Reviewer for Student Y; User B (system
role `Teacher`) can be Instructor for Student X. E2 must make this
representable and must not make it a demonstration of anything beyond
"these are two independent facts about the same people." §21 states the
authorization-boundary decision this principle drives.

---

## 5. Capability vs. assignment (Task 5)

**Capability** ("Teacher A can teach Primary Maths and Secondary Maths") is
not modelled anywhere today, and no current behavior needs it — no UI flow
filters "who can be assigned" by subject competency; every current
`teacherId` picker (`T1Management.tsx:82`) lists every staff user
unconditionally.

**Assignment** ("Teacher A is assigned to Javier / Primary Maths") is the
actual, real, needed concept — it is what §1's table calls Assignment.

**Conclusion: E2 v1 is assignment only.** Capability/qualification metadata
is a legitimate future refinement (it would let the admin UI narrow the
assignment picker to competent staff) but changes no v1 behavior — nothing
in this design depends on it, and adding it now would be exactly the kind
of speculative modelling the task instructs against. Deferred, not
rejected.

---

## 6. Assignment scope options (Task 6)

| Scope | Example | Classification |
|---|---|---|
| A. Learner | "Teacher A is responsible for Student X." | **Real, but a distinct concept from programme-level assignment — see Case Owner, §12.** |
| B. Enrolment | "Teacher A is assigned to Student X's Maths enrolment." | **E2 v1 primary scope — see §7.** |
| C. Curriculum/programme | "Teacher A is one of the educators who can teach Maths Level 1." | This is capability/resource allocation (§5), not learner-facing assignment — not needed for E2 v1. |
| D. Session | "Teacher B delivered Lesson 4 today." | **Already represented as event actor** (`ActivityRecord.actorStaffId`, §2 Q4) — not a new assignment scope; see §10. |
| E. Screening/assessment | "Specialist C performed this screening." | **Already represented** — `AssessmentSession.teacherId` (§2 Q6); no new scope needed. |
| F. Review | "Senior Educator D performed the final review." | **Already represented** — `Review.reviewerId` (§2 Q7); no new scope needed. |
| G. Cohort | "Teacher E teaches Group A." | **Not needed** — no cohort concept exists (P6B §F/§I); E3 concern, §18. |

Only B is genuinely missing and genuinely needed as a new persisted
concept; D/E/F are already solved by existing fields, and A is real but
answers a different question than "who teaches this programme" (§12).

---

## 7. Recommended primary scope (Task 7)

**ENROLMENT-LEVEL ASSIGNMENT**, evaluated against learner-level:

- A learner may have multiple concurrent enrolments (E1A, §16/§17) — each is
  its own learning context with potentially its own educator(s).
  Learner-level assignment cannot express "Mei teaches Maths, Daniel teaches
  Science" without becoming a list itself, at which point it has just
  reinvented enrolment-level assignment with an extra indirection.
- Enrolment is already the unit every other business record scopes to
  (lessons, reviews, reports, take-home notes — E1A §16 confirms this is
  "already fully independent per enrolment"). Assignment scoped the same
  way is the least surprising extension.
- Enrolment-level assignment composes cleanly with E1: a progression
  successor can be assigned before it starts delivering (§17 below)
  without needing to know anything about the predecessor's assignment.
- Historical assignment belongs with learning history, and history in this
  codebase is already organized per-enrolment (curriculum version pinned
  per enrolment, reviews/reports per enrolment).

**Decision: enrolment is the primary E2 v1 scope.** Learner-level
responsibility (Case Owner) is a real, different concept, evaluated
separately in §12 rather than forced into this scope.

---

## 8. Cardinality (Task 8)

**Staff ↔ Enrolment: many-to-many.** One educator may serve many enrolments
(already true today via reuse of one `teacherId` across many rows); one
enrolment may have more than one educator (not possible today — this is the
actual gap).

**Exactly one lead + optional additional educators, vs. arbitrary
role-bearing assignments, vs. simpler one-or-more without a lead concept:**
evaluated in §9 together with role taxonomy, because the cardinality
question and the role-taxonomy question are the same decision in practice.
**Recommendation: one-or-more assignments, with role as an optional
attribute of the row rather than a structural distinction between "the
lead slot" and "everyone else."** A rigid "exactly one lead" rule would
force a choice centres using support/co-delivery models (§17) may not
want to make, and nothing in the current product needs a *structural*
single-lead guarantee (unlike, say, `final_review` needing a unique index
— there is no analogous completion-authority reason for assignment to have
exactly one lead).

---

## 9. Educational assignment roles (Task 9)

Evaluated against "does this role cause different product behavior," per
the task's own discipline (echoing E1A §4's identical test for relationship
kinds):

| Candidate role | Distinct behavior today or in this design? |
|---|---|
| LEAD | No behavioral difference from a plain assignment in v1 — nothing reads "lead" to make a decision (no permission gate, no default-derivation depends on it). |
| INSTRUCTOR | Same — descriptive only in v1. |
| ASSISTANT | Same. |
| REVIEWER | **Already exists as a distinct mechanism** — `Review.reviewerId` (§2 Q7) is its own field, not a StaffAssignment role. Modelling it again as an assignment role would create two ways to answer "who reviews this," which is exactly the kind of duplicated authority the task warns against. |
| ASSESSOR | Same reasoning as Reviewer — `AssessmentSession.teacherId` already answers this. |
| CASE_OWNER | Different scope entirely (learner, not enrolment) — see §12, not a role within enrolment assignment. |

**Recommendation: E2 v1 ships a single, undifferentiated `StaffAssignment`
concept per (staff, enrolment) pair, with an optional free-text/label field
for descriptive purposes (e.g. "Lead," "Support") that drives no behavior.**
A persisted enum is not justified yet — no v1 behavior forks on role value.
If a future need forks behavior by role (e.g. only a "Lead" can be removed
by a non-admin), promote the label to a real enum then, with a real
migration, not speculatively now. This mirrors E1A §9's own reasoning for
starting with an undifferentiated `EnrolmentRelationship` shape before
proving out kinds that matter.

---

## 10. Actual delivery attribution (Task 10)

**This is the sharpest distinction in the whole document, and the evidence
already resolves it without any new schema:**

- `ActivityRecord.actorStaffId` (§2 Q4) already records, per event, *who
  performed this specific action* — set from `authorization.staffId`, the
  authenticated caller for that HTTP request, completely independent of
  `enrolment.teacherId`. `completeLesson`'s emitted activity, for example,
  carries the caller's own staff id, not the enrolment's assigned teacher's
  id, unless they happen to be the same person.
- **These two facts must never be inferred from each other.** The person
  who clicked "Complete Lesson" is evidence of who performed *that specific
  action* — not evidence of who is the learner's assigned educator for that
  enrolment, and not evidence that the assigned educator delivered that
  lesson personally. A substitute, a covering colleague, or an admin
  correcting a record on someone's behalf can all be the actor without ever
  becoming the assignment. Conflating them — even to "fill in" a missing
  historical assignment, or to display "delivered by the assigned
  educator" as if it were guaranteed — would corrupt the same
  historical-truth guarantee this project protects everywhere else
  (immutable report versions, pinned curriculum versions, snapshotted
  planned activities).
- **Is the existing audit actor sufficient as actual-delivery attribution?**
  Yes, for what it already claims: "this specific person triggered this
  specific completion." It is not, and must not be treated as, "this is the
  learner's teacher for this programme" — that is Assignment's job, a
  separate fact.
- **Should E2 add anything to `LessonSession`?** No. `LessonSession` has no
  actor field today (§2 Q5) and does not need one for E2 v1 — the existing
  `ActivityRecord` already answers "who actually performed this," per
  event, without requiring a new column on the session itself. Adding a
  redundant `deliveredBy` to `LessonSession` would create a second source of
  truth for a fact the activity log already owns correctly.

**Conclusion:** Assigned Educator (StaffAssignment, §7-9) and Delivered By
(`ActivityRecord.actorStaffId`, already implemented) are, and must remain,
two independent facts. E2 does not touch, extend, or duplicate the
existing delivery-attribution mechanism.

---

## 11. Screening / review attribution (Task 11)

Same principle as §10, and already adequately represented:

- **Screening performed by:** `AssessmentSession.teacherId` (§2 Q6) — a
  direct, per-screening field, already correctly scoped and not an
  assignment.
- **Review performed by:** `Review.reviewerId` (§2 Q7) — same.
- **Report prepared by:** `ReportVersion`'s `authorTeacherId` (§2 Q8) —
  same.

**None of these need a new StaffAssignment scope.** Each already has its
own immutable, per-event field, independently settable from any
enrolment-level assignment. E2 v1 introduces no new attribution mechanism
for screening/review/report authorship — doing so would duplicate authority
that already lives correctly in these three fields, exactly the risk E1A
§7/§9 already avoided for a different reason (re-deriving final-review
completion instead of duplicating it).

---

## 12. Case Owner (Task 12)

A learner-level "who is ultimately responsible for this learner overall"
concept is a genuinely different scope than enrolment assignment (§7) —
Case Owner answers "who owns the relationship," not "who teaches this
specific programme," and a learner with Maths taught by B and Literacy
taught by C can still have exactly one Case Owner (Specialist A) without
that implying anything about who delivers either programme.

**Is it important enough for E2 v1?** No current evidence forces it —
`Student.teacherId` today is the closest existing analog, and no current UI
flow, permission, or report depends on a distinct "case owner" concept
separate from "the student's one assigned teacher." Introducing it now
would be adding a second learner-level responsibility slot before the
first one (the plain enrolment-level assignment) has even shipped.

**Recommendation: defer Case Owner to a future extension, structurally
compatible with but not part of E2 v1.** If built later, it should be
represented the same way as enrolment assignment structurally (an
append-only, historical staff↔learner relationship) rather than reusing
`Student.teacherId` — but that decision belongs to whichever session
actually scopes it, once a concrete need (e.g. a specialist/intervention
provider requiring one accountable person across programmes) is evidenced.

---

## 13. Staff Person vs. Auth User (Task 13/36)

**Options:**

- **A. Auth user is staff identity for E2 v1.** `StaffAssignment` directly
  references `StaffUser`/`tuition360_staff_users` (today's existing
  entity), which is itself already 1:1-linked to an auth identity via
  `tuition360_staff_identities` (§2 Q1/Q2).
- **B. Introduce a `StaffProfile`/person entity with an optional auth-user
  link**, decoupling "the person who can be assigned work" from "the
  person who can log in."
- **C. Another minimal model.**

**Evaluated:**
- **Historical integrity:** Option A is already safe here — `StaffUser`
  rows are never deleted (no evidence of hard deletion anywhere in the
  service layer), only `status: active|invited` is toggled. A disabled
  login does not delete the `StaffUser` row an assignment references (§14
  expands on this).
- **Non-login educators (a substitute/external assessor with no system
  account):** this is Option B's strongest argument — today, `StaffUser`
  *is* provisioned via `@zeren/reusable-auth` linking (P6B §A), so a person
  with no login literally cannot exist as a `StaffUser` today. But no
  actual current or near-term need for a non-login-having assignee was
  found anywhere in this repository's history, product docs, or this
  session's own evidence — it is a hypothetical, not an observed gap.
- **Complexity:** Option B adds a second aggregate, its own lifecycle, and
  a nullable-link relationship to auth identity that this codebase has
  never needed before — real ongoing complexity for a need that has not
  materialized.
- **Existing auth architecture:** `@zeren/reusable-auth` provisions the
  identity; `StaffUser` is Tuition360's own row *about* that identity. That
  boundary already works and is explicitly not to be touched. Option A adds
  nothing new to that boundary — it just points `StaffAssignment` at the
  entity that already sits on Tuition360's side of it. **Option B does not
  touch that boundary either, in principle** — but it would still add
  scrutiny-worthy surface adjacent to it (a person entity whose *link* to
  auth identity is now optional/nullable, rather than the current clean
  1:1) for a need that is currently only hypothetical.
- **Future E3:** cohort/group delivery (§18) needs `StaffAssignment` to
  reference *a* staff identity, but nothing about E3 as scoped by P6B
  requires that identity to be profile-shaped rather than user-shaped.
- **Future HRMS boundaries:** explicitly excluded from driving this
  decision, per the task's own instruction not to let HRMS concerns drive
  Tuition360 unnecessarily.

**Decision: A — auth user (`StaffUser`) is the staff identity for E2 v1.**
This is the smallest correct model: it reuses an entity that already has
the properties E2 needs (stable id, never hard-deleted, already the target
of every existing teacher/reviewer/author FK) and introduces no second
aggregate for a need — non-login educators — that is real in principle but
not evidenced in this product today. Given how much scrutiny the
`@zeren/reusable-auth` boundary has already received in this project's
history, the conservative choice is to add nothing near it unless a
concrete need forces it; Option B is exactly the kind of decision that
should wait for that concrete need rather than being built ahead of it.
**Revisit if/when a real non-login-assignee scenario is evidenced** — the
data model in §20 is deliberately structured (a plain FK to `StaffUser`, no
inline denormalization of staff attributes) so that swapping the referenced
entity later, should Option B ever become necessary, does not require
touching `StaffAssignment`'s own shape, only its FK target.

---

## 14. Historical identity (Task 14)

`StaffUser` rows are never hard-deleted (no delete path found in
`edu-track-service.ts` for staff records); a staff member leaving only
toggles `status` away from `active`. This already gives E2 what it needs:
"Teacher A taught this enrolment in 2026" remains resolvable by looking up
`StaffAssignment.staffId → StaffUser` even after the account is disabled,
because the `StaffUser` row — and therefore the name/identity it carries —
persists. **No destructive foreign-key semantics are needed or proposed**:
`StaffAssignment.staffId` should be a plain FK to `StaffUser`, never
cascading delete, mirroring how every other historical reference in this
schema (`teacherId`, `reviewerId`, `authorStaffId`) already behaves. Name
changes are handled the same way every other display-name lookup in this
codebase already handles them (`staffName(db, id)` resolves live from the
current `StaffUser` row) — this is an existing, accepted pattern, not new
risk introduced by E2.

---

## 15. Assignment lifecycle & mutability (Tasks 15/16)

**Can assignments start in future, end, be replaced, overlap, be removed
after work begins?** Yes to all except "removed" in the destructive sense.

**Rule, stated once and applied everywhere: assignment rows are append-only
historical records, exactly like every other provenance record in this
codebase (curriculum versions, enrolment provenance columns, report
versions).** `enrolment.teacherId = newTeacher`-style overwriting is
explicitly rejected — it would erase the fact that Teacher A was ever
assigned, the same failure mode E1A rejected for enrolment relationships
(§9 "Option 3") and P6B rejected for report corrections (versioned, never
edited in place).

**Concretely:**
- Ending an assignment records an end/revocation on the existing row (an
  `endedAt`/`active` marker), never a delete.
- A new assignment (e.g. Teacher B taking over) is a new row — history then
  correctly shows both Teacher A (ended) and Teacher B (current) for the
  same enrolment.
- Whether date fields (`assignedAt`/`endedAt`) are needed at all: **yes,
  minimally** — without them, "who is currently assigned" cannot be
  distinguished from "who was ever assigned," which is the whole point of
  making this historical rather than a single mutable slot. This is not
  automatic date-field padding; it is the one piece of state that makes
  the append-only model actually work.

This lifecycle complexity **is justified for E2 v1** — it is the direct,
minimal consequence of the decision in §7/§8 (many-to-many, historical), not
an added feature. A mutable single-slot model would be simpler but would
reintroduce exactly the problem (§10, §14) E2 exists to solve.

---

## 16. Concurrent educators (Task 17)

Yes — a Maths enrolment with a Lead and an Assistant, or an Intervention
enrolment with a Specialist and a Support Educator, should both be
simultaneously active. §8's many-to-many, multiple-rows-per-enrolment
cardinality already supports this directly: concurrency is not a special
case, it is the ordinary shape of the many-to-many relationship. UI should
render a **list** of current educators per enrolment (§22/§23), never a
single "Educator: X" field — this is the direct fix for §2 Q11's finding
that today's UI structurally assumes one.

---

## 17. Educator capacity (Task 18) — explicit non-goal

E2 records **responsibility**, not **calendar allocation**. Explicitly
deferred, and confirmed not accidentally implied by anything in this
design: timetable/scheduling, working hours, maximum class size,
availability, leave, substitution scheduling. `StaffAssignment` as scoped
in §20 carries no time-of-day, duration, or capacity field of any kind —
only who, which enrolment, and when the *responsibility* (not a session)
started/ended.

---

## 18. Group/cohort (E3) compatibility (Task 19/34)

E3 will need `Educator → Cohort` and `Session → Cohort → many learner
records` (P6B §E/§I). Evaluated against §20's recommended model
(a plain `enrolment_staff_assignments` join table, not polymorphic, §20):
extending to cohorts later would mean adding a *new*, structurally similar
table (`cohort_staff_assignments`) when cohorts themselves are eventually
built — not modifying `enrolment_staff_assignments`'s shape, and not
requiring E2's enrolment assignments to be discarded or migrated. This is
the direct payoff of rejecting the polymorphic `scopeType`/`scopeId` design
in §20: a second concrete table is cheap to add later and does not
compromise relational integrity now, whereas building the generic version
today would be premature abstraction for a scope (cohorts) that does not
exist yet.

---

## 19. Staff assignment data-model options (Task 20)

**Option 1 — `enrolment.teacherId` column (today's shape).** Simple, but
single-educator, history-overwriting, and already known not to represent
concurrent educators (§16) or preserve history through reassignment (§15).
**Rejected** — this is precisely the shape E2 exists to move past; keeping
it as the *only* mechanism would leave the actual problem (§1) unsolved.

**Option 2 — `enrolment_staff_assignments` join table.** Fields
(conceptual, not schema-ready, per §26's constraint):
id, enrolment reference, staff reference, an optional descriptive label
(§9), assigned-at, ended-at, assigned-by. Many-to-many, historical, extends
cleanly to E3 (§18) by adding a sibling table rather than reshaping this
one. **Recommended.**

**Option 3 — generic polymorphic `staff_assignment` (`scopeType` +
`scopeId` + `staffId` + `role`).** Would support enrolment/cohort/
session/etc. from one table. **Rejected**: weak relational integrity (no
real FK possible on a polymorphic `scopeId`, unlike every other table in
this schema which uses real composite FKs — e.g. `EnrolmentDetailView`'s
`(enrolmentId, studentId)` composite FK pattern, `db/schema.ts:194`), and
premature abstraction for scope types (cohort, session) that do not exist
in the product yet. Building a generic assignment engine now, for
possibilities rather than proven behavioral need, is exactly what the task
instructs against.

**Recommendation: Option 2 — the smallest relationally sound model.**

---

## 20. Permissions / authorization boundary (Task 21)

This is the most consequential decision in this document, and it is
approached deliberately conservatively.

**Question:** should E2 v1 assignments be (A) descriptive/operational only,
or (B) used for access filtering?

**Decision: A — descriptive/operational only. Assignment does not
determine, narrow, or expand what a user is authorized to do.** RBAC
(`CENTRE_ADMIN`/`TEACHER`, `application-manifest.ts`) remains the sole
authorization mechanism; `StaffAssignment` is a fact about educational
responsibility, entirely orthogonal to it (§4's hard principle).

**Why not B, given the task's evidence and this session's own product
model consistently pointing toward multi-educator responsibility?**
Because assignment-based access filtering is a fundamentally different kind
of change than anything else in this document — it would mean an
authorization decision (*can this request see/act on this row?*) depends
on a mutable, admin-editable business record (*who is currently assigned*)
rather than on the fixed, centre-wide permission grant the rest of this
codebase's security model is built on. That is a strictly larger, riskier
class of change than adding a historical join table, and this project has
already treated the adjacent question — "should a `TEACHER`'s access be
scoped to only their assigned students" — as an **explicitly open, not
decided, product decision** (`docs/product/DECISIONS.md`, "current teacher
row-scope assumption"; `docs/product/RISKS.md`), deliberately left open for
a real centre's discovery conversation, not resolved speculatively by a
design session. This document does not resolve it either — it only makes
sure E2 v1's shape does not accidentally prejudge the answer by making
assignment double as an access-control mechanism before that separate
decision is ever made.

**This is also, independently, the safer default given how much scrutiny
this codebase's access-control boundary has already received.** A prior
session ("C1: enforce row-level access scoping at the repository layer")
closed a cross-student data-isolation defect at real cost and was
re-verified across multiple subsequent sessions. Introducing
assignment-based filtering now would mean touching or reasoning about that
same boundary again, for a capability (assignment-scoped access) that is
not what C1 was about and that no current evidence requires. **This
document does not touch, weaken, or reinterpret C1's scoping code in any
way** — it is out of scope by construction, not merely by intention: E2 v1
adds a new table and new read/write commands that never appear in any
authorization predicate.

**Documented as a real future possibility, with tradeoffs, not a rejected
idea:** if a real centre later needs teachers restricted to only their
assigned learners, `StaffAssignment` (once it exists, historically and
accurately) would be the natural data source for that filter. But building
that filter is authorization-layer work (`route-guard.ts`, the repository
scope condition — the same files `docs/product/DECISIONS.md` already names
as where the *existing* open decision would need to be resolved) requiring
its own deliberate session, its own threat-modelling (does a former
assignment leak old access? does multi-educator assignment mean any one of
them gets full access, or scoped-by-role access?), and its own product
conversation about whether that is what any actual centre wants. E2 v1
does not implement it, does not stub it, and does not name any permission
or route-guard hook for it.

---

## 21. Staff experience — future UX (Task 22/23/24)

**Admin (minimum useful UI for E2 v1):**
- Assign an educator to an enrolment; see current assignments; end/replace
  an assignment without losing history (§15). This is the load-bearing
  admin need — everything else is refinement.

**Educator:** seeing "which learners/enrolments am I responsible for" is a
real future need but **not required for E2 v1's minimum** — it is a
read-side convenience layered on top of data that assignment already makes
available (§25 addresses Work Queue specifically). Building a dedicated
"My Students" view is explicitly deferred (§25) unless assignment data
actually exists to power it, which is exactly what E2 v1 creates the
precondition for without building the view itself.

**Student360 (Task 23):** avoid "Student's Teacher: Mei" — a learner may
have multiple contexts. Assignment belongs on the **enrolment card**, not
the learner header:

```
CURRENT LEARNING
  Maths Level 1
    Educators: Mei Lin — Lead
  Science
    Educators: Daniel Tan
```

This directly replaces the current single "Assigned teacher" field
(`Student360View.tsx:134`, §2 Q11) with a per-enrolment list.

**Enrolment Detail (Task 24):**

```
Educators
  Mei Lin — Lead
  Daniel Tan — Support
  [Manage educators]

History
  John Lim — ended 15 Sep
```

Replaces the current single "Assigned teacher · {name}" line
(`EnrolmentDetailView.tsx:74`, §2 Q11) with the list-plus-history shape
§15/§16 require. Both of these are conceptual UI descriptions — no
component is built in this session.

---

## 22. Work Queue (Task 25)

Two distinct questions: (a) should assignment merely be *displayed* on
queue items ("Student X · Maths · Assigned: Mei"), or (b) should the queue
be *filtered* by assignment ("My assigned work" only)?

**(a) Display — reasonable, low-risk future addition, not required for E2
v1's minimum** (§35). It adds context to an existing queue item without
changing what work is shown to whom.

**(b) Filtering — explicitly not E2 v1.** Filtering the Work Queue by
assignment is a form of the same access-scoping question §21 defers: even
if implemented as a *convenience filter* rather than a hard access
restriction (i.e., an educator could still toggle to see the centre-wide
queue), it risks normalizing "assignment = my scope of work" in a way that
quietly pre-empts the still-open row-scope product decision. **Recommend
scope: display-only if built at all; no filtering in E2 v1.**

---

## 23. Search (Task 26)

Potential future searches ("Teacher → assigned learners," "Learner →
educators") are natural once `StaffAssignment` exists, but `app/data/
search.ts` has no enrolment-currency logic today (E1A §2 Q7 confirms this
directly) and no current search need was found requiring assignment
awareness. **Not broadened in E2 v1.** Future implication: once built, any
assignment-aware search must respect §21 — it is a read convenience, not an
access filter; a user without permission to see a student must not be able
to discover them merely because a search index happens to be
assignment-aware.

---

## 24. Management Insights (Task 27)

Potential future metrics (learners per educator, enrolments per educator)
are explicitly **not added**. Workload metrics without scheduling/session
effort data (explicitly out of scope, §17) would misrepresent actual
workload — an educator with five enrolments delivering weekly looks
identical to one with five enrolments delivering monthly. Adding a metric
that looks authoritative but isn't would be worse than adding none.
**Insights is left unchanged by E2 v1.**

---

## 25. Reports (Task 28)

`ReportVersion` is already immutable, versioned, and scoped to a specific
enrolment (§2 Q8; P6B/E1A confirm no student-level "current enrolment"
dependency in report generation). Two implications for E2:

- A report may reasonably **display** the enrolment's *current* educator
  list as of viewing time (a live read, not a stored fact) if a future UI
  wants that context.
  ​
- A report must **never** retroactively change its own frozen
  `authorTeacherId`/reviewer identity based on a later `StaffAssignment`
  change. The report's author/reviewer fields are already immutable
  provenance (§2 Q8), and must stay that way — `StaffAssignment` history
  changing (e.g. Teacher A's assignment ending) must have zero effect on
  any already-published `ReportVersion`. This preserves the same immutable
  ReportVersion principle P6B/E1A already protect for curriculum/review
  provenance.

**No change to report generation logic is proposed in E2 v1.**

---

## 26. Import / Export (Task 29)

Export of assignment data (once it exists) is a natural, low-risk future
addition — assignments are just more historical rows, structurally similar
to enrolments' existing export shape. Import is riskier: bulk-assigning
staff via import could silently create or end historical rows at scale
without the same one-at-a-time review an admin UI gives each assignment
change. **Recommendation: E2 v1 needs neither.** If export is added later,
it should follow the existing row-per-record CSV/XLSX pattern; import
should be evaluated separately, with explicit consideration of whether bulk
assignment changes need a stronger confirmation/audit step than
single-record admin actions.

---

## 27. Audit (Task 30)

Minimum events needed to answer "who was assigned? to which enrolment? by
whom? when? what changed?" without event explosion (mirroring E1A §22's
discipline):

- `staff_assigned` — new assignment row created.
- `staff_assignment_ended` — an assignment's end/revocation recorded.

**Not a third event for "role changed"**, given §9's decision that role in
v1 is a non-behavioral descriptive label — a label edit can be represented
as ending the old row and creating a new one (reusing the two events above)
rather than inventing a third event type for a distinction that carries no
behavior yet. If role is ever promoted to a real, behavior-bearing enum
(§9), a `staff_assignment_role_changed` event can be added then, alongside
whatever behavior justified the promotion.

Every one of these reuses the existing `ActivityRecord` shape
(`actorStaffId` = the admin who made the change, distinct again from the
assignment's own `staffId`, per §10's principle) — no new audit mechanism,
just new `type` values on the existing table.

---

## 28. Staff deactivation (Task 31)

When an auth user/`StaffUser` is disabled (`status` away from `active`):
must not delete historical assignment rows, must not delete lesson/review
provenance (unaffected regardless — those live on their own tables, §10/
§11), and must not silently reassign the learner's enrolments to someone
else. **Inactive staff remain attached historically — likely yes, and
recommended:** an ended assignment row for a deactivated staff member is
still a true historical fact ("Teacher A was assigned here until date X")
and should render as such (e.g. in EnrolmentDetail's history list, §21),
distinguished visually from a currently-active assignment but never erased.
**Current, still-active assignments to a newly-deactivated staff member are
not automatically ended** — that would be a silent, unreviewed
reassignment; ending or replacing them is left as an explicit admin action,
consistent with §15's principle that assignment changes are always
deliberate, audited acts, never side effects of an unrelated auth-status
change.

---

## 29. System role change (Task 32)

**Teacher → Admin, or Admin → Teacher, changes nothing about educational
assignment.** This is a direct restatement of §4's hard principle, checked
explicitly here because the task calls it out separately: a
`StaffAssignment` row references a `StaffUser` id, not a role — the row
remains exactly as valid, and exactly as historically accurate, regardless
of what permission set that `StaffUser` currently holds. **Invariant:**
system-role change never triggers, requires, or implies any write to
`StaffAssignment`.

---

## 30. Future multi-branch (Task 33)

P6B §H #1/#2 already identified the single-school hardcoding
(`database.schools[0]?.id` in `createCurriculum`) as a separate,
lower-priority item, explicitly not to be solved speculatively. Checked
directly for this document: **`StaffAssignment` as scoped in §20 embeds no
branch/location assumption** — it references `staffId` and `enrolmentId`
only, neither of which is itself branch-scoped in any way beyond whatever
`StaffUser.schoolId`/the enrolment's own indirect school association
already imply today. No new location coupling is introduced.

---

## 31. Future E3 compatibility (Task 34)

Already addressed directly in §18 (cohort/E3 boundary) — restated here per
the task's numbering: E2 v1's `enrolment_staff_assignments` table does not
need to be discarded, migrated, or reshaped for E3 to add
`cohort_staff_assignments` alongside it. No abstraction is built now solely
to anticipate E3.

---

## 32. E2 v1 minimum scope (Task 35)

Chosen from evidence, not by uniformly accepting the task's own sketch
(matching E1A's discipline of re-evaluating P6B's sketch rather than
copying it):

**In scope:**
- Explicit enrolment ↔ staff many-to-many `StaffAssignment` (Option 2,
  §19/§20).
- A single undifferentiated assignment shape with an optional descriptive
  label (§9) — no persisted role enum yet.
- Append-only assignment history; ending ≠ deleting (§15).
- Admin command surface to create/end assignments (§33).
- Student360 / Enrolment Detail display of current + historical
  assignments (§21).
- Authorization remains RBAC-only; assignment is descriptive/operational
  (§20) — **not** access-filtering.
- Existing event-actor/provenance mechanisms (§10/§11) remain completely
  untouched and separate.

**Out of scope (explicit non-goals, all evaluated and rejected above, not
merely listed):** cohorts (§18), schedules/capacity (§17),
capability/qualification management (§5), staff workload analytics (§24),
branch assignment (§30), session-substitution framework (§10 — delivery
attribution already solved), Case Owner (§12), Replacement/Supplementary-
style assignment roles (§9), Work Queue filtering (§22), search broadening
(§23), import (§26).

---

## 33. Command / service design (Task 38)

Explicit, single-purpose commands, no generic `updateEnrolment({
staffAssignments: [...] })` mass-write surface — mirroring E1A §22's
discipline:

```
assignStaffToEnrolment({ enrolmentId, staffId, label?, assignedBy })
  → StaffAssignment { enrolmentId, staffId, label, assignedAt, endedAt: null }
  Idempotent: a duplicate call for an already-active (same enrolmentId,
  staffId) pair with no endedAt returns the existing row rather than
  creating a second one — mirrors createProgressionEnrolment's
  existingBySource idempotence pattern (E1A §22).
  Rejects: enrolment not found; staff not found; enrolment already has an
  active assignment for this exact staffId (idempotent return, not error,
  per above).
  Permission: enrolments.manage (existing grant, no new permission).

endStaffAssignment({ assignmentId, endedBy })
  → StaffAssignment { ...unchanged fields, endedAt: <now> }
  Idempotent: ending an already-ended assignment is a no-op returning the
  existing (already-ended) row, not an error.
  Permission: enrolments.manage.

changeAssignmentLabel({ assignmentId, label, changedBy })
  → StaffAssignment { ...unchanged fields, label: <new> }
  Only mutates the non-behavioral descriptive label (§9); does not touch
  staffId/enrolmentId/assignedAt/endedAt. Permission: enrolments.manage.
```

No command ever accepts a raw `teacherId` write on `Enrolment`/`Student`
directly for this purpose — those existing fields (§2 Q9/Q10) are
untouched by E2 v1 (§35 explicitly leaves them as the delivery/review
*default* mechanism they already are, separate from assignment).

---

## 34. Domain invariants (Task 39)

Validated against the actual current architecture, not asserted
abstractly:

| Candidate invariant | Holds given this design? |
|---|---|
| Staff may have many assignments | Yes — many-to-many (§8). |
| Enrolment may have many staff assignments | Yes — many-to-many (§8). |
| Assignment must belong to a valid enrolment | Yes — real FK (§19 Option 2, unlike Option 3's polymorphic weakness). |
| Inactive/historical assignment remains readable | Yes — append-only, never deleted (§15). |
| Ending an assignment does not erase it | Yes — `endedAt` set, row retained (§15). |
| RBAC role change does not mutate educational assignment | Yes — §29, checked as a hard invariant, no code path connects them. |
| Assignment does not grant authorization by itself | Yes — §20's central decision; no route-guard/permission predicate reads `StaffAssignment`. |
| Assignment cannot alter historical completed lesson/review attribution | Yes — §10/§11; `ActivityRecord.actorStaffId`, `Review.reviewerId`, `AssessmentSession.teacherId` are independent fields, never derived from or overwritten by `StaffAssignment`. |
| Published `ReportVersion` remains immutable | Yes — unchanged by E2 (§25); `StaffAssignment` changes cannot touch it. |
| Current enrolment assignment can change without rewriting historical delivery records | Yes — §15's append-only model; `LessonSession`/`Review`/`ReportVersion` rows are never touched by an assignment command. |

---

## 35. Test strategy (Task 40)

Real-path throughout: HTTP → identity → validation → service → repository
→ migrated SQLite → reload/read-back, matching this repository's existing
style (`tests/t7-next-curriculum.test.mjs`, `tests/t2-integrity-sqlite.test.mjs`).

**ASSIGNMENT**
1. Assign one staff member to an enrolment.
2. Assigning the same staff member twice to the same enrolment is
   idempotent (returns existing row, does not duplicate) — not a silent
   reject, per §33's idempotence design.
3. Assign multiple staff to the same enrolment (concurrent educators, §16).
4. Assign the same staff member to multiple enrolments.
5. Assignments on one student's enrolment do not leak into or affect
   another student's enrolment's assignment set (cross-student isolation).
6. Assignment attempted without `enrolments.manage` is rejected.

**HISTORY**
7. End an assignment.
8. The ended assignment remains visible in the enrolment's history list
   after ending.
9. A new assignment created after an old one ends does not overwrite or
   remove the old row.
10. Deactivating the assigned staff member's account does not delete or
    hide the historical assignment row (§28).

**AUTHORIZATION**
11. A user with an active assignment to an enrolment, but lacking
    `enrolments.manage`/`lessons.manage`, still cannot act on that
    enrolment — proves assignment alone grants nothing (§20).
12. A system-role change (`TEACHER` → `CENTRE_ADMIN`) for an assigned staff
    member does not alter, end, or rewrite their existing assignment rows
    (§29).

**PROVENANCE**
13. Completing a lesson records `ActivityRecord.actorStaffId` as the actual
    caller, independent of and even when different from the enrolment's
    current `StaffAssignment` set (§10) — explicitly test the caller ≠
    any assigned staff member case.
14. Completing a review records `Review.reviewerId` independent of
    `StaffAssignment` (§11).
15. A `ReportVersion`'s frozen author/reviewer identity is unaffected by a
    later `StaffAssignment` change on the same enrolment (§25).

**UI (conceptual — asserted against projection output, not implemented
components)**
16. Student360's per-enrolment projection includes the full current
    educator list, not a single value (§21).
17. EnrolmentDetail's projection includes both current assignments and
    historical (ended) ones, distinguished (§21).
18. No projection anywhere collapses to a single "student's teacher" global
    field once E2 ships (regression check against §2 Q11's finding).

---

## 36. Performance (Task 41)

Likely query implications, evaluated (no implementation in this session):

- **Student360 / EnrolmentDetail:** each enrolment now needs its assignment
  list loaded alongside existing per-enrolment data — the same fan-out
  shape E1A §18 already accepted for multi-enrolment rendering (already
  computed per-enrolment, not a new pattern), just one more per-enrolment
  join. Likely index: on `enrolment_staff_assignments.enrolmentId` (mirrors
  every existing enrolment-scoped table's indexing pattern, e.g.
  `tuition360_lesson_sessions_enrolment_idx`, `db/schema.ts:191`).
- **Student lists:** if a future list view wants to show assignment
  summary per row, this is the classic N+1 risk (P6B/E1A's own noted risk
  pattern) — avoid by batch-loading assignments for the page's enrolment
  ids, not per-row queries. Not needed for E2 v1's minimum scope (§32),
  flagged for whenever that UI is actually built.
- **Work Queue:** only relevant if/when display (§22a) is built; likely
  index: on `staffId` if "my assignments" display-only filtering is ever
  added, matching the enrolment-index reasoning above.

No optimization work is implemented in this design-only session.

---

## 37. Backward compatibility (Task 42)

**Existing enrolments have no `StaffAssignment` rows. That is valid, not a
defect and not a gap to backfill by inference.**

The one thing this section exists specifically to prevent: **do not
manufacture historical assignments from audit actors.** `ActivityRecord.
actorStaffId` records who triggered a specific action (§10) — it is
evidence of *that action*, not evidence of who the learner's assigned
educator was. A backfill script that said "this student's lessons were
mostly completed by staff X, therefore assign X as the historical
educator" would fabricate a fact the data never actually recorded: the
person who clicked "Complete Lesson" for a given session is not
necessarily, and cannot be safely assumed to be, the assigned educator for
that enrolment. This would corrupt the same historical-truth guarantee this
project protects everywhere else (immutable reports, pinned curriculum
versions). **No backfill of any kind is proposed. Pre-E2 enrolments simply
have zero assignment rows, honestly, forever** — exactly like E1A's own
determination that pre-E1 enrolments honestly have no relationship
metadata (E1A §10) rather than an inferred one.

---

## 38. Conceptual migration design (Task 37)

**No migration file is created in this session, and no migration number is
chosen.** What follows is conceptual only — described in words and
structure, kept deliberately short of SQL-shaped text, per this session's
explicit instruction that this constraint is about substance, not just file
extension (mirroring E1A §23's own framing).

**Conceptual shape of a new table** (not `tuition360_enrolments` itself —
this is additive, no existing table is touched):

- A row identifies: which enrolment, which staff member, an optional
  descriptive label, when the assignment began, and (nullable) when it
  ended.
- A reference to the enrolment, composite with the enrolment's own student
  reference — mirroring the existing pattern already used everywhere an
  enrolment-scoped child table needs to guarantee it can't cross to the
  wrong student (the same shape as `LessonSession`'s existing
  `(enrolmentId, studentId)` composite FK, `db/schema.ts:194`).
- A reference to the staff member, a plain FK to the existing staff table,
  never cascading on delete (staff rows are never hard-deleted anyway, §14).
- A uniqueness rule scoped to "at most one *active* (not-yet-ended) row per
  (enrolment, staff) pair" — not a uniqueness rule on the pair overall,
  since the same staff member may be assigned, unassigned, and reassigned
  to the same enrolment over time, and each of those must be its own row
  (§15).
- Indexes on the enrolment reference and the staff reference, for the
  lookups §21/§36's read paths need.
- No column, constraint, or index on any *existing* table changes.

**Historical semantics:** rows are never updated to change who is assigned
— a new row is inserted; an existing row is only ever updated to set its
end marker (§15). **Deletion behavior:** rows are never deleted by any
command in this design (§28) — the append-only model is not an aspiration,
it is enforced by the command surface itself (§33 has no `deleteAssignment`
command). **Existing-data behavior:** every enrolment created before this
table exists simply has zero rows in it — no backfill (§37).

**Is E2 implementation migration-gated?** **Yes, unconditionally, for the
same reason E1's schema work is** (E1A §23): migration 0011's authoritative
hosted state remains unverified (`docs/product/RISKS.md`, RELEASE BLOCKER
register), and any new migration — however additive — would apply after
0011 in the ledger on any real database that has it. Until that gate
clears, there is no confirmed "current" migration state to append E2's
migration after, independent of how ready this design is. Migration 0011
itself remains completely untouched by this document.

---

## 39. E1 interaction (Task 43)

- **Can staff be assigned to an upcoming progression enrolment?** Yes —
  nothing in `StaffAssignment` (§20) depends on enrolment `status` or
  `relationshipType`; `assignStaffToEnrolment` (§33) takes only an
  enrolment id. A NEXT-card successor (E1A §17) that exists but is not yet
  eligible to start (E1A §7) can be assigned exactly like any other
  enrolment.
- **Should that be allowed?** Yes — assigning an educator to a known
  successor before it starts is a legitimate operational need (planning who
  will take over), and forbidding it would serve no protective purpose;
  nothing about early assignment weakens E1A's start-eligibility guard
  (§14 of that document remains the sole gate on delivery, untouched by
  StaffAssignment).
- **Does assignment imply start eligibility?** **No.** `canStartDelivery`
  (E1A §7) is derived purely from `relationshipType` +
  `predecessorEnrolmentId` + predecessor `status` — `StaffAssignment` is not
  a term in that function and must never become one. Assigning an educator
  to a successor is a statement about responsibility, not a statement that
  the successor may begin delivering.
- **Does E2 need to know enrolment relationship?** Minimally — not at all,
  in fact. `StaffAssignment` scopes to `enrolmentId` alone; it has no
  reason to read `relationshipType`/`predecessorEnrolmentId`. The two
  domains stay loosely coupled exactly as the task requires: E1 governs
  when an enrolment may exist/start; E2 governs who is responsible for it;
  neither reads the other's state to make its own decisions.

---

## 40. E2 implementation phasing (Task 44)

Safety-ordered, matching E1A §25's own dependency-driven (not
task-suggested) sequencing:

- **E2.1 — Schema/domain foundation.** The new join table, its
  constraints/indexes (§38), the `StaffAssignment` domain type. **Blocked
  until the migration-0011 gate clears (§38) — this phase cannot start
  before then, regardless of design readiness.**
- **E2.2 — Commands, permissions, audit.** `assignStaffToEnrolment`,
  `endStaffAssignment`, `changeAssignmentLabel` (§33); the two audit events
  (§27). No authorization change (§20) — this phase adds no new
  permission.
- **E2.3 — Enrolment Detail / Student360 display.** The read-model change
  (§21) — replace the single "Assigned teacher" field with the list-plus-
  history rendering.
- **E2.4 — Staff-centric navigation, if justified.** "My assigned
  learners"-style views (§22), built only if real product need emerges
  after E2.1-3 ship — not assumed necessary now.
- **E2.5 — Acceptance / adversarial / performance.** §35's full test suite
  run against real HTTP+SQLite; §36's fan-out check at representative
  dataset size.

---

## 41. Decision register (Task 45)

| # | Context | Decision | Rationale | Trade-off |
|---|---|---|---|---|
| 1 | Terminology (§3) | Domain: `Staff`; user-facing: `Educator` | Matches existing codebase term (`StaffUser`) for the entity; broader-than-"teacher" term for the role, without narrowing to any one provider type | Configurability deferred — a centre wanting a different label (e.g. "Coach") cannot get it yet |
| 2 | Primary scope (§7) | Enrolment-level assignment | Composes with multi-enrolment learners (E1) and existing per-enrolment-scoped business data | Learner-level responsibility (Case Owner) needs its own, separate concept if ever built (§12) |
| 3 | Cardinality (§8) | Many-to-many, one-or-more assignments, no structural "lead" slot | No current behavior needs a structural single-lead guarantee | A centre wanting an enforced single lead cannot get that structurally yet — only descriptively via the label |
| 4 | Roles (§9) | Undifferentiated assignment + optional non-behavioral label; no persisted enum | No v1 behavior forks by role; Reviewer/Assessor roles already exist as separate, correctly-scoped fields | If role-driven behavior is needed later, promoting the label to an enum is a real (if small) future migration |
| 5 | Delivery attribution (§10) | `ActivityRecord.actorStaffId` and `StaffAssignment` remain permanently independent; no new `LessonSession` field | The existing actor mechanism already correctly answers "who performed this action"; conflating it with assignment would corrupt historical truth | None — this is a protective decision, not a compromise |
| 6 | Screening/review attribution (§11) | No new StaffAssignment scope for screening/review/report authorship | Already correctly represented by existing per-event fields | None |
| 7 | Case Owner (§12) | Deferred | No current evidence of need; would be a different-scoped concept than enrolment assignment | Revisit if a specialist/intervention provider need is evidenced |
| 8 | Staff identity (§13/§36) | Option A — auth `StaffUser` is the staff identity | Smallest correct model; non-login-educator need is hypothetical, not evidenced; conservative given `@zeren/reusable-auth` boundary scrutiny | Revisit if a real non-login-assignee scenario appears; FK-only design keeps the swap cheap later |
| 9 | History/mutability (§15) | Append-only assignment rows; end ≠ delete | Matches every other provenance record's pattern in this codebase; the alternative (mutable slot) reintroduces the exact problem E2 solves | Slightly more implementation surface than a single mutable column |
| 10 | Data model (§19) | Option 2 — a concrete `enrolment_staff_assignments` join table | Real relational integrity (composite FK), extensible to E3 by addition, not reshaping | A generic multi-scope engine (Option 3) is cheaper to extend "in theory" but costs real FK strength today for a need that doesn't exist yet |
| 11 | Authorization (§20) | Assignment is descriptive/operational only; RBAC remains the sole access-control mechanism | Assignment-based filtering would prejudge a still-open, deliberately unresolved product decision, and is a materially larger, riskier class of change than this document's actual scope | A centre wanting teacher-scoped access cannot get it from E2 v1 alone; that remains its own separate, future, authorization-layer decision |
| 12 | Work Queue (§22) | Display-only if built at all; no filtering | Filtering risks normalizing an access-scoping assumption the product has not decided on | "My assigned work" view not available in v1 |
| 13 | Backward compatibility (§37) | No backfill of assignment from audit actors | Actor-of-record is evidence of an action, not evidence of assignment; inferring one from the other would fabricate history | Pre-E2 enrolments show zero educators, permanently, unless someone manually assigns retroactively (which is itself an honest, dated, new row — not a backfill) |
| 14 | Cohort/E3 boundary (§18/§31) | Not generalized now; a sibling table is the expected future extension | No cohort concept exists yet; generalizing speculatively is premature | If E3 arrives, a second table, not a reshape, is expected — unverified until that session actually happens |

---

## 42. Existing-defect check (standing rule)

Per this session's standing instruction (mirroring the P6B/E1A rule): if
this survey surfaced a genuine existing correctness defect, it was to be
documented and the session stopped before further change, not fixed
inline.

**Finding: no genuine existing correctness defect was found.** One
observation worth recording honestly, not as a defect: `ReportVersion`'s
"author teacher" is carried through the generic shared `teacherId` slot in
`domainColumns()` rather than a dedicated column (§2 Q8) — this is a
pre-existing storage-layer convention (the same generic slot pattern is
used consistently across this schema, e.g. the shared `payload`/indexing
columns seen throughout `db/schema.ts`), not a wrong value or a wrong
authorization decision anywhere. It does not produce any incorrect
behavior today and is not something this session's evidence classifies as
a defect — noted here in the same spirit E1A noted its own two borderline
findings (§I of that document), for completeness, not as something
requiring a stop.

---

## 43. Release impact (Task 47)

**Does E2A reveal any problem that invalidates the frozen Local RC? No.**

The current RC implements a narrower, fully self-consistent model: exactly
one `teacherId` per student/enrolment, reused as the default for review/
report authorship, with no distinct assignment concept. Nothing in this
document's evidence shows that model *misrepresenting* anything it claims —
every current UI label ("Assigned teacher") is honest about what it shows
(a single FK value), and no current code path claims multi-educator support
it doesn't have. This is a scope boundary (the product has not yet built
multi-educator assignment), not a defect (the product doesn't falsely
claim to have it). §42 found nothing that changes this conclusion.

---

## 44. Related documents

- `docs/product/LEARNING_OPERATIONS_DOMAIN_MODEL.md` — the domain-model
  survey this document narrows (§D "Educator model", §M "E2 roadmap
  sketch", both re-evaluated here against the task's own discipline of
  checking real behavioral need rather than adopting the sketch wholesale).
- `docs/product/E1_FLEXIBLE_ENROLMENT_RELATIONSHIPS.md` — the sibling
  design this document composes with (§39); its own §28 explicitly left
  E2's scope untouched, which this document now fills.
- `docs/product/DECISIONS.md` — "Current teacher row-scope assumption," the
  open product decision §20 relies on and does not reopen.
- `docs/product/RISKS.md` — the RELEASE BLOCKER register (migration 0011,
  unverified hosted Cloudflare/D1) that gates E2's schema work (§38),
  unaffected by and unaffecting this document.
- `docs/ARCHITECTURE.md` — T2.6, cited directly in §2/§20 for the
  row-scope decision's precise wording.

## 45. Confirmation checklist

- [x] No production code changed (`app/`, `worker/`, `db/index.ts`
      untouched).
- [x] No schema changed (`db/schema.ts` untouched).
- [x] No migrations created or modified (`migrations/` untouched).
- [x] No Cloudflare or live D1 access performed.
- [x] No Wrangler authentication performed.
- [x] No deployment performed.
- [x] `migrations/0011_student_guardian_field_limits.sql` untouched.
- [x] `@zeren/reusable-auth` (`packages/zeren-reusable-auth.tgz`) untouched.
- [x] No `packages/zeren-*` Foundation package changes.
- [x] No E1 implementation.
- [x] No educator/staff assignment implementation.
- [x] No cohort implementation.
- [x] C1's row-level access-scoping code
      (`worker/integration/access-control/`, repository-layer scoping) not
      touched, weakened, or reinterpreted.
- [x] No commit created by this session — this file is left as an
      untracked, uncommitted change in the working tree for the
      orchestrating session/user to review and commit.
