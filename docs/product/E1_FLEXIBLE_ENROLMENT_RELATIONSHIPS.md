# E1A — Flexible Enrolment Relationships: Product + Technical Design

Status: **design only. No production code, schema, or migration was changed
to produce this document.** Every non-trivial claim below cites the actual
file/line it was verified against in this repository on branch
`claude/e1a-flexible-enrolment-design`, off `main` at commit `b7489e97`
(`git log -1`). Where P6B's own citations (commit `58e7589`) were
re-verified against the current tree, they matched exactly — the codebase
has not drifted on this surface between P6B and this session.

This document builds on and narrows `docs/product/LEARNING_OPERATIONS_DOMAIN_MODEL.md`
("P6B") — it does not restate P6B's full domain-model analysis (provider-type
stress test, educator model, group-delivery discussion), only the parts
load-bearing for E1 itself. Where this document reaches a different
implementation conclusion than P6B's own roadmap sketch (P6B §L), that is
flagged explicitly with the reasoning, per this session's brief: P6B's
four-kind taxonomy sketch was a *definition-only* roadmap note, not an
implementation commitment, and this session's mandate is to re-evaluate it
specifically for what should actually be built.

---

## 1. Problem

Not "support multiple curricula" — that framing is too vague to build
against. The actual problem has five distinct parts, and the current model
(§2 below) already handles some of them correctly and none of them
completely:

1. **Concurrent learning** — a learner doing two genuinely unrelated
   programmes at once (Maths + Science) needs both represented as equally
   "now," not one arbitrarily picked as current and the other demoted.
2. **Planned progression** — a learner's *next* programme can be decided
   while their *current* one is still running, without that decision being
   mistaken for the next programme having already started.
3. **Commencement eligibility** — approving/planning a successor is not the
   same fact as that successor being allowed to begin lesson delivery. The
   system must be able to hold "this enrolment exists and is known" and
   "this enrolment may not yet be delivered against" as two independently
   true statements about the same row.
4. **Relationship provenance** — when two enrolments for the same learner
   coexist, the system must be able to say *why*: are they unrelated, or is
   one waiting behind the other? This must be explicit domain data, never
   inferred from curriculum name, code, or insertion order (per the task's
   explicit constraint and confirmed nowhere in current code does any
   name/code comparison drive enrolment behavior — `createEnrolment` and
   `createNextEnrolment` never read `CurriculumDefinition.name` or `.code`
   for behavioral decisions, only for display).
5. **Historical interpretation** — every enrolment created before E1 ships
   has no relationship metadata at all; the system must interpret that
   silence honestly (§10) rather than guessing a relationship that was
   never recorded.

## 2. Current behavior (Task 1 answers)

Recovered directly from code, not from prior documentation (P6B's own
citations were independently re-verified and matched exactly).

**1. Can a learner currently have multiple non-historical enrolments?**
Yes, structurally. `createEnrolment` (`app/services/edu-track-service.ts:654-684`)
performs no check against a student's other enrolments. No DB constraint
restricts this — the only unique indexes on `tuition360_enrolments` are on
`sourceScreeningId`, `previousEnrolmentId`, `sourceReviewId`
(`db/schema.ts:166-168`), none `studentId`-scoped.

**2. Can multiple enrolments currently be `in_progress`?**
Yes, for the same reason. `startEnrolment` (`edu-track-service.ts:1325-1430`)
only checks the *target* enrolment's own status, never whether the student
already has another `in_progress` row.

**3. What does `enrolled` mean today?**
A pre-delivery state: no `LessonSession` rows exist yet (only `startEnrolment`
creates them), so nothing lesson-related is reachable
(`assertOpenLessonContext`, `edu-track-service.ts:2143-2151`, requires
`status === "in_progress"`). Reviews may already be scaffolded
(`createEnrolment` calls `scaffoldReviewsForEnrolment` at creation,
`:676`) but stay `due`/`scheduled`. Functionally `enrolled` and
`parent_accepted` behave identically — both are valid `startEnrolment`
starting states (`:1329`); they differ only in provenance (direct staff
creation vs. parent decision).

**4. What changes `enrolled` → `in_progress`?**
`EduTrackService.startEnrolment(enrolmentId)` only
(`edu-track-service.ts:1325-1430`) — an explicit staff action, never
automatic. It materializes lesson sessions from templates, sets
`status: "in_progress"`, fills `startDate`/`expectedCompletionDate`, and
backfills reviews if missing. `updateEnrolment` explicitly rejects a direct
`status: "in_progress"` write (`:756-758`, error message names
"Start delivery" as the required path) — `startEnrolment` is the sole
choke point every enrolment passes through before delivery.

**5. Does starting/completing a lesson affect enrolment status?**
No. `completeLesson` (`:1437-1536`) only mutates `LessonSession` rows and
never touches `database.enrolments`. Only `completeReview`
(`:1775-1910`), and only when `review.kind === "final_review"`
(`:1892-1896`), transitions an enrolment to `completed`. Completing every
lesson leaves the enrolment `in_progress` with no completion effect —
consistent with `docs/product/DECISIONS.md`'s "Final-review authority"
entry, which E1 does not touch.

**6. How is "current enrolment" determined today?**
`getStudentProgress` (`app/data/progress.ts:393-432`) filters a student's
enrolments to `isCurrentEnrolmentStatus` (`parent_accepted`/`enrolled`/
`in_progress`, `progress.ts:109-113`), then picks **exactly one** via
`compareEnrolments`/`currentStatusRank` (`:119-134`: rank `in_progress`(4) >
`enrolled`(3) > `parent_accepted`(2), tie-broken by newest `createdAt`).
Everything else non-historical becomes `pendingEnrolments`. Every consumer
goes through this single projection: `app/data/selectors.ts:354-356`
(`activeEnrolment()`), `:53-59` (`getStudentPrimaryAction`), `:462-521`
(`buildStudentRows`, drives the student list), `app/data/work-queue.ts:70,
167,172,178`, `app/data/insights.ts:98-111` (`buildJourneyStages`),
`app/components/Student360View.tsx:57,180`.

**7. Does any code incorrectly assume only one?**
Every consumer listed under Q6 assumes it, by construction, because the
projection they all read from (`getStudentProgress`) already collapsed to
one. Concretely: `Student360View.tsx:57-59` (`pendingEnrolments[0]` only —
a second concurrent enrolment is invisible), `selectors.ts:462-521`
(`buildStudentRows`, same), `work-queue.ts:167,172,178` (queue reference
dates derived only from `currentEnrolment`). This is **read/projection-layer
narrowness, not data corruption** — none of these crash or misrepresent
data that exists; they simply don't surface more than one enrolment.
`app/data/insights.ts`'s `buildCurriculumInsights` (`:127-158`) is the one
exception — it iterates `db.enrolments` directly, so curriculum-level
active counts are already correct under multiple concurrent enrolments;
only its per-student `buildJourneyStages` (`:98-111`) is singular.
`app/data/search.ts` has no enrolment-currency logic at all — not narrow,
just not enrolment-aware.

**8/9. `previousEnrolmentId` behavior and where it's set.**
Set only inside `createNextEnrolment`, at `:732`. No other write path sets
it — confirmed by direct grep across `worker/` and `app/services/`.
Unique-indexed (`db/schema.ts:167`, at most one successor per predecessor),
paired under a CHECK with `sourceReviewId` (`:180`: both null or both set).
Used for: idempotent re-creation lookup (`:711-717`), UI provenance display
(`EnrolmentDetailView.tsx:152-154`), and "next curriculum queued" detection
(`selectors.ts:65`: `nextCurriculumQueued = db.enrolments.some((item) =>
item.previousEnrolmentId === lastHistorical.enrolment.id)`).

**10. Does parent approval automatically create an enrolment?**
**No — for the screening path**, the `recommended`-status enrolment already
exists (created by `completeScreening`, `:950-968`, *before* any parent
decision); `recordParentDecision` (`:1047-1128`) and the public
guardian-token equivalent (`worker/repositories/d1-edutrack-repository.ts:2026-2107`)
only transition that existing row to `parent_accepted` — neither ever
inserts a new enrolment.
**For the progression path, there currently is no parent-approval step at
all.** `completeReview` hardcodes `recommendationCurriculumDefinitionId:
null, recommendationCurriculumVersionId: null` on every `curriculum_completion`
report it creates (`edu-track-service.ts:1861-1862`) — no recommendation is
ever attached to a completion report today, so nothing analogous to the
screening recommendation flow exists for progression. `createNextEnrolment`
is called directly by staff (no parent gate), and only after the predecessor
is already `completed` (`:691`).

**11. Can lessons begin immediately after parent approval?**
No. `parent_accepted` still has zero `LessonSession` rows. Only the
separate, explicit `startEnrolment` action creates them and opens delivery.

**12. Screening-created vs. progression-created — data-model differences:**

| Field | Screening-recommendation | Progression (`createNextEnrolment`) | Direct staff (`createEnrolment`) |
|---|---|---|---|
| Initial status | `recommended` | `enrolled` | `enrolled` |
| `sourceScreeningId` | set | — | — |
| `previousEnrolmentId`/`sourceReviewId` | — | both set | — |
| Reviews scaffolded at creation | No (backfilled later by `startEnrolment`) | Yes | Yes |
| Creation precondition | Screening reaches `completed` | Predecessor `completed` + its exact completed final review + exact finalized report (5 chained checks) | Published curriculum version + valid teacher |

Two secondary findings, not asked for but load-bearing for §12/§22 below:
`insights.ts:95`'s `ACTIVE_ENROLMENT_STATUSES` (`enrolled`,`in_progress`)
excludes `parent_accepted`, while `progress.ts:109-113`'s
`isCurrentEnrolmentStatus` includes it — a pre-existing terminology
inconsistency between the two modules, unrelated to E1, noted for §22/§29
but not something this session fixes (see §22, correctness-defect check).
And: `next_curriculum_recommended` is a declared activity type
(`app/lib/domain/types.ts:439`) that is **never emitted anywhere** in the
current codebase — the domain types already anticipated a recommendation
step for progression that was never wired up.

## 3. Terminology

- **Independent enrolment** — an enrolment with no relationship to any
  other enrolment. May coexist with any number of other enrolments for the
  same learner, immediately, with no ordering constraint.
- **Progression enrolment** — an enrolment whose delivery is intentionally
  sequenced after a specific predecessor enrolment for the same learner.
- **Predecessor** — the enrolment a progression enrolment is sequenced
  after.
- **Successor** — the progression enrolment sequenced after a given
  predecessor.
- **Start-eligible** / **commencement-eligible** — a derived (never
  persisted) fact: whether an enrolment may currently begin lesson
  delivery. See §7.
- **Approval** — the decision that a specific successor enrolment should
  exist for a specific predecessor. Distinct from **commencement** — the
  act of actually beginning lesson delivery. This is the central
  distinction the whole document turns on (§1.3, §6).

## 4. Relationship taxonomy (Task 3)

Re-evaluating P6B's four-kind sketch (independent, progression,
supplementary, replacement) specifically for what E1 v1 should implement,
against the standard "would this produce different runtime behavior, or
only a different label":

| Kind | Business meaning | Requires related enrolment? | May overlap in delivery? | Start condition | Completion behavior | Historical semantics | Reporting semantics | Example |
|---|---|---|---|---|---|---|---|---|
| **Independent** | Two unrelated learning engagements | No | Yes, always | Ordinary prerequisites only (unchanged from today) | Independent — each completes via its own final review | No cross-enrolment meaning | Counted separately, always | Maths Core + Maths Olympiad |
| **Progression** | A successor sequenced after a predecessor | Yes, exactly one predecessor | No — successor cannot deliver until predecessor completes | Predecessor `status === "completed"` (§5) | Independent once started; predecessor completion is a one-time gate, not an ongoing link | Predecessor may be historical; link is permanent | Successor excluded from "ready to start" queue items until eligible | Maths Level 1 → Maths Level 2 |
| **Supplementary** | A support enrolment alongside a primary one | Yes (a "primary"), per P6B's own framing | Yes | Same as independent | Same as independent | Same as independent | Same as independent, plus a descriptive label | A remedial-support track alongside Maths |
| **Replacement** | Supersedes a still-open enrolment without completing it | Yes | No — replaces, not adds | N/A — this is a *transition* of the enrolment being replaced, not a start condition on the new one | Requires a lifecycle transition `canTransition` does not have today (`enrolled`/`in_progress` → superseded-without-completing) | The replaced enrolment's meaning changes retroactively (no longer "in progress," but not "completed" either) | Requires reporting to distinguish "cancelled," "completed," and "superseded" | Learner outgrows a track and moves to a different one mid-way |

**Decision: E1 v1 implements INDEPENDENT and PROGRESSION only.** Evidence:

- Independent and Progression are the only two kinds with a **behavioral**
  fork today or in this design — different start conditions, different
  queue-item eligibility, different "may overlap" answers. Both are
  required to solve Task 2's stated problem (concurrent learning +
  commencement eligibility) at all.
- **Supplementary**, evaluated honestly against this design's own
  Independent behavior: once E1 stops picking a single "current" enrolment
  and instead renders every non-historical independent enrolment as
  equally "now" (§13), Supplementary's runtime behavior is **identical to
  Independent** — no start-condition difference, no completion-behavior
  difference, no reporting-count difference. The only thing it would add is
  a descriptive label ("this one supports that one") and a "primary" FK
  with no enforcement behavior behind it. Per the task's explicit
  instruction not to implement categories that don't earn their behavioral
  keep, this is deferred (§4 continues below, §D of the final report).
- **Replacement** genuinely does need new behavior — a lifecycle
  transition `canTransition` does not have. That is real scope, not a
  labeling exercise, but it is a **status-machine change**, which is a
  materially larger and riskier piece of work than relationship modeling
  (it touches `canTransition`, reporting's `cancelled`-vs-`superseded`
  distinction, and — per the task's own steer — the current status model
  genuinely "cannot truthfully express replacement" without a new
  transition). Deferred, not because it's uninteresting, but because
  forcing it into E1 v1 alongside Progression is exactly the "invented
  complexity" the task warns against. See §D of the final report.

This diverges from P6B §L's roadmap sketch ("minimum viable scope: add the
EnrolmentRelationship concept... with exactly the four kinds already
justified"). That sketch was P6B's own definition-only roadmap note, written
before this session's narrower "what should actually be built" mandate;
P6B itself frames E1/E2 as "roadmap definition only," not a committed scope.
This session's re-evaluation, done to the letter of the task's instruction
to check each kind against real behavioral need, finds two of the four
kinds do not currently earn implementation. Nothing about this contradicts
P6B's underlying evidence — P6B's own §C table already flags Supplementary
and Replacement as "not modelled at all... would need a new relationship
kind" and "would need to supersede... a transition `canTransition` does not
have," i.e. P6B already documented these as the more expensive kinds; this
session's job was to decide whether that expense is justified for v1, and
the evidence-based answer is no.

## 5. E1 v1 scope

**In scope:**
- Explicit `relationshipType: independent | progression` on every enrolment.
- Multiple concurrent independent enrolments per learner, correctly
  represented (not silently collapsed) in Student360, Work Queue, and
  Insights' per-student views.
- Predecessor-linked progression: a successor may exist (be created) before
  its predecessor completes.
- Derived start eligibility (`canStartDelivery`), enforced at the
  authoritative domain layer, not just the UI.
- Student360 Past/Now/Next representation.
- Contextual Work Queue items (which programme, not just which student).
- Exact provenance (which command created it, from what).
- Historical immutability (unchanged from today's already-immutable
  provenance columns).

**Explicitly deferred (§D of the final report has the full reasoning):**
- Supplementary and Replacement relationship kinds (§4).
- Subject/Learning Area as a grouping layer (§20 — reconfirmed unneeded).
- A wired parent-approval gate for progression recommendations (§6, §12 —
  a real, separate, worthwhile enhancement, not required to solve E1's
  stated problem).
- Cohorts, group delivery, scheduling, attendance, billing, messaging,
  parent/student accounts (unchanged non-goals, `docs/product/DECISIONS.md`).
- Educator/staff assignment (E2 — §32).

## 6. Approval vs. commencement (Task 6)

The evidence in §2 Q10 changes the shape of this decision: today,
`createNextEnrolment` **already** creates the successor enrolment eagerly
(not a separate "plan" object) — it just currently requires the predecessor
to already be `completed` before it will do so. E1's actual job is to
relax *when* that eager creation may happen, not to invent a new kind of
object.

**OPTION A — create the enrolment immediately, block delivery separately.**
Chosen. A new command, `createProgressionEnrolment` (§14, §26), creates the
successor enrolment at `status: enrolled`, `relationshipType: progression`,
linked to its predecessor, **without** requiring the predecessor to already
be completed. Delivery is blocked by a separate, derived eligibility check
(§7), not by withholding the enrolment's existence.

Compared against:

**OPTION B — defer enrolment creation; persist a separate planned/progression
decision.** Rejected. This would introduce a new aggregate/table to record
something the Enrolment row can already fully represent (status `enrolled`
+ `relationshipType: progression` + `predecessorEnrolmentId` is complete,
truthful provenance — it does not claim delivery has started, only that the
successor is known and linked). A "plan" object earns no behavior Option A
doesn't already give: reporting still needs to know the successor exists,
audit still needs to know who created it and when, the parent still needs
something to look at if/when a decision surface is wired up (§12). All of
that is served by an Enrolment row. Introducing a second object to hold
"the same facts, but before a certain date" is exactly the complexity the
task instructs against ("avoid introducing a separate 'plan' aggregate
unless it genuinely earns its complexity").

**Comparison table:**

| Dimension | Option A (chosen) | Option B |
|---|---|---|
| Auditability | One `activity_records` entry at creation, same pattern as today's `next_curriculum_enrolment_created` | Two entries needed (plan created, then enrolment created from plan) |
| Provenance | Enrolment row itself is the provenance | Provenance split across two tables |
| User mental model | "The successor exists, it's just not open yet" — matches Student360's NEXT card (§13) directly | Requires translating a plan into an enrolment at an extra step |
| Idempotence | Reuses the existing `existingBySource` dedup pattern (`:711-717`) unchanged | Needs its own idempotence rule for plan creation *and* for plan→enrolment conversion |
| Implementation complexity | One new command, additive fields | New table, new lifecycle, new conversion command |
| Historical correctness | Enrolment's `createdAt` truthfully records when the relationship was decided | Enrolment's `createdAt` would misrepresent when the *decision* was made (only when the plan converted) |
| Reportability | Enrolment already appears in every report/list that filters by status | Plans need their own reporting surface until converted |
| Parent decision traceability | Can reuse the existing `ParentDecision`/report-recommendation pattern if/when wired (§12) | Would need its own decision-record shape |
| Current architecture compatibility | Extends `createNextEnrolment`'s existing eager-creation pattern | Introduces a pattern this codebase has never used anywhere |

## 7. Start eligibility (Task 5)

`canStartDelivery(enrolment): boolean`, fully derived, no new persisted
field:

```
INDEPENDENT enrolment:
  canStartDelivery = (ordinary startEnrolment preconditions already
    enforced today: status is parent_accepted | enrolled | in_progress,
    curriculum version has lesson templates)

PROGRESSION enrolment:
  canStartDelivery = (ordinary preconditions above)
    AND predecessor.status === "completed"
```

**Why `enrolment.status === "completed"` and not re-checking the final
review directly:** an enrolment can only ever reach `completed` via
`completeReview`'s `final_review` branch (`:1892-1896`) — there is no other
write path to that status (`canTransition`, `:2135-2141`, only allows
`in_progress → completed`, and only `completeReview` performs that write).
Checking `predecessor.status === "completed"` is therefore **exactly
equivalent to** checking "the predecessor's final review completed," not an
approximation of it — re-deriving it from the review directly would just
duplicate an authority that already lives correctly in one place (§15's
"Final Review is the sole completion authority" is preserved by relying on
its output, not re-implementing its check).

No new persisted state is needed: `relationshipType` + `predecessorEnrolmentId`
(§9) plus the predecessor's already-existing `status` field are sufficient.
This directly answers the task's "prefer derived start eligibility if
possible" — it is sufficient, and the smaller of the two options.

## 8. Lifecycle vs. relationship (Task 4)

Two independent dimensions, exactly as the task specifies. **No new
statuses.** `EnrolmentStatus` (`recommended | parent_accepted | enrolled |
in_progress | completed | cancelled`) and `canTransition` are **unchanged**
— E1 adds zero new values to this union and zero new transitions.

```
Enrolment A
  status: in_progress
  relationship: independent

Enrolment B
  status: enrolled
  relationship: progression
  predecessor: Enrolment A
```

"Approved / created but not yet eligible to begin" is fully expressed by
`status: enrolled` (unchanged meaning — a real, existing pre-delivery
state, §2 Q3) combined with `relationshipType: progression` and
`predecessor.status !== "completed"`. This is the derivation from §7, not a
new status — confirming the task's suspicion that a persisted status is
unnecessary here.

## 9. Data model (Task 7)

**Recommended: Option 1 (fields on Enrolment), with a targeted addition
rather than reuse of the existing provenance columns.**

Two new columns on `tuition360_enrolments`:

- `relationshipType: 'independent' | 'progression'` — NOT NULL, set
  explicitly by every creation command (§26), never inferred at write time.
- `predecessorEnrolmentId: text, nullable` — the general-purpose progression
  link, set for `progression`, null for `independent`.

**`previousEnrolmentId` / `sourceReviewId` are left exactly as they are —
unchanged columns, unchanged CHECK, unchanged meaning** ("created via
`createNextEnrolment`, from an exact completed final review and finalized
report"). For an enrolment created via the legacy `createNextEnrolment`
path, `predecessorEnrolmentId` is set equal to `previousEnrolmentId` at
creation (redundant but consistent), so every relationship-aware reader
(Student360, `canStartDelivery`, Work Queue) has exactly one field to check
regardless of which command created the row. For an enrolment created via
the new `createProgressionEnrolment` path (§14) — where the predecessor may
not be completed yet — `predecessorEnrolmentId` is set but
`previousEnrolmentId`/`sourceReviewId` stay null, because there is no
completed review to reference yet; this does not conflict with the
existing CHECK (`nextCurriculumProvenanceCheck`, `db/schema.ts:180`), which
only couples those two existing columns to each other and says nothing
about the new column.

**Why not Option 2 (a separate `EnrolmentRelationship` entity):** rejected.
Today's taxonomy (§4) needs at most **one outgoing relationship edge per
enrolment** — an enrolment has zero or one predecessor, period. A graph
entity is the right tool when relationships are many-to-many or when an
enrolment might participate in several distinct relationship edges at once
— neither is true here, and P6B's own future-relationship candidates
(Supplementary needing a "primary" pointer, Replacement needing a
"replaced-by" pointer) are deferred (§4), so there is no near-term second
edge type to justify the extra joins and lifecycle complexity a relationship
table would add today. If Replacement is ever built, revisit this — a
second FK-shaped column (`replacedByEnrolmentId`) would likely still be
cheaper than a graph table for that single addition too, but that decision
belongs to whichever session actually scopes Replacement, not this one.

**Why not Option 3 (reuse `previousEnrolmentId`/`sourceReviewId` alone, no
new columns):** rejected. Those columns' current semantics are narrowly and
correctly gated — `sourceReviewId` specifically means "the predecessor's
*completed* final review." Reusing them for the "predecessor not yet
complete" case (which E1's core scenario requires, §1 point 2) would force
relaxing an existing, tested invariant on a column three other things
already depend on (the unique index, the CHECK, the idempotent
`existingBySource` lookup) — precisely the "overloads provenance with
semantics" risk the task calls out. Leaving them untouched and additive is
strictly safer.

## 10. Backward compatibility / legacy data (Task 8)

The existing binary provenance model is already exhaustive under the
`nextCurriculumProvenanceCheck` CHECK — every existing row is unambiguously
one of exactly two shapes, so no genuinely ambiguous case exists to guess
at:

**LEGACY DATA RULE:**
- `previousEnrolmentId IS NOT NULL` (and therefore `sourceReviewId IS NOT
  NULL`, per the existing CHECK) → backfill `relationshipType = 'progression'`,
  `predecessorEnrolmentId = previousEnrolmentId`. This is not an inference —
  it is restating a fact the schema already guarantees.
- `previousEnrolmentId IS NULL` → backfill `relationshipType = 'independent'`,
  `predecessorEnrolmentId = NULL`. Also not a guess: the current schema has
  no other mechanism that could have recorded a relationship, so "no
  relationship was ever recorded" is the honest, complete truth for these
  rows, not an approximation of one that might have existed.

**NEW DATA RULE:** every enrolment created after E1 ships must have
`relationshipType` set explicitly, in the same write, by the creating
command (§26) — `createIndependentEnrolment` → `independent`;
`createProgressionEnrolment` / `createNextEnrolment` → `progression` +
`predecessorEnrolmentId`. No command ever leaves it to be inferred later.

This backfill is implemented by migration 0016 and is locally verified
against both clean and populated SQLite paths. Migration 0011 is published
historical migration history and is not rewritten. Applying 0016 to staging
remains a separate post-audit operation; this document does not claim that
0016 has been deployed or that E1 is hosted-verified.

## 11. Graph / cardinality invariants (Task 9)

- A progression enrolment has **exactly one** predecessor
  (`predecessorEnrolmentId` is a single nullable FK, never a list).
- An independent enrolment has **no** predecessor
  (`predecessorEnrolmentId` must be null when `relationshipType = 'independent'`
  — a CHECK, generalizing today's `nextCurriculumProvenanceCheck` pattern).
- A predecessor may have **at most one actual successor** —
  `predecessorEnrolmentId` unique-indexed where not null, directly mirroring
  today's `previousEnrolmentUnique` index. Multiple *candidate*
  recommendations are not relationship rows at all (§12/Task 10) — the
  constraint only governs the one relationship that has actually been
  committed by calling a creation command.
- **Chains are allowed** (A → B → C): B's predecessor is A, C's predecessor
  is B. No explicit chain-length cap is needed for v1.
- **Cycles must be impossible**, and are, by construction rather than by a
  runtime graph check: `predecessorEnrolmentId` must reference an enrolment
  that **already exists** at the time the successor is created (the
  predecessor row must be looked up and found, exactly as `createNextEnrolment`
  already requires today, `:688-689`). A cycle would require an earlier
  enrolment to reference a later one as its predecessor, which is
  impossible if "the predecessor must already exist" is enforced at write
  time — no recursive traversal is needed to guarantee this.
- **Self-reference must be impossible** — `id !== predecessorEnrolmentId`,
  enforceable as a CHECK constraint (SQLite supports same-row column
  comparisons in a CHECK) and additionally as a service-layer assertion for
  a clearer error message.
- **Cross-student relationships must be impossible** — the predecessor's
  `studentId` must equal the successor's `studentId`. This can be DB-enforced,
  not just service-layer, by mirroring the existing composite-FK pattern
  already used for `sourceScreeningId` (`db/schema.ts:178`,
  `sourceScreeningForeignKey`, which targets `(id, studentId)` on the
  referenced table): a `predecessorEnrolmentForeignKey` targeting
  `tuition360Enrolments`'s own `identityUnique` index (`table.id,
  table.studentId`, `:169`) achieves the same guarantee for
  `predecessorEnrolmentId`. This is strictly stronger than today's
  service-layer-only check in `createNextEnrolment` (`:690`).
- **A predecessor may be historical** (`completed`) — this is not just
  allowed, it is the expected common case (§7).
- **A predecessor cannot be destructively replaced or deleted** — enrolments
  are never physically deleted in this codebase (status-transitioned only,
  per `docs/DOMAIN_INVARIANTS.md`), so `predecessorEnrolmentId` can never
  dangle.

## 12. Multiple-successor / recommendation-vs-relationship (Task 10)

Recommendation *options* (e.g. a review nominally supporting either "Maths
Level 2" or "Maths Intensive") are **not** relationship rows, and E1 v1 does
not add a schema shape to hold more than one candidate option — today's
`ReportVersion.recommendationCurriculumVersionId` (used by the screening
path) is a single, singular field, and E1 v1 keeps that same shape rather
than extending it to a list. The relationship becomes **real** only at the
moment a creation command (`createProgressionEnrolment` or the legacy
`createNextEnrolment`) is actually called for one specific curriculum
version — exactly mirroring how the existing `predecessorEnrolmentUnique`
index already guarantees only one committed successor can ever exist, no
matter how many curricula were informally discussed.

**On the deferred parent-approval gate (ties back to §6/§12/Task 12):**
the task's own narrated journey ("Maths Level 2 recommended → Parent
approves") describes wiring a real recommendation+decision step onto
progression, matching what already exists for screening. Building that for
real requires un-hardcoding `completeReview`'s
`recommendationCurriculumDefinitionId: null` (`:1861-1862`) and extending
`recordParentDecision`'s enrolment-matching logic (`:1086-1101`) to also
match `curriculum_completion` reports — a genuine, additional domain change
beyond relationship modeling itself, and not required to solve Task 2's
core problem (which is about relationship semantics and commencement
eligibility, not approval workflow). **E1 v1's "approval" is the staff
action of calling `createProgressionEnrolment`** — which is not a
regression from today (progression already has zero parent involvement
today, §2 Q10) and fully satisfies "approval ≠ commencement" (the
create call is the approval; `canStartDelivery`/`startEnrolment` is the
commencement). Wiring a genuine parent-facing decision surface for
progression is flagged as a real, well-scoped, separate future enhancement
— not part of E1 v1, and not invented ad hoc to fill this gap.

## 13. User journeys (Task 11, Task 12)

**Independent concurrent enrolment** (Task 11): no new entry path is
needed. The two entry paths that already exist and are already unrestricted
by any exclusivity check (§2 Q1) are reused as-is:
(a) run a new screening for a different curriculum area for a student who
already has an active enrolment elsewhere (`completeScreening` has no
cross-enrolment check today), or
(b) direct staff enrolment via the existing `createEnrolment` route
(`worker/t1-api.ts:404`, `enrolments.manage`). E1's only addition is
tagging the result `relationshipType: independent` explicitly at creation
(§26) — the gap being closed is entirely in the read/projection layer
(§16), not in enrolment creation.

**Progression journey** (Task 12), the staff+parent sequence:

1. Predecessor (`Maths Level 1`) is `in_progress`, delivering lessons.
   *(unchanged)*
2. At any point while the predecessor is still open — commonly once
   final-stage review work begins, but not required to wait for that —
   staff calls `createProgressionEnrolment` for the chosen successor
   curriculum. **Manual, staff-initiated.** This *is* the approval act
   (§12). The successor enrolment now exists: `status: enrolled`,
   `relationshipType: progression`, linked to the predecessor.
3. Student360 shows the successor as a **NEXT** card, linked to the
   predecessor with "starts after Maths Level 1" (§13/§Student360). This is
   **derived** display, not a separate stored fact.
4. Staff completes the predecessor's Final Review (`completeReview`,
   unchanged — §15 preserves this as the sole completion authority). The
   predecessor's status becomes `completed`.
5. `canStartDelivery(successor)` now evaluates true (§7) — **derived, no
   write happens as a side effect of step 4.** The successor remains
   `enrolled` until someone acts.
6. Staff explicitly calls `startEnrolment` on the successor — **manual**,
   exactly the same action already used for every enrolment today. The
   successor becomes `in_progress`.

**Automatic vs. human, explicitly:**
- Automatic (derived, no write): start-eligibility becoming true the
  instant the predecessor completes.
- Human/manual: creating the successor (step 2), completing the
  predecessor's final review (step 4, unchanged existing authority),
  starting the successor's delivery (step 6).
- **No new automation is introduced.** Final Review completion does not
  auto-start anything (§15) — this matches the task's explicit instruction
  and the codebase's existing pattern (nothing today auto-starts delivery
  as a side effect of any other action).
- Auditable: step 2 (new `progression_enrolment_created` event, §22), step 4
  (existing `curriculum_completed` event, unchanged), step 6 (existing
  `enrolment_created`-type event already emitted by `startEnrolment`,
  `:1413-1426`, unchanged).

## 14. Lesson delivery enforcement — the authoritative guard (Task 14)

**Every path capable of creating or opening a `LessonSession` was mapped:**
the only function that creates `LessonSession` rows at all is
`startEnrolment` (`:1337-1362`, inside its `repo.mutate` call). The only
function that mutates an existing session (progress save, completion) is
`saveLessonProgress`/`completeLesson`, both gated by `assertOpenLessonContext`
(`:2143-2151`, requires `enrolment.status === "in_progress"`). No other
write site touches `lessonSessions` (confirmed by the Explore pass across
`edu-track-service.ts` and the D1 repository). There is exactly one
choke point to guard.

**The guard:** `assertEnrolmentCanStartDelivery(enrolment)` (name
illustrative), called at the **top of `startEnrolment`**, before any
session materialization, throwing a `DomainError` if `!canStartDelivery(enrolment)`
(§7). This is additive to `startEnrolment`'s existing precondition check
(`:1329-1331`) — it does not change what `startEnrolment` already validates
for non-progression enrolments, only adds the predecessor-completion check
for progression ones.

**Layer: domain/service (`edu-track-service.ts`), not route, not UI.** This
matches every existing authority check in this codebase without exception —
`canTransition`, `assertOpenLessonContext`, `assertReviewOwnership` all live
in `edu-track-service.ts`, never in `worker/*-api.ts`. UI disabling (e.g.
graying out "Start delivery" on a NEXT card) is a UX nicety layered on top,
never the enforcement — exactly as the task requires ("UI disabling alone is
insufficient"). `worker/lesson-api.ts:79`'s existing `enrolments.manage`+
`lessons.manage` requirement for the "start" command is **authorization**
(who may call this), fully orthogonal to and unaffected by this new
**eligibility** (when this may succeed) check.

## 15. Review / completion authority (Task 15)

Unchanged. `completeReview`'s `final_review` branch (`:1892-1896`) remains
the sole path that transitions any enrolment to `completed` — E1 adds no
new completion path and does not touch this function's logic at all. E1
also does not make final-review completion auto-start a successor's
delivery — starting delivery stays an explicit, separate `startEnrolment`
call (§13 step 6), matching the codebase's existing pattern of never
auto-chaining mutations across enrolments.

## 16. Parallel enrolment behavior (Task 16)

Confirmed by direct inspection of `getEnrolmentProgress`
(`app/data/progress.ts:329-391`): every enrolment-scoped computation —
lesson set (`exactLessonSetReadiness`, scoped by `enrolmentId`), take-home
notes (`:341-343`, filtered by `enrolmentId`), reviews (`reviewProgress`,
`:225-227`, filtered by `review.enrolmentId === enrolment.id`), reports,
progress percent — is **already fully independent per enrolment**. Two
concurrent enrolments for one student already produce zero cross-
contamination at this layer today; nothing here needs to change.

**The entire gap is the student-level aggregation/selection layer**, which
already appears fully in §2 Q7's list:
`app/data/progress.ts:398-403` (`getStudentProgress` picks one `currentEnrolment`),
`app/data/selectors.ts:354-356,462-521` (`activeEnrolment()`, `buildStudentRows`),
`app/data/work-queue.ts:167,172,178`, `app/components/Student360View.tsx:57-59,180`.
E1's implementation work here is entirely about **not collapsing** what the
per-enrolment layer already computes correctly — not about fixing any
per-enrolment computation. `app/data/insights.ts`'s `buildCurriculumInsights`
is already correct (§2 Q7); only `buildJourneyStages` needs the same
treatment. `app/data/search.ts` needs no change (§2 Q7).

## 17. Student360 information architecture (Task 13)

**Past / Now / Next**, derived entirely from `relationshipType` +
`status` + `predecessorEnrolmentId`, no new stored classification:

- **NOW** — every enrolment with `isCurrentEnrolmentStatus(status)` (today's
  existing predicate, unchanged) **and** (`relationshipType === 'independent'`
  **or** (`relationshipType === 'progression'` and `status === 'in_progress'`)).
  **Multiple NOW cards are fully supported** — this is the core fix: instead
  of picking one, render all of them, ordered by `currentStatusRank` then
  recency (today's existing `compareEnrolments` ordering, reused, just not
  truncated to one).
- **NEXT** — every enrolment with `relationshipType === 'progression'` and
  `status !== 'in_progress'` and `status !== 'completed'`/`cancelled` (i.e.
  created but not yet started). Each NEXT card links to its predecessor by
  `predecessorEnrolmentId` and renders "Starts after {predecessor's
  curriculum name}" — a **human-language translation of the raw relationship
  term**, never the word "progression" itself in the UI (matches the task's
  instruction to translate raw terms into plain language). No NEXT card is
  ever shown for a `relationshipType: independent` enrolment — independent
  enrolments go straight to NOW or PAST, there is no "waiting" state for
  them.
- **PAST** — unchanged: `isHistoricalEnrolmentStatus` (`completed`/
  `cancelled`), still chronological, each entry still individually
  traceable to whichever predecessor/successor chain it belonged to (the
  chain is never flattened away — a completed predecessor keeps its link to
  its successor even once both are historical).
- **Supplementary (future, not v1):** if ever built, would render as an
  additional NOW card with a distinguishing descriptive badge — no new
  section, since its behavior (per §4) is identical to independent.
- **Ordering:** NOW cards — existing rank/recency order, applied per-card
  instead of picking one. NEXT cards — ordered by predecessor proximity to
  completion (predecessor's own `journeyStage`/`progressPercent`, already
  computed by `getEnrolmentProgress`) is the most useful default, falling
  back to `createdAt` when that's ambiguous.

## 18. Impact analysis (Tasks 17, 18, 21, 22, 29)

**Work Queue (Task 17).** Each item must carry the specific enrolment
context, not just the student — "Javier Tan · Maths Level 1 · Final review
due," not "Javier Tan · Review due." Concretely: `work-queue.ts`'s item
generation must iterate every one of a student's non-historical enrolments
(not only `currentEnrolment`) and produce one item per enrolment where
relevant, each carrying that enrolment's curriculum name. **A NEXT
(not-yet-eligible) progression successor must never generate a "Start
Maths Level 2" action item** — only an eligible enrolment may generate a
start-delivery item; this is a direct consequence of reusing `canStartDelivery`
(§7) as the same gate for queue-item generation. A genuinely new, useful
item — "Maths Level 2 ready to begin" the instant eligibility flips true —
is a legitimate v1-adjacent addition but is optional polish, not required
for correctness (v1's hard requirement is *never show a wrong action*, not
*show every possible helpful one*).

**Insights (Task 18).** `buildCurriculumInsights` needs no change (§16).
`buildJourneyStages` needs the same "don't collapse to one" treatment as
Student360. One corrective worth flagging for implementation, found during
this pass: `insights.ts:95`'s `ACTIVE_ENROLMENT_STATUSES` excludes
`parent_accepted` while `progress.ts`'s `isCurrentEnrolmentStatus` includes
it — this pre-existing inconsistency is not caused by or specific to E1,
but any "active enrolments"/"active students" count needs a single
consistent definition once two-enrolments-per-student becomes a real UI
case, or a student mid-`parent_accepted` on a second programme could be
undercounted in one view and counted in another. Documented here as an
implementation-time correction, not fixed in this design-only session (see
§Q of the final report — this is exactly the kind of thing Task 3's "if you
discover an existing correctness defect, document it and stop" instruction
is about; assessed below in §29/final-report §I as a pre-existing
**inconsistency**, not a **defect** — see the explicit determination there).

**Search.** No change required — already has no enrolment-currency
assumption (§2 Q7).

**Reports.** No change required — `ReportVersion.enrolmentId` already scopes
every review/completion report to its specific enrolment (§2's table); no
student-level "current enrolment" dependency exists in report generation.

**Exports.** CSV/XLSX exports of the enrolments table are already row-per-
enrolment and remain correct with no logic change; adding
`relationshipType`/`predecessorEnrolmentId` as additional export columns is
a natural, additive, non-breaking follow-up (not required for v1
correctness, since existing export contracts don't need to represent
relationships to remain accurate about what they already export).

**Permissions (Task 21).** Unchanged RBAC surface. Creating an independent
enrolment: `enrolments.manage` (existing, both `CENTRE_ADMIN` and
`TEACHER`). Creating a progression enrolment (`createProgressionEnrolment`):
same `enrolments.manage` gate, mirroring `createNextEnrolment`'s existing
requirement (`worker/next-curriculum-api.ts:69`) — no new permission.
Altering relationship metadata before delivery (§21/Mutability, §23):
`enrolments.manage`. Viewing upcoming enrolments: existing `enrolments.read`
(already granted alongside `.manage` to both roles,
`application-manifest.ts:63,74`). Beginning delivery: existing
`enrolments.manage`+`lessons.manage` (`lesson-api.ts:79`, unchanged) plus
the new domain-level eligibility check (§14) — authorization is unchanged,
eligibility is new and orthogonal. **No teacher-ownership/row-scoping is
added** — the existing open "current teacher row-scope assumption"
(`docs/product/DECISIONS.md`) stays exactly as open and untouched as it is
today; E1 does not resolve it and does not need to.

**Audit (Task 22).** Reuse existing semantics wherever the event already
exists: `enrolment_created` for `createIndependentEnrolment` (unchanged,
already fires from today's `createEnrolment`), the existing
`next_curriculum_enrolment_created` for the unchanged legacy
`createNextEnrolment` path. **One new event is needed**:
`progression_enrolment_created`, fired from the new
`createProgressionEnrolment`, parallel in shape to the existing
`next_curriculum_enrolment_created`. The already-declared-but-never-emitted
`next_curriculum_recommended` type (`types.ts:439`) is **not** reused for
this — its name implies a not-yet-decided recommendation state, which
doesn't match this design (staff directly creates the linked enrolment,
they don't merely nominate a recommendation); it stays available,
unreactivated, for the deferred parent-approval-gate enhancement (§12),
where its "recommended" naming would actually fit. `startEnrolment`'s
existing activity emission (`:1413-1426`, reuses the `enrolment_created`
type with summary "Curriculum delivery started") is unchanged and already
answers "when did delivery actually begin" per-enrolment. Together, the
full audit trail already answers every question the task poses ("why does
this exist / what preceded it / what decision created it / who initiated
it / when did delivery begin") without inventing an event per relationship
kind — no event explosion.

**Performance / query impact (Task 29).** Student360, Work Queue, and
Insights per-student views move from "compute one enrolment's progress"
to "compute N enrolments' progress" per student — already the shape
`getEnrolmentProgress` is written in (called once per enrolment today
inside `getStudentProgress`'s `.map()`, `progress.ts:397`), so this is not
a new N+1 pattern, just a wider fan-out of an existing per-enrolment
computation that was already happening for `pendingEnrolments`/
`historicalEnrolments` — the only change is that the *rendering* layer
stops discarding most of that already-computed output. The one likely new
query-shape need: an index on `predecessorEnrolmentId` (mirroring the
existing `previousEnrolmentIndex`, `db/schema.ts:173`) so predecessor→
successor lookups (needed by `canStartDelivery` and the NEXT-card render)
stay indexed rather than scanning. No optimization work is implemented in
this design-only session.

## 19. Curriculum model and Subject/Learning Area (Tasks 19, 20)

**No change to `CurriculumDefinition`/`CurriculumVersion`.** The
relationship belongs to the learner/enrolment context (confirmed: E1's new
fields all live on `Enrolment`, none on `CurriculumDefinition`/`CurriculumVersion`).
A curriculum-level "recommended pathway" concept (e.g. "Core generally leads
to Advanced") is explicitly **not** modelled — the same two curricula can be
independent for one learner and progression for another, and nothing in
this design hard-codes a global curriculum-to-curriculum relationship.

**Subject/Learning Area: reconfirmed not needed**, consistent with P6B §I's
explicit non-retention. Relationship behavior in this design depends only
on `relationshipType`/`predecessorEnrolmentId`/enrolment `status` — never
on curriculum name, code, or any subject/learning-area metadata (none of
which exists in the schema today). If LearningArea is ever introduced for
unrelated reasons (grouping/reporting), it must remain non-load-bearing for
relationship behavior, per this section's explicit reconfirmation.

## 20. Mutability (Task 23)

**Before lesson delivery begins** (i.e., while the enrolment has never been
`in_progress`): `relationshipType`/`predecessorEnrolmentId` may be
corrected via an explicit, audited, `enrolments.manage`-gated command (e.g.
re-pointing a progression link that was created against the wrong
predecessor by mistake) — this is data-entry correction, not historical
rewriting, since nothing has been delivered against the relationship yet.

**Once delivery has begun** (`status` has ever reached `in_progress`):
relationship metadata becomes **effectively immutable**, matching this
codebase's existing pattern for every other provenance field
(`curriculumVersionId`, `previousEnrolmentId`, `sourceReviewId` are all
already immutable post-creation, confirmed — `updateEnrolment` has no field
for any of them). Rationale: once lessons have been delivered under a given
relationship interpretation (e.g. "this was blocked pending that
predecessor"), rewriting the relationship after the fact would silently
change the truthful interpretation of history that already happened —
exactly the risk the task instructs against ("avoid allowing historical
relationship rewriting that changes the interpretation of completed
learning").

## 21. Replacement and Supplementary — why deferred (Tasks 24, 25)

**Replacement** is not part of E1 v1. It requires a lifecycle transition
`canTransition` does not have today (superseding an open enrolment without
completing it), and the current status model has no truthful way to
express "superseded" distinctly from "cancelled" (cancelled today
legitimately means "abandoned," not "replaced by something better-fitting"
— conflating them would misrepresent history). Per the task's own
instruction, rather than force replacement into the progression
relationship or the `cancelled` status, it is deferred as a distinct future
scope item requiring its own status-machine design session.

**Supplementary** is not part of E1 v1. Its runtime behavior, once E1's
Independent handling stops collapsing to one "current" pick, is
**identical** to Independent (§4) — same start condition, same completion
behavior, same reporting treatment. The only thing it would add today is a
descriptive "this supports that" label with no enforcement behavior behind
it. Deferred until a real reporting/UX need for that label surfaces —
building it now would be complexity for a label alone, which the task
explicitly warns against.

## 22. API / command design (Task 26)

Explicit, single-purpose lifecycle commands — no generic
`updateEnrolment({ ...anything })` surface added:

```
createIndependentEnrolment({
  studentId,
  curriculumVersionId,
  teacherId?,
  startDate?,
})
  → Enrolment { status: "enrolled", relationshipType: "independent" }
  Conceptually today's createEnrolment, with relationshipType now set
  explicitly. Permission: enrolments.manage (unchanged).

createProgressionEnrolment({
  studentId,
  curriculumVersionId,
  predecessorEnrolmentId,
  teacherId?,
})
  → Enrolment { status: "enrolled", relationshipType: "progression",
                predecessorEnrolmentId }
  NEW command. Predecessor need not be completed at call time (§6).
  Invariants enforced at call time (§11): predecessor exists, belongs to
  the same student, is not cancelled, has no existing successor
  (idempotent re-call against the same predecessor returns the existing
  successor, mirroring createNextEnrolment's existingBySource pattern,
  :711-717). Permission: enrolments.manage (unchanged gate, same as
  createNextEnrolment today).

createNextEnrolment(previousEnrolmentId, sourceReviewId, input)
  UNCHANGED. Legacy path, kept exactly as-is (predecessor must already be
  completed, exact review/report chain required) for the common
  "progress immediately after finishing" case and for zero risk to
  existing tests/behavior. Internally, also sets predecessorEnrolmentId =
  previousEnrolmentId and relationshipType = "progression" for read-model
  consistency (§9).

startEnrolmentDelivery(enrolmentId)
  Conceptually today's startEnrolment, with assertEnrolmentCanStartDelivery
  (§14) added at the top. Same signature, same idempotence, same
  permission gate (enrolments.manage + lessons.manage, lesson-api.ts:79).
```

`createIndependentEnrolment` and `createProgressionEnrolment` are
deliberately separate commands, not one command with a `relationshipType`
parameter — each has a genuinely different precondition set
(`createProgressionEnrolment` requires and validates a predecessor;
`createIndependentEnrolment` must reject one), and keeping them separate
means an invalid combination (e.g. `relationshipType: "independent"` with a
`predecessorEnrolmentId` supplied) is structurally unrepresentable in the
API shape rather than merely runtime-rejected.

## 23. Conceptual migration design (Task 27)

**No migration file is created in this session, and no migration number is
chosen.** What follows is the conceptual schema delta only — described in
words and structure, not as SQL-shaped text a future session could copy
into a migration file. This is deliberate, per this session's explicit
instruction that the "no migration file" constraint is about substance, not
just the file extension.

**Conceptual delta on the enrolments table:**
- Two new columns, both concerned only with relationship metadata: one
  fixed-vocabulary column recording whether an enrolment is independent or
  a progression successor, and one nullable reference-shaped column
  pointing at another row of the same table (the predecessor), populated
  only for progression successors.
- A constraint tying those two new columns together the same way the
  existing provenance pair is already tied together: the reference column
  must be present when the relationship column says "progression" and
  absent when it says "independent" — no state where one is set without
  the other.
- A constraint preventing a row from referencing itself as its own
  predecessor.
- A constraint (composite, matching an already-existing identity index on
  this table) preventing a predecessor reference from ever crossing to a
  different learner's enrolment.
- A uniqueness constraint on the new predecessor-reference column, mirroring
  the uniqueness already enforced on today's equivalent column, so a given
  predecessor can still only ever have one actual successor.
- An index on the new predecessor-reference column, for the lookups the new
  derived-eligibility check and the successor-facing UI will need.
- **No change to any existing column, constraint, or index.** Nothing about
  today's `previousEnrolmentId`/`sourceReviewId` pair, or their existing
  constraint, changes shape or meaning.

**Backfill rule (conceptual, restating §10):** for every existing row,
derive the two new columns from whether the existing predecessor-provenance
column is already set — a row that already names a predecessor gets the new
relationship column set to "progression" and the new reference column
copied from the existing one; every other row gets the new relationship
column set to "independent" and the new reference column left empty. This
is a pure, total, unambiguous function of data that already exists — it
requires no judgment call and no default-by-convenience, consistent with
§10's determination that no genuinely ambiguous legacy case exists.

**Rollback/recovery considerations:** additive-only (two new columns plus
constraints/indexes referencing only those two new columns) is the safest
shape available precisely because it does **not** touch, rebuild, or
recreate the `tuition360_students`/`tuition360_guardians`/`tuition360_enrolments`
tables' existing structure — it is the opposite shape from migration
0011's rebuild-with-live-FK-references failure pattern
(`docs/M1_MIGRATION_0011_FORENSICS.md` §1.2: 0011's failure comes
specifically from `DROP TABLE`+`RENAME`-style rebuilds of a heavily-
referenced parent table while other tables hold live FKs into it — an
additive column+constraint change on `tuition360_enrolments` does not drop
or rebuild that table, so it does not inherit that specific failure mode).
That said, any migration touching `tuition360_enrolments` — a table already
proven to be exactly the kind of heavily-cross-referenced parent table
0011's forensics is about — should still be forensically reviewed with the
same rigor before being written for real, not assumed safe purely by
analogy to "additive is usually safer." Rollback for an additive-only
change is itself simple in principle (drop the two new columns and their
constraints/indexes) precisely because nothing else was reshaped — but
"simple in principle" is not the same as "verified," and this session does
not verify it against real D1, for the reason below.

**Historical sequencing analysis (superseded by the 2026-09-26 hosted
reconciliation):** the unresolved migration-0011 gate previously blocked
E1 schema work entirely. Per
`docs/product/RISKS.md`'s RELEASE BLOCKER register and this project's
standing constraint, migration 0011's authoritative hosted state (pending /
applied / attempted-and-rolled-back / partially-modified) on the real
Cloudflare D1 database(s) has never been verified — the most recent hosted-
reconciliation attempt this session's own history includes was explicitly
deferred by the user (H1, this same session lineage) before any Cloudflare
contact was made. Any new migration — including this fully additive one —
would apply *after* 0011 in the migration ledger on any real database that
has that ledger. If 0011's own state on a given database is unknown or
inconsistent, applying anything after it (additive or not) is applying on
top of an unverified foundation. **Concretely: E1's schema work could not
historically begin until the migration-0011 hosted-reconciliation gate
cleared** —
whatever that resolution turns out to be (correct 0011 historically,
forward-repair, or confirmation it was never applied) — because until then,
there is no confirmed, authoritative "current" migration state to append
E1's migration after. This is independent of E1's own design being ready;
it is a sequencing dependency, not a design-quality gate.

**SUPERSEDED (N1/E1.1 implementation session, product-owner decision):**
the paragraph above described the state of things while this project was
still preserving and closing the frozen RC. The product owner has since
explicitly reopened LOCAL next-version development (the RC is now safely
frozen and tagged as `v0.9.0-rc.1`) and decided that E1's schema/domain
work MAY proceed locally, against disposable/local/test databases only,
while migration 0011's hosted/deployment reconciliation remained separately
unresolved. The product owner later supplied the authoritative 2026-09-26
staging evidence: 0011 is applied historical migration history, 0016 is not
yet applied, and only this final local pre-publication audit gates staging
application. See §28 for the current status.

## 24. Test plan (Task 28)

Real-path preferred throughout: HTTP → identity → validation → service →
repository → migrated SQLite → reload, matching this repository's existing
test style (`tests/t7-next-curriculum.test.mjs`, `tests/t2-integrity-sqlite.test.mjs`
as the closest existing precedents for provenance-chain testing).

**INDEPENDENT**
1. A learner may hold Maths + Science concurrently, both non-historical.
2. Lesson progress is isolated per enrolment (no cross-write between the
   two enrolments' `LessonSession` sets).
3. Review progress is isolated per enrolment.
4. Completion of one independent enrolment has no effect on the other's
   status, lessons, or reviews.

**PROGRESSION**
5. A successor may be created via `createProgressionEnrolment` while the
   predecessor is still `in_progress`.
6. The successor is visible as an upcoming/NEXT enrolment (not NOW) while
   ineligible.
7. `startEnrolmentDelivery` on the successor is rejected
   (`assertEnrolmentCanStartDelivery` throws) while the predecessor is not
   `completed` — tested via the real HTTP route, not just the service
   method directly, to prove the guard can't be bypassed at the boundary.
8. Completing the predecessor's final review transitions the predecessor to
   `completed` (existing behavior, re-asserted as a precondition for the
   next test).
9. `canStartDelivery(successor)` becomes true immediately after step 8,
   with no additional write.
10. `startEnrolmentDelivery` on the successor now succeeds, materializing
    its lesson sessions and setting `in_progress`.
11. Starting the successor does not mutate the predecessor's history in any
    way (row-for-row comparison of the predecessor before/after).

**GRAPH**
12. `createProgressionEnrolment` with a predecessor belonging to a
    different student is rejected.
13. `createProgressionEnrolment` with the (not-yet-existing) enrolment
    referencing itself as predecessor is rejected/structurally
    unreachable.
14. A constructed attempt to introduce a cycle (A→B, then B→A) is rejected
    — proven via the "predecessor must already exist at creation time"
    invariant (§11), not by a runtime graph walk.
15. `createProgressionEnrolment` with a nonexistent `predecessorEnrolmentId`
    is rejected.
16. A duplicate `createProgressionEnrolment` call against the same
    predecessor is idempotent (returns the existing successor, does not
    create a second one) — mirroring the existing `existingBySource` test
    coverage pattern for `createNextEnrolment`.

**PROVENANCE**
17. The successor's `curriculumVersionId` is pinned exactly as specified at
    creation (unchanged existing invariant, re-asserted under the new
    command).
18. `predecessorEnrolmentId` is retained and correct.
19. For the legacy `createNextEnrolment` path, `previousEnrolmentId` is
    still retained exactly as today (regression: this command's existing
    tests continue to pass unmodified).
20. History remains immutable once delivery has begun (§20) — an attempt to
    alter `relationshipType`/`predecessorEnrolmentId` on an enrolment that
    has ever reached `in_progress` is rejected.

**MULTIPLE ACTIVE**
21. Two independent enrolments for one student are both classified as
    current/NOW by the projection — neither is silently demoted to
    "pending."
22. Student360's projection renders both NOW cards; it does not arbitrarily
    choose one (direct assertion against the projection output, not just
    the raw data).
23. Work Queue produces distinctly-labeled items for each enrolment context
    when both need attention (e.g. two separate "review due" items, each
    naming its own curriculum).

**PERMISSIONS**
24. `createProgressionEnrolment`/`createIndependentEnrolment` without
    `enrolments.manage` is rejected.
25. A direct HTTP call to the lesson-start route cannot bypass start
    eligibility — i.e., test 7 above specifically through the real
    `worker/lesson-api.ts` route with a valid, authorized identity that
    simply lacks eligibility, proving the guard lives below the route
    layer and isn't just a client-side disablement.

## 25. Implementation phases (Task 33)

Recommended sequence, safety-ordered (schema/foundation before anything
that depends on it; guards before UI; UI before cross-cutting read-model
fixes; adversarial/perf last):

- **E1.1 — Schema/domain foundation.** The two new columns, their
  constraints/index (§23), the legacy-row backfill (§10), and the
  `relationshipType`/`predecessorEnrolmentId` fields on the `Enrolment`
  domain type. **Originally blocked until the migration-0011 gate clears
  (§23); implemented and locally verified in the E1 next-version line. The
  0011 history is now reconciled for staging sequencing, while 0016 remains
  unpublished and its staging application is gated on the final pre-apply
  audit.**
- **E1.2 — Authoritative commands and guards.** `createProgressionEnrolment`,
  `canStartDelivery`, `assertEnrolmentCanStartDelivery` wired into
  `startEnrolmentDelivery`, `createIndependentEnrolment` as the explicit
  wrapper. Tests 1-20, 24-25 from §24.
- **E1.3 — Student360 Past/Now/Next.** The read-model change (§17) —
  stop collapsing to one current/one pending. Tests 21-22.
- **E1.4 — Work Queue / Insights / Search compatibility.** §18's
  corrections. Test 23, plus the Insights journey-stage fix.
- **E1.5 — Real-path golden scenarios.** End-to-end HTTP-through-D1
  coverage of the full progression journey (§13) and a full concurrent-
  independent journey, mirroring `tests/t11-golden-journey.test.mjs`'s
  style.
- **E1.6 — Adversarial / performance acceptance.** Graph-invariant
  adversarial tests (§24 GRAPH section) run against real HTTP+SQLite (not
  just in-memory), plus a check that the new per-student fan-out (§18
  performance note) doesn't regress Student360/Work Queue/Insights response
  times at a representative dataset size.

This is the same six-phase shape the task's own example sketches, arrived
at independently from this design's actual dependency chain (schema must
exist before commands; commands must exist before UI; UI must render
correctly before cross-cutting views can be fixed against it; correctness
before performance) rather than adopted because the task suggested it.

## 26. Release impact (Task 36)

**Does this design invalidate the frozen Local RC? No.**

The current RC implements a narrower, fully self-consistent product model —
one non-historical enrolment "in practice" per student, enforced not by any
stated invariant (`docs/DOMAIN_INVARIANTS.md` contains no such rule, per
P6B §N) but by the fact that no current UI journey ever creates a second
one. E1 does not correct a defect in that model — it **extends** it: every
piece of behavior the frozen RC actually implements and tests (screening →
recommendation → parent decision → enrolment → lesson delivery → review →
report → next-curriculum progression) is unchanged in this design.
`createNextEnrolment` keeps its exact existing preconditions and behavior
(§22); `startEnrolment`'s existing preconditions for every enrolment that
has no predecessor are unchanged (§14's guard only adds a check for the new
`progression`-with-incomplete-predecessor case, which cannot exist in any
data the current RC can produce). The frozen RC's single-enrolment-in-
practice model was, per the standing framing for this session, a
legitimate, hard-verified product choice for the scope it targeted — E1
does not revisit or reclassify that choice, it adds a new capability
alongside it for centres that need concurrent or sequenced programmes.

## 27. Non-goals (restated for this document)

Explicitly not touched or designed by E1: Cloudflare/D1/Access/deployment
(untouched this session, §S below); migration 0011 (untouched published
history); teacher/staff assignment (E2, §28); cohorts; scheduling;
attendance; branches; billing; messaging; parent/student accounts; Subject/
Learning Area (§19); Replacement and Supplementary relationship kinds
(§21); `@zeren/reusable-auth` (untouched); Zeren Foundation packages
(untouched).

## 28. E2 boundary (Task 32)

E1 must not solve, and this design does not touch: which specific educator
delivers, assesses, or administers a given enrolment/session (today's
single reused `teacherId`/`reviewerId` fields are completely unchanged by
this design — `createProgressionEnrolment` and `createIndependentEnrolment`
both still take a single `teacherId`, exactly like today's `createEnrolment`/
`createNextEnrolment`); many-learners-per-educator or multiple-educators-
per-learner representation; educator capability/programme association;
reviewer-vs-instructor distinction (the existing unused `Review.reviewerId`
seam, P6B §D, stays exactly as unused as it is today); any future session/
cohort-level staff assignment. All of this is E2's, not E1's, and this
document does not begin it.

## 29. Risks

Evidence-derived, not uniformly high per the task's standing instruction
against inflating every item:

- **Under-scoping the read-model change** (highest risk): leaving a
  reporting/insights view still assuming a singular current enrolment per
  student after E1.3/E1.4 ship, producing a silently wrong aggregate count
  rather than an obvious break (P6B flagged the identical risk
  independently, §L "Risks" — this design's own §18 Insights corrective is
  aimed directly at this, but the risk is in *completeness of coverage*
  during implementation, not in this design's correctness).
- **The staging application of 0016** — 0011's hosted reconciliation is
  complete according to the product owner's supplied evidence, but 0016 has
  not yet been applied remotely. This is a remaining release-operation gate,
  not an unresolved 0011 design or history decision.
- **Scope creep into the deferred parent-approval gate** (§12) during
  implementation — because the task's own narrative describes a parent-
  facing "approves" step, an implementer could be tempted to build it as
  part of E1.2 "since it's basically already needed." This document's
  explicit scoping decision (§12) is the guardrail; implementation sessions
  should treat it as a hard boundary, not a suggestion.
- **The `ACTIVE_ENROLMENT_STATUSES`/`isCurrentEnrolmentStatus` terminology
  inconsistency (§2 Q12, §18)** compounding once multiple-enrolments-per-
  student becomes a real, common UI case, rather than a rare theoretical
  one — low likelihood of user-visible harm today (pre-E1, at most one
  non-historical enrolment exists in practice for any real data), but the
  gap widens exactly when E1 makes concurrent enrolments common. Flagged
  for implementation-time correction (§18), not fixed here (see final
  report §I for why this is classified as a pre-existing inconsistency, not
  a correctness defect, and therefore does not trigger this session's
  stop-and-document-a-defect rule).
- **Performance fan-out (§18)** — low risk technically (not a new N+1
  shape), but worth a real measurement at E1.6 rather than an assumption,
  since Student360/Work Queue/Insights will now render meaningfully more
  data per multi-enrolment student than before.

## 30. Decision register

| # | Context | Decision | Rationale | Trade-off |
|---|---|---|---|---|
| 1 | Relationship taxonomy (§4) | E1 v1 implements Independent + Progression only; Supplementary and Replacement deferred | Neither deferred kind produces behavior distinct from Independent (Supplementary) or requires status-machine work out of proportion to this document's scope (Replacement) | Diverges from P6B §L's four-kind roadmap sketch; a future session must re-evaluate Supplementary/Replacement against real need rather than assuming this document already scoped them |
| 2 | Approval vs. commencement (§6) | Option A: create the successor enrolment immediately, gate delivery separately | Matches how `createNextEnrolment` already behaves today (eager creation); avoids a new "plan" aggregate | The enrolment exists before it's deliverable — UI must render this state correctly (NEXT card, §17) or it could read as a data error |
| 3 | Start eligibility (§7) | Fully derived (`predecessor.status === "completed"`), no new persisted field | Equivalent to re-checking final-review completion, without duplicating that authority | None significant — this is strictly the smaller option |
| 4 | Data model (§9) | Option 1: two new fields on `Enrolment`, existing provenance columns left untouched | Smallest model that doesn't overload existing narrowly-gated columns; a graph entity is unjustified for a 0-or-1-edge relationship | If Replacement is ever built, this may need revisiting (a second edge type could tip the balance toward a relationship table) |
| 5 | Legacy data (§10) | Deterministic backfill from existing provenance columns; no inference where none is possible | The existing CHECK already makes every legacy row unambiguous | None — this is a total, lossless function of existing data |
| 6 | Multiple concurrent enrolments (§16, §17) | Represent all of them, don't pick one | This is the actual problem E1 exists to solve (§1) | Requires updating every consumer of `getStudentProgress`'s single-pick shape, not just adding a field |
| 7 | Progression predecessor rule (§7, §11) | Exactly one predecessor, unique-indexed successor, predecessor must pre-exist (cycle-proof by construction) | Directly generalizes today's already-correct `previousEnrolmentId` invariants | None significant |
| 8 | Successor cardinality (§12) | Recommendation options are never relationship rows; only a committed creation call makes a relationship real | Matches today's single-value recommendation field shape; avoids a multi-option schema extension not required for v1 | A centre that wants to record multiple candidate options formally will need a future extension |
| 9 | Mutability (§20) | Relationship metadata correctable before delivery begins, immutable after | Matches every other provenance field's existing immutability pattern once delivery has started | A genuine data-entry mistake discovered after delivery starts has no correction path other than the (unchanged) `cancelled` status |
| 10 | Legacy-data interpretation (§10) | Independent is the honest default for every pre-E1 row without recorded progression provenance | No mechanism ever existed to record any other relationship for those rows | None — this is not a design choice so much as a restatement of fact |
| 11 | Supplementary (§4, §21) | Deferred | Behaviorally identical to Independent under this design | Revisit if/when a real reporting/UX need for the distinct label appears |
| 12 | Replacement (§4, §21) | Deferred | Requires a `canTransition` change the current status model cannot truthfully support without new work | A centre needing to represent "superseded" today must use `cancelled`, which is honest about "no longer active" but not about "why" |
| 13 | Subject/Learning Area (§19) | Not introduced | No behavioral need found; relationship logic depends only on enrolment-level fields | None |
| 14 | E2 boundary (§28) | Not begun | Explicit task instruction; different problem (who delivers) from E1's (how enrolments relate) | None — this is a scope boundary, not a trade-off |

## 31. Existing-defect check (standing rule)

Per this session's standing instruction (mirroring the P6B/P6B-era rule):
if this survey surfaced a genuine existing correctness defect, it was to be
documented and the session stopped before any further change, routed to a
separately-scoped follow-up rather than fixed inline. This survey touched a
wider slice of the enrolment/lesson/review surface than a typical narrow
session, so this check was taken seriously rather than treated as a
formality.

**Finding: no genuine existing correctness defect was found.** Two
borderline candidates were surfaced and are documented above rather than
silently dropped:

- The `ACTIVE_ENROLMENT_STATUSES` (`insights.ts:95`) vs.
  `isCurrentEnrolmentStatus` (`progress.ts:109-113`) status-set
  inconsistency (§2 Q12, §18, §29) — evaluated and classified as a
  **pre-existing terminology inconsistency, not a correctness defect**,
  because no current data can exercise the gap: today, at most one
  non-historical enrolment exists per student in practice (§2 Q1/§N of
  P6B), so `parent_accepted` being excluded from one module's "active" set
  cannot currently produce a wrong result anywhere — there's never a
  second row it would need to catch. It becomes worth correcting only once
  E1 makes multiple concurrent non-historical enrolments a real, common
  case, which is why it's flagged as an implementation-time correction for
  E1.4 (§18, §25) rather than a standalone defect fix now.
- `startEnrolment` reusing the `enrolment_created` activity type for the
  "delivery started" event (`:1413-1426`) (§2 Q12, §22) — evaluated and
  classified as an **audit-trail precision gap, not a correctness defect**:
  it does not cause any wrong authorization decision, wrong data write, or
  wrong read-model output — it only makes the activity log slightly less
  precise about which of two distinct real-world events a given
  `enrolment_created` entry refers to. No production/test code was changed
  to address either finding, per the standing rule; both are documented
  here for a future, separately-scoped session to pick up if desired.

Neither finding met the bar of "produces a wrong result today" that would
require stopping this design session — both are documented and left for
implementation-time attention instead, exactly as the standing rule
prescribes for genuine defects, applied here to two findings that were
close enough to the line to warrant explicit reasoning rather than silent
omission.

---

## 28. Implementation status (N2/E1.2 pre-publication audit — current)

This section is the single authoritative answer to "is E1 implemented?" as
of the N2/E1.2 audit. Everything in §1–§27 above remains the *design*
record; this section records the locally implemented E1 line after the
frozen RC (`v0.9.0-rc.1`) and E1 merge baseline.

**LOCAL NEXT-VERSION DEVELOPMENT: implemented and verified.**
- Domain model (§6/§9): `relationshipType`/`predecessorEnrolmentId` on
  `Enrolment` (`app/lib/domain/types.ts`), independent + progression only.
- Migration (§23): `migrations/0016_e1_relationship_metadata.sql` —
  additive-only, mirrors 0009's trigger-based pattern, and is hardened by
  the N2 pre-publication audit. It remains unapplied remotely.
- Commands (§22): `createIndependentEnrolment`, `createProgressionEnrolment`,
  `createNextEnrolment` (unchanged legacy path) — `app/services/edu-track-service.ts`.
- Derived start eligibility + server-side guard (§7/§14): `canStartDelivery`,
  wired into `startEnrolment` as the sole `LessonSession`-creation choke
  point, proven non-vacuously (guard temporarily removed, the dependent
  tests were confirmed to fail, then restored).
- Legacy data (§10): migration backfill implements the exact deterministic
  rule from §10; `deriveRelationshipType`/`deriveRelationshipView` apply
  the identical rule at read time for any row predating explicit tagging.
- Student360 read model (§17): `StudentProgress.nowEnrolments`/
  `nextEnrolments` (`app/data/progress.ts`) — NOW is never truncated to
  one; NEXT contains only not-yet-started progression successors.
- A **real, previously-latent correctness bug found and fixed**: a
  progression successor whose predecessor ranked *below* it in
  `currentStatusRank` (e.g. predecessor `parent_accepted`, successor
  freshly `enrolled`) could become the student's `currentEnrolment` pick
  while still blocked, and both `app/data/selectors.ts`'s
  `getStudentPrimaryAction` and `app/components/Student360View.tsx`'s
  curriculum-history card would have shown a "Start curriculum"/"Start
  delivery" action for it. Fixed by gating both on `canStartDelivery`, not
  lifecycle status alone. A second, independent bug was found and fixed in
  `loadLessonCommandSnapshot` (`worker/repositories/d1-edutrack-repository.ts`),
  which did not load a progression successor's predecessor row at all,
  making the server-side guard always reject even a genuinely-eligible
  successor. Both fixes are covered by non-vacuous regression tests
  (`tests/e1-flexible-enrolments.test.mjs`).
- Insights (§18), two distinct changes:
  - `buildJourneyStages` now counts every one of a student's NOW
    enrolments' own stage, not a single per-student pick. This is
    genuinely E1-scoped: it changes nothing for any student with zero or
    one NOW enrolment (the common case today), and only changes counting
    for a student with two or more concurrent NOW enrolments — a state E1
    itself makes possible.
  - `ACTIVE_ENROLMENT_STATUSES` aligned to `isCurrentEnrolmentStatus`
    (both now include `parent_accepted`) is **NOT E1-scoped** — flagged
    here for visibility, shipped as its own separate, clearly-labeled
    commit rather than folded into E1's changeset. It corrects a
    pre-existing inconsistency this design's own §18/§29 identified and
    deliberately left unfixed at the time, but the correction itself
    changes the centre-wide `activeEnrolments` count (and any affected
    per-curriculum active count) for **every** `parent_accepted`
    enrolment already in the system, independent of whether E1 is used at
    all. A centre operator will see this number change the moment it
    ships. This is a real, user-visible metric-definition change, not new
    E1 functionality — see `app/data/insights.ts`'s own comment on
    `ACTIVE_ENROLMENT_STATUSES` for the full reasoning.
- Search, Reports: confirmed to need no change, exactly as §18 predicted —
  verified directly against current code, not assumed.
- Tests: `tests/e1-flexible-enrolments.test.mjs` — real HTTP → service →
  repository → migrated SQLite → reload throughout, covering both
  Independent and Progression journeys, graph/provenance invariants,
  permissions, projections, work-queue correctness, data integrity, and
  two non-vacuous proofs. The frozen-RC baseline was 752 passing before this
  audit; the current focused E1 suite also includes the database-boundary
  tests added for this pre-publication audit.
- Explicitly **not** implemented in this session: the "genuinely new,
  useful" per-enrolment Work Queue item enumeration (§18 calls this
  optional polish, not v1's hard requirement, which is "never show a wrong
  action" — that hard requirement is what was fixed and tested); the
  deferred parent-approval gate for progression (§6/§12, explicitly out of
  scope); Replacement/Supplementary relationship kinds (§4/§21, explicitly
  deferred); E2/E3/C2/E4 (explicitly out of scope, §29 of the freeze
  manifest).

**HOSTED / DEPLOYABLE MIGRATION HISTORY: 0011 reconciliation complete;
0016 still pending.** The product owner supplied current staging evidence on
2026-09-26: migrations 0001–0015 and 9001–9008 are applied, 0011 is
published historical migration history and will not be rewritten, and 0016
has not been applied. E1 is locally implemented and verified; this final
pre-publication audit is the remaining gate before staging application.
No Cloudflare, D1, or Wrangler access occurred in this local audit. Nothing
in this section claims that 0016 is deployed, that E1 is hosted-verified, or
that production is verified.
