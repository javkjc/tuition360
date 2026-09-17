# Tuition360 — new-centre discovery checklist, implementation playbook, and data onboarding

This is the practical answer to "a tuition centre contacted us tomorrow and
wants to use Tuition360 — what happens?" It intentionally does not turn
Tuition360 into a generic SaaS platform: the goal is minimal bespoke code
change, clear configuration, clear discovery, and clear implementation
steps — not a new configuration UI.

## 1. New-centre discovery checklist

Use this with the actual centre. It only asks questions the existing
product can act on — nothing here promises a feature Tuition360 does not
have.

### Organisation
- Centre name and any display branding preference (`APPLICATION_DISPLAY_NAME`)
- Number of physical/operating locations (Tuition360's `School` concept is
  currently single-school per deployment — see `docs/implementation/
  VARIABILITY_AND_CONFIGURATION.md`; a multi-location centre needs this
  clarified before anything else)

### Staff
- Who needs `CENTRE_ADMIN` vs. `TEACHER`
- Whether the centre expects teachers to see only their own assigned
  students, or the full roster — record the answer even though the product
  does not yet act on it differently (see the open teacher-scope decision)
- Expected staff count (informs whether admin bootstrap is a one-off or a
  batch task)

### Student journey
- What their screening process actually looks like today: criteria,
  weighting, and how many tiers they use (Tuition360 currently supports
  exactly 3 fixed tiers — confirm this fits before promising anything)
- How parent decisions are currently communicated/recorded, so the
  read-only share-link model is a genuine fit and not a downgrade from what
  they already do

### Curriculum
- Their curriculum catalogue: names, codes, target tiers, lesson counts,
  expected duration
- Who is authorized to publish a new curriculum version, and what their
  change-approval expectation is (Tuition360 enforces draft → published →
  archived with no bypass — confirm this matches their process)

### Reviews
- Mid-review timing (which lesson number) and criteria per curriculum
- Final-review criteria and the outcome options they actually use
  (`progressing` / `needs_support` / `completed` — confirm these three
  cover their real vocabulary, or discuss re-labeling vs. a genuine model
  change)

### Reports
- What content belongs in a report (Tuition360's report types: screening
  evaluation, mid-curriculum progress, curriculum completion)
- Their expiry/sharing expectation if 30 days doesn't fit
- Who is authorized to publish/share a report (`reports.publish`,
  `parent_reports.manage`)

### Data
- Do they have existing student/guardian records to migrate, and in what
  format
- Existing curriculum/assessment content to migrate
- Any hard retention or deletion requirement beyond Tuition360's existing
  archive-not-delete model (`docs/DOMAIN_INVARIANTS.md`: "Referenced records
  are archived or superseded instead of physically deleted")

### Operations
- Staff count, expected student volume (informs whether the current
  pagination/performance baseline — see `docs/product/DECISIONS.md`,
  "server-side pagination strategy" — is adequate; it was validated against
  an 800-student synthetic dataset)
- Data retention expectations

## 2. Implementation playbook

Infrastructure deployment (Cloudflare account/Access/D1 provisioning) is
kept explicitly separate from product implementation below — see
`docs/DEPLOYMENT.md` for the deployment-specific runbook, which this
playbook references but does not duplicate.

| Phase | Inputs | Actions | Output | Acceptance checkpoint |
|---|---|---|---|---|
| **1. Discovery** | Discovery checklist (§1) answers | Interview the centre; identify any item that lands in "DISCOVERY DECISION" or "CODE CHANGE" per `docs/implementation/VARIABILITY_AND_CONFIGURATION.md` | A filled-in discovery checklist, and an explicit list of any required code changes (ideally none) | Every checklist item has an answer or an explicitly deferred decision — nothing silently assumed |
| **2. Configure centre** | Discovery output | Set `APPLICATION_DISPLAY_NAME`/`APPLICATION_SHORT_NAME`; provision Cloudflare resources per `docs/DEPLOYMENT.md` (separate track) | A deployed (or locally rehearsed) environment with correct centre identity | Environment vars reviewed against `wrangler.example.jsonc`; no `REPLACE_WITH_*` placeholder left in an environment intended for real use |
| **3. Load curriculum/content** | Centre's curriculum, assessment, rubric catalogue | Author `CurriculumDefinition`/`CurriculumVersion`/`LessonTemplate`, `AssessmentDefinition`/`AssessmentVersion`/`AssessmentCriterion`, `RubricDefinition`/`RubricVersion`/`TierThreshold` through the curriculum admin flow | A published, usable curriculum catalogue | A `CENTRE_ADMIN` can view every curriculum version in `published` status with correct lesson templates and review lesson numbers |
| **4. Create staff/access** | Staff roster + role decisions from discovery | Bootstrap the first `SUPER_ADMIN`/`CENTRE_ADMIN` (`npm run bootstrap-admin`, see `docs/DEPLOYMENT.md`), then provision remaining staff through the reusable admin surface | Staff can authenticate and see the permissions appropriate to their role | Each role's permission set matches `docs/API_PERMISSIONS.md`'s application defaults, or an explicitly reviewed deviation |
| **5. Import/create initial students** | Existing student/guardian records (if any) | Create `Student`/`Guardian`/`StudentGuardian` records — see Data onboarding readiness (§3) for entity order | A populated, correct roster | Spot-check a sample of imported students against source records; confirm guardian relationships and `isPrimary` flags are correct |
| **6. UAT** | `docs/implementation/UAT_PACK.md` | Run the UAT pack end to end with real (or realistic) centre content | Signed-off UAT results | Every UAT scenario passes against the centre's own data, not just demo data |
| **7. Migration/readiness** | UAT sign-off | Confirm backup/recovery expectations are understood (`docs/DEPLOYMENT.md`: "D1 has no automatic point-in-time restore usable from this workflow, so export/backup before any migration in a staging or production D1 is required and is the deployer's responsibility"); confirm the release-status boundary in `docs/product/RISKS.md` is understood by the centre before go-live | A documented go/no-go decision | The centre explicitly acknowledges the current release status (see `docs/product/RISKS.md`'s RELEASE BLOCKER items) before any real student data goes in |
| **8. Go-live** | Sign-off from phase 7 | Cut over; monitor via the observability path (`docs/ARCHITECTURE.md`, `tests/observability.test.mjs`) | Live centre operating on Tuition360 | First real end-to-end journey (screening → enrolment → lesson → review → report → share) completed and reviewed |

## 3. Data onboarding readiness

No general import engine exists or is being proposed here — this documents
what a centre needs to provide and in what order, consistent with the
domain's actual foreign-key/relationship shape
(`migrations/0002_tuition360_normalized.sql` onward).

### Entities needed to start, in dependency order

1. **School** — one row; centre identity. (Tuition360's current schema is
   single-school; see the discovery checklist note on multi-location.)
2. **Staff users** — created via the reusable-auth-backed admin flow, not a
   plain data import (identity provisioning is owned by `@zeren/
   reusable-auth`).
3. **Students** — depends on School and (for `assignedTeacherId`) Staff.
4. **Guardians** — independent entities; linked to students via
   `student_guardians` (step 5), not a foreign key on the guardian itself.
5. **student_guardians** (relationship rows) — depends on Students and
   Guardians; exactly one `isPrimary: true` per student is the enforced
   invariant (`docs/ARCHITECTURE.md`, T2.5: "one primary guardian per
   student").
6. **AssessmentDefinition / AssessmentVersion / AssessmentCriterion** —
   independent of students; needed before any screening can run.
7. **RubricDefinition / RubricVersion / TierThreshold** — independent;
   needed before a screening can produce a tier/recommendation. Every known
   tier needs a finite threshold, including an inclusive zero floor
   (`docs/DOMAIN_INVARIANTS.md`).
8. **CurriculumDefinition / CurriculumVersion / LessonTemplate** —
   `CurriculumVersion` typically references an `AssessmentDefinition` via
   `relatedAssessmentDefinitionId`; author assessments/rubrics before or
   alongside curricula, and publish a version only once its lesson
   templates are final (publishing freezes it).

Historical journey data (past screenings, past enrolments, past reports) is
**not** a recommended migration target for a first onboarding — it depends
on assessment/rubric/curriculum *version* identity matching exactly what
produced the original result (`docs/DOMAIN_INVARIANTS.md`: "An assessment
session retains the exact assessment and rubric versions used"). Migrating
that faithfully needs its own scoped effort per centre, not a generic import
step.

### Mandatory vs. optional fields (student/guardian, the most common entry point)

- `Student` mandatory: `id`, `schoolId`, `initial`, `name`, `dateOfBirth`,
  `schoolLevel`, `status`. Optional: `assignedTeacherId`, `notes`.
- `Guardian` mandatory: `id`, `name`, `relationship`, `status`. Optional:
  `studentId` (legacy-only field, not the active relationship source —
  `docs/ARCHITECTURE.md`), `email`, `phone`.
- `StudentGuardian` mandatory: `studentId`, `guardianId`, `isPrimary`.

### Students/guardians CSV import (shipped this session)

The illustrative shape below is now a real, scoped importer — not a general
import engine. See `docs/implementation/DATA_PORTABILITY.md` for the full
column reference, validation rules, and duplicate/failure semantics.
`GET /api/import/students/template` serves the exact CSV template; the
Students page's "Import CSV" action drives preview → confirm → result.

```csv
student_name,student_date_of_birth,student_school_level,assigned_teacher_id,student_notes,guardian_name,guardian_relationship,guardian_email,guardian_phone
Example Student,2019-03-01,Primary 1,STF-001,,Example Guardian,Mother,guardian@example.invalid,+00 0000 0000
```

Every row is written through the same route manual "Add student" creation
uses, one guardian (the primary) per student per row. Everything else in
this section — curriculum/assessment/rubric content, staff, historical
journey data — remains a guided/manual onboarding step, not a bulk import,
for the reasons given above.
