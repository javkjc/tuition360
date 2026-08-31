# Tuition360 domain invariants

The service and repository preserve the existing product rules. The test suite
covers these behaviors before and after the mode retrofit.

- A lookup for an unknown or mismatched identifier returns no record; it never
  substitutes another student's record.
- An assessment session retains the exact assessment and rubric versions used
  for that session.
- An enrolment retains the exact curriculum version assigned at creation.
- Publishing a new curriculum or rubric version does not rewrite historical
  enrolments, sessions, or scores.
- Published report versions are immutable snapshots of their results,
  breakdowns, summaries, recommendations, and version metadata.
- A correction creates a new report version and supersedes the previous one;
  it does not mutate published history.
- Parent decisions are scoped to the exact report share, student, and guardian.
- Lesson completion is idempotent where already implemented: repeating the
  same completion does not duplicate activity or corrupt progress.
- Student journey records remain relational in the shared in-memory/D1
  aggregate shape: students, guardians, staff, content versions, enrolments,
  lessons, reviews, reports, shares, decisions, and activity records.

The demo repository must conform to these same service contracts. It may reset
its storage, but it may not bypass or redefine these rules.
