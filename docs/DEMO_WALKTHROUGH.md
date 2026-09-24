# Tuition360 — demo walkthrough and screenshot readiness

A 5–10 minute walkthrough of the Portfolio demo (`npm run dev:demo`), for a
reviewer who wants to see the product decisions in `docs/product/
PRODUCT.md` actually working, not just read about them. Each step names
what to click, what to notice, and why that screen matters operationally.

This is the one authoritative demo journey — use it instead of improvising
a path through the app. It walks the same six demo personas every time
(`app/data/seed.ts`), so it reproduces identically on every fresh load or
`Reset demo data` — see "Demo reset and determinism" below.

**The six personas** (initials as shown in the UI): **J** (Jules Arden) —
completed one curriculum, mid-way through a second with a mid-review due
and a next curriculum already recommended; **M** (Mira Sol) — screened,
recommendation shared, awaiting a parent decision; **A** (Ari Rowan) —
profile created, screening not yet started; **K** (Kai Mercer) — completed
curriculum, parent accepted the next one, original screening share now
expired; **R** (Rhea Tan) — lessons finished, final review due; **N**
(Nadia Cole) — screening in progress (2 of 4 criteria observed).

## Walkthrough (5–10 minutes)

1. **Dashboard** — click: nothing yet, just land here.
   Notice: an operational activity feed and a "Needs attention" list built
   from real state, not a marketing landing page.
   Why it matters: this is the daily-use surface for a teacher/admin — it
   should read as a workspace, not a demo.
   Next click: **Student J** from "Ready to continue."

2. **Student 360 — Student J** (`/students/STU-0001`).
   Notice: guardian relationship, two enrolments (one historical/completed,
   one current/in-progress), a next curriculum already recommended, and a
   "Journey position" stepper showing exactly where this student sits.
   Why it matters: this is the "one queryable record per student" promise
   from the case study, made concrete.
   Next click: the **Journey** or **Assessments** tab to see the completed
   screening.

3. **Screening — Student N** (`/screenings`, open Student N's draft
   session).
   Notice: per-criterion scoring, the pinned assessment/rubric version, and
   that only 2 of 4 criteria are recorded — the session is genuinely
   mid-flight, not finished-but-hidden.
   Why it matters: this is where the deterministic tier → curriculum
   mapping happens — the recommendation is computed once and never silently
   recalculated later.
   Next click: **Student M**'s completed screening and report share.

4. **Recommendation / parent decision — Student M** (`/students/STU-0002`).
   Notice: the recommendation names an exact curriculum version, and a
   report share sits in `sent` (unopened) state — open `/parent/report/
   share-token-m-scr` directly to see the guardian-facing side.
   Why it matters: this is the read-only parent boundary — no login, no
   guardian dashboard, exactly one report, one decision.
   Next click: back to **Student J**'s active enrolment.

5. **Curriculum enrolment** — view a curriculum's version history
   (`/curriculum`), then Student J's current enrolment pinned to
   `FDP-B v2`.
   Notice: a published version cannot be edited; the enrolment references
   an exact version, not "the curriculum" generically.
   Why it matters: this is the versioning discipline that keeps history
   true even as curricula evolve.

6. **Lesson delivery — Student J, lesson 7**.
   Notice: lessons 1–6 are completed (lesson 6 carries issued take-home
   guidance), lesson 7 is the only editable session, and saving progress is
   distinct from completing it.
   Why it matters: shows lesson *design* (template) vs. lesson *delivery*
   (session) as genuinely separate concerns, and that take-home guidance is
   optional support, not a graded assignment.

7. **Progress — Student J**.
   Notice: it's a read-only aggregate (6 of 12 lessons, 50%), not a
   separately-editable field.
   Why it matters: progress can never disagree with the records it's built
   from — there's nothing to keep in sync.

8. **Review — Student R, final review due** (`/reviews`).
   Notice: all 12 lessons are complete, yet the enrolment is still
   `in_progress` until this final review is recorded — the final review,
   not the final lesson, is what would complete it.
   Why it matters: the single most non-obvious product decision in the
   whole journey — worth pointing out explicitly.

9. **Report / share — Student K** (`/students/STU-0004`, Reports tab).
   Notice: the completion report is frozen at creation; the original
   screening share has since expired (`SHR-k-comp`) while the completion
   share remains valid — active/expired/revoked states are all visible
   across the seed without hunting for them.
   Why it matters: what gets shared with a parent is provably exactly what
   they were shown, even after time passes or a correction is made.

10. **Next curriculum — Student K**.
    Notice: the parent already accepted the Advanced Communication
    Programme; starting it creates a brand-new enrolment, and the completed
    one is untouched.
    Why it matters: closes the loop back to step 5 and demonstrates the
    "new enrolment per cycle" decision directly.

## 60–90 second version

For a quick portfolio walkthrough, cut it to four stops:

1. **Dashboard** — "This is a live operational workspace: it shows exactly
   what a centre needs to act on today."
2. **Student 360 — Student J** — "Every student has one full record:
   guardians, curriculum history, current progress, next steps."
3. **Review — Student R** — "The one deliberate rule: finishing the last
   lesson doesn't complete an enrolment. Only a completed final review
   does."
4. **Parent report** (`/parent/report/share-token-j-mid`) — "And this is
   what a parent sees: one report, read-only, no login."

## Demo reset and determinism

What happens to demo state, exactly:

- **What persists**: every mutation (a completed screening, a lesson marked
  done, a new share) is written to the browser's `localStorage` under a
  versioned schema key (`docs/PORTFOLIO_MODE.md`), so it survives a page
  reload or closing the tab.
- **What resets**: nothing, automatically. Demo state is per-browser and
  never expires or times out on its own.
- **When reset occurs**: only when the reviewer clicks **Reset demo data**
  in the workspace header, or clears the browser's site data for the demo
  origin. Reset calls `buildSeedDatabase()` fresh and overwrites the stored
  snapshot (`app/data/demo-repository.ts`) — there is no server-side
  state to reconcile.
- **Does a browser refresh change state?** No — refreshing rehydrates from
  the same `localStorage` snapshot the last session left behind; it does
  not reseed.
- **How a portfolio reviewer restores baseline**: click **Reset demo data**
  (visible on every page while in Portfolio mode). This is the one supported
  reset path; no CLI command or server restart is needed or has any effect
  on browser-held demo state.
- **Why this stays deterministic over time**: report-share `createdAt`/
  `expiresAt` timestamps are computed relative to the moment the seed is
  built (`daysFromSeedNow` in `app/data/seed.ts`), not fixed calendar
  dates — so a share seeded as "active" or "expired" reads the same way
  whether the demo is reset today or a year from now. This pattern exists
  because an earlier session shipped literal calendar dates on report
  shares, which would have silently flipped every share to "expired" as
  real time passed; anchoring to the moment of seeding was the fix, and it
  is the pattern to follow for any new demo date.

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
