PRAGMA foreign_keys = ON;

-- Product simplification: take-home work is no longer tracked as an
-- assignment with a status/completion lifecycle (assigned/completed,
-- due dates, outstanding counts). It is now a simple free-text note
-- attached directly to a delivered lesson session. The old assignment
-- table is dropped outright and replaced with a minimal notes table.

DROP TABLE IF EXISTS tuition360_take_home_assignments;

CREATE TABLE tuition360_take_home_notes (
  id TEXT PRIMARY KEY NOT NULL,
  student_id TEXT NOT NULL REFERENCES tuition360_students(id),
  enrolment_id TEXT NOT NULL,
  lesson_session_id TEXT NOT NULL,
  author_staff_id TEXT NOT NULL REFERENCES tuition360_staff_users(id),
  note TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  payload TEXT NOT NULL,
  CHECK(length(note) > 0 AND length(note) <= 4000),
  FOREIGN KEY(enrolment_id, student_id)
    REFERENCES tuition360_enrolments(id, student_id),
  FOREIGN KEY(lesson_session_id, enrolment_id, student_id)
    REFERENCES tuition360_lesson_sessions(id, enrolment_id, student_id)
);

CREATE INDEX tuition360_take_home_notes_student_idx
  ON tuition360_take_home_notes(student_id);
CREATE INDEX tuition360_take_home_notes_enrolment_idx
  ON tuition360_take_home_notes(enrolment_id);
CREATE INDEX tuition360_take_home_notes_lesson_idx
  ON tuition360_take_home_notes(lesson_session_id);
