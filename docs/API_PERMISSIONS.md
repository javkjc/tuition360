# Tuition360 API permission matrix

The Worker exposes only resource routes that have current consumers. Reads
require a resource read permission and state changes require the resource
manage permission plus the reusable same-origin check.

| Route | Read | Mutation |
| --- | --- | --- |
| `/api/dashboard` | `dashboard.read` | none |
| `/api/students` | `students.read` | `POST` `students.manage` |
| `/api/students/:studentId` | `students.read` | `PATCH` `students.manage`; reassigning `assignedTeacherId` additionally requires `administration.manage` |
| `/api/students/:studentId/guardians` | `students.read` | `POST` `students.manage` |
| `/api/students/:studentId/guardians/:guardianId` | `students.read` | `POST`, `PATCH`, `DELETE` `students.manage` |
| `/api/curricula` | `curricula.read` | `curricula.manage` |
| `/api/enrolments` | `enrolments.read` | `POST` `enrolments.manage` |
| `/api/enrolments/:enrolmentId` | `enrolments.read` | `PATCH` `enrolments.manage` |
| `/api/screenings` | `screenings.read` | `POST` `screenings.manage` |
| `/api/screenings/:screeningId` | `screenings.read` | `PATCH` `screenings.manage` |
| `/api/screenings/:screeningId/complete` | none | `POST` `screenings.manage` + `enrolments.manage` (creates the recommendation row) |
| `/api/screenings/:screeningId/decision` | none | `POST` `screenings.manage` + `enrolments.manage` |
| `/api/lessons` | `lessons.read` | `lessons.manage` |
| `/api/lessons/:lessonSessionId` | `lessons.read` | `PATCH` progress: `lessons.manage`; `POST /complete`: `lessons.manage` |
| `/api/lessons/start` | none | `lessons.manage` + `enrolments.manage` |
| `/api/take-home-notes` | `take_home_notes.read` | `POST` `take_home_notes.manage` |
| `/api/take-home-notes/:noteId` | `take_home_notes.read` | `PATCH` `take_home_notes.manage` |
| `/api/take-home-notes/:noteId/complete` | none | `POST` `take_home_notes.manage` |
| `/api/reviews` | `reviews.read` | `reviews.manage` |
| `/api/reports` | `reports.read` | `reports.manage`; new `current` report versions additionally require `reports.publish` |
| `/api/reports/:reportVersionId/share` | none | `POST` `parent_reports.manage` |
| `/api/reports/:reportVersionId/shares/:shareId/resend` | none | `POST` `parent_reports.manage` |
| `/api/reports/:reportVersionId/shares/:shareId/revoke` | none | `POST` `parent_reports.manage` |
| `/api/enrolments/:enrolmentId/next` | none | `POST` `enrolments.manage` + `reviews.read` + `curricula.read` |
| `/api/students/:studentId/progress` | `students.read` + `enrolments.read` + `curricula.read` + `screenings.read` + `lessons.read` + `take_home_notes.read` + `reviews.read` | none |
| `/api/enrolments/:enrolmentId/progress` | same as student progress | none |
| `/api/session/permissions` | active authenticated user | none |
| `/api/admin/*` | reusable admin policy | reusable admin policy |
| `/api/admin/access-control/sync` | none | active `SUPER_ADMIN` plus same-origin POST |

`reports.publish` is registered for publication transitions and included in the
application defaults. Creating/correcting a non-published report requires
`reports.manage`; a resource write that introduces a new `current` report also
requires `reports.publish`.

T1/T2 command handlers authorize before parsing mutation bodies, invoke the shared
domain service against a D1-loaded snapshot, and persist only the relevant
resource envelope with its expected revision. They never accept actor identity,
roles, permissions, or student ownership from the request body.

`take_home_notes.read`, `take_home_notes.manage`, and `parent_reports.manage` are
registered for the existing application capability surface. Take-home note
reads and commands use the typed routes above. Parent-report links are public token
routes and are not authorized by `parent_reports.manage`; that permission
protects internal share/decision administration.

Screening completion is a domain command rather than a generic resource PUT.
It requires all four expected resource revisions (`screenings`, `students`,
`enrolments`, and `reports`) and returns the atomically updated resource
envelopes. The decision command requires both screening management and
enrolment management, so a screening operator cannot create or accept an
enrolment without the second permission.

Lesson start and completion are also domain commands. Start requires both
lesson and enrolment management because it opens delivery and sets enrolment
dates; completion requires only lesson management because it no longer changes
enrolment state. Both use targeted D1 operations, preserve existing session
rows, and require application audit in the same batch. `assignedTeacherId`/
`teacherId` is assignment data; the actor for audit and authorization always
comes from reusable-auth and cannot be supplied in the request body.

Lesson progress saves use `PATCH /api/lessons/:lessonSessionId` with only the
mutable delivery fields. They do not change status or enrolment state. Lesson
start and completion return HTTP 409 on stale resource revisions, while
repeated idempotent commands do not create duplicate audit events.

Next-curriculum renewal (`POST /api/enrolments/:enrolmentId/next`) is a domain
command, not a generic resource write. It requires `enrolments.manage` plus
`reviews.read` and `curricula.read`, since it reads the completed final review
and the target curriculum version before creating the successor enrolment.

Report-share create/resend/revoke (`POST /api/reports/:reportVersionId/share`,
`.../shares/:shareId/resend`, `.../shares/:shareId/revoke`) are internal
share-administration commands, distinct from the public parent-report route
below. All three require `parent_reports.manage` plus same-origin POST.

Reassigning a student's `assignedTeacherId` is a roster-ownership change, not a
routine profile edit: `PATCH /api/students/:studentId` requires
`administration.manage` in addition to `students.manage` whenever the request
body includes `assignedTeacherId`, so only `CENTRE_ADMIN` (who holds
`administration.manage`) can move a student between teachers; `TEACHER` gets
403 `permission_denied` on that field even for a student already in their own
scope. Every other student field remains editable under `students.manage`
alone.

Progress reads (`GET /api/students/:studentId/progress`,
`GET /api/enrolments/:enrolmentId/progress`) are read-only projections and
require the full set of read permissions listed above, since the projection
aggregates across students, enrolments, curricula, screenings, lessons,
take-home notes, and reviews.

## Application defaults

`CENTRE_ADMIN` receives all Tuition360 application permissions.

`TEACHER` receives dashboard, student read, screening read/manage, curriculum
read, enrolment read/manage, lesson read/manage, assignment read/manage, review
read/manage, report read/manage/publish, and parent-report management. Neither
application default role defines `SUPER_ADMIN`.

The manifest is validated against the reusable registry: every default-role
permission must exist, application-default roles remain manifest-managed,
custom roles remain admin-managed, and system permissions remain auth-core
owned.

## Public parent-report route

`GET /api/parent/report/:token` and the token-bound `POST` decision action are a
separate trust boundary. They perform hashed token, active status, expiry,
report, student, and guardian checks. A valid response contains only the
intended report fields, student initial, guardian relationship, recommendation
name, and decision state. The POST requires same-origin protection and accepts
only the two existing decision values. Invalid, expired, revoked, and
cross-student cases return the same safe not-found response and reveal no
internal permissions or unrelated records.

## Retired aggregate route

`/api/state` has no current caller and returns HTTP 410 for both reads and
writes. It is not a second persistence model. Generic resource PUT likewise
returns HTTP 410; production mutations use typed command routes.
