# Tuition360 — UAT pack

A reusable checklist based on actual implemented workflows, usable by a
future centre's own staff during onboarding UAT — not only by developers.
Each scenario states a precondition, the user action, and the expected
result, matching the acceptance criteria in `docs/product/TRACEABILITY.md`.

## New student
- **Precondition**: signed in as `CENTRE_ADMIN` or `TEACHER` with
  `students.manage`.
- **Action**: create a new student profile with name, date of birth, school
  level.
- **Expected result**: student appears in the roster with status
  `awaiting_action`; no screening or enrolment exists yet.

## Screening
- **Precondition**: a student exists; an `AssessmentVersion` and
  `RubricVersion` are published.
- **Action**: score every required criterion, then complete the screening.
- **Expected result**: the screening is `completed`; overall score, tier,
  and (where the tier maps to one) recommended curriculum version are
  frozen and visible; the assessment/rubric version used is pinned and does
  not change if a newer version is published afterward.

## Recommendation
- **Precondition**: a completed screening whose tier maps to a curriculum.
- **Action**: view the student's recommendation.
- **Expected result**: exactly the curriculum definition/version the
  deterministic tier mapping selected — not a re-derived or editable value.

## Parent acceptance / discussion request
- **Precondition**: a report share has been created and sent for the
  screening report.
- **Action (accept)**: the guardian opens the share link and records
  "accepted."
- **Expected result**: the decision is recorded against the exact share,
  student, guardian, and recommended curriculum version; staff can now
  process the enrolment handoff.
- **Action (discussion)**: the guardian records "discussion requested"
  instead.
- **Expected result**: no enrolment is created; the decision is visible to
  staff as a distinct outcome.

## Enrolment
- **Precondition**: an `accepted` parent decision exists.
- **Action**: staff process the enrolment handoff (`enrolments.manage`).
- **Expected result**: an enrolment is created pinned to the exact
  recommended curriculum version; lesson sessions are scaffolded for that
  version's lesson templates.

## First lesson
- **Precondition**: an enrolment is `in_progress` (or transitions to it on
  first lesson start) with no lessons yet delivered.
- **Action**: start the enrolment's lessons.
- **Expected result**: exactly one lesson session is `current` (the lowest-
  order unfinished lesson); it can be opened, its planned activities are a
  snapshot from the pinned curriculum version's template.

## Lesson completion
- **Precondition**: the current lesson session is open.
- **Action**: save progress, then complete the lesson.
- **Expected result**: saving progress does not change status; completing
  records `conductedAt`, preserves the final delivery data, and advances the
  `current` marker to the next lesson (or, on the final lesson, leaves the
  enrolment `in_progress` with `completedAt` still null).

## Take-home note
- **Precondition**: a lesson session has been delivered (completed or not —
  notes are independent of completion).
- **Action**: add a take-home note.
- **Expected result**: the note is attached to the exact lesson session,
  enrolment, and student; it never appears in a parent-facing report except
  as part of a count.

## Mid-stage review
- **Precondition**: the enrolment has reached the curriculum version's
  configured mid-review lesson number.
- **Action**: complete the mid-stage review.
- **Expected result**: review status becomes `completed`; the enrolment
  itself is unaffected and lesson delivery continues unblocked.

## Final review
- **Precondition**: all required lessons for the pinned curriculum version
  are delivered; the final review is `due` or `in_progress`.
- **Action**: complete the final review.
- **Expected result**: an immutable report snapshot version is created; the
  enrolment transitions to `completed` atomically; retrying the same
  completion request does not duplicate the report or re-run the
  transition.

## Report
- **Precondition**: a final (or mid-curriculum) report version exists.
- **Action**: view the report.
- **Expected result**: content matches the frozen values at the time of
  creation, unaffected by any later curriculum/rubric change.

## Report sharing
- **Precondition**: a `current` report version exists.
- **Action**: create a share for the primary guardian.
- **Expected result**: a token-bound link is issued with a mandatory expiry;
  the guardian can view exactly that report through the public link with no
  login.

## Revoke
- **Precondition**: an active share exists.
- **Action**: revoke it.
- **Expected result**: the public link immediately stops resolving the
  report (returns the same safe not-found response used for expired/
  cross-student cases — no distinguishing information leaks).

## Next curriculum
- **Precondition**: an enrolment is `completed` with a matched, provenance-
  correct final review and finalized report.
- **Action**: request a next-curriculum recommendation and accept it.
- **Expected result**: a new enrolment is created pinned to the next
  curriculum version; the completed enrolment is untouched.

## Staff permission scenarios
- **Precondition**: signed in as `TEACHER` (not `CENTRE_ADMIN`).
- **Action**: attempt to reassign a student's `assignedTeacherId`.
- **Expected result**: rejected (`403 permission_denied`) — this requires
  `administration.manage`, which `TEACHER` does not hold by default, even
  for a student already in their own scope.
- **Action**: perform every other student/screening/enrolment/lesson/
  review/report action within the `TEACHER` default permission set.
- **Expected result**: succeeds, matching `docs/API_PERMISSIONS.md`'s
  application defaults table.
- **Note for centre UAT**: a `TEACHER` is not currently restricted to only
  their assigned students (see `docs/product/DECISIONS.md`, teacher
  row-scope). If the centre expected otherwise, flag it as a discovery item
  — do not treat it as a defect to be silently patched.
