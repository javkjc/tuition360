# Tuition360 domain invariants

The service and repository preserve the existing product rules. The test suite
covers these behaviors before and after the mode retrofit.

- A lookup for an unknown or mismatched identifier returns no record; it never
  substitutes another student's record.
- An assessment session retains the exact assessment and rubric versions used
  for that session.
- A screening recommendation retains the exact curriculum version selected by
  the deterministic tier mapping; it is never represented only as display
  text.
- A recommendation enrolment records its source screening and must reference
  the same student, an existing completed screening, and the recommended
  curriculum version.
- A screening save may remain partial while draft; completing it requires all
  criteria and freezes the scored result, tier, recommendation, and report
  snapshot.
- An enrolment retains the exact curriculum version assigned at creation.
- Publishing a new curriculum or rubric version does not rewrite historical
  enrolments, sessions, or scores.
- Published report versions are immutable snapshots of their results,
  breakdowns, summaries, recommendations, and version metadata.
- Completed screening and review sessions preserve their scored results and
  source assessment/rubric versions.
- A correction creates a new report version and supersedes the previous one;
  it does not mutate published history.
- Parent decisions are scoped to the exact report share, student, and guardian.
- Guardian identity is separate from student association: a guardian can be
  linked to multiple students through `student_guardians`, while reads remain
  scoped to the requested student.
- Enrolment status changes preserve the pinned `curriculumVersionId`; the
  curriculum version cannot be changed by an update command.
- Parent acceptance updates only the exact recommended curriculum version
  recorded by the report/screening; it cannot promote another version for the
  same student.
- Lesson completion is idempotent where already implemented: repeating the
  same completion does not duplicate activity or corrupt progress.
- Student journey records remain relational in the shared in-memory/D1
  aggregate shape: students, guardians, staff, content versions, enrolments,
  lessons, reviews, reports, shares, decisions, and activity records.
- Normalized D1 writes validate references and reject removal or mutation of
  historical curriculum, rubric, assessment, lesson, report, and audit records.
- D1 resource writes use optimistic revisions so an older browser cannot
  silently overwrite a newer state.

The demo repository must conform to these same service contracts. It may reset
its storage, but it may not bypass or redefine these rules.

T2.5 additionally requires one primary guardian per student, exact
`sourceScreeningId` recommendation provenance, and exact curriculum-version
consistency across screening, report, recommendation, and enrolment. Completed
screenings are final records. Aggregate `/api/state` and generic resource PUT
are not writable compatibility paths. Required audit statements are committed
with the business mutation in the same D1 batch; a failed batch rolls back both.
Referenced records are archived or superseded instead of physically deleted.

T2.6 adds the following production foundation rules:

- `student_guardians` is the only active relationship source of truth;
  `guardians.student_id` is legacy-only compatibility data.
- A delivered lesson session is an historical record pinned to its enrolment,
  student, lesson template, and planned-activity snapshot. Starting an
  enrolment creates only missing sessions and never replaces existing history.
- Lesson reads and mutations use targeted typed repository/API operations;
  generic resource mutation remains retired.
- The session JSON contains the authoritative mutable screening result set.
  `tuition360_screening_results` is a synchronized relational projection and
  is not an independent result-write source.
- Demo parent decisions use the exact guardian on the share, matching the
  production token-bound path. Parent decisions are audited atomically and
  exclude report tokens and contact data.
- Malformed persisted JSON is an integrity failure. It is returned as a safe
  request failure and logged only with request ID, resource type, and record ID.
- Rubric versions require one finite threshold for each known tier, including
  an inclusive zero floor; duplicate, out-of-domain, non-finite, or incomplete
  thresholds are rejected before use.

T3 Lesson Delivery adds:

- Lesson templates are immutable content rows bound to one curriculum version;
  a new curriculum version uses new template IDs.
- A lesson session is bound to one enrolment, its student, and its pinned
  curriculum-version template. Its planned activities are snapshotted when
  the session is created.
- Only the current session of an in-progress enrolment can be edited or
  completed. Saving progress does not complete it; completion records
  `conductedAt`, preserves final delivery data, and advances at most the next
  lesson. Completing the final lesson leaves the enrolment `in_progress` with
  `completedAt` null; only Curriculum Review may transition it to `completed`.
- For an open enrolment with unfinished sessions, exactly one session is
  `current`: the lowest-order unfinished lesson. Earlier completed sessions
  remain completed and later unfinished sessions are `upcoming`. Starting an
  enrolment repairs this invariant idempotently and adds only missing sessions.
  Existing and completed lesson history is never deleted or recreated.
- Lesson mutation payloads are bounded at the service and API boundaries;
  oversized activity lists, activity items, observations, and result summaries
  are rejected without truncation.
- Lesson progress and completion mutations require audit in the same D1 batch;
  repeated no-op commands do not emit duplicate change events.
