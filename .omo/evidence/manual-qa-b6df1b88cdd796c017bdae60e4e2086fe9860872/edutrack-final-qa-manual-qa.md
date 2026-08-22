# EduTrack manual QA

- Requested commit: `b6df1b88cdd796c017bdae60e4e2086fe9860872`
- Exact commit was checked out when the browser evidence was captured.
- Surface: live Vinext app at `http://localhost:3001/` through the Codex in-app browser.
- Browser viewport screenshots are device-pixel screenshots; the viewport dimensions are recorded in each JSON artifact.
- Post-capture workspace note: the shared worktree later advanced to `5f3d9e5133718ff52b76d12f7639cbcbaceb6d04` with additional dirty files. Those later changes are not used as evidence for this SHA-bound verdict.

## manualQa

### surfaceEvidence

| scenario id | criterion reference | surface | exact invocation | verdict | artifactRefs |
|---|---|---|---|---|---|
| DASH-01 | Singapore default/current date; dashboard surface | Desktop 1280x720 dashboard | Fresh browser load at `http://localhost:3001/`; inspect rendered DOM and screenshot after dismissing the browser dev overlay. | PASS | `dashboard-desktop`, `dashboard-initial` |
| RESP-01 | Responsive lessons/dashboard layout across tablet | Tablet 1024x768 dashboard | Set browser viewport to `1024x768`; inspect dashboard layout, scroll width, card rectangles, and screenshot. | PASS | `dashboard-tablet` |
| RESP-02 | Responsive lessons/dashboard layout across phone | Phone 390x844 dashboard | Set browser viewport to `390x844`; inspect dashboard layout, scroll width, card rectangles, and screenshot. | PASS | `dashboard-phone` |
| NAV-01 | Hidden left drawer by default; usable open/close behavior | Desktop 1280x720 drawer | Inspect default off-canvas rectangle and pointer-events; click `Open navigation`; inspect settled drawer; close and verify focus return. | PASS | `drawer-open`, `drawer-closed` |
| NAV-02 | Hidden left drawer by default on phone | Phone 390x844 drawer | Set viewport to `390x844`; click `Open navigation`; inspect drawer/backdrop/inert state; click backdrop to close. | PASS | `drawer-phone` |
| DASH-02 | Clickable dashboard summary cards | Desktop 1280x720 dashboard | Click exact accessible names `Total students: Open students`, `Screenings: Open screenings`, `Lessons completed: Open lessons`, and `Pending reviews: Open reviews`; assert destination breadcrumb/headings. | PASS | `dashboard-card-results`, `dashboard-card-students`, `dashboard-card-screenings`, `dashboard-card-lessons`, `dashboard-card-reviews` |
| LESSON-01 | Real Lessons list | Phone 390x844 Lessons | Open drawer, click `Lessons`, inspect rendered list records for J and M, responsive record cards, statuses, and action labels. | PASS | `lessons-list-phone` |
| LESSON-02 | Real Lessons detail | Phone 390x844 lesson detail | From the list click `Open lesson for Student M, Lesson 1`; inspect student-specific heading, lesson metadata, teacher observation, take-home activity, resources, and save controls. | PASS | `lesson-detail-m1-phone`, `lesson-detail-m1-phone-full` |
| REV-01 | Student-specific comparison selected context | Desktop 1280x900 Reviews | Open `Reviews` from the drawer with default selected Student M; inspect comparison chart, pending points, category values, and review context. | PASS | `reviews-m` |
| REV-02 | Recorded baselines/milestones for J, M, K | Desktop 1280x900 Reviews | Click review-table rows for Student J and Student K, confirm Student 360 selection, return to Reviews, and inspect each chart/context/category state; retain M default evidence. | PASS | `reviews-jmk-results`, `reviews-j`, `reviews-k`, `reviews-m` |
| TZ-01 | Configurable timezone; GMT+8 Singapore default/current date | Desktop 1280x900 Administration/Dashboard | Open Administration; inspect default `Timezone` value/options; select UTC and verify dashboard label; return to settings, restore Singapore, and verify dashboard label/date. | PASS | `administration-default`, `timezone-results`, `dashboard-utc` |

### adversarialCases

| scenario id | criterion reference | adversarial class | expected behavior | verdict | artifactRefs |
|---|---|---|---|---|---|
| ADV-RESP-01 | Responsive layouts | Horizontal overflow at tablet/phone widths | `document.documentElement.scrollWidth` and `body.scrollWidth` equal the viewport width at 1024px and 390px. | PASS | `dashboard-tablet`, `dashboard-phone` |
| ADV-NAV-01 | Hidden drawer | Default hidden/non-interactive drawer | Sidebar is translated to x=-304 with `pointer-events:none`, `aria-hidden=true`; opening sets `inert` on main and restores focus on close. | PASS | `dashboard-desktop`, `drawer-open`, `drawer-closed` |
| ADV-CARD-01 | Clickable summary cards | Each card must perform its named navigation action | All four exact accessible-name clicks reached the intended workspace breadcrumb; Screening reached `Screening` with heading `Communication Assessment`. | PASS | `dashboard-card-results` |
| ADV-LESSON-01 | Real Lessons | Placeholder/static-only list or generic detail | List showed 48/48 records and student-specific M Lesson 1 detail showed FDP-B, lesson title, record controls, resources, and save CTA. | PASS | `lessons-list-phone`, `lesson-detail-m1-phone-full` |
| ADV-REV-01 | Typed recorded baselines/milestones | Hard-coded comparison values | J rendered `61,58,76`; K rendered `74,—,82`; M rendered `61,—,—`; chart ARIA labels matched each student. | PASS | `reviews-jmk-results` |
| ADV-REV-02 | Explicit pending values | Missing review values must be explicit, not fabricated | M mid/final and K mid displayed `—` and “not recorded”; no inferred score appeared. | PASS | `reviews-m`, `reviews-k`, `reviews-jmk-results` |
| ADV-TZ-01 | Timezone/date | Default or switched timezone not reflected | Administration default was `Asia/Singapore`; UTC switch displayed `GMT+0 UTC`; restored setting displayed `GMT+8 Singapore` and `Friday, 21 August 2026`. | PASS | `timezone-results` |
| QA-ERR-01 | Browser execution integrity | No runtime overlay/error during a fresh browser load | A dev overlay and console hydration error appeared once, caused by injected React Grab DOM attributes (`ph-no-capture`, `react-grab-overlay`) in the browser diff; dismissing it left the requested UI operable. | PASS WITH ENVIRONMENT CAVEAT | `dashboard-initial`, `browser-console-errors` |

## artifactRefs

| id | kind | description | path |
|---|---|---|---|
| `dashboard-initial` | screenshot + DOM/meta | Fresh-load dashboard showing the browser-injected error overlay and underlying dashboard. | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-b6df1b88cdd796c017bdae60e4e2086fe9860872/dashboard-initial.png` |
| `dashboard-desktop` | screenshot + DOM/meta | Clean desktop dashboard; Singapore date/label and default drawer state. | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-b6df1b88cdd796c017bdae60e4e2086fe9860872/dashboard-desktop.png` |
| `dashboard-tablet` | screenshot + DOM/meta | Tablet dashboard at 1024x768 with no horizontal overflow. | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-b6df1b88cdd796c017bdae60e4e2086fe9860872/dashboard-tablet.png` |
| `dashboard-phone` | screenshot + DOM/meta | Phone dashboard at 390x844 with two-column cards and no horizontal overflow. | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-b6df1b88cdd796c017bdae60e4e2086fe9860872/dashboard-phone.png` |
| `drawer-open` | screenshots + DOM/meta | Desktop drawer immediate/settled states and DOM focus state. | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-b6df1b88cdd796c017bdae60e4e2086fe9860872/drawer-open-settled.png` |
| `drawer-closed` | DOM/meta | Desktop close state with focus returned to Open navigation and sidebar off-canvas. | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-b6df1b88cdd796c017bdae60e4e2086fe9860872/drawer-closed-after-escape-meta.json` |
| `drawer-phone` | screenshot + DOM/meta | Phone drawer open with backdrop active and main content inert. | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-b6df1b88cdd796c017bdae60e4e2086fe9860872/drawer-phone-open.png` |
| `dashboard-card-results` | JSON action log | Four dashboard card clicks and observed destination headings/breadcrumbs. | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-b6df1b88cdd796c017bdae60e4e2086fe9860872/dashboard-card-results.json` |
| `dashboard-card-students` | screenshot | Students destination after Total students card click. | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-b6df1b88cdd796c017bdae60e4e2086fe9860872/dashboard-card-students.png` |
| `dashboard-card-screenings` | screenshot | Screening destination after Screenings card click. | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-b6df1b88cdd796c017bdae60e4e2086fe9860872/dashboard-card-screenings.png` |
| `dashboard-card-lessons` | screenshot | Lessons destination after Lessons completed card click. | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-b6df1b88cdd796c017bdae60e4e2086fe9860872/dashboard-card-lessons.png` |
| `dashboard-card-reviews` | screenshot | Reviews destination after Pending reviews card click. | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-b6df1b88cdd796c017bdae60e4e2086fe9860872/dashboard-card-reviews.png` |
| `lessons-list-phone` | screenshot + DOM/meta | Responsive Lessons list with real records and actions. | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-b6df1b88cdd796c017bdae60e4e2086fe9860872/lessons-list-phone.png` |
| `lesson-detail-m1-phone` | screenshot + DOM/meta | Student M Lesson 1 detail viewport. | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-b6df1b88cdd796c017bdae60e4e2086fe9860872/lesson-detail-m1-phone.png` |
| `lesson-detail-m1-phone-full` | screenshot | Full responsive M Lesson 1 detail surface. | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-b6df1b88cdd796c017bdae60e4e2086fe9860872/lesson-detail-m1-phone-full.png` |
| `reviews-m` | screenshot + DOM/meta | Student M comparison with baseline categories and pending milestones. | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-b6df1b88cdd796c017bdae60e4e2086fe9860872/reviews-m-desktop.png` |
| `reviews-j` | screenshot + DOM/meta | Student J comparison with 61/58/76 points and typed deltas. | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-b6df1b88cdd796c017bdae60e4e2086fe9860872/reviews-j-desktop.png` |
| `reviews-k` | screenshot + DOM/meta | Student K comparison with 74/—/82 points and typed deltas. | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-b6df1b88cdd796c017bdae60e4e2086fe9860872/reviews-k-desktop.png` |
| `reviews-jmk-results` | JSON action log | J/M/K comparison values, contexts, chart labels, and category rows. | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-b6df1b88cdd796c017bdae60e4e2086fe9860872/reviews-jmk-results.json` |
| `administration-default` | screenshot + DOM/meta | Administration timezone options and Singapore default. | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-b6df1b88cdd796c017bdae60e4e2086fe9860872/administration-default.png` |
| `dashboard-utc` | screenshot | Dashboard after selecting UTC. | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-b6df1b88cdd796c017bdae60e4e2086fe9860872/dashboard-utc.png` |
| `timezone-results` | JSON action log | Default, UTC switch, and Singapore restoration values/date. | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-b6df1b88cdd796c017bdae60e4e2086fe9860872/timezone-results.json` |
| `browser-console-errors` | browser log | One hydration error showing injected React Grab overlay attributes in the DOM diff. | `/Users/javk/projects/tuition360/.omo/evidence/manual-qa-b6df1b88cdd796c017bdae60e4e2086fe9860872/browser-console-errors.json` |

