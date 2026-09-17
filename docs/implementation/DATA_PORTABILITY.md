# Tuition360 — data import/export dictionary

This documents the scoped, safe import/export surface added for initial
centre onboarding and centre-owned data portability. It is **not** a
general-purpose ETL tool — see `docs/implementation/ONBOARDING_PLAYBOOK.md`
§3 for why historical journey data (past screenings, enrolments, reports)
is deliberately not a bulk-import target.

## Import: students + guardians

**Entry point**: `POST /api/import/students/preview` (dry-run, no writes)
then `POST /api/import/students/commit`, both gated on `students.manage`.
UI: Students page → "Import CSV". Template: `GET /api/import/students/template`.

Every row is written through the exact same route (`handleT1Request` →
`EduTrackService.createStudent`/`addGuardian`) manual "Add student" entry
uses — there is no separate bulk-write path, so an imported row is subject
to identical validation, length limits, and duplicate rules as one typed in
by hand.

| Column | Domain field | Type | Required | Validation |
|---|---|---|---|---|
| `student_name` | `Student.name` | string | Yes | 1–160 characters |
| `student_date_of_birth` | `Student.dateOfBirth` | date (`YYYY-MM-DD`) | Yes | Valid calendar date |
| `student_school_level` | `Student.schoolLevel` | string | Yes | ≤80 characters |
| `assigned_teacher_id` | `Student.assignedTeacherId` | staff id (e.g. `STF-tan`) | Yes | Must reference an existing staff user |
| `student_notes` | `Student.notes` | string | No | ≤4000 characters |
| `guardian_name` | `Guardian.name` | string | Only if any guardian column is filled | ≤160 characters |
| `guardian_relationship` | `Guardian.relationship` | string | Only if any guardian column is filled | ≤120 characters |
| `guardian_email` | `Guardian.email` | email | No | ≤254 characters; valid shape if present |
| `guardian_phone` | `Guardian.phone` | phone | No | ≤32 characters; 6–15 digits if present |

**Duplicate handling**: a row whose `student_name` + `student_date_of_birth`
exactly matches an existing student (case-insensitive name) is **skipped**,
never merged or overwritten — matching the same check the "Add student" form
and `GET /api/students/exists` already enforce. The guardian, if present, is
linked as the student's primary guardian; if a guardian with the same
email+phone already exists, the existing guardian row is reused rather than
duplicated (same behavior as `addGuardian` from the UI).

**Failure semantics**: row-by-row, not one all-or-nothing transaction. Every
row's outcome — `created`, `skipped` (duplicate), or `error` (with the exact
domain-layer message, e.g. "Assigned teacher not found") — is reported back.
No row is ever silently dropped. This repository has no primitive for one
atomic multi-row write spanning independently-keyed student records without
a schema change, so a clearly-reported row-by-row model was used instead of
a partial or fabricated all-or-nothing guarantee.

**Limits**: max 500 rows per file, max 2MB file size, max 64 columns, max
8000 characters per cell — enforced before any row is even parsed.

**Deferred (not imported by this tool)**: multiple guardians per student in
one pass (add additional guardians afterward via the student profile),
historical enrolments/reviews/reports, curriculum content (see
`docs/implementation/ONBOARDING_PLAYBOOK.md` for why curriculum authoring
stays a guided flow rather than a bulk import).

## Export

**Entry points**: `GET /api/export/{students|curriculum|enrolments|lessons|reviews|reports}`,
each gated on the matching `.read` permission. UI: Administration page →
"Export data". CSV output; every cell is neutralized against
spreadsheet-formula injection (a leading `=`, `+`, `-`, `@`, tab, or
carriage return is prefixed with `'`).

| Export | Permission | Columns |
|---|---|---|
| `students` | `students.read` | `id, name, date_of_birth, school_level, assigned_teacher_id, status, notes, primary_guardian_name, primary_guardian_relationship, primary_guardian_email, primary_guardian_phone` |
| `curriculum` | `curricula.read` | `definition_id, definition_name, definition_code, target_tier, version_id, version_number, status, published_at, mid_review_lesson_number, expected_duration_weeks, lesson_count` |
| `enrolments` | `enrolments.read` | `id, student_id, curriculum_version_id, teacher_id, status, start_date, expected_completion_date, completed_at, created_at` |
| `lessons` | `lessons.read` | `id, student_id, enrolment_id, lesson_order, title, status, scheduled_date, conducted_at, result_summary` |
| `reviews` | `reviews.read` | `id, student_id, enrolment_id, kind, status, due_after_lesson_order, outcome, completed_at` |
| `reports` | `reports.read` | `id, student_id, type, display_type, version_number, status, published_at, review_id, tier_label` (**metadata only** — see below) |

**Deliberately excluded from every export**:
- `ReportShare.token` and every other `ReportShare` field — a share token is
  a bearer credential; it is never exported, ever, regardless of permission.
- Raw assessment/review criterion scores (`AssessmentSession.criterionResults`,
  `ReportVersion.criterionBreakdown`, `overallScore`) — this is intentionally
  a **metadata** export (status, type, outcome), not a full report/gradebook
  dump. A centre that needs a specific student's full report content already
  has it through the in-app report view (`reports.read` + the student's
  profile), which carries its own context and immutability guarantees a flat
  CSV cell does not.
- Free-text staff observations (`Review.observations`, `LessonSession.teacherObservations`,
  `ReportVersion.teacherSummary`) — privacy-sensitive case notes, kept behind
  the existing in-app views rather than bundled into a bulk file.
- Guardian `email`/`phone` are included only in the `students` export
  (gated on `students.read`, the same permission that already shows this
  contact data in the Students/Student360 views).

**Bounded read**: each export loads the same scoped snapshot every other
read endpoint in this app already uses (`D1EduTrackRepository.load()`) — no
new unbounded query path. Verified practical against a 200-student synthetic
dataset (`tests/export-api.test.mjs`).

**Not built this session**: a richer JSON "full backup" export distinct from
the CSV views above. The CSV metadata exports above cover the explicitly
requested portability need; a JSON backup format is a real but separate
decision (retention policy, versioning, what "full" should include) better
scoped on its own rather than added speculatively here.
