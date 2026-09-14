# Tuition360 — product definition

This is the authoritative product definition. It describes what Tuition360
is, who it is for, and how the terms used elsewhere in this repository
(code, tests, other docs) map onto real product concepts. Where this
document and code disagree, the code is correct and this document is stale —
report it.

## 1. Purpose

Tuition360 is an operations system for a tuition / special-education centre.
It covers one student's journey end to end: an initial screening assessment,
a curriculum recommendation, a parent's decision, enrolment against a
specific curriculum version, lesson-by-lesson delivery, progress review, a
shareable report, and — where appropriate — a next curriculum and a new
enrolment.

The problem it solves: centres running this kind of programme need to
answer, for any student, "where are they in their programme, what was
recommended and why, what has actually been delivered, and what did we tell
the parents" — durably and consistently, not by reconstructing it from a
spreadsheet or a teacher's memory. Every step above (screening result,
recommendation, curriculum version used, lesson delivered, review outcome,
report sent) is a real, queryable record, and historical records do not
change retroactively when the curriculum or rubric changes later.

Tuition360 is not a generic school information system, a CRM, or a billing
platform — see `docs/product/DECISIONS.md` for what is deliberately excluded
and why.

## 2. Actors

Only actors with real, implemented routes/permissions are documented. Roles
are enforced by `@zeren/reusable-auth` permission checks against the
Tuition360 application manifest (`worker/integration/access-control/
application-manifest.ts`); see `docs/API_PERMISSIONS.md` for the exact route
matrix.

### Centre administrator (`CENTRE_ADMIN`)

- Holds every Tuition360 application permission (`docs/API_PERMISSIONS.md`,
  "Application defaults").
- Responsibilities: full student/guardian roster, curriculum authoring
  (draft/amend/publish/archive), reassigning a student between teachers
  (`administration.manage`, required in addition to `students.manage` for
  the `assignedTeacherId` field), staff/permission administration (via the
  reusable admin surface), and everything a teacher can do.
- Out of scope: identity provisioning and `SUPER_ADMIN` semantics remain
  owned by `@zeren/reusable-auth`, not by the Tuition360 application layer.

### Teacher / centre staff (`TEACHER`)

- Responsibilities: dashboard, student records (read), screening
  (read/manage), curriculum (read), enrolment (read/manage), lesson delivery
  (read/manage), take-home notes (read/manage), reviews (read/manage),
  reports (read/manage/publish), and parent-report share management.
- Boundary: cannot reassign a student to a different teacher
  (`administration.manage` is required and is not part of the `TEACHER`
  default role) — this is enforced at the API layer, not just hidden in the
  UI.
- Row-level scope: authorization here is *permission-level*, not
  assignment-scoped — a `TEACHER` with `students.manage` is not restricted
  by the code to only their own assigned students. This is a documented,
  intentional product decision, not a bug — see "current teacher row-scope
  assumption" in `docs/product/DECISIONS.md` and the corresponding entry in
  `docs/product/RISKS.md`. It must not be changed as part of a cosmetic or
  per-centre fix.

### Parent / guardian (read-only, via report share link)

- Accesses exactly one thing: `GET /api/parent/report/:token` and its
  token-bound decision `POST`, resolved through a hashed, active,
  non-expired, non-revoked bearer token — never a login, never a role.
- Responsibilities: view a shared report, and record one of the two
  supported decisions (`accepted` / `discussion_requested`) against the
  specific recommended curriculum version tied to that report.
- Out of scope, by design: parents have no account, no dashboard, no visibility
  into any other student's data, no ability to browse curricula, and no way
  to see take-home note content (a completion report exposes only a note
  *count*, never the content — `docs/ARCHITECTURE.md`, T4). See
  `docs/product/DECISIONS.md`, "read-only parent share link rather than
  parent account."

No other actor (e.g. a student-facing login, a super-admin persona defined
by this application, or a billing/ops role) is implemented. Do not describe
one as current behavior.

## 3. End-to-end product journey

This is the authoritative journey, in the exact terminology the code and
tests use:

    Student -> Guardian
      -> Screening (weighted multi-criterion scoring against a pinned
         assessment/rubric version)
      -> Recommendation (deterministic tier -> curriculum version mapping,
         frozen at screening completion)
      -> Parent Decision (guardian accepts, or requests discussion, against
         the exact recommended curriculum version)
      -> Enrolment (pinned to that exact curriculum version)
      -> Lesson Delivery (session by session, against the enrolment's pinned
         curriculum version's lesson templates)
      -> Mid-Stage Review (due at the curriculum version's configured lesson
         number; does not gate further lessons)
      -> Continue Lessons
      -> Final Review (the only thing that can transition an enrolment to
         `completed` — not the final lesson itself)
      -> Report (an immutable snapshot version, created at review completion)
      -> Share Report (hashed bearer token, mandatory expiry, resend/revoke)
      -> Next Curriculum (optional; recommended from the completed
         enrolment's final review and report)
      -> New Enrolment (against the newly recommended curriculum version)
      -> Lesson Delivery again

### Why "next curriculum" creates a new enrolment instead of editing the old one

An `Enrolment` pins one exact `curriculumVersionId` for its entire life
(`docs/DOMAIN_INVARIANTS.md`: "An enrolment retains the exact curriculum
version assigned at creation... the curriculum version cannot be changed by
an update command"). A student progressing to a different curriculum (a
harder tier, a different programme) is not an edit to what already happened
— it is a genuinely new engagement with its own pinned version, its own
lesson templates, its own review schedule, and its own eventual report. Reusing
the same enrolment row would either (a) force the old curriculum version's
lesson/review history to be reinterpreted under the new version, which
breaks the "history stays historically true" principle, or (b) require a
second mutable "current curriculum" field that the rest of the domain (lesson
templates, review due-lesson numbers, reports) would have to branch on. A new
`Enrolment` with `sourceScreeningId`/provenance pointing back at the
originating final review keeps every step of both curricula intact and
independently auditable. See `tests/t7-next-curriculum.test.mjs` and the
"exact-finalized-report provenance" rule confirmed under mutation testing in
`docs/M3_MUTATION_TESTING_REPORT.md` (M5/M6).

## 4. Domain glossary

Plain-language definitions of the terms used throughout the app, tests, and
other docs. See `app/lib/domain/types.ts` for the authoritative type
definitions.

| Term | Definition | Lifecycle / immutability |
|---|---|---|
| **Student** | The person receiving the programme. | Has a status (`active` / `awaiting_action` / `completed`); linked to one or more guardians via `student_guardians`. |
| **Guardian** | A parent/guardian contact, independent of any one student. | Can be linked to multiple students (`student_guardians`); a guardian contact update is shared across every linked student by design. |
| **Screening** | A weighted, multi-criterion assessment session used to place a student. | Completing it freezes the scored result, tier, and recommendation as a historical record; a later assessment/rubric version never recalculates it. |
| **Assessment (Definition/Version)** | The criteria and scoring structure a screening or review is scored against. | Versioned; a session pins the exact version it used. |
| **Rubric (Definition/Version)** | The tier thresholds (e.g. Tier A/B/C) a scored assessment is mapped through. | Versioned; requires one finite threshold per known tier including an inclusive zero floor. |
| **Recommendation** | The curriculum version a completed screening's deterministic tier mapping selected. | A stable pair of curriculum definition/version IDs, never re-derived after the fact. |
| **Curriculum (Definition/Version)** | A named programme (e.g. "Foundation Communication Programme") and one immutable published/draft/archived version of it. | Draft is editable; publishing freezes it — a published version is never edited, only superseded by a new version. Archiving is blocked while any enrolment is still active against it. |
| **LessonTemplate** | Immutable, version-bound reference content (a planned lesson) belonging to one curriculum version. | A new curriculum version gets new template IDs; a template is never mutated in place. |
| **Enrolment** | A student's engagement with one exact curriculum version. | Pins `curriculumVersionId` for life; status moves `recommended -> parent_accepted -> enrolled -> in_progress -> completed`, with cancellation from active states — direct skips are rejected. |
| **LessonSession** | The student-specific delivery record for one planned lesson. | Historical once completed; stores the enrolment, student, template, and a snapshot of the planned activities at creation time, so later template changes cannot rewrite what was actually delivered. |
| **Take-home note** | An optional, free-text note attached to a delivered lesson session. | Independent of lesson completion; never changes enrolment status; note *content* is never included in a parent-facing report (only a count). |
| **Mid-Stage Review** | A review due at a curriculum version's configured lesson number. | Does not gate continued lesson delivery. |
| **Final Review** | The review that authorizes enrolment completion. | The only thing that can transition an enrolment's status to `completed` — not the final `LessonSession` itself, which leaves the enrolment `in_progress`. |
| **ReportVersion** | An immutable snapshot of a screening evaluation, mid-curriculum progress, or curriculum completion. | A correction creates a new, superseded-chain version; it never mutates a published one. Status is `current` or `superseded`. |
| **Report Share** | A hashed, expiring, revocable bearer-token link to one report version, for one guardian. | Mandatory 30-day expiry; resend is revoke-and-replace, not an edit; a public token-consumption endpoint is the only way a guardian ever reaches it. |
| **Parent Decision** | A guardian's recorded response (`accepted` / `discussion_requested`) to a report's recommendation, via the exact share it was made on. | Scoped to the exact share/student/guardian/recommended curriculum version; cannot promote a different curriculum version for the same student. |
| **Next Curriculum** | The recommended curriculum version following a completed enrolment's final review. | Creates a brand-new `Enrolment`; never reopens or edits the completed one. |

## 5. Product principles

These are principles already expressed in the implemented behavior and
tests, not aspirations:

- **Historical records stay historically true.** Publishing a new curriculum
  or rubric version never rewrites past enrolments, sessions, or scores
  (`docs/DOMAIN_INVARIANTS.md`).
- **Published curriculum versions are immutable.** Only a draft can be
  edited; publishing freezes it (`tests/domain.test.mjs`, M1 in
  `docs/M3_MUTATION_TESTING_REPORT.md`).
- **Enrolments pin an exact curriculum version.** Never a "current
  curriculum" pointer that can drift.
- **Lesson design and lesson delivery are distinct.** `LessonTemplate`
  (design-time, immutable, version-bound) is a different object from
  `LessonSession` (delivery-time, student-specific, historical once
  completed) — `docs/ARCHITECTURE.md`, T3.
- **The final lesson does not complete an enrolment.** Completing the last
  `LessonSession` leaves the enrolment `in_progress`; only Final Review
  completion transitions it to `completed`
  (`docs/DOMAIN_INVARIANTS.md`, T3).
- **Reports are immutable snapshots.** A correction is a new version, never
  an edit to a published one.
- **Progression creates a new enrolment.** See §3 above.
- **Progress is derived, not duplicated.** Progress reads
  (`/api/students/:id/progress`, `/api/enrolments/:id/progress`) are
  read-only projections aggregated from the underlying records, not a
  separately maintained progress field that can drift out of sync.
- **Parent access is report-specific and read-only.** No parent account, no
  browsing — a single-token, single-report boundary
  (`docs/API_PERMISSIONS.md`, "Public parent-report route").
- **Take-home support is guidance, not assignment/submission tracking.** A
  free-text note attached after delivery, with no due-date, submission, or
  grading model — deliberately simplified from an earlier "assignment"
  framing (see the decision register).

## 6. Related documents

- `docs/product/DECISIONS.md` — decision register and scope/non-goals
- `docs/product/TRACEABILITY.md` — requirement traceability and acceptance criteria
- `docs/product/RISKS.md` — risks, assumptions, and open product decisions
- `docs/ARCHITECTURE.md` — technical architecture
- `docs/DOMAIN_INVARIANTS.md` — the underlying invariant list this document explains in product terms
