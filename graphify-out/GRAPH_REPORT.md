# Graph Report - tuition360  (2026-09-03)

## Corpus Check
- 116 files · ~130,123 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 1870 nodes · 2912 edges · 58 communities (48 shown, 10 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `58d91b89`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- [[_COMMUNITY_Community 0|Community 0]]
- [[_COMMUNITY_Community 1|Community 1]]
- [[_COMMUNITY_Community 2|Community 2]]
- [[_COMMUNITY_Community 3|Community 3]]
- [[_COMMUNITY_Community 4|Community 4]]
- [[_COMMUNITY_Community 5|Community 5]]
- [[_COMMUNITY_Community 6|Community 6]]
- [[_COMMUNITY_Community 7|Community 7]]
- [[_COMMUNITY_Community 8|Community 8]]
- [[_COMMUNITY_Community 9|Community 9]]
- [[_COMMUNITY_Community 10|Community 10]]
- [[_COMMUNITY_Community 11|Community 11]]
- [[_COMMUNITY_Community 12|Community 12]]
- [[_COMMUNITY_Community 13|Community 13]]
- [[_COMMUNITY_Community 14|Community 14]]
- [[_COMMUNITY_Community 15|Community 15]]
- [[_COMMUNITY_Community 16|Community 16]]
- [[_COMMUNITY_Community 17|Community 17]]
- [[_COMMUNITY_Community 18|Community 18]]
- [[_COMMUNITY_Community 19|Community 19]]
- [[_COMMUNITY_Community 20|Community 20]]
- [[_COMMUNITY_Community 21|Community 21]]
- [[_COMMUNITY_Community 22|Community 22]]
- [[_COMMUNITY_Community 23|Community 23]]
- [[_COMMUNITY_Community 24|Community 24]]
- [[_COMMUNITY_Community 25|Community 25]]
- [[_COMMUNITY_Community 26|Community 26]]
- [[_COMMUNITY_Community 27|Community 27]]
- [[_COMMUNITY_Community 28|Community 28]]
- [[_COMMUNITY_Community 29|Community 29]]
- [[_COMMUNITY_Community 30|Community 30]]
- [[_COMMUNITY_Community 31|Community 31]]
- [[_COMMUNITY_Community 32|Community 32]]
- [[_COMMUNITY_Community 33|Community 33]]
- [[_COMMUNITY_Community 34|Community 34]]
- [[_COMMUNITY_Community 35|Community 35]]
- [[_COMMUNITY_Community 36|Community 36]]
- [[_COMMUNITY_Community 37|Community 37]]
- [[_COMMUNITY_Community 38|Community 38]]
- [[_COMMUNITY_Community 39|Community 39]]
- [[_COMMUNITY_Community 40|Community 40]]
- [[_COMMUNITY_Community 41|Community 41]]
- [[_COMMUNITY_Community 42|Community 42]]
- [[_COMMUNITY_Community 43|Community 43]]
- [[_COMMUNITY_Community 44|Community 44]]
- [[_COMMUNITY_Community 45|Community 45]]
- [[_COMMUNITY_Community 46|Community 46]]
- [[_COMMUNITY_Community 47|Community 47]]
- [[_COMMUNITY_Community 52|Community 52]]
- [[_COMMUNITY_Community 53|Community 53]]
- [[_COMMUNITY_Community 54|Community 54]]

## God Nodes (most connected - your core abstractions)
1. `EduTrackRepository` - 55 edges
2. `useEduTrackDatabase()` - 48 edges
3. `EduTrackService` - 32 edges
4. `AppShell()` - 21 edges
5. `useEduTrackService()` - 20 edges
6. `D1EduTrackRepository` - 19 edges
7. `buildSeedDatabase()` - 18 edges
8. `Icon()` - 16 edges
9. `extractTuition360Resource()` - 16 edges
10. `authorizeTuition360Request()` - 16 edges

## Surprising Connections (you probably didn't know these)
- `makeRuntime()` --calls--> `buildSeedDatabase()`  [EXTRACTED]
  tests/t1-domain.test.mjs → app/data/seed.ts
- `mutateResource()` --calls--> `extractTuition360Resource()`  [EXTRACTED]
  worker/t1-api.ts → app/data/api-contract.ts
- `makeRuntime()` --calls--> `buildSeedDatabase()`  [EXTRACTED]
  tests/domain.test.mjs → app/data/seed.ts
- `makeRuntime()` --calls--> `buildSeedDatabase()`  [EXTRACTED]
  tests/t2-domain.test.mjs → app/data/seed.ts
- `CompletedReviewNote()` --calls--> `useEduTrackDatabase()`  [EXTRACTED]
  app/components/ReviewsView.tsx → app/hooks/edu-track.tsx

## Communities (58 total, 10 thin omitted)

### Community 0 - "Community 0"
Cohesion: 0.0
Nodes (950): AbortController, AgentMemoryGetSummaryOptions, AgentMemoryGetSummaryResponse, AgentMemoryIncomingMemory, AgentMemoryIngestOptions, AgentMemoryListMemoriesOptions, AgentMemoryListMemoriesResult, AgentMemoryMemory (+942 more)

### Community 1 - "Community 1"
Cohesion: 0.05
Nodes (69): TUITION360_ACCESS_CONTROL, Tuition360AccessControlManifest, Tuition360ApplicationPermission, Tuition360DefaultRole, authenticationFailure(), authorizeTuition360Request(), createTuition360AuthModule(), requireStateAuthorization() (+61 more)

### Community 2 - "Community 2"
Cohesion: 0.06
Nodes (50): asDatabaseCandidate(), isRecord(), parseTuition360ResourcePayload(), requiredCollections(), Tuition360Resource, Tuition360ResourceResponse, collectionEntries(), CollectionKey (+42 more)

### Community 3 - "Community 3"
Cohesion: 0.04
Nodes (42): after, before, beforeA, BOUNDARY_RUBRIC, completed, current, db, decision (+34 more)

### Community 5 - "Community 5"
Cohesion: 0.1
Nodes (34): CurriculaResource, DashboardResource, DatabaseCollection, EnrolmentsResource, ExtractResourcePayload, LessonsResource, ReportsResource, ReviewsResource (+26 more)

### Community 6 - "Community 6"
Cohesion: 0.06
Nodes (33): 0. Research Log, 1. Atmosphere & Identity, 2. Color, 3. Typography, 4. Spacing & Layout, 5. Components, 6. Motion & Interaction, 7. Depth & Surface (+25 more)

### Community 7 - "Community 7"
Cohesion: 0.08
Nodes (15): AppShell(), BreadcrumbItem, globalBreadcrumbsForPath(), NavLinkItem, SEGMENT_LABELS, WORKSPACE_NAV, ContentView(), LessonsView() (+7 more)

### Community 8 - "Community 8"
Cohesion: 0.07
Nodes (28): getDb(), notes, tuition360ActivityRecords, tuition360AssessmentDefinitions, tuition360AssessmentSessions, tuition360AssessmentVersions, tuition360CurriculumDefinitions, tuition360CurriculumVersions (+20 more)

### Community 9 - "Community 9"
Cohesion: 0.16
Nodes (28): extractTuition360Resource(), environment, applicationAuditStatement(), commandValue(), completeScreening(), conflict(), createScreening(), enrolmentSummary() (+20 more)

### Community 10 - "Community 10"
Cohesion: 0.15
Nodes (14): AdminView(), PageHeader(), contentTabs, LessonRowModel, TAKE_HOME, Button(), Icon(), Panel() (+6 more)

### Community 11 - "Community 11"
Cohesion: 0.13
Nodes (15): mergeTuition360Resource(), TUITION360_RESOURCES, Tuition360ResourceEnvelope, domainPayload(), FlushResult, guardianCreatePayload(), guardianUpdatePayload(), isRecord() (+7 more)

### Community 12 - "Community 12"
Cohesion: 0.07
Nodes (26): §75 Final Summary, A. Executive Verdict, B. Scope Compliance Matrix, C. End-to-End Journey Test — Student M, Current State, D. Structural / Architecture Findings, E. Dead / Misleading UI (complete inventory), EduTrack Gap-Analysis Audit — historical snapshot (+18 more)

### Community 13 - "Community 13"
Cohesion: 0.12
Nodes (13): ContextualNavigation(), NotFoundView(), CompletedReviewNote(), REVIEW_KIND_LABELS, ReviewDetailView(), ReviewsIndexView(), steps, curriculumLabelFor() (+5 more)

### Community 14 - "Community 14"
Cohesion: 0.14
Nodes (8): nowIso(), canTransition(), EduTrackService, guardianValues(), linkGuardian(), nextTimestamp(), requiredText(), validDate()

### Community 15 - "Community 15"
Cohesion: 0.16
Nodes (18): ActivityListPanel(), continueLessonHref(), OriginalScreeningPanel(), OverviewTab(), RecentActivityPanel(), ReportsTab(), stageLabelOf(), stageTone() (+10 more)

### Community 16 - "Community 16"
Cohesion: 0.11
Nodes (12): ActivityRow(), DashboardView(), DashboardClient(), activityDisplayDate(), buildStudentRows(), formatAge(), formatDate(), getDashboardStats() (+4 more)

### Community 17 - "Community 17"
Cohesion: 0.13
Nodes (20): DemoRuntime, buildLessonSessions(), buildLessonTemplates(), buildSeedDatabase(), COMMUNICATION_CRITERIA, criterionResults(), LESSON_TITLES, LessonSeedOptions (+12 more)

### Community 18 - "Community 18"
Cohesion: 0.16
Nodes (15): AdministrationClient(), formatDashboardEyebrow(), formatDashboardShortDate(), getDashboardClock(), getMillisecondsToTimezoneMidnight(), getServerTimezone(), getStoredTimezone(), getTimezoneClockParts() (+7 more)

### Community 19 - "Community 19"
Cohesion: 0.12
Nodes (15): geistMono, geistSans, metadata, createDemoRuntime(), createRuntime(), EduTrackProvider(), getRuntime(), getTuition360Mode() (+7 more)

### Community 20 - "Community 20"
Cohesion: 0.16
Nodes (16): ScreeningSessionView(), ScreeningsIndexView(), CurriculumTab(), EMPTY_STUDENT, EnrolmentManager(), EnrolmentStatusEditor(), GuardianManager(), StudentFormValues (+8 more)

### Community 21 - "Community 21"
Cohesion: 0.16
Nodes (10): CurriculumDetailView(), CurriculumIndexView(), DetailResult, FirstDefinitionPreview(), resolveDetail(), VersionSelectorList(), ParentReportView(), AssessmentsTab() (+2 more)

### Community 22 - "Community 22"
Cohesion: 0.11
Nodes (17): ActivityType, AssessmentCriterion, AssessmentSessionKind, AssessmentSessionStatus, ContentVersionStatus, GuardianStatus, LessonSessionStatus, ParentDecisionChoice (+9 more)

### Community 23 - "Community 23"
Cohesion: 0.12
Nodes (14): database, localRepository, parentShare, repository, resources, revisions, seed, service (+6 more)

### Community 24 - "Community 24"
Cohesion: 0.13
Nodes (12): ActivityRecord, ReportDisplayType, ReportType, Student, StudentStatus, CreateEnrolmentInput, CreateGuardianInput, LessonCompletionInput (+4 more)

### Community 25 - "Community 25"
Cohesion: 0.35
Nodes (12): isCriterionBreakdown(), isNullableNumber(), isNullableString(), isRecord(), isString(), isStringArray(), ParentDecisionResponse, ParentReportData (+4 more)

### Community 26 - "Community 26"
Cohesion: 0.15
Nodes (8): MemoryStorageAdapter, calls, envelope, match, remote, repository, serverRepository, serverService

### Community 27 - "Community 27"
Cohesion: 0.17
Nodes (10): calls, envelope, remote, repository, responses, revisions, screeningId, serverRepository (+2 more)

### Community 28 - "Community 28"
Cohesion: 0.18
Nodes (10): accepted, before, completed, enrolments, recommendation, { repo, service }, report, saved (+2 more)

### Community 29 - "Community 29"
Cohesion: 0.18
Nodes (8): artifact, contents, extractedFiles, extraction, lockfile, manifest, packageJson, text

### Community 30 - "Community 30"
Cohesion: 0.2
Nodes (8): DomainError, enrolment, guardian, makeRuntime(), { repo, service }, { service }, student, updated

### Community 31 - "Community 31"
Cohesion: 0.39
Nodes (5): EnrolmentDetailView(), STATUS_TONES, EnrolmentDetail, findStudent(), staffName()

### Community 32 - "Community 32"
Cohesion: 0.25
Nodes (7): Architecture, Authentication and administration, Commands, Documentation, Existing product surface, Quick start, Tuition360

### Community 33 - "Community 33"
Cohesion: 0.25
Nodes (7): Auth/admin integration boundary, Current inventory and disposition, Framework and routes, Production persistence, Safest migration sequence, Shared runtime flow, Tuition360 architecture

### Community 34 - "Community 34"
Cohesion: 0.33
Nodes (3): nextId(), randomToken(), activity()

### Community 35 - "Community 35"
Cohesion: 0.53
Nodes (4): DraftWizard(), buildCriterionResults(), computeOverallScore(), resolveTier()

### Community 37 - "Community 37"
Cohesion: 0.33
Nodes (5): Admin and synchronization, Authenticated request pipeline, Demo boundary, Ownership, Tuition360 auth integration

### Community 38 - "Community 38"
Cohesion: 0.4
Nodes (4): Application defaults, Public parent-report route, Transitional aggregate route, Tuition360 API permission matrix

### Community 39 - "Community 39"
Cohesion: 0.4
Nodes (4): Configuration, Current production readiness boundary, Later setup order, Production deployment

### Community 40 - "Community 40"
Cohesion: 0.67
Nodes (3): cases, render(), renderWorkspace()

### Community 41 - "Community 41"
Cohesion: 0.5
Nodes (3): sourceDirectory, sourceFiles, targetDirectory

### Community 42 - "Community 42"
Cohesion: 0.5
Nodes (3): Guarantees, Portfolio/demo mode, Run it

## Knowledge Gaps
- **1259 isolated node(s):** `config`, `Env`, `eslintConfig`, `__BaseEnv_Env`, `GlobalProps` (+1254 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **10 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `EduTrackRepository` connect `Community 4` to `Community 1`, `Community 3`, `Community 5`, `Community 9`, `Community 16`, `Community 17`, `Community 23`, `Community 24`, `Community 26`, `Community 27`, `Community 28`, `Community 30`?**
  _High betweenness centrality (0.019) - this node is a cross-community bridge._
- **Why does `EduTrackService` connect `Community 14` to `Community 1`, `Community 34`, `Community 35`, `Community 3`, `Community 9`, `Community 16`, `Community 17`, `Community 23`, `Community 24`, `Community 26`, `Community 27`, `Community 28`, `Community 30`?**
  _High betweenness centrality (0.014) - this node is a cross-community bridge._
- **Why does `D1EduTrackRepository` connect `Community 2` to `Community 1`, `Community 9`, `Community 23`?**
  _High betweenness centrality (0.007) - this node is a cross-community bridge._
- **What connects `config`, `Env`, `eslintConfig` to the rest of the system?**
  _1259 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Community 0` be split into smaller, more focused modules?**
  _Cohesion score 0.0 - nodes in this community are weakly interconnected._
- **Should `Community 1` be split into smaller, more focused modules?**
  _Cohesion score 0.05 - nodes in this community are weakly interconnected._
- **Should `Community 2` be split into smaller, more focused modules?**
  _Cohesion score 0.06 - nodes in this community are weakly interconnected._