# manualQa

## surfaceEvidence

| scenario id | criterion reference | surface | exact invocation | verdict | artifactRefs |
|---|---|---|---|---|---|
| SQ-01 | C1 responsive lesson content | Real browser desktop | EduTrack `http://localhost:3000/`, viewport 1440x900; open drawer, select Lessons, click first row | PASS | A01, A02, A03, A04 |
| SQ-02 | C1 responsive lesson content | Real browser tablet | EduTrack `http://localhost:3000/`, viewport 1024x768; open drawer, select Lessons, click first row | PASS | A05, A06, A07, A08 |
| SQ-03 | C1 responsive lesson content | Real browser phone | EduTrack `http://localhost:3000/`, viewport 390x844; open drawer, select Lessons, click first row | PASS | A09, A10, A11, A12 |
| SQ-04 | C2 navigation hidden by default | Real browser desktop/tablet/phone | Fresh load at 1440x900, 1024x768, and 390x844; inspect `.sidebar` before opening | PASS | A01, A05, A09 |
| SQ-05 | C2 navigation drawer interaction | Real browser desktop/tablet/phone | At each viewport, pointer-click `Open navigation`; inspect drawer transform/pointer state; select Lessons | PASS | A02, A06, A10 |
| SQ-06 | C3 clickable dashboard summary cards | Real browser desktop | Fresh 1440x900 dashboard; pointer-click Total students, Screenings, Lessons completed, Pending reviews; read resulting view headers | PASS | A01, A16 |
| SQ-07 | C4 real Lessons list/detail | Real browser desktop/tablet/phone | Open Lessons through drawer; read list count/records; pointer-click first row; read detail sections | PASS | A03, A04, A07, A08, A11, A12 |
| SQ-08 | C5 student-specific progress comparison | Real browser desktop | Fresh dashboard → drawer → Reviews for default Student M; then Lesson 1 detail for Student J → drawer → Reviews | PASS | A13, A14 |
| SQ-09 | C6 configurable timezone and current date | Real browser desktop | Fresh dashboard; inspect Singapore default/date; open date control; inspect Administration select; select UTC; return dashboard; restore Singapore | PASS | A01, A15 |
| SQ-10 | Requested exact commit provenance | Local workspace | Run `git rev-parse HEAD` in `/Users/javk/projects/tuition360` and compare with `2d9e2900fbfaab064cb78b54d044fb2dca86d56a` | INCONCLUSIVE | A17 |

Observed values: dashboard showed `Friday, 21 August 2026`, `Today, 21 Aug`, and `GMT+8 Singapore`; Lessons showed `Showing 48 of 48 lesson records`; phone list showed 48 rows with 343px first-row height; tablet and phone detail grids were single-column (`992px` and `366px`) with `scrollWidth - innerWidth = 0`; Student J chart showed `61, 58, 76`, while Student M showed `61, not recorded, not recorded`.

## adversarialCases

| scenario id | criterion reference | adversarial class | expected behavior | verdict | artifactRefs |
|---|---|---|---|---|---|
| AC-01 | C1 | narrow viewport overflow | Lesson detail remains readable and does not create horizontal overflow | PASS | A08, A12 |
| AC-02 | C2 | default drawer exposure | Navigation is off-canvas and non-interactive before explicit open at every tested size | PASS | A01, A05, A09 |
| AC-03 | C3 | summary-card no-op | Each summary card opens its corresponding destination view | PASS | A16 |
| AC-04 | C4 | fake/static Lessons content | List contains real student/lesson records and row opens a detail record | PASS | A03, A07, A11 |
| AC-05 | C5 | invented pending milestones | Missing J/M review points render as pending/not recorded, not fabricated scores | PASS | A13, A14 |
| AC-06 | C6 | non-default timezone | Changing to UTC updates visible timezone label/date context; restoring Singapore returns GMT+8 label | PASS | A15 |
| AC-07 | C7 | target identity mismatch | Review must be attributable to requested exact commit | INCONCLUSIVE | A17 |

## artifactRefs

| id | kind | description | path |
|---|---|---|---|
| A01 | screenshot | Fresh desktop dashboard, 1440x900 | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-lessons-progress-date/browser-dashboard-desktop-valid.png` |
| A02 | screenshot | Fresh desktop open drawer, 1440x900 | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-lessons-progress-date/browser-drawer-desktop-open-valid.png` |
| A03 | screenshot | Fresh desktop Lessons list, 1440x900 | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-lessons-progress-date/browser-lessons-desktop-valid.png` |
| A04 | screenshot | Fresh desktop Lesson detail, 1440x900 | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-lessons-progress-date/browser-lesson-detail-desktop-valid.png` |
| A05 | screenshot | Fresh tablet dashboard with drawer closed, 1024x768 | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-lessons-progress-date/browser-dashboard-tablet-valid.png` |
| A06 | screenshot | Fresh tablet open drawer, 1024x768 | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-lessons-progress-date/browser-drawer-tablet-open-valid.png` |
| A07 | screenshot | Fresh tablet Lessons list, 1024x768 | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-lessons-progress-date/browser-lessons-tablet-valid.png` |
| A08 | screenshot | Fresh tablet Lesson detail, 1024x768 | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-lessons-progress-date/browser-lesson-detail-tablet-valid.png` |
| A09 | screenshot | Fresh phone dashboard with drawer closed, 390x844 | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-lessons-progress-date/browser-dashboard-phone-valid.png` |
| A10 | screenshot | Fresh phone open drawer, 390x844 | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-lessons-progress-date/browser-drawer-phone-open-valid.png` |
| A11 | screenshot | Fresh phone Lessons list, 390x844 | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-lessons-progress-date/browser-lessons-phone-valid.png` |
| A12 | screenshot | Fresh phone Lesson detail, 390x844 | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-lessons-progress-date/browser-lesson-detail-phone-valid.png` |
| A13 | screenshot | Fresh Student J Reviews comparison | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-lessons-progress-date/browser-reviews-student-j-desktop-valid.png` |
| A14 | screenshot | Fresh Student M Reviews comparison | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-lessons-progress-date/browser-reviews-student-m-desktop-valid.png` |
| A15 | browser-observation | Singapore default, UTC switch, and Singapore restore | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-lessons-progress-date/browser-dashboard-desktop-valid.png` |
| A16 | browser-observation | Dashboard card destination checks: Students, Screening, Lessons, Reviews | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-lessons-progress-date/browser-dashboard-desktop-valid.png` |
| A17 | text | Exact commit provenance check | `/Users/javk/projects/tuition360/.omo/evidence/visual-qa-lessons-progress-date/exact-commit-provenance.txt` |

Note: the browser QA harness injected an inspector overlay that produced a hydration warning modal during some pointer interactions. It was dismissed before the affected scenarios were re-run; the warning was attributable to the injected inspector DOM, not to an EduTrack source path.
