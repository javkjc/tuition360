# Tuition360 — demo walkthrough and screenshot readiness

A 5–10 minute walkthrough of the Portfolio demo (`npm run dev:demo`), for a
reviewer who wants to see the product decisions in `docs/product/
PRODUCT.md` actually working, not just read about them. Each step names
what to click, what to notice, and why that screen matters operationally.

## Walkthrough

1. **Dashboard** — click: nothing yet, just land here.
   Notice: an operational activity feed, not a marketing landing page.
   Why it matters: this is the daily-use surface for a teacher/admin — it
   should read as a workspace, not a demo.

2. **Students / Student 360** — click into any student (e.g. one with
   status `active` and an `in_progress` enrolment).
   Notice: guardian relationships, enrolment history across curriculum
   versions, and the current stage — all on one profile.
   Why it matters: this is the "one queryable record per student" promise
   from the case study, made concrete.

3. **Screening** — open a student with a completed screening (or start a
   new one on a fresh student).
   Notice: per-criterion scoring, the pinned assessment/rubric version, and
   that completing freezes the result.
   Why it matters: this is where the deterministic tier → curriculum
   mapping happens — the recommendation is computed once and never silently
   recalculated later.

4. **Recommendation / parent decision** — find a student in
   `awaiting_action` with a pending recommendation, or view a report share.
   Notice: the recommendation names an exact curriculum version, and the
   guardian's decision path is a separate, token-scoped surface (open
   `/parent/report/[token]` directly if a demo share link is available).
   Why it matters: this is the read-only parent boundary — no login, no
   guardian dashboard, exactly one report.

5. **Curriculum enrolment** — view a curriculum's version history
   (`/curriculum`), then a student's enrolment pinned to one of those
   versions.
   Notice: a published version cannot be edited; the enrolment references
   an exact version, not "the curriculum" generically.
   Why it matters: this is the versioning discipline that keeps history
   true even as curricula evolve.

6. **Lesson delivery** — open the current lesson session for an
   in-progress enrolment.
   Notice: only the current session is editable; saving progress is
   distinct from completing.
   Why it matters: shows lesson *design* (template) vs. lesson *delivery*
   (session) as genuinely separate concerns.

7. **Progress** — view a student's or enrolment's progress projection.
   Notice: it's a read-only aggregate, not a separately-editable field.
   Why it matters: progress can never disagree with the records it's built
   from — there's nothing to keep in sync.

8. **Review** — open a completed or due review (mid-stage or final).
   Notice: the final review, not the final lesson, is what would complete
   the enrolment.
   Why it matters: the single most non-obvious product decision in the
   whole journey — worth pointing out explicitly.

9. **Report / share** — view a report version, then its share
   creation/resend/revoke controls.
   Notice: report content is frozen at creation; a correction creates a new
   version rather than editing the old one.
   Why it matters: what gets shared with a parent is provably exactly what
   they were shown, even after a later correction.

10. **Next curriculum** — from a completed enrolment, view the next-
    curriculum recommendation and accept it.
    Notice: this creates a brand-new enrolment, and the completed one is
    untouched.
    Why it matters: closes the loop back to step 5 and demonstrates the
    "new enrolment per cycle" decision directly.

## Screenshot readiness

Strongest portfolio screens to capture, in priority order, using demo data
(already realistic and synthetic — `app/data/seed.ts`, per
`docs/PORTFOLIO_MODE.md`'s guarantees):

1. Dashboard — operational activity feed
2. Student 360 — profile with guardian + enrolment history
3. Screening — per-criterion scoring in progress or completed
4. Curriculum version history — draft/published/archived states visible
   together
5. Lesson delivery — current session with planned activities
6. Review — final review with outcome and recommendation
7. Report — a rendered report version
8. Report share management — active/expired/revoked share states
   side by side (the demo seed already includes an expired share fixture,
   per `app/data/seed.ts`)
9. Next curriculum — the recommendation view after a completed enrolment
10. Parent report view (`/parent/report/[token]`) — the guardian-facing,
    unauthenticated surface, to contrast visually with the staff workspace

This session did not generate or store screenshot image files — capturing
them is a mechanical follow-up (`npm run dev:demo`, then a browser/
Playwright pass through the list above) and was intentionally left as a
documented plan rather than binary output, consistent with keeping
generated screenshots out of source control unless the repository
documentation explicitly needs them.
