# Tuition360 API permission matrix

The Worker exposes only resource routes that have current consumers. Reads
require a resource read permission and state changes require the resource
manage permission plus the reusable same-origin check.

| Route | Read | Mutation |
| --- | --- | --- |
| `/api/dashboard` | `dashboard.read` | none |
| `/api/students` | `students.read` | `POST` `students.manage` |
| `/api/students/:studentId` | `students.read` | `PATCH` `students.manage` |
| `/api/students/:studentId/guardians` | `students.read` | `POST` `students.manage` |
| `/api/students/:studentId/guardians/:guardianId` | `students.read` | `POST`, `PATCH`, `DELETE` `students.manage` |
| `/api/curricula` | `curricula.read` | `curricula.manage` |
| `/api/enrolments` | `enrolments.read` | `POST` `enrolments.manage` |
| `/api/enrolments/:enrolmentId` | `enrolments.read` | `PATCH` `enrolments.manage` |
| `/api/screenings` | `screenings.read` | `POST` `screenings.manage` |
| `/api/screenings/:screeningId` | `screenings.read` | `PATCH` `screenings.manage` |
| `/api/screenings/:screeningId/complete` | none | `POST` `screenings.manage` |
| `/api/screenings/:screeningId/decision` | none | `POST` `screenings.manage` + `enrolments.manage` |
| `/api/lessons` | `lessons.read` | `lessons.manage` |
| `/api/reviews` | `reviews.read` | `reviews.manage` |
| `/api/reports` | `reports.read` | `reports.manage`; new `current` report versions additionally require `reports.publish` |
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

`assignments.read`, `assignments.manage`, and `parent_reports.manage` are
registered for the existing application capability surface. Assignments do not
yet have a separate current API consumer. Parent-report links are public token
routes and are not authorized by `parent_reports.manage`; that permission
protects internal share/decision administration.

Screening completion is a domain command rather than a generic resource PUT.
It requires all four expected resource revisions (`screenings`, `students`,
`enrolments`, and `reports`) and returns the atomically updated resource
envelopes. The decision command requires both screening management and
enrolment management, so a screening operator cannot create or accept an
enrolment without the second permission.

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

## Transitional aggregate route

`/api/state` is deprecated and has no current `RemoteStorageAdapter` caller.
It remains temporarily for controlled migration/rollback, is protected by
`administration.manage`, applies same-origin checks to PUT, and is not a path
for new feature code. Remove it after authenticated deployment verification
confirms there are no external consumers.
