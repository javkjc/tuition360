# manualQa

## surfaceEvidence

| scenario id | criterion reference | surface | exact invocation | verdict | artifactRefs |
|---|---|---|---|---|---|
| SC-01 | Responsive lesson content; hidden left drawer by default | Desktop dashboard / in-app Browser | Archived exact commit at `http://localhost:4174/`, viewport `1440x900`; load `/`, dismiss only the visible dev overlay, inspect DOM and screenshot | PASS | A02, A04 |
| SC-02 | Configurable timezone; GMT+8 Singapore default/current date | Desktop/mobile staff shell | At `http://localhost:4174/`, open navigation -> Settings -> inspect native `Timezone` select -> select Tokyo -> Dashboard -> restore Singapore | PASS | A02, A05 |
| SC-03 | Clickable dashboard summary cards | Desktop dashboard | At `1440x900`, click each exact accessible button: `Total students: Open students`, `Screenings: Open screenings`, `Lessons completed: Open lessons`, `Pending reviews: Open reviews`; inspect destination DOM | PASS | A04, A06 |
| SC-04 | Real Lessons list/detail | Desktop Lessons | Dashboard -> `Lessons completed: Open lessons` -> `Open lesson for Student J, Lesson 6`; inspect table rows, labelled action, detail headings | PASS | A06, A09 |
| SC-05 | Responsive lesson content desktop/tablet/phone | Tablet/phone lesson detail | Open J Lesson 6 at `1024x900` and `390x844`; inspect title/objectives and read `document.documentElement.scrollWidth` vs `clientWidth` | PASS | A07, A08, A09 |
| SC-06 | Student-specific progress charts and Student 360 typed screening/review values | Student 360 / Reviews / Assessments | Students -> Student J -> Reviews and Assessments; inspect screening `61`, mid `58`, final `76`, category values `58/64/60`, motor `—`; Reviews -> Generate progress report | PASS | A09, A10 |
| SC-07 | Explicit pending values in Student 360 and lesson detail | Student 360 Student M / in-progress Lesson 6 | Open Student M -> Reviews; open Student J Lesson 6; inspect missing mid/final/review and unrecorded lesson fields | FAIL | A09, A10 |
| SC-08 | Clean browser runtime on real surface | Desktop/tablet/phone in-app Browser | Fresh load of archived exact commit at `1440x900`, then later navigation/drawer capture; inspect visible UI and console | FAIL | A03, A09 |

## adversarialCases

| scenario id | criterion reference | adversarial class | expected behavior | verdict | artifactRefs |
|---|---|---|---|---|---|
| ADV-01 | Responsive lesson content | narrow viewport / horizontal overflow | At `1024x900` and `390x844`, lesson detail reflows with `scrollWidth === clientWidth` and retains title/objectives | PASS | A07, A08 |
| ADV-02 | Hidden drawer by default | default-state visibility | Fresh staff surface has no visible staff navigation; menu action opens a labelled drawer and close action is available | PASS | A04, A05 |
| ADV-03 | Typed scores and explicit pending values | missing-score rendering | Missing mid/final/review/lesson values render `—` or `Not recorded`, never placeholder or fabricated score | FAIL | A09, A10 |
| ADV-04 | Timezone configuration | boundary/date rollover | Changing from Singapore to Tokyo at the observed UTC time changes the dashboard date from Friday 21 Aug to Saturday 22 Aug; restoring Singapore works | PASS | A05, A09 |
| ADV-05 | Runtime integrity | hydration / visible error overlay | Fresh page and later interaction states contain no visible `UNHANDLED SCRIPT ERROR` overlay or hydration error | FAIL | A03, A09 |
| ADV-06 | Parent report typed values | typed category and overall scores | Parent report uses Student M typed screening/category values and shows missing motor score as `—` | PASS | A09, A10 |

## artifactRefs

| id | kind | description | path |
|---|---|---|---|
| A02 | http | Exact-commit root response from `curl -i`; HTTP 200 | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-5f3d9e5/logs/http-exact-root.txt` |
| A03 | screenshot | Fresh exact-commit desktop capture showing the visible development hydration overlay | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-5f3d9e5/exact-commit-screenshots/desktop-dashboard.png` |
| A04 | screenshot | Exact-commit clean desktop dashboard after dismissing overlay; drawer hidden and summary cards visible | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-5f3d9e5/exact-commit-screenshots/desktop-dashboard-clean.png` |
| A05 | screenshot | Exact-commit phone drawer/timezone interaction capture | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-5f3d9e5/exact-commit-screenshots/phone-drawer-open.png` |
| A06 | screenshot | Exact-commit desktop Lessons list/detail capture | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-5f3d9e5/exact-commit-screenshots/desktop-lesson-detail.png` |
| A07 | screenshot | Exact-commit tablet lesson detail capture, `1024x900` | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-5f3d9e5/exact-commit-screenshots/tablet-lesson-detail.png` |
| A08 | screenshot | Exact-commit phone lesson detail capture, `390x844` | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-5f3d9e5/exact-commit-screenshots/phone-lesson-detail.png` |
| A09 | log | Exact-commit manual observations, invocations, values, and blockers | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-5f3d9e5/manual-qa-observations.md` |
| A10 | log | Exact-commit Student J Reviews/Assessments, Student M pending, and parent-report observations | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-5f3d9e5/exact-student-j-progress.md` |
