PRAGMA foreign_keys = ON;

CREATE UNIQUE INDEX IF NOT EXISTS tuition360_lesson_sessions_id_enrolment_student_uq
  ON tuition360_lesson_sessions(id, enrolment_id, student_id);

CREATE TABLE tuition360_take_home_assignments (
  id TEXT PRIMARY KEY NOT NULL,
  student_id TEXT NOT NULL REFERENCES tuition360_students(id),
  enrolment_id TEXT NOT NULL,
  lesson_session_id TEXT NOT NULL,
  title TEXT,
  instructions TEXT NOT NULL,
  summary TEXT,
  attachment_ref TEXT,
  status TEXT NOT NULL CHECK(status IN ('assigned', 'completed')),
  assigned_by_staff_id TEXT NOT NULL REFERENCES tuition360_staff_users(id),
  assigned_at TEXT NOT NULL,
  completed_at TEXT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  payload TEXT NOT NULL,
  UNIQUE(lesson_session_id),
  CHECK(title IS NULL OR length(title) <= 160),
  CHECK(length(instructions) <= 6000),
  CHECK(summary IS NULL OR length(summary) <= 1200),
  CHECK(attachment_ref IS NULL OR length(attachment_ref) <= 240),
  FOREIGN KEY(enrolment_id, student_id)
    REFERENCES tuition360_enrolments(id, student_id),
  FOREIGN KEY(lesson_session_id, enrolment_id, student_id)
    REFERENCES tuition360_lesson_sessions(id, enrolment_id, student_id),
  CHECK(
    (status = 'assigned' AND completed_at IS NULL)
    OR (status = 'completed' AND completed_at IS NOT NULL)
  )
);

CREATE INDEX tuition360_take_home_assignments_student_status_idx
  ON tuition360_take_home_assignments(student_id, status);
CREATE INDEX tuition360_take_home_assignments_enrolment_idx
  ON tuition360_take_home_assignments(enrolment_id);
CREATE INDEX tuition360_take_home_assignments_lesson_idx
  ON tuition360_take_home_assignments(lesson_session_id);
