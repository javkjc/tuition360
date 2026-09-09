-- S2 perf baseline finding: GET /api/dashboard (readResource("dashboard")) read
-- and serialized the ENTIRE activity_records table on every request, unbounded
-- and forever-growing (every lesson/review/report/screening/enrolment event
-- appends a row). The 0014 index only covers per-student ordering
-- (student_id, occurredAt DESC) for the teacher-scoped case; the centre-wide
-- dashboard view has no student_id predicate at all, so it can't use that
-- index for "most recent N regardless of student." This adds the matching
-- global index so a bounded, recency-ordered LIMIT read (see
-- D1EduTrackRepository.loadDashboardActivity) doesn't require a full scan.
CREATE INDEX tuition360_activity_records_occurred_idx
  ON tuition360_activity_records (json_extract(payload, '$.occurredAt') DESC, id);
