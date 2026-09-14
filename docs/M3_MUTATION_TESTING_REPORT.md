# M3 — Test-Suite Strength / Mutation Verification Report

## Method

Every mutant below was applied **one at a time, fully synchronously**:
introduce the mutation with `Edit` → run the targeted test bundle → restore
the exact original text with `Edit` → verify the restore with
`git diff --stat` on the mutated file (must be empty) → only then move to
the next mutant. No mutant was ever left in the tree while another was
introduced; no mutation testing was run as a background/async job. A final
full-repo `git status`/`git diff --stat` sweep (see below) confirms zero
source files carry any leftover mutation.

16 mutants were attempted across authorization, IDOR protection, curriculum-
version immutability, enrolment completion, next-curriculum provenance,
report immutability, report-share expiry/revocation, idempotence, pagination
ordering, and cross-resource ownership — comfortably inside the 15-30 range
requested, prioritizing breadth of *rule category* over raw count.

Two mutants (M11, M12, M15) were run against the **real HTTP + real JWT
(`jose` `SignJWT`) + real migrated SQLite** path (`tests/access-scope.test.mjs`,
`tests/auth-integration.test.mjs`, `tests/t2-integrity-sqlite.test.mjs`,
`tests/students-pagination.test.mjs`), not just pure in-memory unit tests —
satisfying the "real-path mutants" requirement (3.4) for the highest-value
rules (authorization/IDOR, pagination ordering).

## Results summary

| # | Rule | File:location | Result |
|---|---|---|---|
| M1 | Curriculum version draft-only edit gate | edu-track-service.ts:219 | KILLED (148/160) |
| M2 | Curriculum version published-only archive gate | edu-track-service.ts:610 | KILLED (152/160) |
| M3 | Enrolment completion authorized only via Curriculum Review | edu-track-service.ts:753-754 | KILLED, thin (159/160) |
| M4 | Next-curriculum requires completed enrolment | edu-track-service.ts:691 | KILLED, thin (159/160) |
| M5 | Next-curriculum exact-final-review provenance | edu-track-service.ts:693-696 | KILLED (159/160) |
| M6 | Next-curriculum exact-finalized-report provenance | edu-track-service.ts:700 | **SURVIVED → fixed** |
| M7 | Report immutability (parent decision only on "current") | edu-track-service.ts:1048 | KILLED (158/161) |
| M8 | Idempotence — duplicate active share guard | edu-track-service.ts:1214 | KILLED (160/161) |
| M9 | Completed-lesson immutability (explicit check) | edu-track-service.ts:1528 | SURVIVED → **equivalent mutant** |
| M10 | Review optimistic-revision-conflict guard | edu-track-service.ts:1632 | **SURVIVED (pre-existing gap; independently closed by M2's own fuzz suite)** |
| M11 | Authorization scope role check (real HTTP+JWT+SQLite) | access-scope.ts:27-31 | KILLED (50/52) |
| M12 | IDOR — students ownership scoping SQL (real path) | d1-edutrack-repository.ts scopeCondition | KILLED (48/52) |
| M13 | Report-share expiry check | parent-share.ts isActiveParentShare | KILLED (166/167) |
| M14 | Report-share revocation check | parent-share.ts isActiveParentShare | KILLED (164/167) |
| M15 | Pagination cursor ordering tiebreak (real HTTP+JWT+SQLite) | d1-edutrack-repository.ts listStudentsPage | **SURVIVED → fixed** |
| M16 | Review↔enrolment cross-resource ownership | edu-track-service.ts:1993 assertReviewOwnership | KILLED, thin (169/170) |

**13 killed, 1 equivalent, 2 genuine gaps found and closed with new regression
tests, 1 genuine pre-existing gap identified and confirmed closed by the
concurrently-run M2 property/fuzz work** (see M10; re-verify at final
validation that `tests/m2-fuzz-lifecycle.test.mjs` is present and passing).

## Genuine gaps closed

### M6 — next-curriculum report-provenance guard (real gap)
Weakening the compound provenance check on the linked report (type, status,
reviewId, sessionId, studentId, enrolmentId, curriculumVersionId all
matching) down to a bare existence check (`!report`) **passed the entire
160-test bundle unnoticed**. No existing fixture ever pointed a fully-valid,
matched final review at a report whose own fields disagreed with it —
because in every existing fixture, `review.reportVersionId` was simply
always right. Added
`tests/t7-next-curriculum.test.mjs`: "T7 rejects a next-curriculum request
whose matched review points at a report with mismatched provenance" —
mutates only `RPV-j-comp-v1.studentId` to a wrong value via
`repository.mutate`, leaving every other field (including the review↔report
link itself) correct. Re-verified the original mutation now fails 1/12 with
this test present.

### M15 — pagination ORDER BY tiebreak (real gap, real path)
Dropping the `, id ASC` tiebreak from `listStudentsPage`'s real SQL survived
**every** existing pagination test (59/59), including a dedicated "stable
ordering is name-then-id" test — because every fixture in the codebase (bulk
students, seed data) happens to give every student a **distinct** name, so
there was never a real duplicate sort key to force SQLite to actually need
the tiebreak. M2's own pagination fuzz suite tests the *documented contract*
against an in-memory reference model (`worker/pagination.ts`), not this
specific SQL query, so it didn't close this gap either — confirmed by
reading that file's own header comment, which states exactly this scoping
choice. Added to `tests/students-pagination.test.mjs`: "students list:
identical student names (duplicate sort key) traverse deterministically,
broken by id, across a page boundary" — seeds 6 students sharing one exact
name (ids inserted out of sorted order), pages through the real
`handleStudentsList` HTTP handler with `limit=2` (forcing 3+ page
boundaries across the tie), and asserts the full id-ordered traversal has no
duplicates or omissions. Re-verified the original mutation now fails 1/10
with this test present.

### M10 — startReview revision-conflict guard (pre-existing gap, not independently fixed by M3)
Every pre-existing call site that invokes `startReview` (across
`t6-domain.test.mjs`, `t6-integrity-sqlite.test.mjs`,
`review-scaffold-organic-flow.test.mjs`) passes the *correct* current
revision — none deliberately exercises a stale one, so removing the
`expectedRevision !== (review.revision ?? 1)` check entirely was undetected
by the stable pre-M2 suite (170/170 still passed). This is exactly the
"revision conflicts do not overwrite newer state" invariant the M3 task
spec names explicitly. The concurrently-running M2 (property/fuzz) session
independently discovered and closed the same gap in
`tests/m2-fuzz-lifecycle.test.mjs` ("startReview / updateReview reject a
stale expectedRevision across a seeded sequence of concurrent-looking
calls") — confirmed by re-running with that file included, where the
identical mutation now fails. No separate fix was added here to avoid
duplicating/conflicting with that concurrent work; **this must be
re-confirmed present and green at final validation**.

## Equivalent mutant

### M9 — completed-lesson immutability (equivalent)
`saveLessonProgress`'s own `if (session.status === "completed") throw ...`
guard is fully redundant with `assertOpenLessonContext`'s
`if (session.status !== "current") throw ...` a few lines later —
`LessonSessionStatus` is exactly `"upcoming" | "current" | "completed"`
(`app/lib/domain/types.ts:258`), so any status other than `"current"`,
completed included, is already rejected by the second check regardless of
the first. Confirmed by reading both guards and the type definition, not
just by the mutant surviving. No test added; no fix needed — this is
correctly-redundant defense-in-depth, not a gap.

## Thin-coverage flags (killed, but by only one test)

M3, M4, and M16 were each caught by exactly one test out of the full bundle.
They are not gaps (the invariant is enforced and is tested), but a future
session extending this suite should prioritize these three rules first if
adding more coverage — a single test going stale or being refactored away
would silently drop coverage for enrolment-completion authorization,
next-curriculum-requires-completed-enrolment, and review↔enrolment
ownership.

## What this does NOT establish

Mutation score here is a sensitivity signal for the ~16 specific rules
exercised, not a measure of overall product quality — most of the schema,
UI, and observability/backup code was not mutated at all. Equivalent-mutant
classification (M9) was verified by reading the actual guard logic and type
definitions, not assumed from "it survived so it must be fine."
