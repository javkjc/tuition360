# Tuition360 T1/T2 authorization and cross-student isolation gate review

## recommendation

**REJECT**

The production Worker authenticates users and checks coarse permissions, but it does not enforce teacher-to-student ownership. The built-in `TEACHER` role can read every student, guardian, enrolment, screening, report, and activity record exposed by its permissions, and can mutate any student's enrolment/screening/report data. This is a verified cross-student disclosure and privilege-escalation condition in source. Parent-share token access is independently scoped and does prevent cross-student token substitution.

## originalIntent

Independently reconstruct authorization, ownership, data integrity, lifecycle, version pinning, audit identity, concurrency, demo/production parity, schema, query, index, and test behavior for all current T1/T2 Worker and repository/service paths. Explicitly determine whether any cross-student leak exists, without modifying implementation artifacts.

## desiredOutcome

Every authenticated T1/T2 route should enforce the intended actor scope as well as its coarse permission; body/path IDs and related student/guardian/enrolment/screening/report IDs should remain consistently bound; D1 persistence should preserve those constraints under concurrent writes; public parent links should reveal and mutate only their token-bound student; and tests should exercise real adversarial ID swaps rather than merely prove authentication exists.

## blockers

### AUTHZ-01 — authenticated teachers have centre-wide read access (HIGH)

- **violatedCriterion:** Audit authorization and cross-student isolation in every T1/T2 Worker route; explicitly answer whether a known cross-student leak exists and whether backend enforcement prevents it.
- **observation:** `TEACHER` receives all T1/T2 read permissions, but authorization checks only `actor.id + permission`; no route or repository query evaluates `assignedTeacherId`, `teacherId`, school, or another ownership relation. List APIs return complete resources and ID APIs accept any existing ID.
- **concrete scenario:** Teacher A, assigned only Student A, sends `GET /api/students/STU-B`, `GET /api/students/STU-B/guardians`, `GET /api/enrolments/ENR-B`, or `GET /api/screenings/SES-B`. With the ordinary `TEACHER` permission set, each request succeeds and returns Student B data. Bulk `GET /api/students`, `/api/enrolments`, `/api/screenings`, `/api/reports`, and `/api/dashboard` disclose all records and global activity data.
- **backend enforcement:** **Does not prevent it.** Access authentication and permission checks prevent anonymous or unpermissioned callers, but no row-level/ownership check exists.
- **evidencePointer:** `worker/integration/access-control/application-manifest.ts:69-76`; `worker/integration/access-control/route-guard.ts:72-94`; `worker/t1-api.ts:241-284`; `worker/t2-api.ts:161-188`; `worker/resource-api.ts:110-119`; `app/data/api-contract.ts:149-187`; `worker/repositories/d1-edutrack-repository.ts:216-223,315-332`.

### AUTHZ-02 — authenticated teachers can mutate other students (CRITICAL)

- **violatedCriterion:** Audit authorization, concrete ID-swap/privilege escalation, student ownership, direct API calls, and backend enforcement in every T1/T2 route.
- **observation:** `TEACHER` receives `enrolments.manage`, `screenings.manage`, `reports.manage`, `reports.publish`, and related permissions. Command routes use attacker-selected path/body IDs after only a coarse permission check. Domain validation verifies that records relate to a real student, but never that the authenticated actor owns that student or session.
- **concrete scenarios:** (1) Teacher A sends `PATCH /api/enrolments/ENR-B` to change Student B's enrolment status/dates. (2) Teacher A sends `POST /api/screenings` with Student B's ID, then patches/completes Student B's screening or sends `POST /api/screenings/SES-B/decision`; completion changes Student B status, creates/supersedes reports, and creates a recommendation enrolment atomically. (3) Teacher A uses generic `PUT /api/reports` or other permitted resource endpoints to replace a whole validated resource, including records for Student B.
- **backend enforcement:** **Does not prevent it.** Same-origin protection blocks browser CSRF, not an authenticated direct API call. Referential and immutable-history checks prevent malformed cross-links and historical rewrites but allow internally consistent unauthorized changes to another student's records.
- **evidencePointer:** `worker/integration/access-control/application-manifest.ts:69-76`; `worker/t1-api.ts:287-342`; `worker/t2-api.ts:194-334`; `worker/resource-api.ts:97-141`; `worker/domain-validation.ts:22-108,110-160`; `app/services/edu-track-service.ts:622-647`.

## non-blocking findings and verified protections

### AUDIT-01 — business activity actor can be misattributed (MEDIUM)

Authenticated application audit statements correctly use `authorization.actor` (`worker/t1-api.ts:166-186`, `worker/t2-api.ts:128-148`). However, domain activity records attribute screening completion, recommendation, report publication, and decisions to `session.teacherId`, not the authenticated caller (`app/services/edu-track-service.ts:439-450,475-485,525-535,643-647`). A teacher acting on another teacher's session therefore creates a truthful application audit actor but a misleading domain `actorStaffId`. This amplifies AUTHZ-02 and complicates incident reconstruction.

### DATA-01 — normalized schema provides weak database-native integrity (MEDIUM)

Migration `0002` creates almost every entity table with `CREATE TABLE ... AS SELECT`, so those copied tables do not inherit the source table's primary key, NOT NULL, or foreign-key constraints. Unique ID indexes are added later, and only `student_guardians` and `screening_results` have explicit foreign keys. Application-level `validateReferences` is therefore load-bearing; direct SQL, a future writer, or a defect can persist invalid student/enrolment/version relationships. Evidence: `migrations/0002_tuition360_normalized.sql:9-74,97-115`; `migrations/0004_t2_screening_history.sql:1-20`.

### CONCURRENCY-01 — resource replacement uses revision CAS and batched writes (verified, with granularity caveat)

`replaceResources` reads revisions, validates transitions, and executes revision guards, delete/reinsert persistence, screening-result rebuilds, and supplied audit statements in one D1 batch (`worker/repositories/d1-edutrack-repository.ts:235-312`). This prevents stale same-resource writes when D1 batch semantics are honored. Revisions are resource-wide, so contention is centre-wide rather than per student. Existing tests use a hand-built D1 fake and do not reproduce real D1 transaction behavior (`tests/d1-repository.test.mjs:168-193`).

### PARENT-01 — public parent token path prevents cross-student substitution (verified)

Tokens are SHA-256 hashed before lookup; active/unexpired shares bind report version, student, and guardian. Report lookup includes report ID + student ID, guardian lookup requires the same student relationship, decision lookup includes all three IDs, and decision writes derive IDs from the bound records (`worker/repositories/d1-edutrack-repository.ts:335-455`). The response allowlists fields (`worker/parent-report.ts:15-63`). An ID swap cannot be supplied in the body because POST accepts only the decision. Backend enforcement **does prevent** the examined cross-student token substitution. Remaining operational unknown: token entropy/generation is outside the reviewed route.

### DOMAIN-01 — relationship and version integrity is substantially enforced (verified)

The transition validator binds enrolment source screenings to the same student and completed status; binds lesson/review/assessment/report relationships to the same student; validates guardian shares/decisions; preserves assessment, rubric, and curriculum versions; and makes completed assessments and report snapshots immutable (`worker/domain-validation.ts:22-160`). T2 completion reads pinned assessment/rubric versions and writes screening, student, enrolment, and report resources together (`app/services/edu-track-service.ts:385-540`; `worker/t2-api.ts:242-277`). These protections stop malformed relationship swaps, but they are not actor authorization.

### BODY-PATH-01 — command routes mostly make path IDs authoritative (verified)

Student, guardian, enrolment, and screening update commands take target IDs from the URL, while create commands take only their required body IDs. This avoids ambiguous duplicate target IDs in ordinary command handlers (`worker/t1-api.ts:287-342`; `worker/t2-api.ts:307-334`). The generic resource PUT endpoints remain whole-resource replacement surfaces and do not have a path/body identity concept.

### DEMO-01 — demo mode has no server authorization boundary (verified parity limitation)

The demo Worker serves only the application handler and the demo runtime stores a seeded snapshot in browser-local storage (`worker/demo.ts:1-8`; `app/data/demo-repository.ts:14-31`). It is a single-user local prototype, not an authorization-equivalent backend. Cross-student selector integrity can be exercised locally, but production actor ownership, permissions, audit identity, D1 constraints, and concurrency cannot be proven in demo mode.

## route matrix

| Surface | Required backend permission | Ownership enforcement | Result |
|---|---|---|---|
| `GET /api/students[/... ]` | `students.read` | Student/guardian relationship only; no actor assignment | Cross-student read allowed |
| Student/guardian mutations | `students.manage` | Path relation and domain existence; no actor assignment | Centre admin only by default; coarse boundary works, no row scope |
| `GET /api/enrolments[/id]` | `enrolments.read` | None against actor | Cross-student read allowed |
| Enrolment create/update | `enrolments.manage` | Student/version existence; no actor assignment | Cross-student mutation allowed to teacher |
| `GET /api/screenings[/id]` | `screenings.read` | Screening-related records are internally bound; no actor assignment | Cross-student read allowed |
| Screening create/progress/complete | `screenings.manage` | Internal session/student/version binding; no actor assignment | Cross-student mutation allowed to teacher |
| Screening recommendation decision | `screenings.manage` + `enrolments.manage` | Screening/recommendation/student binding; no actor assignment | Cross-student mutation allowed to teacher |
| Generic `/api/{resource}` GET/PUT | Per-resource read/manage permission | Domain transition only; no actor row scope | Bulk disclosure/replacement within permission |
| `/api/parent/report/:token` GET/POST | Possession of active token; same-origin for POST | Token/report/student/guardian binding | Cross-student substitution prevented |
| Deprecated `/api/state` | `administration.manage` | Whole snapshot | Centre-admin-only by declared role; no teacher access by default |

## test and slop/overfit review

Fresh `npm test` passed: 63 primary tests and 15 rendered-HTML tests. This included a demo build. The green result is not authorization proof. `tests/t1-api.test.mjs` and `tests/t2-api.test.mjs` exercise missing identity, spoofed body identity, and cross-origin requests only; they never authenticate as Teacher A and swap Student B/Enrolment B/Screening B IDs. `tests/auth-integration.test.mjs` proves coarse permission checks only. The test named “normalized D1 repository rejects cross-student references” changes a curriculum version and completed-screening score (`tests/d1-repository.test.mjs:195-220`); it does not exercise actor-to-student authorization and its name overstates coverage. Parent-report tests use a bespoke SQL fake, but their core ID-binding assertions match the directly inspected SQL.

Direct remove-ai-slops/overfit pass: no branch diff or changed files exist, so there is no requested patch to approve and no deletion-only/requested-removal tests. Existing authorization tests are narrow but not excessive. The misleading “cross-student” repository test and fake-only D1 transaction coverage create false confidence, but the report does not rely on them. Production source contains oversized modules and whole-database reconstruction, but those are maintenance notes unless tied to the security failures above; no refactor is authorized in this read-only assignment.

## userOutcomeReview

The requested audit outcome is satisfied by direct source/migration reconstruction and test reproduction. The system itself does **not** satisfy cross-student isolation for staff: a known production cross-student leak and mutation path exists for authenticated teachers. Anonymous callers, inactive/unprovisioned callers, and callers lacking coarse permissions fail closed. Parent token access is separately and correctly student-bound. Demo behavior is not production-auth parity.

## checked artifact paths

- `/Users/javk/projects/tuition360/worker/index.ts`
- `/Users/javk/projects/tuition360/worker/integration/access-control/route-guard.ts`
- `/Users/javk/projects/tuition360/worker/integration/access-control/application-manifest.ts`
- `/Users/javk/projects/tuition360/worker/t1-api.ts`
- `/Users/javk/projects/tuition360/worker/t2-api.ts`
- `/Users/javk/projects/tuition360/worker/resource-api.ts`
- `/Users/javk/projects/tuition360/worker/parent-report.ts`
- `/Users/javk/projects/tuition360/worker/domain-validation.ts`
- `/Users/javk/projects/tuition360/worker/repositories/d1-edutrack-repository.ts`
- `/Users/javk/projects/tuition360/worker/demo.ts`
- `/Users/javk/projects/tuition360/app/data/api-contract.ts`
- `/Users/javk/projects/tuition360/app/data/repository.ts`
- `/Users/javk/projects/tuition360/app/data/demo-repository.ts`
- `/Users/javk/projects/tuition360/app/data/remote-storage.ts`
- `/Users/javk/projects/tuition360/app/services/edu-track-service.ts`
- `/Users/javk/projects/tuition360/migrations/0001_edutrack_snapshots.sql`
- `/Users/javk/projects/tuition360/migrations/0002_tuition360_normalized.sql`
- `/Users/javk/projects/tuition360/migrations/0003_student_guardian_metadata.sql`
- `/Users/javk/projects/tuition360/migrations/0004_t2_screening_history.sql`
- Relevant tests under `/Users/javk/projects/tuition360/tests/`, especially auth, T1, T2, D1 repository, resource API, domain, demo, remote-storage, and parent-report suites.

## exact evidence gaps

- No authenticated route test constructs two teachers with disjoint student assignments and performs ID swaps.
- No real local/remote D1 integration test was found; repository tests emulate SQL with a custom fake.
- No current-task executor report, separate code-review report, manual-QA matrix, changed-file list/diff, or notepad path was supplied. Direct review provides programming and slop/overfit coverage; these missing files are not separate blockers because the audit brief does not require them.
- No deployed Access policy, D1 schema instance, or production data was inspected; deployment configuration and actual role assignments remain unverified.
- Parent-share token generation/entropy and delivery are outside the reviewed route and remain unverified.

