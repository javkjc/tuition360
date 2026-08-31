# EduTrack owner-only administration manual QA

Target source: `79a58896d72693c769186f89a86e493b5e53bb3d`
Scope: read-only review of source, tests, Sites provenance, and the live routed app. No product files, database rows, access settings, or deployments were changed.

## surfaceEvidence

| scenario id | criterion reference | surface | exact invocation | verdict | artifactRefs |
|---|---|---|---|---|---|
| SE-01 | owner email is exact and case/space normalization is deterministic | `app/lib/auth/constants.ts:1-8` | `rtk node --experimental-strip-types --input-type=module -e 'import { isOwnerEmail, normalizeEmail, OWNER_EMAIL } from "./app/lib/auth/constants.ts"; const cases=[exact,uppercase,whitespace,other-domain,lookalike-plus,empty]; console.log(JSON.stringify(cases.map(...),null,2));'` | PASS | `AR-01` |
| SE-02 | administration page is owner-gated | built worker from commit | `rtk node --test tests/rendered-html.test.mjs` | PASS | `AR-02` |
| SE-03 | unauthenticated historical administration route was gated by the routed app contract | `https://tuition360.example.invalid/administration` | `curl -i --max-time 20 https://tuition360.example.invalid/administration` | PASS | `AR-03`, `AR-04` |
| SE-04 | unauthenticated historical admin API was gated by the routed app contract | `https://tuition360.example.invalid/api/admin/users` | `curl -i --max-time 20 https://tuition360.example.invalid/api/admin/users` | PASS | `AR-03` |
| SE-05 | saved source provenance and historical owner-only Sites policy match the requested commit/owner | redacted historical Sites project | `Sites get_site(...)`; `Sites list_site_versions(..., limit=20)` | PASS | `AR-05` |
| SE-06 | authenticated owner sees and operates the historical administration UI | `https://tuition360.example.invalid/administration` in browser | `browser.goto("https://tuition360.example.invalid/administration"); domSnapshot(); screenshot()` | FAIL | `AR-04`; blocker: no authenticated browser session; route stopped at the sign-in gate, so owner UI and D1-backed CRUD were not run |

## adversarialCases

| scenario id | criterion reference | adversarial class | expected behavior | verdict | artifactRefs |
|---|---|---|---|---|---|
| AC-01 | exact owner enforcement | uppercase owner email | accepted as the configured owner after normalization | PASS | `AR-01`, `AR-02` |
| AC-02 | exact owner enforcement | surrounding whitespace | accepted after normalization, without broadening to another address | PASS | `AR-01` |
| AC-03 | exact owner enforcement | different domain | rejected as non-owner | PASS | `AR-01`, `AR-02` |
| AC-04 | exact owner enforcement | plus-address lookalike | rejected as non-owner | PASS | `AR-01` |
| AC-05 | route contract | unauthenticated page/API request | historical routed app auth gate returned 401 and sign-in return path preserved the target route | PASS | `AR-03`, `AR-04` |
| AC-06 | API owner enforcement | authenticated non-owner calls GET/POST/DELETE | API returns 403 and does not touch D1 | FAIL | `AR-06`; blocker: no authenticated live session; source indicates 403 at `app/api/admin/users/route.ts:38-41`, but this runtime case was not executed |
| AC-07 | owner protection | owner DELETE request | API returns 400 and keeps owner active | FAIL | `AR-06`; blocker: requires authenticated owner session and D1; not inferred as a PASS from source |
| AC-08 | allowlist behavior | revoked or unlisted email attempts normal app access | access is denied until active, and revoked access is denied | FAIL | `AR-06`; source review found no application-wide consumer of `user_access`, so the requested enforcement is not covered by this commit |
| AC-09 | payload validation | malformed JSON, missing email, invalid email, and non-string email | API returns 400 without a D1 mutation | FAIL | `AR-06`; source has validation at `app/api/admin/users/route.ts:17-35,79-80`, but no executable route test/evidence covers it |

## artifactRefs

| id | kind | description | path |
|---|---|---|---|
| AR-01 | parsed-output | owner predicate exact/normalization adversarial cases | `/Users/javk/projects/tuition360/.omo/evidence/owner-admin-qa-79a58896/owner-email-predicate.json` |
| AR-02 | test-output | existing rendered route tests, 12 passed; domain/timezone tests, 19 passed | `/Users/javk/projects/tuition360/.omo/evidence/owner-admin-qa-79a58896/rendered-tests.txt` |
| AR-03 | HTTP transcript summary | fresh `curl -i` results for root, administration, and admin API | `/Users/javk/projects/tuition360/.omo/evidence/owner-admin-qa-79a58896/live-http.md` |
| AR-04 | browser action log | fresh browser DOM capture of live `/administration` sign-in gate; screenshot capture was unavailable in this browser session | `/Users/javk/projects/tuition360/.omo/evidence/owner-admin-qa-79a58896/live-administration-unauthenticated.txt` |
| AR-05 | deployment metadata | read-only Sites current URL, owner-only access policy, and version-8 exact source commit | `/Users/javk/projects/tuition360/.omo/evidence/owner-admin-qa-79a58896/sites-provenance.md` |
| AR-06 | source review | implementation and validation gaps/blockers | `/Users/javk/projects/tuition360/.omo/evidence/owner-admin-qa-79a58896/source-review.md` |

## Overall verdict

FAIL for complete requested behavior. Exact owner email enforcement is implemented and locally covered; the Sites project is owner-only and saved version 8 is sourced from the requested commit; and the unauthenticated live routes are correctly gated. The read-only Sites response did not expose a deployment-to-version binding, so it proves saved-version provenance rather than independently proving that the current live URL is serving version 8. Complete live authenticated owner/non-owner CRUD proof is blocked by the signed-out browser session, and the allowlist table is not consumed by general app authentication, so revoked/unlisted user enforcement is not covered by the implementation.

Worktree note: concurrent product changes appeared during this review and were preserved and excluded from this exact-commit verdict: modified tracked routes/styles (`app/content/page.tsx`, `app/curriculum/[curriculumId]/page.tsx`, `app/curriculum/page.tsx`, `app/dashboard/page.tsx`, `app/globals.css`, `app/lessons/page.tsx`, `app/reports/[reportVersionId]/page.tsx`, `app/reports/page.tsx`, `app/reviews/page.tsx`, `app/screenings/page.tsx`, `app/students/page.tsx`) plus untracked access-control paths (`app/access-denied/`, `app/components/AuthenticatedAppShell.tsx`, `app/lib/auth/access.ts`) and an untracked review note.
