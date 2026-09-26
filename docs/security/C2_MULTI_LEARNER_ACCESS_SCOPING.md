# C2A — Multi-Learner Access Scoping

Security / authorization design session. **Design-only.** No Cloudflare/D1
access, no Wrangler, no deployment, no migrations, no schema change, no
production code change, no reusable-auth change, no Zeren Foundation change,
no E1/E2/E3 implementation, no automatic commit.

This document is the required security prerequisite E3A (§45/§47) named but
declined to design: a scoping primitive for resources that legitimately
relate to more than one learner (`Cohort`, `DeliverySession`), without
weakening, modifying, or reinterpreting any of C1's existing single-learner
scoping code.

---

## 1. Problem

Not "make C1 work with cohorts." Precisely:

> A future resource may legitimately relate to more than one learner.
> Authorization must still answer "is this actor allowed to read or mutate
> **this** resource?" without assuming `resource.studentId` exists or is
> singular.

`DeliverySession` relates to learners A, B, C. `IndividualLearningRecord`
relates to learner B only. `Cohort` relates to A, B, C, D. The model must
preserve, for every existing and every new resource type: no cross-student
leakage, no IDOR regression, correct permission filtering, predictable
(bounded, query-side) authorization, and explicit mutation authorization
that is never conflated with read authorization.

---

## 2. Current C1 model (recovered from implementation, not from E3A's
description of it — see chat transcript for full citations; summarized here)

Two independent layers:

- **Permission layer** (RBAC): `authorizeTuition360Request`
  (`worker/integration/access-control/route-guard.ts:75-128`) →
  `requirePermission(db, actor.id, permission)` from `@zeren/reusable-auth`.
  Answers "can this role touch this resource type at all."
- **Scope layer** (row-level): `resolveAccessScope`
  (`worker/integration/access-control/access-scope.ts:27-31`) resolves a
  `Tuition360AccessScope` — `{kind:"full"}` for CENTRE_ADMIN/SUPER_ADMIN, or
  `{kind:"teacher", staffId}` for everyone else — and threads it into
  `D1EduTrackRepository`'s constructor as a **required** argument
  (`d1-edutrack-repository.ts:677-678`; no construction path can default to
  unscoped access).

Row-level enforcement happens **only** at the query layer, inside
`scopeCondition` (`d1-edutrack-repository.ts:654-674`), appended to every SQL
`WHERE` clause. `STUDENT_ID_SCOPED_COLLECTIONS` (`:638-641` —
`enrolments, assessmentSessions, lessonSessions, takeHomeNotes, reviews,
reportVersions, reportShares, parentDecisions`) filters with a single-column
predicate: `student_id IN ${STUDENT_SCOPE_SUBQUERY}`. This is load-bearing
at the **schema** level too — every one of those tables has a scalar
`student_id TEXT NOT NULL` FK column (confirmed in
`migrations/0002_tuition360_normalized.sql`), not a join/membership table.
`students`/`guardians`/`studentGuardians`/`activityRecords` get bespoke
derived-scope branches; everything else (curricula, staff, schools) is
unscoped (`1 = 1`) as institution-wide, non-personal data.

There is **no separate route-level ownership check.** Route handlers (e.g.
`t1-api.ts:309-319`) take an ID straight from the URL and pass it to a
scoped repository method; a foreign ID resolves to zero rows and a `404`,
never a distinct `403`. IDOR protection is entirely a property of the SQL
`WHERE` clause, verified directly in `tests/access-scope.test.mjs` (by-ID
re-verification for lessons, reviews, progress snapshots, command snapshots)
and end-to-end over real HTTP/JWT.

The **parent-report boundary is structurally separate**, not a variant of
the above: `worker/parent-report.ts` builds its repository with
`FULL_ACCESS_SCOPE` (`:151`) and never calls a `scopeCondition`-gated method.
`findParentReport`/`recordParentDecision`
(`d1-edutrack-repository.ts:1975-2024`) authorize purely via a SHA-256 hash
of the bearer token matched against the share record, pinned directly to
`report_version_id`/`student_id`/`guardian_id` in hand-written SQL —
`scopeCondition` is never in this call path at all.

---

## 3. Broken assumption

`scopeCondition`'s entire design assumes **one row → one studentId**, made
explicit and structural by `STUDENT_ID_SCOPED_COLLECTIONS`'s single-column
`IN` filter and by the schema's scalar FK columns. `DeliverySession` (many
participating learners) and `Cohort` (a standing multi-learner roster)
cannot truthfully satisfy this without duplicating rows, weakening the
filter, hiding the relationship, or introducing a new primitive — which is
exactly what this document does, for these resource types only.

---

## 4. Resource-scope taxonomy

Four categories are load-bearing (each implies genuinely different
authorization behavior); a fifth is evaluated and rejected.

| Category | Definition | Examples | Enforcement shape |
|---|---|---|---|
| **Centre-scoped** | Visible on role/permission alone; not personal data about any one learner | curriculum definitions, lesson templates, staff roster | `scopeCondition` default branch (`1=1`) — unchanged |
| **Single-learner-scoped** | Belongs to exactly one learner | `IndividualLearningRecord`, `Review`, `ReportVersion`, `Enrolment` | Existing C1 `STUDENT_ID_SCOPED_COLLECTIONS` path — unchanged |
| **Multi-learner-scoped** | Legitimately relates to more than one learner at once | `DeliverySession`, `Cohort` | New primitive (§7) — this document |
| **Public/token-scoped** | Authorized by possession of a bearer token, not by role/scope at all | parent report share | Existing, separate, untouched path (§13) |

**Staff-scoped** (a hypothetical "resource scope keyed to assignment") is
evaluated and explicitly rejected as a category: E2A already decided
`StaffAssignment` is descriptive/operational, never an authorization
predicate (E2A §20, "no route-guard/permission predicate reads
`StaffAssignment`"). Adding a staff-scoped category here would silently
reopen that decision. Not added.

`DeliverySession` and `Cohort` are not automatically the same category with
identical policy — see §6/§16.

---

## 5. Access semantics for a multi-learner resource

For a `DeliverySession` with learners A, B, C, four options were evaluated:

- **Option 1 — ANY participant access.** Actor may read the shared resource
  if they may access at least one participant. Cheapest to implement,
  correctly matches "teacher sees a class session they're delivering to,"
  but risks exposing shared-resource *metadata* about learners outside the
  actor's scope if that metadata is sensitive.
- **Option 2 — ALL participant access.** Actor must be authorized for every
  participant. Safe by construction, but breaks the realistic workflow
  (teacher runs a group lesson where one member has been reassigned to
  another teacher) and, per Task 18, would make future row-level teacher
  scoping (Model B) nearly unworkable for shared delivery.
- **Option 3 — Centre-level resource.** `DeliverySession` carries only
  non-personal shared content; personal data lives exclusively on
  `IndividualLearningRecord`, which stays single-learner-scoped. Reduces
  the authorization problem to "is this centre-scoped, plus does a
  per-learner filter still apply to anything nested inside it."
- **Option 4 — Explicit participant-scope check.** A dedicated relation-aware
  primitive evaluates the actor against the full participant set on every
  read. Most general, but the most novel code path, and the hardest to keep
  in sync with the "every member row independently filtered" requirement
  E3A already flagged (§45).

**Decision: Option 1 (ANY participant access) for the shared-session-level
read) composed with Option 3 (information separation) — not either alone.**
This matches E3A's own §45 analysis (independently re-derived here, not
copied): the actor may see the `DeliverySession` row if at least one
participant is within their existing student-scope, **but** every piece of
per-member data reachable through it (roster, individual records) is
independently re-filtered by the caller's existing single-learner scope —
never fetched unfiltered and trusted to the UI. This makes Option 1's
"exposure" risk moot by construction: the only thing ANY-access exposes is
the shared, non-personal content Option 3 already restricts the row to.
Option 2 and Option 4 are rejected: Option 2 for the workflow/Model-B
reasons above, Option 4 as unjustified complexity given Option 1+3 already
satisfies every threat in §10 (see mutation-testing tie-back, §22).

`Cohort` gets its own semantics, evaluated separately in §11 — it is not
assumed to inherit `DeliverySession`'s policy.

---

## 6. Information separation: `DeliverySession` vs `IndividualLearningRecord`

The principle, stated once rather than adjudicated field-by-field (per Task
15): **could revealing this field to any staff member with ANY-participant
access to the shared session leak information specific to one participant?
If yes, it belongs on `IndividualLearningRecord`, never on
`DeliverySession`.**

`DeliverySession` may safely hold: curriculum/lesson-template context, when
scheduling exists, the delivering educator, shared lesson content, and
delivery notes that are genuinely about the group as a whole (E3A §9's
"denominators" framing). `IndividualLearningRecord` holds: score, rubric
result, observations, progress, take-home guidance, completion/readiness —
anything that is a "fraction" (about one learner) rather than a
"denominator" (about the group).

This separation is what makes §5's ANY-access decision safe: ANY-access to
the session never grants access to anyone's individual data, because
individual data structurally does not live on the session row.

---

## 7. C1 compatibility — resource matrix

| Resource | Category | Scoping mechanism |
|---|---|---|
| `IndividualLearningRecord` | Single-learner | Existing C1 primitive, unchanged (treated exactly like `LessonSession`/`Review` today) |
| `Review`, `ReportVersion`, `Enrolment`, take-home notes | Single-learner | Existing C1 primitive, unchanged |
| `DeliverySession` | Multi-learner | New primitive (§8) |
| `Cohort` / `CohortMembership` | Multi-learner | New primitive (§8), own policy (§11) |
| Curriculum definitions/versions, lesson templates | Centre-scoped | Existing `1=1` default, unchanged |
| Parent report share | Public/token-scoped | Existing separate path, untouched (§13) |

No existing `STUDENT_ID_SCOPED_COLLECTIONS` member moves category. Nothing
here narrows or widens what C1 already protects.

---

## 8. The new scoping primitive

Four architectures evaluated:

- **A — Relation-aware scope resolver**
  (`resolveResourceScope(resourceType, resourceId) → centre | single |
  multiple | public`), then authorize generically off the returned scope.
  Elegant, but it's a step toward a policy engine (see §9) — the "kind" of
  scope doesn't by itself tell a caller *whose* rows they may see, so
  callers still need a second, resource-specific step. Doesn't earn its
  abstraction yet.
- **B — Resource-specific authorization functions**
  (`canAccessDeliverySession(...)`, `canAccessCohort(...)`). Explicit,
  matches the existing codebase's style (bespoke branches already exist in
  `scopeCondition` for `students`/`guardians`/`activityRecords`), easy to
  reason about and test in isolation. Costs some duplication between the
  two multi-learner resource types, which is acceptable — they have
  different policies (§11) and shouldn't share one code path anyway.
- **C — Generic scope graph / policy engine.** Evaluated and rejected — see
  §9.
- **D — Query-side membership EXISTS check.** Authorize by testing
  participant-membership existence against the caller's existing
  single-learner scope, inside the query itself rather than in application
  code after a full fetch.

**Decision: B, implemented using D's query shape.** A small,
resource-specific function per multi-learner resource type (matching the
existing `scopeCondition` switch-branch style, additive — a new branch, not
a rewrite of any existing branch), whose SQL shape is a bounded, set-based
membership check: "does at least one row in this session's/cohort's
membership relation satisfy the caller's existing single-learner scope
condition" — conceptually an `EXISTS (SELECT 1 FROM
<membership-relation> WHERE <existing per-student scope>)`, reusing
`STUDENT_SCOPE_SUBQUERY`'s existing shape rather than inventing a new one.
This is explicitly the "new scoping shape for multi-student collections"
E3A's §45 already specified as a requirement — this document is where that
requirement gets designed. No SQL is written here; this is the query's
conceptual shape only.

Correctness/testability/cost comparison: A and C cost more design surface
for no behavioral gain at current scale (two resource types). D's
EXISTS-based check composes directly with existing indexes on the
membership relation's foreign keys (§19) and stays bounded regardless of
session/cohort size, unlike a naive "fetch all members, filter in
application code" approach, which Task 12 explicitly rules out (same
principle C1 already follows — filter at the query, not the UI).

---

## 9. Do not turn C2 into ABAC

Explicitly evaluated and rejected: a full ABAC engine, authorization DSL, or
generic resource graph. Tuition360 already has mature RBAC (permission
layer) plus explicit, hand-written domain authorization (scope layer,
`scopeCondition`'s switch statement) — a proven pattern this project has
stress-tested through P6B/E1A/E2A/E3A without needing anything more
expressive. Two new resource types needing one new scoping *shape* (§8) is
not evidence a generic engine is warranted; it's evidence for one more
switch branch plus one or two resource-specific functions, matching what
already exists. Revisit only if a third structurally-different multi-party
resource type appears (E4+) and the resource-specific-function approach
starts visibly duplicating logic across three or more call sites.

---

## 10. Read vs mutation authorization

Never conflated. Read access (§5/§8) answers "may this actor see this
resource." Mutation authority is evaluated per operation, independently:

| Operation | Authorization |
|---|---|
| Read shared `DeliverySession` | §5 ANY-participant scope check |
| Create `DeliverySession` | Existing `lessons.manage`-equivalent permission (matches E3A §38's own conclusion — creating one is conceptually "start/record a lesson") + creator must have single-learner scope over the initial participant set (cannot create a session whose only member is a learner outside your scope) |
| Add participant | Permission to manage the session AND single-learner scope over the learner being added (never "any centre staff can attach any learner to any session they can see") |
| Remove participant | Same as add, plus the invariants in §12 |
| Begin/complete delivery | Existing session-level permission; never grants access to any newly-visible individual data — that stays gated by §7's unchanged single-learner primitive |
| Write `IndividualLearningRecord` | Existing single-learner mutation authorization, unchanged, **plus** a participant-membership precondition (§14) |

A caller with ANY-participant read access to a session is never
automatically granted mutation authority over its participant list or over
any individual record — those are separate checks, each independently
scoped.

---

## 11. Participant mutation — invariants

Derived from E3A's own lifecycle decisions (§31-§33: `DeliverySession`
creation is one atomic write; completion is a separate atomic transition),
not invented independently:

- **Before delivery begins:** participant membership may change, subject to
  §10's add/remove authorization.
- **After delivery begins:** membership becomes constrained. A participant
  present when an `IndividualLearningRecord` already exists for them cannot
  be silently detached — E3A §37's compatibility rule already ties
  `IndividualLearningRecord` existence to `(DeliverySession, member
  enrolment)`, so removing a participant with an existing record would
  orphan that record's authorization story (who may now see it, if the
  session's membership no longer includes them).
- **After session completion:** membership is immutable. E3A §31/§32
  already treats `DeliverySession` completion as a terminal fact about the
  session distinct from any one member's own completion; reopening
  membership after that point would let a mutation retroactively change who
  could always have seen historical per-member data, which is exactly the
  "changing participants exposes historical data to another learner" risk
  Task 10 names. **Invariant: a completed session's participant set is
  append-only-never** — no add, no remove, full stop.

---

## 12. IDOR threat model

| # | Attack | Expected rejection |
|---|---|---|
| 1 | Request `DeliverySession` by another learner's session ID | ANY-participant EXISTS check (§8) returns false → 404, same shape as today's by-ID rejection |
| 2 | Request `IndividualLearningRecord` under wrong learner | Existing single-learner `scopeCondition`, unchanged → 404 |
| 3 | Attach another learner to a session via guessed enrolment ID | §10's add-participant check requires single-learner scope over the target learner → rejected |
| 4 | Detach a learner from a completed session | §11 immutability invariant → rejected regardless of permission |
| 5 | Access a cohort through a participant ID the actor can see | §11-equivalent for `Cohort` (§16) — ANY-member access to the cohort row does not imply access to every member's individual data (§6's separation) |
| 6 | Enumerate shared session IDs | Same posture as today's by-ID lookups: no ID-existence side channel — a session outside scope returns identical 404 to a nonexistent one |
| 7 | Access a shared resource while only one participant is accessible | Expected success at the session level (§5's Option 1 by design), but the returned roster/individual data is filtered down to just that one participant — never the full roster |
| 8 | Access individual observations from another participant via the shared session | Structurally impossible per §6 — observations never live on the session row, only on the independently-scoped `IndividualLearningRecord` |
| 9 | Route nesting manipulation (`/students/A/...resourceBelongingToB`) | §13 rejects student-nested URLs for multi-learner resources entirely; a `DeliverySession`/`Cohort` is never addressed relative to one student's URL, removing this attack surface structurally |
| 10 | Cross-centre resource ID (future org model) | Out of scope — no organization model exists yet; noted as a residual risk for whichever future session introduces one (§20 threat model) |

---

## 13. Query-side enforcement

Preserves C1's founding principle: filter at the query, never "load
everything, filter in the UI." The multi-learner EXISTS check (§8) and the
per-member independent re-filter (§5/§6) are both query-side, bounded
operations — the roster/individual-data read for a session is shaped as "the
existing single-learner scope condition, applied independently to each
member row," not "fetch the full roster, then filter in application code."
Index implications: the membership relation needs an index on its
session/cohort-id foreign key (for the "load this session's members" join)
and its learner-id foreign key (for the EXISTS check to compose efficiently
with `STUDENT_SCOPE_SUBQUERY`) — mirroring every existing enrolment-scoped
index pattern in this codebase. No SQL/index is written here; this is the
conceptual shape only.

---

## 14. Resource nesting

Student-nested URLs (`/students/:studentId/...`) remain appropriate only
for genuinely single-learner resources. `IndividualLearningRecord` may stay
learner-contextual (e.g. reached via an enrolment/student route) because it
*is* single-learner by construction. `DeliverySession` and `Cohort` must
**not** be forced under one arbitrary member's URL — they are identified
independently (`/delivery-sessions/:id`, `/cohorts/:id`), which is also
what removes IDOR attack #9 above structurally rather than by convention.

---

## 15. Individual record security

`IndividualLearningRecord` invariants (this is where "must remain strongly
learner-bound" is made precise):

- Exactly one learner per record.
- Belongs to exactly one `DeliverySession`.
- The learner must be a participant of that session at write time —
  E3A §37's compatibility rule already requires this; C2 makes it an
  authorization precondition, not just a domain-validation rule: a mutation
  attempting to write a record for a `(session, learner)` pair where the
  learner is not a participant must fail closed (§17), independent of
  whether domain validation would also catch it.
- Never reassignable to another learner after creation.
- Never readable through another learner's identity or scope.
- No cross-participant observation ever appears in a response scoped to a
  different learner — enforced by construction (§6): there is no query
  shape that returns multiple learners' `IndividualLearningRecord`s as one
  undifferentiated collection; every read applies the existing C1
  single-learner filter independently, per record.

This resource continues to use C1's existing single-learner primitive,
completely unchanged — it is the one place in this whole design where
nothing new is introduced.

---

## 16. Shared session security

Already covered by §6's principle (apply it field-by-field only if a
specific field's classification is ever ambiguous, not as a checklist to
exhaustively complete now). The one structural rule worth restating: no
future field addition to `DeliverySession` may store per-learner narrative,
score, or observation data, even "temporarily" or "for convenience" — that
is a permanent constraint on the entity's shape, not a one-time review.

---

## 17. Cohort security

`Cohort` is not assumed to share `DeliverySession`'s policy. A cohort
persists a standing roster (participant list, programme, educator
assignment) — arguably more sensitive than one delivery event, since it
reveals ongoing group membership rather than a single session's attendance.
Evaluated separately: ANY-member access still governs whether the `Cohort`
row itself (its existence, programme, assigned educator) is visible, but
the **roster** returned alongside it is independently filtered per §5/§6 —
an actor with access to only one of four cohort members sees a roster of
one, never four. This mirrors `DeliverySession`'s roster-filtering rule
exactly, but is stated as its own decision because `Cohort` and
`DeliverySession` are structurally distinct entities (a standing roster vs.
a point-in-time event) and a future session could legitimately decide they
need different policies without this document having conflated them.

---

## 18. E2 (staff assignment) interaction

E2A's central decision (§20: "no route-guard/permission predicate reads
`StaffAssignment`") is preserved without exception. C2's authorization
primitives (§8, §10) never read or evaluate `StaffAssignment`/
`CohortAssignment` — assignment remains descriptive/operational context
only. This is a deliberate design constraint, not an oversight: it keeps
C2's authorization surface exactly two layers (RBAC permission + scope),
identical to C1's shape, and leaves room for E2's assignment data to
participate later (§19) only via an explicit, separate future product
decision — never by C2 quietly reading it today.

---

## 19. Future row-level teacher scoping compatibility

Stress-tested against both futures named in the task:

- **Model A (current):** centre-wide permission + existing teacher
  student-scope subquery. C2's primitives (§8) are built directly on top of
  this — the EXISTS check literally reuses `STUDENT_SCOPE_SUBQUERY`'s shape.
  Works today with zero new product decisions.
- **Model B (future, assignment-aware row-level):** if a future session
  decides teachers should be scoped to `StaffAssignment` rather than
  `STUDENT_SCOPE_SUBQUERY`, C2's design does not need to change shape — §8's
  primitive is defined generically as "does at least one member satisfy the
  caller's existing single-learner scope condition," where "the caller's
  existing single-learner scope condition" is whatever C1 (or its Model-B
  successor) defines it to be at that time. C2 does not hardcode
  `STUDENT_SCOPE_SUBQUERY` as a load-bearing dependency, only as today's
  concrete instantiation of "the existing scope condition." This is the
  property that makes Model B non-impossible without requiring it now.

---

## 20. Admin behavior

CENTRE_ADMIN/SUPER_ADMIN (`{kind:"full"}`) continues to see everything,
unchanged. Per Task 19's explicit instruction, the test matrix (§23) never
relies on admin-only fixtures to prove the multi-learner primitive works —
every multi-learner test case is built with restricted (`teacher`-scoped)
actors specifically because full-scope callers would trivially pass and
mask a broken restrictive-path implementation.

---

## 21. Parent/token isolation — explicit proof this stays separate

This is the boundary that has received the most scrutiny in this project,
and C2 is designed to never touch it. The proof, not merely the assertion:

1. **Structural separation, already true today (§2):** `worker/parent-report.ts`
   is the only caller of `findParentReport`/`recordParentDecision`, both of
   which authorize purely by hashed-token lookup against
   `report_version_id`/`student_id`/`guardian_id`. Neither function calls
   `scopeCondition`, and the repository instance in that file is
   constructed with `FULL_ACCESS_SCOPE`, not a `Tuition360AccessScope`
   derived from any caller identity. C2's new primitives (§8) are defined
   as additional branches/functions consumed only by
   `D1EduTrackRepository` methods reached from the **staff-facing**,
   JWT-authenticated route surface (`route-guard.ts` → `t1-api.ts` and
   siblings) — never from `parent-report.ts`.
2. **Design constraint stated explicitly, not left implicit:** any future
   implementation of §8's primitives must not be imported into, referenced
   from, or made reachable through `worker/parent-report.ts`. This document
   places that constraint on record so a future implementing session
   inherits it as a hard rule, matching this project's standing prohibition
   on modifying that file's access model.
3. **No new guardian-facing surface for multi-learner resources.** E3A §45
   already established, by construction (no guardian FK anywhere in the new
   tables, confirmed by reading the schema sketch, not assumed) and by
   explicit rule (report generation reads only the subject enrolment's own
   individual record and the session's shared context fields — **never**
   the membership list) that a `ReportVersion` never joins to
   `CohortMembership`/session-participant data. C2 adds nothing that
   changes this: `DeliverySession`/`Cohort` are simply never in the set of
   tables a report-generation query, or the token-authorized parent-report
   path, is allowed to reach. The parent boundary therefore isolates not
   just by *mechanism* (token vs. scope) but by *reachability* — there is
   no data path from a multi-learner resource into anything the parent
   token can retrieve.
4. **What would violate this (named so it's checkable later):** any future
   code change that (a) has `parent-report.ts` construct a scope other than
   `FULL_ACCESS_SCOPE`, (b) has `findParentReport` join to
   `CohortMembership`/`DeliverySession`, or (c) has any future
   `ReportVersion`-generation code read session/cohort membership. None of
   these exist today; this document requires that any future E3/C2
   implementation session re-verify all three remain false before shipping.

---

## 22. Audit

Security-relevant events worth recording, chosen to avoid event explosion
(Task 21's own caution): `delivery_session_created`, `participant_added`,
`participant_removed`, `individual_record_created`. Each must answer who
changed membership, when, which learner, and which shared resource —
mirroring the existing `createAuditLogger` shape already used for
`PARENT_DECISION_RECORDED` (`worker/parent-report.ts:102-131`) and other
existing audit events. No new audit *category* is introduced; this reuses
the existing audit mechanism with new event names.

---

## 23. Data model implications (conceptual — no SQL/migrations)

E3A's sketch: `delivery_sessions`; `delivery_session_participants
(deliverySessionId, studentId)`; `individual_learning_records
(deliverySessionId, studentId, ...)`. For C2's authorization to compose
efficiently: an index on the participant table's `deliverySessionId` (roster
loads) and on its `studentId` (the EXISTS-based scope check, §8/§13) would
be needed; a uniqueness constraint on `(deliverySessionId, studentId)`
prevents duplicate participant rows, which would otherwise let a
participant-count-based heuristic (if one were ever added) be gamed. This
section states requirements for a future implementing session; it defines
no migration.

---

## 24. Consistency rules

- Participant unique per session (one row per `(session, learner)`).
- `IndividualLearningRecord` unique per `(session, learner)` — matches
  E3A §37's own idempotence rule.
- `IndividualLearningRecord`'s learner must be a participant of its session
  — enforced as both a domain-validation rule (E3A) and an authorization
  precondition (§15/§17 of this document).
- Cross-learner attachment (record pointing at a learner outside the
  session's participant set) is prohibited.
- Completed session's participant set is immutable (§11).
- Learner deletion (if it ever exists) must not silently orphan historical
  records into an unresolvable scope — see fail-closed behavior (§17 below).

---

## 25. Authorization API design (conceptual signatures, no code)

Preference: APIs that make unsafe use difficult, never a boolean a caller
can forget to apply. Conceptually:

- A single-learner path continues exactly as today — no new API, no
  renaming, `scopeCondition`'s existing single-learner branches untouched.
- A multi-learner read path is expressed as a function whose **return
  shape already carries the per-member filter applied** — never a raw
  roster plus a separate "now go filter it yourself" step a caller could
  skip. This is the concrete way §5/§6/§8's "independently filtered, never
  fetched unfiltered and trusted to the UI" requirement gets enforced by
  the shape of the interface, not by caller discipline.
- A participant-mutation path takes the caller's scope and the target
  learner explicitly, and internally re-derives both "does the caller have
  single-learner authority over this specific learner" and "does §11's
  immutability invariant currently hold for this session" — it does not
  expose two separately-callable checks that a caller could invoke in the
  wrong order or skip one of.
- Naming avoided deliberately: this document does not commit to
  `authorizeMultiLearnerResource`/`resolveAllowedLearnerIds`-style names
  verbatim (Task 24's own caution) — a future implementing session should
  name these to fit the existing `scopeCondition`/`resolveAccessScope`
  vocabulary already in the codebase, not invent a parallel naming scheme.

---

## 26. Fail-closed behavior

| Condition | Required behavior |
|---|---|
| Missing participant relation for a session/cohort | Treat as zero members → no learner's scope can satisfy the EXISTS check → resource not visible to any `teacher`-scoped caller (still visible to `full` scope, matching every existing C1 resource's behavior) |
| Corrupt participant relation (e.g. references a nonexistent learner) | Fail closed for that row — never treated as "matches everyone" or "matches no filter" |
| Empty participant set | See §27 — resolved explicitly, not left ambiguous |
| Unknown resource type/ID | 404, matching every existing by-ID lookup's behavior today |
| Inconsistent `IndividualLearningRecord` (learner not actually a participant) | Reject the read/write; never surface the record under a mismatched scope |
| Unresolved learner scope (a learner ID that itself doesn't resolve inside the caller's scope) | That specific member is excluded from any roster/aggregate the caller receives, never causes the whole request to silently expose everyone (matches §5/§6's per-member independence) |

---

## 27. Empty session

Can a `DeliverySession` exist with zero participants? Per E3A's own
lifecycle (§26/§31-§33, draft-before-first-participant is a legitimate
prepared state), yes — a draft/prepared session may exist before its first
participant is added. **Scoping consequence:** with zero members, the ANY
EXISTS check (§8) is vacuously false for every `teacher`-scoped caller, so
a draft session with no participants yet is visible only to `full`-scope
callers until at least one participant is added — this is a direct, correct
consequence of §26's fail-closed table, not a special case requiring new
logic. The creating teacher's own subsequent add-participant call is itself
governed by §10's mutation authorization, which does not depend on the
session already being readable.

---

## 28. Performance

Query pressure areas (Task 27): Student360 (one member's own session/cohort
context — no fan-out, per E3A §46), cohort view (batch-loaded roster +
per-member record summaries in one query, not N+1, per E3A §46's own flagged
risk), session view, Work Queue (§30), learner history. Authorization
correctness comes first, but §8's chosen shape (bounded EXISTS check,
reused index pattern) is already the performance-safe shape — no
per-participant N+1 authorization check is introduced, because the EXISTS
check evaluates the whole membership set in one query rather than one call
per member.

---

## 29. Cache/projection safety

No caching is implemented here (out of scope). Documented risk for a future
session: any future projection/cache that aggregates student data (none
exists today) must not pre-compute a `DeliverySession`/`Cohort`'s "visible
to" set independently of a live scope evaluation — a cached roster
projection built once under `full` scope and later served to a
`teacher`-scoped caller without re-filtering would reintroduce exactly the
"fetch unfiltered, trust something else to filter" failure mode §5/§6/§8
exist to prevent. No projection currently exists that could do this;
flagged so a future caching session inherits the constraint.

---

## 30. Search

Future global search finding `DeliverySession`/`Cohort` results must apply
the same §8 scope check as any direct read — a search result is a read, not
a privileged shortcut. No search result may become a side-channel: search
must not reveal a session/cohort's existence, its membership, or an
inaccessible learner's association with it, to a caller who could not
otherwise read that resource. Concretely: the search index/query itself
must apply the ANY-participant EXISTS filter before returning a hit, not
filter results after the fact in application code (same query-side
principle as §13).

---

## 31. Work Queue

E3 group-delivery work items should be **session-level**, not duplicated
per learner (matches E3A §41/§46's own conclusion that this is a
performance improvement, not merely neutral). Authorization on a queue item
must mirror the underlying resource exactly: a session-level queue item is
visible under §5's ANY-participant policy, but per §6, it must never
surface participant names/details the viewing actor's own scope wouldn't
independently permit — the queue item may say "group session for 3
learners," never list learners outside the actor's scope by name.

---

## 32. Reporting/insights

Centre-wide aggregates (participant counts, cohort metrics, session counts)
are fine under the current `full`/centre-wide permission model — Insights
already operates centre-wide today and this document introduces nothing
that changes that. Documented for a future row-level-restricted world
(Model B, §19): if teacher-level Insights are ever scoped, cohort/session
aggregates would need the same per-member independent filtering §6/§8
already establish for direct reads — an aggregate count is still a read of
underlying learner data and must not become a way to infer membership the
direct read path would deny. No implementation here.

---

## 33. Test harness implications

The generic Test Harness (Level 3) is not changed. Application-level
authorization fixtures for a future implementing session, sketched
conceptually: an actor with an explicit allowed-learner set (e.g. "Actor A:
learners 1,2"; "Actor B: learner 3"), a `DeliverySession` fixture with an
explicit participant set (e.g. learners 1,2, or a mixed set 2,3 spanning two
actors' scopes). These fixtures live in Tuition360's own test files
(mirroring `tests/access-scope.test.mjs`'s existing `TAN_SCOPE`/`LIM_SCOPE`
pattern), never baked into the shared harness package.

---

## 34. Security test matrix

**Single learner** (regression-proving C1 is untouched):
1. Allowed learner's own resource read succeeds.
2. Disallowed (other teacher's) learner's resource read fails (404).
3. Wrong nested-student-URL combination fails.

**Multi-learner:**
4. ANY-accessible shared session (actor has scope over ≥1 of 3 participants)
   read succeeds.
5. Zero-overlap shared session (actor has scope over none of the
   participants) read fails.
6. Mixed-access participant set (actor has scope over exactly 1 of 2
   members) — session read succeeds, but the returned roster/individual
   data contains exactly the one accessible member, never both.
7. Guessed `DeliverySession` ID (well-formed, but belongs to a fully
   inaccessible participant set) fails, indistinguishable from a
   nonexistent ID.
8. Guessed `Cohort` ID — same as 7.

**Individual record:**
9. Own allowed learner's `IndividualLearningRecord` read succeeds.
10. Another (still-in-scope-session, but out-of-actor-scope) participant's
    record fails.
11. Wrong `(learner, session)` pairing (learner real, session real, but not
    actually linked) fails.

**Participant mutation:**
12. Unauthorized add (target learner outside actor's scope) rejected.
13. Unauthorized remove rejected.
14. Cross-student attachment (adding a learner ID that belongs to a
    different, unrelated enrolment record) rejected.
15. Post-completion mutation (add or remove on a completed session)
    rejected regardless of permission (§11).

**Integrity:**
16. Orphan participant (references nonexistent learner) fails closed.
17. Corrupt `IndividualLearningRecord` (learner not actually a participant)
    fails closed.
18. Empty session (zero participants) handled per §27, not crashing or
    defaulting to visible.

**Search/queue:**
19. Inaccessible shared resource does not appear in search results.
20. A queue item for a session with mixed-scope membership never leaks an
    inaccessible learner's name/details through its summary.

---

## 35. Mutation testing plan

Matching the rigor `docs/M3_MUTATION_TESTING_REPORT.md` set for C1 itself —
specific rule, specific weakening, specific expected-failing test, specific
reasoning about why the existing (pre-C2) suite would not have caught it.
This is a **plan** for a future implementing session, not an executed
report (no test code exists yet — design-only session):

| Mutant | Rule | Weakening | Expected kill |
|---|---|---|---|
| **C2-M1** | ANY-participant EXISTS check (§8) | Replace the EXISTS-over-membership check with an unconditional pass (equivalent to today's `1=1` default-branch behavior) | Matrix test 5 (zero-overlap session must fail) starts passing when it shouldn't — the mutant is caught only by a test that constructs a session whose participants are *entirely* outside the actor's scope; a fixture where at least one participant happens to overlap would not catch this, mirroring M3's own note that thin coverage from convenient fixtures is a named risk |
| **C2-M2** | ALL→ANY semantics boundary (§5) | Change the EXISTS check's semantics from ANY to requiring ALL participants in scope | Matrix test 4 (ANY-accessible session with only partial overlap) starts failing when it should pass — this specifically requires a mixed-scope fixture (test 6's own construction), since a fixture where the actor happens to have scope over every participant would not distinguish ANY from ALL |
| **C2-M3** | Per-member independent re-filter (§6/§25) | Return the full unfiltered roster/individual-data set once ANY-access to the session is established, instead of re-filtering each member independently | Matrix test 6 (mixed-access participant set) starts returning the out-of-scope member's data — this is the single highest-value mutant in this plan, since it's the exact failure mode this whole document's information-separation design exists to prevent; a test that only checks the session-level read succeeds/fails (tests 4/5) without also asserting on roster *contents* (test 6) would not catch it |
| **C2-M4** | Participant/session consistency check (§15/§24) | Remove the "learner must be a participant of the session" precondition on `IndividualLearningRecord` writes | Matrix test 11 (wrong learner/session pairing) starts succeeding — mirrors M3's own M16 (review↔enrolment cross-resource ownership), same failure class, different resource pair |
| **C2-M5** | Post-completion immutability (§11) | Remove the completed-session guard on participant add/remove | Matrix test 15 starts succeeding — this specifically needs a fixture that completes a session *before* attempting the mutation; a test suite that only exercises add/remove on draft sessions (never completed ones) would not catch it, matching M3's own M9 "equivalent mutant" caution: verify this guard is not accidentally redundant with some other check before treating a survival as a real gap |
| **C2-M6** | Fail-closed on corrupt relation (§26) | Change "corrupt participant relation fails closed" to "corrupt relation defaults to visible" | Matrix test 16/17 start succeeding when they should fail — requires a fixture that deliberately corrupts a participant/record relation, not merely an absent one, matching M3's own distinction between "no test ever constructed this input" (the real gap class M6/M15 found) vs. a genuinely redundant guard |

A future implementing session must run these against real code exactly as
M3 did (one mutant live at a time, fully restored before the next, real
HTTP/JWT/SQLite path for at least the EXISTS-check and consistency-check
mutants — mirroring M3's own M11/M12/M15 "real-path mutants" requirement
for the highest-value rules), and treat any survival the way M3 treated
M6/M15/M10: either a genuine gap requiring a new regression test, or a
verified equivalent mutant (M9's standard: confirmed by reading the guard
logic, not assumed from survival alone).

---

## 36. C1 migration strategy

C1 is **not replaced**. It continues protecting every single-learner
resource exactly as today, completely unchanged. C2 adds one narrow,
additive branch to the existing `scopeCondition` switch (§8) plus a small
number of resource-specific functions for the two new multi-learner
resource types — a strict superset, not a reinterpretation. This layered
model is viable precisely because C1's existing assumptions still hold for
every resource except the two E3A introduces; nothing in this document asks
any existing resource to move category (§7's matrix confirms this).

---

## 37. Rollout order (hard gate)

1. **C2.1** — the security primitive itself (§8), implemented and reviewed
   with the same rigor as C1's original fix (`c73497c`).
2. **C2.2** — independent authorization tests (§34) passing, including the
   mutation-testing plan (§35) executed and every mutant killed or verified
   equivalent.
3. **Only then:** E3's shared `DeliverySession` read path may ship.
4. Then, in order: participant mutation (§10/§11), individual records
   (§15), cohorts (§17).

**No shared-resource production route may precede C2.2.** This is
non-negotiable, matching E3A §45's own framing of this as a hard gate, not
a recommendation.

---

## 38. Non-goals

- No ABAC/policy engine/authorization DSL (§9).
- No teacher row-level ownership introduced now (§19 keeps this possible
  later, without requiring it).
- No change to `StaffAssignment`'s non-authorizing status (§18).
- No change to the parent-report token boundary (§21).
- No schema, migration, or production code change of any kind.
- No implementation of E1/E2/E3/cohorts/`DeliverySession`.
- No modification of `reusable-auth` or Zeren Foundation packages.
- No weakening of any existing IDOR protection.

---

## 39. Threat model

- **Asset:** learner data and shared-delivery context.
- **Attacker:** an authenticated but over-reaching staff actor (a
  `teacher`-scoped caller attempting to see or mutate rows outside their
  scope) — not an unauthenticated attacker (the permission layer already
  excludes those) and not a compromised admin (out of scope, same as C1).
- **Attacks:** ID enumeration/guessing (§12 #6-8), route manipulation
  (§12 #9), participant manipulation (§12 #3-4, §11), mixed-scope
  disclosure via partial roster access (§12 #7-8, §35 C2-M3), search
  leakage (§30), work-queue leakage (§31).
- **Controls:** RBAC (unchanged, §2), single-learner scope (unchanged,
  §2/§7), the new multi-learner EXISTS-based scope (§8), per-member
  independent re-filtering (§6/§25), participant integrity invariants
  (§11/§24), query-side enforcement (§13), fail-closed defaults (§26),
  audit trail (§22).
- **Residual risks, explicitly documented:** (a) cross-centre/organization
  isolation is not addressed because no organization model exists yet
  (§12 #10) — a future session introducing one must re-run this threat
  model; (b) Model B (assignment-aware row-level scoping) is not
  implemented, so today's `teacher`-scope remains centre-staff-wide within
  a learner's visibility, unchanged from C1 — this is an accepted,
  pre-existing posture, not a new risk C2 introduces; (c) the mutation-plan
  mutants (§35) are a plan, not executed verification — until a future
  session runs them, C2's test coverage strength is unproven, matching
  exactly the caveat M3 itself states about its own scope.

---

## 40. Formal security invariants

1. Every single-learner resource resolves to exactly one learner — C1,
   unchanged.
2. Every multi-learner resource has an explicit, queryable participant
   relation — never an implicit or inferred membership.
3. Every `IndividualLearningRecord`'s learner must be a participant of its
   `DeliverySession` — enforced as an authorization precondition, not just
   a domain-validation rule.
4. Authorization never infers scope from a URL path alone (§14) — resource
   IDs are independently re-verified against the caller's scope at the
   query layer, for every resource type, single- or multi-learner.
5. A resource ID never bypasses its learner/resource association — a
   foreign or corrupt ID always fails closed, never defaults to visible.
6. Ambiguous or corrupt scope state fails closed (§26), never open.
7. The parent-token access path remains structurally isolated from every
   C2 primitive (§21) — provably, not merely by convention.
8. Educational assignment (`StaffAssignment`/`CohortAssignment`) never
   implies authorization (§18) — preserved from E2A without exception.
9. A caller's ANY-participant access to a multi-learner resource never
   grants access to any individual participant's data beyond what that
   caller's own single-learner scope already independently permits (§6).
10. A completed `DeliverySession`'s participant set is immutable (§11).

---

## 41. Implementation readiness

C2 is sufficiently designed for a future implementation session to build
from: the primitive's shape (§8), its query semantics (§13), its
information-separation contract (§6), its fail-closed rules (§26), its test
matrix (§34), and its mutation-testing plan (§35) are all concrete. What
remains genuinely open for that future session (not blocking this
document's completion, but real work): the exact resource-specific function
names/signatures (§25 deliberately declines to commit to names), the actual
schema/migration for the participant relation (§23, explicitly deferred —
migration-gated per this arc's standing constraint), and running the
mutation plan against real code once it exists. C2 itself may include
application/security code that does not require a schema change (the
scoping functions themselves could in principle be written and unit-tested
against a hypothetical membership shape before the real tables exist), but
that implementation is explicitly **not** undertaken in this session.

---

## 42. Decision register

| # | Context | Decision | Rationale | Trade-off |
|---|---|---|---|---|
| 1 | Shared-resource read policy | ANY-participant access, composed with strict information separation (§5/§6) | Matches realistic teacher workflows; safe because personal data never lives on the shared row | Requires disciplined field placement on every future `DeliverySession` field addition (§16) |
| 2 | `DeliverySession` access semantics | ANY-participant for the session row; per-member independent re-filter for anything nested | Session-level metadata is low-sensitivity by design (§6); per-member data stays fully protected | Two-part policy is slightly more to implement correctly than a single check |
| 3 | `Cohort` access semantics | Same shape as `DeliverySession` (ANY + independent re-filter), but decided independently, not inherited | A standing roster is more sensitive than one event; future sessions may diverge without reopening this one | None significant at current scope |
| 4 | C1 vs C2 layering | C2 is additive; C1 untouched (§36) | Preserves a proven, tested boundary; minimizes regression risk | Two scoping mechanisms to maintain long-term instead of one unified one |
| 5 | Information separation | Personal/individual data never on the shared row (§6) | Makes ANY-access safe by construction; reduces authorization complexity to "is this row centre-safe" | Requires every future field addition to be checked against the principle |
| 6 | Participant mutability | Free before delivery, constrained during, immutable after completion (§11) | Matches E3A's own lifecycle; prevents retroactive exposure via membership changes | Cannot correct a mistaken participant list after completion without a separate correction mechanism (not designed here) |
| 7 | Empty-session handling | Vacuously scoped to `full` access only until first participant added (§27) | Direct, correct consequence of fail-closed rules; no special-case logic | Draft sessions are invisible to the teacher who is about to staff them until they add a participant — acceptable, matches creation-then-add workflow |
| 8 | Assignment vs. authorization | `StaffAssignment`/`CohortAssignment` never read by any authorization check (§18) | Preserves E2A's decision exactly; avoids a second, parallel authorization surface | Assignment-aware access remains a future, undesigned feature |
| 9 | Row-level future compatibility | Primitive defined generically over "the caller's existing single-learner scope condition," not hardcoded to today's subquery (§19) | Keeps Model B possible later without requiring it now | Slightly more abstract primitive definition today |
| 10 | Query-side strategy | Bounded EXISTS-style membership check, reusing existing subquery shape and index patterns (§8/§13) | Matches C1's own query-side-filtering principle; avoids N+1 and unbounded fetches | None significant |
| 11 | Rollout order | C2.1 → C2.2 (tests+mutation plan green) → E3 shared-resource routes, hard gate (§37) | Matches E3A's own hard-gate framing; prevents shipping an unverified security primitive | Delays E3's group-delivery read path until C2 is fully implemented and tested |

---

## 43. Release impact

**FROZEN LOCAL RC REMAINS VALID.** The current RC contains no
`DeliverySession`/`Cohort`/multi-learner resource of any kind — nothing in
this document identifies a vulnerability in *shipped* code. C1's own
implementation was re-verified against source in §2 and found intact; no
independent C1 defect was discovered. This is a forward-looking security
prerequisite for a not-yet-implemented E3 feature, exactly as E3A framed
it, not a correction to current production code.

---

## Related documents

- `docs/product/E3_COHORTS_GROUP_DELIVERY.md` — §45 named this document as
  a required prerequisite; this document designs what §45 specified as a
  requirement without implementing it.
- `docs/product/E2_EDUCATOR_STAFF_ASSIGNMENT.md` — §20's assignment/
  authorization independence decision, preserved without exception (§18 of
  this document).
- `docs/M3_MUTATION_TESTING_REPORT.md` — the rigor standard §35's mutation
  plan is held to.
- `worker/repositories/d1-edutrack-repository.ts` — `scopeCondition`/
  `STUDENT_ID_SCOPED_COLLECTIONS`, the C1 mechanism this document extends
  additively and never modifies.
- `worker/integration/access-control/access-scope.ts`,
  `worker/integration/access-control/route-guard.ts` — the permission/scope
  layering this document's primitives compose with.
- `worker/parent-report.ts` — the isolated token-based boundary §21 proves
  stays untouched.
