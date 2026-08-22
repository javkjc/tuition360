# EduTrack manual QA

Reviewed surface: supplied EduTrack workspace snapshot, requested commit `e7003a5840460ba5f4cc865d8f672b263f509495`.

## surfaceEvidence

| scenarioId | criterionRef | surface | exact invocation | verdict | artifactRefs |
|---|---|---|---|---|---|
| S1 | drawer-default-and-open | browser desktop, fresh localhost:4173, default 1280x720 | Start fresh `rtk npm run dev -- --port 4173`; open `/`; inspect `aside.sidebar` closed; click `.drawer-toggle`; inspect `aria-expanded`, `aria-hidden`, and `main[inert]`; capture settled drawer | PASS | A1, A2 |
| S2 | dashboard-summary-cards | browser desktop, fresh localhost:4173, default viewport | Click each visible `.metric-card-button` labelled Total students, Screenings, Lessons completed, and Pending reviews; verify destination heading/content; restore Dashboard through drawer | PASS | A3 |
| S3 | lessons-list-detail | browser desktop, fresh localhost:4173, default viewport | Drawer Lessons -> click first `.lessons-table tbody tr` -> inspect lesson heading, Student J, Teacher observations, Learning objectives, and Back to lessons | PASS | A4, A5, A6 |
| S4 | reviews-student-specific-progress | browser desktop, fresh localhost:4173, default viewport | Select Student M in Students -> drawer Reviews; select Student J in Students -> drawer Reviews; inspect `.comparison-chart[aria-label]` and chart points | PASS | A7, A8, A9, A10 |
| S5 | timezone-default-and-date | browser desktop, fresh localhost:4173, default viewport | Dashboard -> drawer Administration; inspect native `select[aria-label=Timezone]`; verify Singapore default; select UTC; return Dashboard; inspect date eyebrow/button; reset Singapore | PASS | A11, A12, A13 |
| S6 | responsive-lesson-content | browser tablet 768x1024 and phone 375x812 | Call browser viewport capability `set({width:768,height:1024})` and `set({width:375,height:812})`; inspect actual `innerWidth/innerHeight`; attempt Lessons list/detail and drawer checks | INCONCLUSIVE | A14, A15 |

## adversarialCases

| scenarioId | criterionRef | adversarial class | expected behavior | verdict | artifactRefs |
|---|---|---|---|---|---|
| ADV1 | timezone-default-and-date | stale state | Changing timezone changes the selected native option and dashboard timezone label, while Singapore can be restored | PASS | A11, A12 |
| ADV2 | responsive-lesson-content | repeated viewport interruption / unsupported device size | A requested tablet or phone viewport must be observable before accepting responsive behavior | INCONCLUSIVE | A14 |
| ADV3 | requested-commit | stale commit identity | The reviewed runtime must be provably bound to the requested full SHA | INCONCLUSIVE | A15 |
| ADV4 | dashboard-summary-cards | malformed external input | Not applicable: this change has no externally parsed request or server input contract | not_applicable | A16 |
| ADV5 | drawer-default-and-open | cancel/resume | Not applicable: the requested drawer scenario has open/close interaction only; no cancellable operation is changed | not_applicable | A16 |

## artifactRefs

| id | kind | description | path |
|---|---|---|---|
| A1 | browser-action-log | Desktop drawer default/open/close DOM state | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-final-v5/pages/desktop-drawer-action.json` |
| A2 | screenshot | Clean settled desktop drawer open state | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-final-v5/pages/fresh-desktop-drawer-open-clean2.png` |
| A3 | browser-action-log | Fresh-server dashboard card destinations, all four pass | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-final-v5/pages/fresh-dashboard-card-actions.json` |
| A4 | browser-action-log | Fresh-server Lessons list/detail DOM assertions | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-final-v5/pages/fresh-lessons-list-detail.json` |
| A5 | screenshot | Fresh desktop Lessons list | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-final-v5/pages/fresh-lessons-list.png` |
| A6 | screenshot | Fresh desktop lesson detail | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-final-v5/pages/fresh-lesson-detail.png` |
| A7 | browser-action-log | Fresh Student J review chart: screening 61, mid 58, final 76 | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-final-v5/pages/fresh-server-reviews-j-m.json` |
| A8 | browser-action-log | Fresh Student M review chart: screening 61, mid/final pending | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-final-v5/pages/fresh-reviews-m.json` |
| A9 | screenshot | Fresh Student J Reviews surface | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-final-v5/pages/fresh-reviews-j.png` |
| A10 | screenshot | Fresh Student M Reviews surface | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-final-v5/pages/fresh-reviews-m.png` |
| A11 | browser-action-log | Singapore default and UTC selection evidence | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-final-v5/pages/desktop-timezone-date.json` |
| A12 | screenshot | Fresh Singapore dashboard date/timezone | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-final-v5/pages/fresh-desktop-dashboard.png` |
| A13 | screenshot | Fresh UTC dashboard date/timezone | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-final-v5/pages/fresh-desktop-dashboard-utc.png` |
| A14 | blocker-log | Requested responsive viewport remained 1280x720; tablet/phone evidence invalid | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-final-v5/viewport-blocker.md` |
| A15 | provenance-log | Requested SHA could not be hash-verified; no `.git` directory is mounted | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-final-v5/commit-provenance.md` |
| A16 | qa-note | One-line not-applicable reasons and cleanup record | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-final-v5/cleanup-receipt.md` |

## cleanup

See A16. QA browser tabs were closed, viewport reset, and ports 3000/4173 were empty before recording this matrix. No source files were edited.
