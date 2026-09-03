# Tuition360 T3 Lesson Delivery — manual QA

Read-only local QA. No product files edited and no deployment performed. Browser tool: standalone `agent-browser` 0.35.0 with Chrome for Testing; local production server at `http://localhost:3001` was used for clean UI evidence. The in-app browser connector was unavailable. The existing dev server at `http://localhost:3000` was separately checked.

## surfaceEvidence

| scenario id | criterion reference | surface | exact invocation | verdict | artifactRefs |
|---|---|---|---|---|---|
| T3-S01 | Lesson deep-link/route ownership | HTTP + rendered HTML | `curl -i http://localhost:3001/students/STU-0001/enrolments/ENR-j-2/lessons/ENR-j-2-LES-07`; `npm test` rendered-html cases | PASS | A01, A02, A03 |
| T3-S02 | Wrong student/enrolment must not substitute another lesson | HTTP + rendered HTML | `curl -i http://localhost:3001/students/STU-0004/enrolments/ENR-j-2/lessons/ENR-j-2-LES-07`; rendered test equivalent uses STU-0002 | PASS | A01, A02, A22 |
| T3-S03 | Student360 reflow at 375, 768, 1280, 1366x768, 1440 | Browser UI | `agent-browser set viewport W H; open http://localhost:3001/students/STU-0001; screenshot --full` for each requested viewport | PASS | A04, A05, A06, A07 |
| T3-S04 | Enrolment detail reflow at all requested viewports | Browser UI | `agent-browser set viewport W H; open http://localhost:3001/students/STU-0001/enrolments/ENR-j-2; screenshot --full` for each requested viewport | PASS | A04, A05, A06, A07 |
| T3-S05 | Current LessonView delivery layout at all requested viewports | Browser UI | `agent-browser set viewport W H; open http://localhost:3001/students/STU-0001/enrolments/ENR-j-2/lessons/ENR-j-2-LES-07; screenshot --full` for each requested viewport | PASS | A04, A05, A06, A07, A08 |
| T3-S06 | Completed LessonView is readable and read-only | Browser UI | `agent-browser set viewport 1440 900; open http://localhost:3001/students/STU-0001/enrolments/ENR-j-2/lessons/ENR-j-2-LES-01; eval disabled-state; snapshot -i` | PASS | A09, A10 |
| T3-S07 | No document-level horizontal overflow | Browser UI | `agent-browser eval JSON.stringify({width:innerWidth,bodyScrollWidth:document.body.scrollWidth,bodyClientWidth:document.body.clientWidth,htmlScrollWidth:document.documentElement.scrollWidth,htmlClientWidth:document.documentElement.clientWidth})` after each route/viewport | PASS | A11, A04 |
| T3-S08 | Lesson save interaction and accessible names | Browser UI | At 375x800, open current lesson; `check` a conducted activity; `fill` result/observation; click `Save progress`; snapshot/evaluate state | PASS | A12 |
| T3-S09 | Mobile drawer focus return | Browser UI | At 375x800, open Student360; click `Open navigation`; press `Escape`; inspect `document.activeElement` and `aria-expanded` | PASS | A13 |
| T3-S10 | Automated accessibility scan across four surfaces and five viewports | Browser UI + axe | `agent-browser a11y --json` after each requested route/viewport | NEEDS_REVIEW | A14, A15 |
| T3-S11 | Development browser route usability | Browser UI | `open http://localhost:3000/students/STU-0001/enrolments/ENR-j-2/lessons/ENR-j-2-LES-07`; `errors --json`; `snapshot -i` | NEEDS_REVIEW | A16, A17 |

## adversarialCases

| scenario id | criterion reference | adversarial class | expected behavior | verdict | artifactRefs |
|---|---|---|---|---|---|
| T3-A01 | Lesson identity/scope | Cross-student deep link | Return explicit Lesson not found content and never render the other student’s lesson | PASS | A01, A02, A18 |
| T3-A02 | Historical immutability | Edit completed lesson | Completed controls and textareas remain disabled; no Save/Complete controls are exposed | PASS | A09, A10, A18 |
| T3-A03 | Permission-gated delivery start | With no `enrolments.manage`/`lessons.manage`, hide or deny Start delivery in every surface | NEEDS_REVIEW — authenticated role/permission fixture was unavailable; source shows Curriculum tab renders the action without either permission check | A19, A20, A21 |
| T3-A04 | Responsive overflow | Long content at 375px must not widen body/document | Body and document widths matched viewport at all 20 route/viewport checks | PASS | A11, A04 |
| T3-A05 | Keyboard/focus | Open and close mobile navigation with keyboard; focus must be trapped/returned | Focus moved to close control while open and returned to Open navigation after Escape | PASS | A13, A18 |

## artifactRefs

| id | kind | description | path |
|---|---|---|---|
| A01 | HTTP transcript | `curl -i` route response headers for owning and wrong-scope routes | `.omo/evidence/t3-manual-qa/route-http-curl.log` |
| A02 | Test source | Rendered HTML route and ownership assertions | `.omo/evidence/t3-manual-qa/rendered-html-tests-source.txt` |
| A03 | Test log | Fresh build, 97 domain/integration tests, 15 rendered HTML tests; all passed | `.omo/evidence/t3-manual-qa/npm-test.log` |
| A04 | Screenshot set | Student360 and Enrolment full-page screenshots at 375/768/1280/1366/1440 | `.omo/evidence/t3-manual-qa/screenshot-1788452100503.png` |
| A05 | Screenshot | Student360 1366px clean production render | `.omo/evidence/t3-manual-qa/screenshot-1788452102545.png` |
| A06 | Screenshot | Enrolment 1366px clean production render | `.omo/evidence/t3-manual-qa/screenshot-1788452105922.png` |
| A07 | Screenshot | Lesson current/completed 1440px clean production renders | `.omo/evidence/t3-manual-qa/screenshot-1788452109949.png` |
| A08 | Screenshot dimensions | All 20 requested route/viewport screenshot dimensions | `.omo/evidence/t3-manual-qa/screenshot-dimensions.txt` |
| A09 | Browser action log | Completed lesson disabled-state evaluation and accessible snapshot | `.omo/evidence/t3-manual-qa/lesson-completed-readonly-action.log` |
| A10 | Screenshot | Completed LessonView read-only 1440px render | `.omo/evidence/t3-manual-qa/screenshot-1788452113298.png` |
| A11 | Browser layout log | Body/document scroll-width checks for all four surfaces and five viewports | `.omo/evidence/t3-manual-qa/layout-summary.txt` |
| A12 | Browser action log | Current lesson activity/result/observation edit and Save progress at 375px | `.omo/evidence/t3-manual-qa/lesson-current-save-action.log` |
| A13 | Browser action log | Mobile drawer focus open/close behavior | `.omo/evidence/t3-manual-qa/mobile-drawer-focus-action.log` |
| A14 | Axe summary | Axe 4.12.1 results for all 20 route/viewport scans | `.omo/evidence/t3-manual-qa/a11y-summary.txt` |
| A15 | Axe report | Representative completed LessonView scan: serious contrast and duplicate breadcrumb landmarks | `.omo/evidence/t3-manual-qa/lesson-completed-1440.a11y.json` |
| A16 | Browser error log | Dev route hydration mismatch caused by injected react-grab overlay attributes | `.omo/evidence/t3-manual-qa/dev-errors.json` |
| A17 | Browser snapshot | Dev route snapshot showing hydration error UI | `.omo/evidence/t3-manual-qa/dev-current-lesson.snapshot.txt` |
| A18 | Source extract | LessonView scope, editability, read-only, breadcrumb, and control source | `.omo/evidence/t3-manual-qa/LessonView-source.txt` |
| A19 | Source extract | Student360 permission checks and unguarded Curriculum Start delivery action | `.omo/evidence/t3-manual-qa/Student360View-source.txt` |
| A20 | Source extract | Permission hook fail-closed behavior and EnrolmentDetailView’s correctly gated action | `.omo/evidence/t3-manual-qa/EnrolmentDetailView-source.txt` |
| A21 | Design/source extract | Responsive breakpoints, 375px no-overflow constraint, and source CSS implementation | `.omo/evidence/t3-manual-qa/globals-css-source.txt` |
| A22 | HTTP transcript | Full `curl -i` wrong-scope response containing Lesson not found | `.omo/evidence/t3-manual-qa/wrong-scope-curl-full.txt` |
| A23 | Browser error log | Clean production route checks at representative mobile/desktop surfaces | `.omo/evidence/t3-manual-qa/prod-browser-errors.log` |
