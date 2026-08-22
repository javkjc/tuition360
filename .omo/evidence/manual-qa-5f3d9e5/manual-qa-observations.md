# Manual browser QA observations

- Target revision: `5f3d9e5133718ff52b76d12f7639cbcbaceb6d04`.
- Exact-commit runtime: archived target served at `http://localhost:4174/`; the pre-existing worktree server at `http://localhost:4173/` was not used for the exact-commit verdict.
- HTTP invocation: `curl -i http://localhost:4174/` returned `HTTP/1.1 200 OK`.
- Desktop invocation: in-app Browser, viewport `1440x900`, navigate to `/`.
  - Initial load showed a visible `UNHANDLED SCRIPT ERROR` hydration overlay. Console output attributes the mismatch to injected `react-grab`/recording attributes (`data-react-grab`, `data-testid="react-grab-overlay"`), not to the app DOM. Dismissing the overlay exposed the app, but the overlay reappeared on later navigations/drawer captures.
  - After dismissal: dashboard rendered with `Friday, 21 August 2026`, `GMT+8 Singapore`, hidden drawer, and four actionable summary cards.
- Timezone invocation: open navigation -> `Settings` -> `Timezone`; default selected `GMT+8 · Singapore`; select `GMT+9 · Tokyo`; return to Dashboard; observed `Saturday, 22 August 2026`; restore Singapore.
- Summary-card invocation: on Dashboard click `Total students: Open students`, `Screenings: Open screenings`, `Lessons completed: Open lessons`, and `Pending reviews: Open reviews`; each navigated to the corresponding surface.
- Lessons invocation: Dashboard -> `Lessons completed: Open lessons` -> `Open lesson for Student J, Lesson 6`.
  - List is a real 48-record table with labelled actions.
  - Exact commit detail rendered hard-coded in-progress values: conducted activities `Object recognition` and `Category matching`, recognition `7 / 10`, accuracy `70`, engagement `Good`, and `2 focus areas`. For an unrecorded in-progress lesson the expected explicit values are `Not recorded` and `—`; this is a product failure against the stated contract.
- Responsive invocation: exact commit lesson detail at `1024x900` and `390x844`; `scrollWidth === clientWidth` (`1024 === 1024`, `390 === 390`), title/objectives remained present, and the phone drawer was hidden by default.
- Progress invocation: Students -> Student J -> `Reviews` and `Assessments`.
  - Typed values observed: screening `61`, mid review `58`, final review `76`, communication improvement `76`; assessment categories communication `58`, recognition `64`, attention `60`, motor skills `—`.
  - Students -> Student M -> `Reviews`: exact commit rendered mid/final as `Pending` and comparison status `Awaiting review`; the stated contract requires `—` / `Not recorded` for missing values. This is a product failure.
- Parent report invocation: Reviews -> selected Student M -> `Generate progress report`; typed values observed: overall `61`, communication `58`, recognition `64`, attention `60`, motor skills `—`, Tier B, Foundation Development Programme.
- Capture validation: all browser captures are non-empty and have correct dimensions, but the browser screenshot API returned JPEG data for files named `.png`; this is recorded as an evidence-pipeline defect.
