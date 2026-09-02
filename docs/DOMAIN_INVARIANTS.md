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
