# Tuition360 architecture

This repository is the canonical Tuition360 product source. It is an existing
Vinext/React application with a Cloudflare Worker entry point, a typed domain
model, and a service/repository seam. The retrofit keeps those product paths
and adds explicit production and portfolio runtime boundaries.

## Current inventory and disposition

| Area | Current state | Disposition |
| --- | --- | --- |
| React/Vinext routes and shared shell | Existing responsive workspace and parent-report routes | KEEP |
| Domain types and service | Existing versioned student journey logic | KEEP |
| Repository and selectors | Existing safe lookup boundary | KEEP, EXTEND |
| Local snapshot storage | Existing browser/device persistence | KEEP for demo |
| Worker image handling | Existing asset/image Worker path | KEEP |
| Worker resource APIs | Permission-scoped collection transport | KEEP, refine to command DTOs in T1 |
| Worker `/api/state` | Retired aggregate endpoint | KEEP retired with HTTP 410 |
| D1 schema | Existing snapshot plus normalized additive migration | KEEP normalized path; snapshot remains transition knowledge |
| Auth/RBAC/admin/audit | Sibling reusable module | INTEGRATE through package exports, do not duplicate |
| Demo seed | Existing deterministic relational seed | KEEP, sanitize and label |
| Wrangler route/account values | Included a live-looking legacy hostname | REMOVE and parameterize |

## Shared runtime flow

    UI route/component
      -> useEduTrackDatabase / useEduTrackService
        -> EduTrackService
          -> EduTrackRepository
            -> StorageAdapter

    demo         -> MemoryStorageAdapter + LocalSnapshotStorageAdapter + seed
    production   -> RemoteStorageAdapter -> Worker resource/command APIs -> D1
                                       -> reusable auth/RBAC/audit/security

The UI does not import D1 bindings, Worker secrets, or Cloudflare Access. The
production adapter uses the same repository and service contracts as demo. The
demo adapter uses the same seed and service, and reset replaces the complete
snapshot rather than implementing a second set of business rules.

## Production persistence

`migrations/0002_tuition360_normalized.sql`,
`migrations/0003_student_guardian_metadata.sql`,
`migrations/0004_t2_screening_history.sql`,
`migrations/0005_t2_integrity_constraints.sql`, and
`migrations/0006_t2_6_lesson_foundation.sql` plus `worker/repositories/` provide
the production D1 path. Domain collections are stored in normalized tables
with explicit relationship columns, indexes, token hashes, a separate
screening-result table, and per-resource revisions. The validated domain JSON
payload remains in each row so existing service behavior is preserved while
SQL stays localized to the Worker repository.

`/api/state` is retired and returns HTTP 410 for reads and writes. Generic
resource PUT is retired the same way. There is no aggregate mutation fallback.

Students and enrolments use `worker/t1-api.ts`. The handler performs the auth
gate before parsing mutation bodies, applies the shared `EduTrackService` to a
D1-loaded snapshot, and writes scoped student or enrolment resources. The
client transport translates local service mutations into these command routes;
it does not send aggregate state for T1 writes.

Screenings use `worker/t2-api.ts`. Reads are permission-scoped and screening
mutations run through the same service in both modes. Production screening
completion validates the pinned assessment/rubric versions, writes the frozen
session, recommendation, report snapshot, student state, normalized screening
results, and application audit statements in one D1 batch. The browser sends
bounded screening queries and commands rather than aggregate `/api/state`
updates. Filtering on the current screening list is client-side over the
bounded authenticated resource response; the service remains the business
and isolation boundary.

Lessons use typed `GET /api/lessons`, `GET /api/lessons/:lessonSessionId`, and
`GET /api/lessons?enrolmentId=...` reads plus typed start and completion
commands. Lesson mutations require `lessons.manage`; operations that start or
complete an enrolment also require `enrolments.manage`. The D1 repository uses
targeted lesson-session reads and writes and includes required application audit
statements in the same batch. Lesson sessions store their student, enrolment,
template, and planned-activity snapshot, so later curriculum/template
publication cannot rewrite delivery history.

The recommendation is a stable pair of curriculum definition/version IDs. The
screening and report retain that exact version, and the recommendation
enrolment records its source screening. Staff acceptance is authorized by
both `screenings.manage` and `enrolments.manage` before the T1 enrolment state
changes. Public parent report links remain a separate token trust boundary.

## Auth/admin integration boundary

The reusable module is consumed as `@zeren/reusable-auth` from the checked-in
private package artifact `packages/zeren-reusable-auth.tgz`. It remains the
owner of identity verification, ACTIVE-user enforcement, system roles,
permission checks, audit inserts, request IDs, runtime logging, security
middleware, admin APIs, and provisioning. Tuition360 owns only the application
manifest and the narrow adapter in
`worker/integration/access-control/route-guard.ts`.

`/api/admin/*` delegates to the reusable admin handler. The application-specific
sync route calls the reusable registry with the Tuition360 manifest. See
`docs/AUTH_INTEGRATION.md` and `docs/API_PERMISSIONS.md`.

## Framework and routes

The application uses React 19, Vinext, Vite, and a Cloudflare Worker. The
existing route surface is preserved: dashboard, students and nested Student
360 routes, screenings, curriculum, lessons, reviews, reports, content,
administration, access-denied, and parent report share routes.

## Safest migration sequence

1. Install the reusable package boundary and run its auth tests.
2. Register the Tuition360 permission manifest and default roles.
3. Apply package-owned auth migrations and the normalized Tuition360 migrations
   in a non-production environment.
4. Run authenticated provision -> access -> revoke tests and domain regression
   tests against the resource APIs and parent-report boundary.
5. Rehearse migrations 0001 through 0006 against representative pre-0005 data.
   Migration 0005 is the corrective pre-production rebuild and intentionally has
   no explicit transaction wrapper: Wrangler/D1 applies each migration in its
   migration transaction. Its preflight fails before table replacement for
   orphaned/invalid rows; copy/postflight failures are surfaced and rolled back
   by the migration runner. Migration 0006 applies the constrained Lesson
   foundation after Lesson rows have been seeded/rehearsed.
6. Create Cloudflare resources, set secrets, apply migrations, and deploy only
   as an explicitly authorized later operation.

## T2.6 production integrity boundary

Migration 0005 is a forward-only rebuild of the transitional T1/T2 tables.
It preserves identifiers and payloads while adding relational primary keys,
foreign keys, finite-status checks, version uniqueness, and one-primary-
guardian-per-student uniqueness. Referenced records are retained; archive or
status transitions are used instead of physical deletion.

The D1 repository uses targeted upserts and targeted association/result
updates. It does not delete and reinsert a historical parent collection.
Resource reads query the collections needed by the requested resource. A
resource revision, business mutation, and required application audit
statements commit in one D1 batch.

The authoritative recommendation assignment is the exact
`curriculumVersionId`. Screening, report, and recommendation enrolment rows
retain that version, and each recommendation enrolment has one exact
`sourceScreeningId`. The current single-row lifecycle is
`recommended -> parent_accepted -> enrolled -> in_progress -> completed`,
with cancellation from active states; direct skips are rejected. A screening
completion creates a recommendation row and requires both
`screenings.manage` and `enrolments.manage`.

Completed screenings require completion time, pinned assessment/rubric
versions, all criterion results from the pinned assessment, a finite overall
score, a tier, and a recommendation version where applicable. Guardian
identity is shared across linked students; a guardian contact update
intentionally updates the shared guardian record. Teacher row scope remains
an unresolved product decision: current authorization is permission-level and
does not invent assignment-only access.

The session payload is the domain snapshot returned by the existing service;
`tuition360_screening_results` is a synchronized relational projection used
for uniqueness, student/session integrity, and SQL inspection. The repository
updates both in one batch and does not expose an independent result-write API.

`student_guardians` is the authoritative student/guardian relationship.
The legacy nullable `guardians.student_id` column is retained only so migration
and old stored rows remain readable; active service, selector, API, and
repository paths do not read or write it. A guardian may therefore be shared
safely across students and is updated as a reusable contact identity.

Parent decisions are bound to the exact active report share, guardian, student,
report, source screening, and pinned curriculum version. A first meaningful
production decision writes the parent decision, activity record, resource
revisions, and `PARENT_DECISION_RECORDED` application audit event in one D1
batch. Repeated idempotent decisions do not create a second decision event.

## T3 Lesson Delivery

`LessonTemplate` is curriculum content bound to one immutable
`curriculumVersionId`. Template rows are immutable through the domain write
boundary; a later curriculum version receives new template IDs. A
`LessonSession` is the student-specific delivery record and stores the exact
enrolment, student, template, lesson order, planned-activity snapshot, delivery
state, observations, result summary, and completion time. Completed sessions are
read-only history. No lesson-level rubric engine is introduced because the
current Lesson domain has no rubric association.

Lesson list and workspace reads use typed Lesson routes. Start, progress save,
and completion use targeted D1 operations with optimistic revisions. Production
UI commands report success only after the remote response acknowledges the
mutation; conflicts, validation failures, server failures, and network
failures reconcile the local snapshot to authoritative data when possible and
preserve the active form input.
`LESSON_ENROLMENT_STARTED`, `LESSON_UPDATED`, and `LESSON_COMPLETED`
application audit records are written in the same D1 batch as the business
mutation. Repeated start and completion are no-ops; a completed session is
never replaced. The demo uses the same service lifecycle and validation rules
as production. Take-home workflow is not part of T3.

Lesson start requires `lessons.manage` and `enrolments.manage`; progress save
and completion require `lessons.manage`. Completion only changes the lesson
session, lesson progression, and lesson audit record; even the final lesson
leaves the enrolment `in_progress`. Curriculum Review remains the sole
lesson-independent authority for the later enrolment completion transition.
Authenticated reusable-auth identity is the audit actor; assigned teacher data
is not an actor override.

Completed lesson sessions retain title and planned activities directly. The
current supported write boundary also makes `LessonTemplate` rows immutable,
so historical views resolving overview/objectives from the pinned template
cannot drift under supported operations. Snapshotting those two fields remains
safe deferred debt rather than a T3 model change.

## T4 Take-home Support

`TakeHomeAssignment` is a relational, teacher-issued record with exact
`studentId`, `enrolmentId`, and `lessonSessionId` ownership. The source session
and enrolment are the identity authority; the assignment stores only its own
instructions, optional title/summary, actor, status, timestamps, and revision.
There is at most one assignment for a source lesson. Its `assigned` to
`completed` lifecycle is independent from lesson completion and never changes
enrolment status.

The assignment instructions are the historical snapshot. Curriculum and lesson
template identity is resolved through the immutable source session and pinned
enrolment version. Template overview/objectives remain safely referenced because
their production mutation boundary is immutable; snapshotting those fields is
deferred debt. No attachment storage exists in the current architecture, so
T4 keeps a nullable reference-ready column but rejects non-null attachment input.

`GET /api/take-home-notes`, `GET /api/take-home-notes/:id`, `POST /api/take-home-notes`,
`PATCH /api/take-home-notes/:id`, and `POST /api/take-home-notes/:id/complete` use
`take_home_notes.read` for reads and `take_home_notes.manage` for mutations. Production
commands stage the domain change locally, then return success only after one D1
batch has committed the assignment, activity record, resource revision, and
application audit event. A failure reconciles the remote snapshot. Demo uses
the same service rules with synchronous in-memory persistence.

Migration-owned expression indexes and some cross-row/domain checks remain in
SQL migrations; Drizzle mirrors the relational columns, keys, indexes, and
important status checks without claiming to replace those migration-owned
constraints. The assessment-session to enrolment composite foreign key is
also migration-owned because declaring that cycle directly in Drizzle creates
an inferred-initializer cycle; the deployed SQLite schema remains the
authority for that relationship.

`/api/state` and generic resource PUT are retired with HTTP 410. The demo
repository remains in-memory and shares the same service lifecycle and
reference rules as production.
