import { nextId, nowIso, randomToken } from "../lib/domain/ids.ts";
import { buildCriterionResults, computeOverallScore, parseScore, resolveTier } from "../lib/domain/scoring.ts";
import { resolveTierCurriculumDefinition } from "../lib/domain/config.ts";
import { lessonMutationValidationError, lessonSessionTransitionError } from "../lib/domain/lesson-validation.ts";
import { takeHomeNoteTransitionError, takeHomeNoteValidationError, takeHomeNoteSourceReferenceError } from "../lib/domain/take-home-validation.ts";
import {
  activeEnrolmentsBlockingArchive,
  curriculumDefinitionValidationError,
  curriculumPublishReadinessErrors,
  curriculumVersionValidationError,
  lessonTemplateMutationValidationError,
} from "../lib/domain/curriculum-validation.ts";
import {
  TIER_PROFILES,
  type ActivityRecord,
  type AssessmentSession,
  type CurriculumDefinition,
  type CurriculumVersion,
  type Enrolment,
  type EnrolmentStatus,
  type EnrolmentRelationshipType,
  type Guardian,
  type LessonSession,
  type LessonSessionStatus,
  type LessonTemplate,
  type PlacementTier,
  type ReportDisplayType,
  type ReportShare,
  type ReportVersion,
  type ReportType,
  type Review,
  type ReviewOutcome,
  type Student,
  type StudentStatus,
  type StudentGuardian,
  type TakeHomeNote,
} from "../lib/domain/types.ts";
import { EduTrackRepository } from "../data/repository.ts";
import type { EduTrackDatabase } from "../data/storage.ts";
import { exactLessonSetReadiness, isReviewEligible, reviewLessonCounts as deriveReviewLessonCounts } from "../lib/domain/lesson-set-integrity.ts";
import { defaultShareExpiresAt, isActiveParentShare } from "../lib/domain/parent-share.ts";

/** Typed domain failure — UI surfaces message; no silent fallbacks anywhere. */
export class DomainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DomainError";
  }
}

export interface LessonCompletionInput {
  activitiesConducted: string[];
  teacherObservations: string;
  resultSummary?: string | null;
  issueTakeHome?: boolean;
}

export interface LessonProgressInput {
  activitiesConducted: string[];
  teacherObservations: string;
  resultSummary?: string | null;
}

export interface AddTakeHomeNoteInput {
  note: string;
}

export interface EditTakeHomeNoteInput {
  note: string;
}

export interface UpdateReviewInput {
  scores: string[];
  observations: string;
  outcome: ReviewOutcome | null;
  recommendation: string | null;
  expectedRevision: number;
}

export interface CompleteReviewDetails {
  outcome: ReviewOutcome;
  recommendation: string | null;
  expectedRevision: number;
}

type MutationAcknowledgement = true | Promise<boolean>;

function mutationAcknowledgement(result: void | Promise<boolean>): MutationAcknowledgement {
  return result instanceof Promise ? result : true;
}

export interface CreateStudentInput {
  name: string;
  dateOfBirth: string;
  schoolLevel: string;
  assignedTeacherId: string;
  notes: string;
}

export type UpdateStudentInput = Partial<Pick<CreateStudentInput, "name" | "dateOfBirth" | "schoolLevel" | "assignedTeacherId" | "notes">> & { status?: StudentStatus };

export interface CreateGuardianInput {
  name: string;
  relationship: string;
  email: string;
  phone: string;
  isPrimary: boolean;
}

export type UpdateGuardianInput = Partial<Pick<CreateGuardianInput, "name" | "relationship" | "email" | "phone">>;

export interface CreateEnrolmentInput {
  studentId: string;
  curriculumId: string;
  curriculumVersionId: string;
  teacherId?: string;
  startDate: string | null;
}

export interface CreateNextEnrolmentInput {
  curriculumId: string;
  curriculumVersionId: string;
  studentId?: string;
  teacherId?: string;
  enrolmentId?: string;
}

/**
 * E1 (next-version-local/provisional). Creates a progression successor
 * immediately — this call itself is the approval act
 * (docs/product/E1_FLEXIBLE_ENROLMENT_RELATIONSHIPS.md §6) — without
 * requiring the predecessor to already be completed. Delivery eligibility is
 * a separate, derived check (see `canStartDelivery`), not a precondition of
 * creation.
 */
export interface CreateProgressionEnrolmentInput {
  curriculumId: string;
  curriculumVersionId: string;
  teacherId?: string;
  enrolmentId?: string;
}

export interface UpdateEnrolmentInput {
  status?: EnrolmentStatus;
  startDate?: string | null;
  expectedCompletionDate?: string | null;
}

export type RecommendationDecision = "pending" | "accepted" | "declined";

// ---------------------------------------------------------------------
// Curriculum administration
// ---------------------------------------------------------------------

export interface CreateCurriculumInput {
  name: string;
  code: string;
  description: string;
  targetTier: PlacementTier;
  /** Which existing AssessmentDefinition scores review sessions on this curriculum. */
  relatedAssessmentDefinitionId: string;
  midReviewLessonNumber: number;
  expectedDurationWeeks: number;
  finalReviewRequirements: string;
}

export type CreateCurriculumResult = Readonly<{
  readonly definition: CurriculumDefinition;
  readonly version: CurriculumVersion;
}>;

export type UpdateCurriculumVersionInput = Partial<{
  midReviewLessonNumber: number;
  expectedDurationWeeks: number;
  finalReviewRequirements: string;
}>;

export interface CreateLessonTemplateInput {
  title: string;
  overview: string;
  objectives: string[];
  plannedActivities: string[];
}

export type UpdateLessonTemplateInput = Partial<CreateLessonTemplateInput>;

/**
 * `force: true` is the explicit override for an admin who needs to archive a
 * version despite active (non-completed, non-cancelled) enrolments still
 * pinned to it. Default is `force: false` — archiving is blocked, not just
 * warned about, whenever active enrolments exist.
 */
export interface ArchiveCurriculumVersionOptions {
  force?: boolean;
}

/**
 * Lets a caller pin the exact `id` a share mutation produces — purely so the
 * production remote-storage flush can look the resulting entity back up by
 * id once the mutation is acknowledged (see `createReportShare`). This is
 * NOT a security boundary: an id is not a credential. There is deliberately
 * no equivalent for the token — it is always minted server-side by
 * `randomToken()` inside this method and is never accepted from a caller,
 * so a client can never generate, choose, or supply the value that ends up
 * hashed and stored.
 */
export interface CreateReportShareOptions {
  id?: string;
}

/**
 * Application service: every mutation flows through here so invariants hold
 * regardless of which screen triggered them:
 *  - completed assessment sessions are immutable
 *  - published report versions are frozen snapshots
 *  - repeat actions are idempotent
 *  - new events carry real timestamps
 */
export class EduTrackService {
  constructor(private repo: EduTrackRepository, private readonly actorStaffId: string | null = null) {}

  private requireStudent(database: EduTrackDatabase, studentId: string): Student {
    const student = database.students.find((item) => item.id === studentId);
    if (!student) throw new DomainError(`Unknown student: ${studentId}`);
    return student;
  }

  private isGuardianLinked(database: EduTrackDatabase, studentId: string, guardianId: string): boolean {
    return database.studentGuardians.some((link) => link.studentId === studentId && link.guardianId === guardianId);
  }

  private requireDraftCurriculumVersion(database: EduTrackDatabase, versionId: string): CurriculumVersion {
    const version = database.curriculumVersions.find((item) => item.id === versionId);
    if (!version) throw new DomainError(`Unknown curriculum version: ${versionId}`);
    if (version.status !== "draft") throw new DomainError("Only a draft curriculum version can be edited");
    return version;
  }

  createStudent(input: CreateStudentInput): Student {
    const database = this.repo.getSnapshot();
    const name = requiredText(input.name, "Student name");
    const dateOfBirth = validDate(input.dateOfBirth, "Date of birth");
    const schoolLevel = input.schoolLevel.trim();
    const notes = input.notes.trim();
    const teacher = database.staffUsers.find((staff) => staff.id === input.assignedTeacherId);
    if (!teacher) throw new DomainError("Assigned teacher not found");
    const school = database.schools[0];
    if (!school) throw new DomainError("School not found");
    if (database.students.some((student) => student.name.toLowerCase() === name.toLowerCase() && student.dateOfBirth === dateOfBirth)) {
      throw new DomainError("A student with this name and date of birth already exists");
    }
    const timestamp = nowIso();
    const student: Student = {
      id: nextId("STU"),
      schoolId: school.id,
      initial: name.slice(0, 1).toUpperCase(),
      name,
      dateOfBirth,
      schoolLevel,
      assignedTeacherId: teacher.id,
      status: "active",
      notes,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    this.repo.mutate((current) => ({
      ...current,
      students: [...current.students, student],
      activityRecords: [activity("student_created", student.id, "student", student.id, this.actorStaffId ?? teacher.id, "Student profile created", "blue"), ...current.activityRecords],
    }));
    return student;
  }

  updateStudent(studentId: string, input: UpdateStudentInput): Student {
    const database = this.repo.getSnapshot();
    const existing = database.students.find((student) => student.id === studentId);
    if (!existing) throw new DomainError(`Unknown student: ${studentId}`);
    const name = input.name === undefined ? existing.name : requiredText(input.name, "Student name");
    const dateOfBirth = input.dateOfBirth === undefined ? existing.dateOfBirth : validDate(input.dateOfBirth, "Date of birth");
    const assignedTeacherId = input.assignedTeacherId ?? existing.assignedTeacherId;
    if (!database.staffUsers.some((staff) => staff.id === assignedTeacherId)) throw new DomainError("Assigned teacher not found");
    if (database.students.some((student) => student.id !== studentId && student.name.toLowerCase() === name.toLowerCase() && student.dateOfBirth === dateOfBirth)) {
      throw new DomainError("A student with this name and date of birth already exists");
    }
    const updated: Student = {
      ...existing,
      name,
      initial: name.slice(0, 1).toUpperCase(),
      dateOfBirth,
      schoolLevel: input.schoolLevel === undefined ? existing.schoolLevel : input.schoolLevel.trim(),
      assignedTeacherId,
      status: input.status ?? existing.status,
      notes: input.notes === undefined ? existing.notes : input.notes.trim(),
      updatedAt: nextTimestamp(existing.updatedAt),
    };
    this.repo.mutate((current) => ({
      ...current,
      students: current.students.map((student) => student.id === studentId ? updated : student),
      activityRecords: [activity("student_updated", studentId, "student", studentId, this.actorStaffId ?? assignedTeacherId, "Student profile updated", "blue"), ...current.activityRecords],
    }));
    return updated;
  }

  addGuardian(studentId: string, input: CreateGuardianInput): Guardian {
    const database = this.repo.getSnapshot();
    this.requireStudent(database, studentId);
    const values = guardianValues(input);
    const existing = database.guardians.find((guardian) => values.email !== "" && guardian.email.toLowerCase() === values.email && guardian.phone === values.phone) ?? null;
    const guardian = existing ?? {
      id: nextId("GRD"),
      name: values.name,
      relationship: values.relationship,
      email: values.email,
      phone: values.phone,
      status: "active" as const,
    };
    this.repo.mutate((current) => {
      const hasGuardian = current.guardians.some((item) => item.id === guardian.id);
      const links = linkGuardian(current.studentGuardians, studentId, guardian.id, input.isPrimary);
      return {
        ...current,
        guardians: hasGuardian ? current.guardians : [...current.guardians, guardian],
        studentGuardians: links,
        activityRecords: [activity(hasGuardian ? "student_guardian_linked" : "guardian_added", studentId, "guardian", guardian.id, this.actorStaffId, hasGuardian ? "Guardian linked" : "Guardian added", "blue"), ...current.activityRecords],
      };
    });
    return guardian;
  }

  linkExistingGuardian(studentId: string, guardianId: string, isPrimary: boolean): void {
    const database = this.repo.getSnapshot();
    this.requireStudent(database, studentId);
    if (!database.guardians.some((guardian) => guardian.id === guardianId)) throw new DomainError("Guardian not found");
    if (database.studentGuardians.some((link) => link.studentId === studentId && link.guardianId === guardianId && link.isPrimary === isPrimary)) return;
    this.repo.mutate((current) => ({
      ...current,
      studentGuardians: linkGuardian(current.studentGuardians, studentId, guardianId, isPrimary),
      activityRecords: [activity("student_guardian_linked", studentId, "guardian", guardianId, this.actorStaffId, "Guardian linked", "blue"), ...current.activityRecords],
    }));
  }

  updateGuardian(studentId: string, guardianId: string, input: UpdateGuardianInput): Guardian {
    const database = this.repo.getSnapshot();
    if (!database.guardians.some((guardian) => guardian.id === guardianId) || !this.isGuardianLinked(database, studentId, guardianId)) {
      throw new DomainError("Guardian is not associated with this student");
    }
    const existing = database.guardians.find((guardian) => guardian.id === guardianId);
    if (!existing) throw new DomainError("Guardian not found");
    const values = guardianValues({
      name: input.name ?? existing.name,
      relationship: input.relationship ?? existing.relationship,
      email: input.email ?? existing.email,
      phone: input.phone ?? existing.phone,
    });
    if (database.guardians.some((guardian) => guardian.id !== guardianId && values.email !== "" && guardian.email.toLowerCase() === values.email && guardian.phone === values.phone)) {
      throw new DomainError("A guardian with this email and phone already exists");
    }
    const updated = { ...existing, ...values };
    this.repo.mutate((current) => ({
      ...current,
      guardians: current.guardians.map((guardian) => guardian.id === guardianId ? updated : guardian),
      activityRecords: [activity("guardian_updated", studentId, "guardian", guardianId, this.actorStaffId, "Guardian details updated", "blue"), ...current.activityRecords],
    }));
    return updated;
  }

  unlinkGuardian(studentId: string, guardianId: string): void {
    const database = this.repo.getSnapshot();
    if (!this.isGuardianLinked(database, studentId, guardianId)) throw new DomainError("Guardian is not associated with this student");
    this.repo.mutate((current) => ({
      ...current,
      studentGuardians: promotePrimaryAfterUnlink(current.studentGuardians.filter((link) => !(link.studentId === studentId && link.guardianId === guardianId)), studentId),
      activityRecords: [activity("student_guardian_unlinked", studentId, "guardian", guardianId, this.actorStaffId, "Guardian unlinked", "amber"), ...current.activityRecords],
    }));
  }

  // ---------------------------------------------------------------------
  // Curriculum administration
  // ---------------------------------------------------------------------

  /** Staff action: create a new curriculum, starting life as a v1 draft. */
  createCurriculum(input: CreateCurriculumInput): CreateCurriculumResult {
    const database = this.repo.getSnapshot();
    const name = input.name.trim();
    const code = input.code.trim();
    const description = input.description.trim();
    const finalReviewRequirements = input.finalReviewRequirements.trim();
    const definitionError = curriculumDefinitionValidationError({ name, code, description });
    if (definitionError) throw new DomainError(definitionError);
    const versionError = curriculumVersionValidationError({
      midReviewLessonNumber: input.midReviewLessonNumber,
      expectedDurationWeeks: input.expectedDurationWeeks,
      finalReviewRequirements,
    });
    if (versionError) throw new DomainError(versionError);
    if (!database.assessmentDefinitions.some((item) => item.id === input.relatedAssessmentDefinitionId)) {
      throw new DomainError("Selected assessment definition not found");
    }
    if (database.curriculumDefinitions.some((item) => item.code.toLowerCase() === code.toLowerCase())) {
      throw new DomainError("A curriculum with this code already exists");
    }
    const schoolId = database.schools[0]?.id;
    if (!schoolId) throw new DomainError("No school context is available");
    const definition: CurriculumDefinition = {
      id: nextId("CUR"),
      schoolId,
      name,
      code,
      description,
      targetTier: input.targetTier,
      relatedAssessmentDefinitionId: input.relatedAssessmentDefinitionId,
      currentVersionId: null,
    };
    const version: CurriculumVersion = {
      id: nextId("CV"),
      definitionId: definition.id,
      versionNumber: 1,
      status: "draft",
      midReviewLessonNumber: input.midReviewLessonNumber,
      expectedDurationWeeks: input.expectedDurationWeeks,
      finalReviewRequirements,
      publishedAt: null,
      lessonTemplateIds: [],
    };
    this.repo.mutate((current) => ({
      ...current,
      curriculumDefinitions: [...current.curriculumDefinitions, definition],
      curriculumVersions: [...current.curriculumVersions, version],
      activityRecords: [activity("curriculum_draft_created", null, "curriculum_version", version.id, this.actorStaffId, `${definition.name} created as a draft`, "blue"), ...current.activityRecords],
    }));
    return { definition, version };
  }

  /**
   * Staff action: amend a published curriculum. Clones the published version
   * (and its lesson templates, as new rows) into a fresh draft; the published
   * version, its templates, and every enrolment pinned to it are never
   * touched — this is purely additive.
   */
  amendCurriculum(definitionId: string): CurriculumVersion {
    const database = this.repo.getSnapshot();
    const definition = database.curriculumDefinitions.find((item) => item.id === definitionId);
    if (!definition) throw new DomainError(`Unknown curriculum: ${definitionId}`);
    const versions = database.curriculumVersions.filter((item) => item.definitionId === definitionId);
    const published = [...versions].sort((left, right) => right.versionNumber - left.versionNumber).find((item) => item.status === "published");
    if (!published) throw new DomainError("Amend requires a published curriculum version");
    if (versions.some((item) => item.status === "draft")) {
      throw new DomainError("A draft already exists for this curriculum — edit or publish it before amending again");
    }
    const sourceTemplates = database.lessonTemplates
      .filter((template) => template.curriculumVersionId === published.id)
      .sort((left, right) => left.order - right.order);
    const draftVersionId = nextId("CV");
    const clonedTemplates: LessonTemplate[] = sourceTemplates.map((template) => ({
      ...template,
      id: nextId("LT"),
      curriculumVersionId: draftVersionId,
    }));
    const draft: CurriculumVersion = {
      id: draftVersionId,
      definitionId,
      versionNumber: Math.max(...versions.map((item) => item.versionNumber)) + 1,
      status: "draft",
      midReviewLessonNumber: published.midReviewLessonNumber,
      expectedDurationWeeks: published.expectedDurationWeeks,
      finalReviewRequirements: published.finalReviewRequirements,
      publishedAt: null,
      lessonTemplateIds: clonedTemplates.map((template) => template.id),
    };
    this.repo.mutate((current) => ({
      ...current,
      curriculumVersions: [...current.curriculumVersions, draft],
      lessonTemplates: [...current.lessonTemplates, ...clonedTemplates],
      activityRecords: [activity("curriculum_amended", null, "curriculum_version", draft.id, this.actorStaffId, `${definition.name} amended into a new draft (v${draft.versionNumber})`, "blue"), ...current.activityRecords],
    }));
    return draft;
  }

  /** Staff action: edit a draft's own settings (mid-review point, duration, final review requirements). */
  updateCurriculumVersion(versionId: string, input: UpdateCurriculumVersionInput): CurriculumVersion {
    const database = this.repo.getSnapshot();
    const version = this.requireDraftCurriculumVersion(database, versionId);
    const next: CurriculumVersion = {
      ...version,
      midReviewLessonNumber: input.midReviewLessonNumber ?? version.midReviewLessonNumber,
      expectedDurationWeeks: input.expectedDurationWeeks ?? version.expectedDurationWeeks,
      finalReviewRequirements: input.finalReviewRequirements !== undefined ? input.finalReviewRequirements.trim() : version.finalReviewRequirements,
    };
    const error = curriculumVersionValidationError(next);
    if (error) throw new DomainError(error);
    this.repo.mutate((current) => ({
      ...current,
      curriculumVersions: current.curriculumVersions.map((item) => item.id === versionId ? next : item),
      activityRecords: [activity("curriculum_draft_updated", null, "curriculum_version", versionId, this.actorStaffId, "Curriculum draft settings updated", "blue"), ...current.activityRecords],
    }));
    return next;
  }

  /** Staff action: append a lesson template to the end of a draft's sequence. */
  addLessonTemplate(versionId: string, input: CreateLessonTemplateInput): LessonTemplate {
    const database = this.repo.getSnapshot();
    this.requireDraftCurriculumVersion(database, versionId);
    const title = input.title.trim();
    const overview = input.overview.trim();
    const objectives = input.objectives.map((item) => item.trim()).filter((item) => item.length > 0);
    const plannedActivities = input.plannedActivities.map((item) => item.trim()).filter((item) => item.length > 0);
    const payloadError = lessonTemplateMutationValidationError({ title, overview, objectives, plannedActivities });
    if (payloadError) throw new DomainError(payloadError);
    const existingCount = database.lessonTemplates.filter((item) => item.curriculumVersionId === versionId).length;
    const template: LessonTemplate = {
      id: nextId("LT"),
      curriculumVersionId: versionId,
      order: existingCount + 1,
      title,
      overview,
      objectives,
      plannedActivities,
    };
    this.repo.mutate((current) => {
      const templates = [...current.lessonTemplates, template];
      return {
        ...current,
        lessonTemplates: templates,
        curriculumVersions: current.curriculumVersions.map((item) => item.id === versionId ? { ...item, lessonTemplateIds: orderedTemplateIds(templates, versionId) } : item),
        activityRecords: [activity("curriculum_draft_updated", null, "lesson_template", template.id, this.actorStaffId, `Lesson template "${template.title}" added`, "blue"), ...current.activityRecords],
      };
    });
    return template;
  }

  /** Staff action: edit a lesson template's content (title/overview/objectives/activities). Reordering is a separate action. */
  updateLessonTemplate(templateId: string, input: UpdateLessonTemplateInput): LessonTemplate {
    const database = this.repo.getSnapshot();
    const template = database.lessonTemplates.find((item) => item.id === templateId);
    if (!template) throw new DomainError(`Unknown lesson template: ${templateId}`);
    this.requireDraftCurriculumVersion(database, template.curriculumVersionId);
    const next: LessonTemplate = {
      ...template,
      title: input.title !== undefined ? input.title.trim() : template.title,
      overview: input.overview !== undefined ? input.overview.trim() : template.overview,
      objectives: input.objectives !== undefined ? input.objectives.map((item) => item.trim()).filter((item) => item.length > 0) : template.objectives,
      plannedActivities: input.plannedActivities !== undefined ? input.plannedActivities.map((item) => item.trim()).filter((item) => item.length > 0) : template.plannedActivities,
    };
    const payloadError = lessonTemplateMutationValidationError(next);
    if (payloadError) throw new DomainError(payloadError);
    this.repo.mutate((current) => ({
      ...current,
      lessonTemplates: current.lessonTemplates.map((item) => item.id === templateId ? next : item),
      activityRecords: [activity("curriculum_draft_updated", null, "lesson_template", templateId, this.actorStaffId, `Lesson template "${next.title}" updated`, "blue"), ...current.activityRecords],
    }));
    return next;
  }

  /** Staff action: remove a lesson template from a draft, closing the gap it leaves behind. */
  removeLessonTemplate(templateId: string): void {
    const database = this.repo.getSnapshot();
    const template = database.lessonTemplates.find((item) => item.id === templateId);
    if (!template) throw new DomainError(`Unknown lesson template: ${templateId}`);
    this.requireDraftCurriculumVersion(database, template.curriculumVersionId);
    this.repo.mutate((current) => {
      const remaining = resequenceTemplates(current.lessonTemplates.filter((item) => item.id !== templateId), template.curriculumVersionId);
      return {
        ...current,
        lessonTemplates: remaining,
        curriculumVersions: current.curriculumVersions.map((item) => item.id === template.curriculumVersionId ? { ...item, lessonTemplateIds: orderedTemplateIds(remaining, template.curriculumVersionId) } : item),
        activityRecords: [activity("curriculum_draft_updated", null, "lesson_template", templateId, this.actorStaffId, `Lesson template "${template.title}" removed`, "amber"), ...current.activityRecords],
      };
    });
  }

  /** Staff action: reorder a draft's lesson templates to an exact new sequence. */
  reorderLessonTemplates(versionId: string, orderedIds: string[]): void {
    const database = this.repo.getSnapshot();
    this.requireDraftCurriculumVersion(database, versionId);
    const existing = database.lessonTemplates.filter((item) => item.curriculumVersionId === versionId);
    const uniqueCount = new Set(orderedIds).size;
    if (orderedIds.length !== existing.length || uniqueCount !== existing.length || !existing.every((item) => orderedIds.includes(item.id))) {
      throw new DomainError("Reorder must include every lesson template in this draft exactly once");
    }
    const positionById = new Map(orderedIds.map((id, index) => [id, index + 1]));
    this.repo.mutate((current) => {
      const templates = current.lessonTemplates.map((item) => item.curriculumVersionId === versionId ? { ...item, order: positionById.get(item.id) ?? item.order } : item);
      return {
        ...current,
        lessonTemplates: templates,
        curriculumVersions: current.curriculumVersions.map((item) => item.id === versionId ? { ...item, lessonTemplateIds: orderedTemplateIds(templates, versionId) } : item),
        activityRecords: [activity("curriculum_draft_updated", null, "curriculum_version", versionId, this.actorStaffId, "Lesson sequence reordered", "blue"), ...current.activityRecords],
      };
    });
  }

  /**
   * Staff action: publish a draft. See `curriculumPublishReadinessErrors` for
   * exactly what "actually deliverable" is checked here.
   */
  publishCurriculumVersion(versionId: string): CurriculumVersion {
    const database = this.repo.getSnapshot();
    const version = this.requireDraftCurriculumVersion(database, versionId);
    const templates = database.lessonTemplates.filter((item) => item.curriculumVersionId === versionId);
    const errors = curriculumPublishReadinessErrors(version, templates);
    if (errors.length > 0) throw new DomainError(errors.join("; "));
    const next: CurriculumVersion = {
      ...version,
      status: "published",
      publishedAt: nowIso(),
      lessonTemplateIds: orderedTemplateIds(templates, versionId),
    };
    this.repo.mutate((current) => ({
      ...current,
      curriculumVersions: current.curriculumVersions.map((item) => item.id === versionId ? next : item),
      curriculumDefinitions: current.curriculumDefinitions.map((item) => item.id === version.definitionId ? { ...item, currentVersionId: versionId } : item),
      activityRecords: [activity("curriculum_published", null, "curriculum_version", versionId, this.actorStaffId, `Curriculum v${version.versionNumber} published`, "teal"), ...current.activityRecords],
    }));
    return next;
  }

  /**
   * Staff action: archive a published version so it stops being offered for
   * new enrolments (createEnrolment requires `status === "published"`).
   * Existing enrolments keep pointing at this exact row, untouched.
   */
  archiveCurriculumVersion(versionId: string, options: ArchiveCurriculumVersionOptions = {}): CurriculumVersion {
    const database = this.repo.getSnapshot();
    const version = database.curriculumVersions.find((item) => item.id === versionId);
    if (!version) throw new DomainError(`Unknown curriculum version: ${versionId}`);
    if (version.status !== "published") throw new DomainError("Only a published curriculum version can be archived");
    if (!options.force) {
      const activeEnrolments = activeEnrolmentsBlockingArchive(database.enrolments, versionId);
      if (activeEnrolments.length > 0) {
        throw new DomainError(
          `Cannot archive: ${activeEnrolments.length} active enrolment${activeEnrolments.length === 1 ? "" : "s"} still pinned to this version. Pass force to archive anyway.`,
        );
      }
    }
    const next: CurriculumVersion = { ...version, status: "archived" };
    this.repo.mutate((current) => {
      const definition = current.curriculumDefinitions.find((item) => item.id === version.definitionId);
      const fallbackVersionId = definition?.currentVersionId !== versionId
        ? definition?.currentVersionId ?? null
        : current.curriculumVersions
          .filter((item) => item.definitionId === version.definitionId && item.id !== versionId && item.status === "published")
          .sort((left, right) => right.versionNumber - left.versionNumber)[0]?.id ?? null;
      return {
        ...current,
        curriculumVersions: current.curriculumVersions.map((item) => item.id === versionId ? next : item),
        curriculumDefinitions: current.curriculumDefinitions.map((item) => item.id === version.definitionId ? { ...item, currentVersionId: fallbackVersionId } : item),
        activityRecords: [activity("curriculum_archived", null, "curriculum_version", versionId, this.actorStaffId, `Curriculum v${version.versionNumber} archived`, "amber"), ...current.activityRecords],
      };
    });
    return next;
  }

  /**
   * Staff action: abandon a draft outright — deletes the draft version row
   * and its lesson templates, with no effect on the published version (if
   * any) or its enrolments. This is the only way to free up the "one
   * concurrent draft per curriculum" slot without publishing.
   */
  discardCurriculumDraft(versionId: string): void {
    const database = this.repo.getSnapshot();
    const version = this.requireDraftCurriculumVersion(database, versionId);
    this.repo.mutate((current) => ({
      ...current,
      curriculumVersions: current.curriculumVersions.filter((item) => item.id !== versionId),
      lessonTemplates: current.lessonTemplates.filter((item) => item.curriculumVersionId !== versionId),
      activityRecords: [activity("curriculum_draft_discarded", null, "curriculum_version", versionId, this.actorStaffId, `Draft v${version.versionNumber} discarded`, "amber"), ...current.activityRecords],
    }));
  }

  createEnrolment(input: CreateEnrolmentInput): Enrolment {
    const database = this.repo.getSnapshot();
    const student = this.requireStudent(database, input.studentId);
    const version = database.curriculumVersions.find((item) => item.id === input.curriculumVersionId);
    if (!version || version.definitionId !== input.curriculumId) throw new DomainError("Curriculum version does not belong to the selected curriculum");
    if (version.status !== "published") throw new DomainError("Only a published curriculum version can be enrolled into");
    const teacherId = input.teacherId ?? student.assignedTeacherId;
    if (!database.staffUsers.some((staff) => staff.id === teacherId)) throw new DomainError("Assigned teacher not found");
    const startDate = input.startDate === null ? null : validDate(input.startDate, "Start date");
    const timestamp = nowIso();
    const enrolment: Enrolment = {
      id: nextId("ENR"),
      studentId: input.studentId,
      curriculumVersionId: version.id,
      teacherId,
      startDate,
      expectedCompletionDate: null,
      completedAt: null,
      status: "enrolled",
      createdAt: timestamp,
      updatedAt: timestamp,
      relationshipType: "independent",
      predecessorEnrolmentId: null,
    };
    const reviews = scaffoldReviewsForEnrolment(enrolment, version, timestamp);
    this.repo.mutate((current) => ({
      ...current,
      enrolments: [...current.enrolments, enrolment],
      reviews: [...current.reviews, ...reviews],
      activityRecords: [activity("enrolment_created", input.studentId, "enrolment", enrolment.id, this.actorStaffId ?? teacherId, "Enrolment created", "blue"), ...current.activityRecords],
    }));
    return enrolment;
  }

  /**
   * E1's explicit command name for the independent-relationship path
   * (docs/product/E1_FLEXIBLE_ENROLMENT_RELATIONSHIPS.md §22) — "conceptually
   * today's createEnrolment, with relationshipType now set explicitly".
   * Delegates to the same logic/permission gate as `createEnrolment`
   * (unchanged, additive alias) so both existing and new call sites produce
   * an identically-tagged independent enrolment.
   */
  createIndependentEnrolment(input: CreateEnrolmentInput): Enrolment {
    return this.createEnrolment(input);
  }

  createNextEnrolment(previousEnrolmentId: string, sourceReviewId: string, input: CreateNextEnrolmentInput): Enrolment | Promise<Enrolment> {
    const database = this.repo.getSnapshot();
    const previous = database.enrolments.find((item) => item.id === previousEnrolmentId);
    if (!previous) throw new DomainError(`Unknown enrolment: ${previousEnrolmentId}`);
    if (input.studentId !== undefined && input.studentId !== previous.studentId) throw new DomainError("Next enrolment student does not match the completed journey");
    if (previous.status !== "completed" || previous.completedAt === null) throw new DomainError("Next curriculum requires a completed enrolment");

    const review = database.reviews.find((item) => item.id === sourceReviewId);
    if (!review || review.enrolmentId !== previous.id || review.studentId !== previous.studentId || review.curriculumVersionId !== previous.curriculumVersionId || review.kind !== "final_review" || review.status !== "completed") {
      throw new DomainError("Next curriculum requires the exact completed final review");
    }
    const report = review.reportVersionId
      ? database.reportVersions.find((item) => item.id === review.reportVersionId)
      : undefined;
    if (!report || report.type !== "curriculum_completion" || report.status !== "current" || report.reviewId !== review.id || report.sessionId !== review.sessionId || report.studentId !== previous.studentId || report.enrolmentId !== previous.id || report.curriculumVersionId !== previous.curriculumVersionId) {
      throw new DomainError("Next curriculum requires the exact finalized curriculum report");
    }

    const version = database.curriculumVersions.find((item) => item.id === input.curriculumVersionId);
    if (!version || version.definitionId !== input.curriculumId || version.status !== "published") throw new DomainError("Curriculum version does not belong to the selected published curriculum");
    const definition = database.curriculumDefinitions.find((item) => item.id === version.definitionId);
    if (!definition) throw new DomainError("Selected curriculum not found");
    const teacherId = input.teacherId ?? previous.teacherId;
    if (!database.staffUsers.some((staff) => staff.id === teacherId)) throw new DomainError("Assigned teacher not found");

    const existingBySource = database.enrolments.find((item) => item.previousEnrolmentId === previous.id || item.sourceReviewId === review.id);
    if (existingBySource) {
      if (existingBySource.studentId !== previous.studentId || existingBySource.previousEnrolmentId !== previous.id || existingBySource.sourceReviewId !== review.id || existingBySource.curriculumVersionId !== version.id || existingBySource.teacherId !== teacherId) {
        throw new DomainError("A different next enrolment already exists for this completed review");
      }
      return existingBySource;
    }

    const timestamp = nowIso();
    const enrolment: Enrolment = {
      id: input.enrolmentId ?? nextId("ENR"),
      studentId: previous.studentId,
      curriculumVersionId: version.id,
      teacherId,
      startDate: null,
      expectedCompletionDate: null,
      completedAt: null,
      status: "enrolled",
      createdAt: timestamp,
      updatedAt: timestamp,
      sourceScreeningId: null,
      previousEnrolmentId: previous.id,
      sourceReviewId: review.id,
      relationshipType: "progression",
      predecessorEnrolmentId: previous.id,
    };
    if (database.enrolments.some((item) => item.id === enrolment.id)) throw new DomainError(`Enrolment already exists: ${enrolment.id}`);
    const reviews = scaffoldReviewsForEnrolment(enrolment, version, timestamp);
    const acknowledged = this.repo.mutate((current) => ({
      ...current,
      enrolments: [...current.enrolments, enrolment],
      reviews: [...current.reviews, ...reviews],
      activityRecords: [activity("next_curriculum_enrolment_created", previous.studentId, "enrolment", enrolment.id, this.actorStaffId ?? teacherId, `${definition.name} enrolment created from completed review`, "blue"), ...current.activityRecords],
    }));
    return acknowledged instanceof Promise ? acknowledged.then((ok) => {
      if (!ok) throw new DomainError("The next enrolment could not be saved. Please try again.");
      return enrolment;
    }) : enrolment;
  }

  /**
   * E1's new command (next-version-local/provisional —
   * docs/product/E1_FLEXIBLE_ENROLMENT_RELATIONSHIPS.md §6/§22): creates a
   * progression successor immediately, without requiring the predecessor to
   * already be completed. This call is itself the approval act; delivery
   * remains blocked separately by `canStartDelivery`/`startEnrolment`'s
   * guard until the predecessor completes. `previousEnrolmentId`/
   * `sourceReviewId` are left null — there is no completed review to
   * reference yet (§9) — while `predecessorEnrolmentId` carries the link.
   */
  createProgressionEnrolment(predecessorEnrolmentId: string, input: CreateProgressionEnrolmentInput): Enrolment {
    const database = this.repo.getSnapshot();
    const predecessor = database.enrolments.find((item) => item.id === predecessorEnrolmentId);
    if (!predecessor) throw new DomainError(`Unknown enrolment: ${predecessorEnrolmentId}`);
    if (predecessor.status === "cancelled") throw new DomainError("Cannot create a progression successor for a cancelled predecessor");

    const version = database.curriculumVersions.find((item) => item.id === input.curriculumVersionId);
    if (!version || version.definitionId !== input.curriculumId || version.status !== "published") {
      throw new DomainError("Curriculum version does not belong to the selected published curriculum");
    }
    const definition = database.curriculumDefinitions.find((item) => item.id === version.definitionId);
    if (!definition) throw new DomainError("Selected curriculum not found");
    const teacherId = input.teacherId ?? predecessor.teacherId;
    if (!database.staffUsers.some((staff) => staff.id === teacherId)) throw new DomainError("Assigned teacher not found");

    const existingSuccessor = database.enrolments.find((item) => deriveRelationshipView(item).predecessorEnrolmentId === predecessor.id);
    if (existingSuccessor) {
      if (existingSuccessor.studentId !== predecessor.studentId || existingSuccessor.curriculumVersionId !== version.id || existingSuccessor.teacherId !== teacherId) {
        throw new DomainError("A different progression successor already exists for this predecessor");
      }
      return existingSuccessor;
    }

    const timestamp = nowIso();
    const enrolment: Enrolment = {
      id: input.enrolmentId ?? nextId("ENR"),
      studentId: predecessor.studentId,
      curriculumVersionId: version.id,
      teacherId,
      startDate: null,
      expectedCompletionDate: null,
      completedAt: null,
      status: "enrolled",
      createdAt: timestamp,
      updatedAt: timestamp,
      sourceScreeningId: null,
      previousEnrolmentId: null,
      sourceReviewId: null,
      relationshipType: "progression",
      predecessorEnrolmentId: predecessor.id,
    };
    if (database.enrolments.some((item) => item.id === enrolment.id)) throw new DomainError(`Enrolment already exists: ${enrolment.id}`);
    const reviews = scaffoldReviewsForEnrolment(enrolment, version, timestamp);
    this.repo.mutate((current) => ({
      ...current,
      enrolments: [...current.enrolments, enrolment],
      reviews: [...current.reviews, ...reviews],
      activityRecords: [activity("progression_enrolment_created", predecessor.studentId, "enrolment", enrolment.id, this.actorStaffId ?? teacherId, `${definition.name} enrolment created as progression successor`, "blue"), ...current.activityRecords],
    }));
    return enrolment;
  }

  updateEnrolment(enrolmentId: string, input: UpdateEnrolmentInput): Enrolment {
    const database = this.repo.getSnapshot();
    const existing = database.enrolments.find((enrolment) => enrolment.id === enrolmentId);
    if (!existing) throw new DomainError(`Unknown enrolment: ${enrolmentId}`);
    if (input.status === "completed" && existing.status !== "completed") {
      throw new DomainError("Enrolment completion is only authorized by Curriculum Review");
    }
    if (input.status === "in_progress" && existing.status !== "in_progress") {
      throw new DomainError("Lesson delivery must be started with Start delivery, not set directly, so lesson sessions and reviews are scaffolded");
    }
    if (input.status !== undefined && input.status !== existing.status && !canTransition(existing.status, input.status)) {
      throw new DomainError(`Enrolment cannot move from ${existing.status} to ${input.status}`);
    }
    const status = input.status ?? existing.status;
    const updated = {
      ...existing,
      status,
      startDate: input.startDate === undefined ? existing.startDate : input.startDate === null ? null : validDate(input.startDate, "Start date"),
      expectedCompletionDate: input.expectedCompletionDate === undefined ? existing.expectedCompletionDate : input.expectedCompletionDate === null ? null : validDate(input.expectedCompletionDate, "Expected completion date"),
      completedAt: status === "completed" ? existing.completedAt ?? nextTimestamp(existing.updatedAt) : existing.completedAt,
      updatedAt: nextTimestamp(existing.updatedAt),
    } satisfies Enrolment;
    this.repo.mutate((current) => ({
      ...current,
      enrolments: current.enrolments.map((enrolment) => enrolment.id === enrolmentId ? updated : enrolment),
      activityRecords: [activity("enrolment_updated", existing.studentId, "enrolment", enrolmentId, this.actorStaffId ?? existing.teacherId, "Enrolment updated", "blue"), ...current.activityRecords],
    }));
    return updated;
  }

  // ---------------------------------------------------------------------
  // Screening
  // ---------------------------------------------------------------------

  /** Creates a draft screening session pinned to current published versions. */
  startScreening(studentId: string, teacherId?: string, requestedSessionId?: string): string {
    const db = this.repo.getSnapshot();
    const student = db.students.find((item) => item.id === studentId);
    if (!student) throw new DomainError(`Unknown student: ${studentId}`);
    const effectiveTeacherId = teacherId ?? student.assignedTeacherId;
    if (!db.staffUsers.some((staff) => staff.id === effectiveTeacherId)) throw new DomainError("Assigned teacher not found");
    const assessmentVersion = db.assessmentVersions.find(
      (version) => version.id === db.assessmentDefinitions[0]?.currentVersionId,
    );
    const rubricVersion = db.rubricVersions.find(
      (version) => version.id === db.rubricDefinitions[0]?.currentVersionId,
    );
    if (!assessmentVersion || !rubricVersion) throw new DomainError("Published assessment/rubric version missing");

    const sessionId = requestedSessionId ?? nextId("SES");
    if (db.assessmentSessions.some((item) => item.id === sessionId)) throw new DomainError(`Assessment session already exists: ${sessionId}`);
    this.repo.mutate((database) => ({
      ...database,
      assessmentSessions: [
        ...database.assessmentSessions,
        {
          id: sessionId,
          studentId,
          enrolmentId: null,
          kind: "screening",
          assessmentVersionId: assessmentVersion.id,
          rubricVersionId: rubricVersion.id,
          teacherId: effectiveTeacherId,
          status: "draft" as const,
          observations: "",
          criterionResults: [],
          overallScore: null,
          tierResult: null,
          completedAt: null,
          createdAt: nowIso(),
          updatedAt: nowIso(),
        },
      ],
      activityRecords: [
        {
          id: nextId("ACT"),
          type: "screening_started" as const,
          studentId,
          entityType: "assessment_session",
          entityId: sessionId,
          actorStaffId: this.actorStaffId ?? effectiveTeacherId,
          occurredAt: nowIso(),
          summary: `Screening started · ${assessmentVersion.criteria.length}-category assessment`,
          tone: "blue" as const,
        },
        ...database.activityRecords,
      ],
    }));
    return sessionId;
  }

  saveScreeningProgress(sessionId: string, rawScores: string[], observations: string): AssessmentSession {
    const database = this.repo.getSnapshot();
    const session = database.assessmentSessions.find((item) => item.id === sessionId);
    if (!session || session.kind !== "screening") throw new DomainError(`Unknown screening: ${sessionId}`);
    if (session.status === "completed") throw new DomainError("Screening is completed and cannot be edited");
    const assessmentVersion = database.assessmentVersions.find((version) => version.id === session.assessmentVersionId);
    if (!assessmentVersion) throw new DomainError("Pinned assessment version missing");
    if (rawScores.length !== assessmentVersion.criteria.length) throw new DomainError("Every assessment category must be present");

    const criterionResults = assessmentVersion.criteria.flatMap((criterion, index) => {
      const raw = rawScores[index]?.trim() ?? "";
      if (raw === "") return [];
      const score = parseScore(raw, assessmentVersion.maxCriterionScore);
      if (score === null) throw new DomainError(`Invalid score for criterion "${criterion.label}"`);
      return [{ criterionId: criterion.id, label: criterion.label, weight: criterion.weight, score }];
    });
    const updated: AssessmentSession = {
      ...session,
      criterionResults,
      observations: observations.trim(),
      updatedAt: nowIso(),
    };
    this.repo.mutate((current) => ({
      ...current,
      assessmentSessions: current.assessmentSessions.map((item) => item.id === sessionId ? updated : item),
      activityRecords: [activity("screening_updated", session.studentId, "assessment_session", sessionId, this.actorStaffId ?? session.teacherId, "Screening progress saved", "blue"), ...current.activityRecords],
    }));
    return updated;
  }

  /**
   * Completes a draft screening: validates scores (NaN-safe), computes the
   * weighted result from the PINNED assessment version, resolves tier via the
   * PINNED rubric version, freezes the result, creates a recommendation
   * enrolment and a published screening report snapshot.
   * Re-completing throws — original history is never overwritten.
   */
  completeScreening(sessionId: string, rawScores: string[], observations: string): void {
    const db = this.repo.getSnapshot();
    const session = db.assessmentSessions.find((item) => item.id === sessionId);
    if (!session) throw new DomainError(`Unknown assessment session: ${sessionId}`);
    if (session.status === "completed") {
      throw new DomainError("Screening already completed — historical results are immutable");
    }
    const assessmentVersion = db.assessmentVersions.find((version) => version.id === session.assessmentVersionId);
    const rubricVersion = db.rubricVersions.find((version) => version.id === session.rubricVersionId);
    if (!assessmentVersion || !rubricVersion) throw new DomainError("Pinned content versions missing");

    const criterionResults = buildCriterionResults(assessmentVersion, rawScores);
    const overall = computeOverallScore(assessmentVersion, criterionResults);
    const tier = resolveTier(overall, rubricVersion);
    if (!tier) throw new DomainError("Rubric produced no tier for score");

    const completedAt = nowIso();
    const recommendationDefinition = resolveTierCurriculumDefinition(db, tier);
    if (!recommendationDefinition) throw new DomainError("No published curriculum version for tier recommendation");
    const recommendationVersion = db.curriculumVersions.find(
      (version) => version.id === recommendationDefinition.currentVersionId && version.definitionId === recommendationDefinition.id && version.status === "published",
    );
    if (!recommendationVersion) throw new DomainError("No published curriculum version for tier recommendation");
    const existingRecommendation = db.enrolments.find(
      (enrolment) =>
        enrolment.studentId === session.studentId &&
        enrolment.status === "recommended" &&
        enrolment.curriculumVersionId === recommendationVersion.id &&
        enrolment.sourceScreeningId === sessionId,
    );

    const previousCurrentReport = db.reportVersions.find(
      (report) => report.studentId === session.studentId && report.type === "screening_evaluation" && report.status === "current",
    );

    this.repo.mutate((database) => {
      let nextDb: EduTrackDatabase = {
        ...database,
        assessmentSessions: database.assessmentSessions.map((item) =>
          item.id === sessionId
            ? {
                ...item,
                status: "completed" as const,
                observations,
                criterionResults,
                overallScore: overall,
                tierResult: tier,
                completedAt,
                updatedAt: completedAt,
                recommendationCurriculumVersionId: recommendationVersion.id,
              }
            : item,
        ),
        students: database.students.map((student) =>
          student.id === session.studentId ? { ...student, status: "awaiting_action" as const, updatedAt: nextTimestamp(student.updatedAt) } : student,
        ),
        activityRecords: [
          {
            id: nextId("ACT"),
            type: "screening_completed" as const,
            studentId: session.studentId,
            entityType: "assessment_session",
            entityId: sessionId,
            actorStaffId: this.actorStaffId ?? session.teacherId,
            occurredAt: completedAt,
            summary: `Screening completed · ${overall} / 100 · ${TIER_PROFILES[tier].label}`,
            tone: "teal" as const,
          },
          ...database.activityRecords,
        ],
      };

      // Recommendation enrolment (only when none pending for this curriculum).
      if (!existingRecommendation) {
        nextDb = {
          ...nextDb,
          enrolments: [
            ...nextDb.enrolments,
            {
              id: nextId("ENR"),
              studentId: session.studentId,
              curriculumVersionId: recommendationVersion.id,
              teacherId: session.teacherId,
              startDate: null,
              expectedCompletionDate: null,
              completedAt: null,
              status: "recommended" as const,
              createdAt: completedAt,
              updatedAt: completedAt,
              sourceScreeningId: sessionId,
            },
          ],
          activityRecords: [
            {
              id: nextId("ACT"),
              type: "curriculum_recommended" as const,
              studentId: session.studentId,
              entityType: "curriculum_definition",
              entityId: recommendationDefinition.id,
              actorStaffId: this.actorStaffId ?? session.teacherId,
              occurredAt: completedAt,
              summary: `${TIER_PROFILES[tier].label} recommendation recorded`,
              tone: "blue" as const,
            },
            ...nextDb.activityRecords,
          ],
        };
      }

      // Publish screening report snapshot; supersede any prior current one.
      nextDb = {
        ...nextDb,
        reportVersions: [
          ...nextDb.reportVersions.map((report) =>
            report.id === previousCurrentReport?.id ? { ...report, status: "superseded" as const } : report,
          ),
          {
            id: nextId("RPV"),
            studentId: session.studentId,
            enrolmentId: null,
            sessionId,
            type: "screening_evaluation" as const,
            displayType: "Screening Evaluation" as ReportDisplayType,
            versionNumber: Math.max(
              0,
              ...database.reportVersions
                .filter((report) => report.studentId === session.studentId && report.type === "screening_evaluation")
                .map((report) => report.versionNumber),
            ) + 1,
            status: "current" as const,
            publishedAt: completedAt,
            authorTeacherId: session.teacherId,
            overallScore: overall,
            criterionBreakdown: criterionResults.map((result) => ({ label: result.label, score: result.score })),
            tierLabel: TIER_PROFILES[tier].label,
            recommendationCurriculumDefinitionId: recommendationDefinition.id,
            recommendationCurriculumVersionId: recommendationVersion.id,
            teacherSummary: observations.trim() || "Screening completed.",
            strengths: ["Follows instructions", "Engages with guided activities"],
            developmentAreas: ["Independent sentence formation"],
          },
        ],
        activityRecords: [
          {
            id: nextId("ACT"),
            type: "report_published" as const,
            studentId: session.studentId,
            entityType: "report_version",
            entityId: sessionId,
              actorStaffId: this.actorStaffId ?? session.teacherId,
            occurredAt: completedAt,
            summary: "Screening Evaluation report published",
            tone: "blue" as const,
          },
          ...nextDb.activityRecords,
        ],
      };
      return nextDb;
    });
  }

  // ---------------------------------------------------------------------
  // Parent decisions
  // ---------------------------------------------------------------------

  /**
   * Records a parent decision bound to the exact report version + its
   * student + guardian. Idempotent: a second decision for the same report
   * version returns without duplicating.
   */
  recordParentDecision(reportVersionId: string, decision: "accepted" | "discussion_requested", guardianId: string): void {
    const db = this.repo.getSnapshot();
    const report = db.reportVersions.find((item) => item.id === reportVersionId);
    if (!report) throw new DomainError(`Unknown report version: ${reportVersionId}`);
    if (report.status !== "current") throw new DomainError("Only the current report can receive a parent decision");
    const existingDecision = db.parentDecisions.find((existing) => existing.reportVersionId === reportVersionId && existing.guardianId === guardianId);
    if (existingDecision) {
      return;
    }

    const guardian = db.guardians.find((item) => item.id === guardianId);
    if (!guardian || !db.studentGuardians.some((link) => link.studentId === report.studentId && link.guardianId === guardianId)) {
      throw new DomainError("Guardian is not associated with this report");
    }
    const share = db.reportShares.find((item) =>
      item.reportVersionId === reportVersionId &&
      item.guardianId === guardianId &&
      isActiveParentShare(item),
    );
    if (!share) throw new DomainError("Guardian does not have an active share for this report");
    const decidedAt = nowIso();

    this.repo.mutate((database) => {
      let nextDb: EduTrackDatabase = {
        ...database,
        parentDecisions: [
          ...database.parentDecisions,
          {
            id: nextId("PD"),
            reportVersionId,
            guardianId: guardian.id,
            studentId: report.studentId,
            recommendationCurriculumDefinitionId: report.recommendationCurriculumDefinitionId,
            decision,
            decidedAt,
          },
        ],
      };

      if (decision === "accepted" && report.recommendationCurriculumDefinitionId) {
        const recommendationVersionId = report.recommendationCurriculumVersionId;
        if (!recommendationVersionId || !report.sessionId) throw new DomainError("Report recommendation is missing exact provenance");
        nextDb = {
          ...nextDb,
          enrolments: nextDb.enrolments.map((enrolment) => {
            const matches =
              enrolment.studentId === report.studentId &&
              enrolment.status === "recommended" &&
              enrolment.curriculumVersionId === recommendationVersionId &&
              enrolment.sourceScreeningId === report.sessionId;
            return matches
              ? { ...enrolment, status: "parent_accepted" as const, updatedAt: nextTimestamp(enrolment.updatedAt) }
              : enrolment;
          }),
        };
      }

      nextDb = {
        ...nextDb,
        reportShares: nextDb.reportShares.map((candidate) =>
          candidate.reportVersionId === reportVersionId && candidate.guardianId === guardianId
            ? { ...candidate, status: "viewed" as const }
            : candidate,
        ),
        activityRecords: [
          {
            id: nextId("ACT"),
            type: "parent_decision" as const,
            studentId: report.studentId,
            entityType: "report_version",
            entityId: reportVersionId,
            actorStaffId: null,
            occurredAt: decidedAt,
            summary: decision === "accepted" ? "Parent accepted recommendation" : "Parent requested discussion",
            tone: decision === "accepted" ? ("teal" as const) : ("amber" as const),
          },
          ...nextDb.activityRecords,
        ],
      };
      return nextDb;
    });
  }

  recordRecommendationDecision(screeningId: string, decision: RecommendationDecision): Enrolment {
    const database = this.repo.getSnapshot();
    const session = database.assessmentSessions.find((item) => item.id === screeningId && item.kind === "screening");
    if (!session) throw new DomainError(`Unknown screening: ${screeningId}`);
    if (session.status !== "completed") throw new DomainError("Complete the screening before recording a recommendation decision");
    const report = database.reportVersions.find((item) => item.sessionId === screeningId && item.type === "screening_evaluation");
    const recommendationVersionId = session.recommendationCurriculumVersionId ?? null;
    if (!recommendationVersionId) throw new DomainError("Screening recommendation is missing");
    if (!report || report.recommendationCurriculumVersionId !== recommendationVersionId) throw new DomainError("Screening recommendation provenance is inconsistent");
    const recommendation = database.enrolments.find((item) => item.studentId === session.studentId && item.curriculumVersionId === recommendationVersionId && item.sourceScreeningId === screeningId);
    if (!recommendation) throw new DomainError("Recommendation enrolment not found");
    if (decision === "pending") {
      if (recommendation.status !== "recommended") throw new DomainError("Recommendation decision cannot be reset");
      return recommendation;
    }
    const nextStatus: Enrolment["status"] = decision === "accepted" ? "parent_accepted" : "cancelled";
    if (recommendation.status === nextStatus) return recommendation;
    if (recommendation.status !== "recommended") throw new DomainError(`Recommendation cannot move from ${recommendation.status} to ${nextStatus}`);
    const updated: Enrolment = { ...recommendation, status: nextStatus, updatedAt: nextTimestamp(recommendation.updatedAt) };
    this.repo.mutate((current) => ({
      ...current,
      enrolments: current.enrolments.map((item) => item.id === recommendation.id ? updated : item),
      activityRecords: [activity("screening_decision", session.studentId, "assessment_session", screeningId, this.actorStaffId ?? session.teacherId, decision === "accepted" ? "Recommendation accepted" : "Recommendation declined", decision === "accepted" ? "teal" : "amber"), ...current.activityRecords],
    }));
    return updated;
  }

  /** Simulated guardian opening their share link (prototype parent access). */
  markShareViewed(token: string): { shareId: string; reportVersionId: string } | null {
    const db = this.repo.getSnapshot();
    const share = db.reportShares.find((item) => item.token === token);
    if (!share) throw new DomainError(`Unknown share token`);
    if (!isActiveParentShare(share)) throw new DomainError("This share is not active");
    const viewedAt = nowIso();
    if (share.firstViewedAt) {
      this.repo.mutate((database) => ({
        ...database,
        reportShares: database.reportShares.map((item) =>
          item.id === share.id ? { ...item, lastViewedAt: viewedAt } : item,
        ),
      }));
    } else {
      this.repo.mutate((database) => ({
        ...database,
        reportShares: database.reportShares.map((item) =>
          item.id === share.id ? { ...item, status: "viewed" as const, firstViewedAt: viewedAt, lastViewedAt: viewedAt } : item,
        ),
      }));
    }
    return { shareId: share.id, reportVersionId: share.reportVersionId };
  }

  private guardianForShare(database: EduTrackDatabase, report: ReportVersion, guardianId: string): Guardian {
    const guardian = database.guardians.find((item) => item.id === guardianId);
    // studentId/reportVersionId are never taken from the caller directly here — `report` is
    // looked up server-side from reportVersionId, and this checks the *actual* link table
    // rather than trusting the client's claim that this guardian belongs to this student.
    if (!guardian || !database.studentGuardians.some((link) => link.studentId === report.studentId && link.guardianId === guardianId)) {
      throw new DomainError("Guardian is not associated with this report's student");
    }
    return guardian;
  }

  private requireShareableReport(database: EduTrackDatabase, reportVersionId: string): ReportVersion {
    const report = database.reportVersions.find((item) => item.id === reportVersionId);
    if (!report) throw new DomainError(`Unknown report version: ${reportVersionId}`);
    if (report.status !== "current") throw new DomainError("Only the current report version can be shared");
    return report;
  }

  /**
   * Staff action: issue a fresh guardian share link for a published report.
   * The token is always minted here via `randomToken()` — never accepted from
   * a caller (see `CreateReportShareOptions`). Under production (asynchronous)
   * storage, the locally built `share` is never transmitted or trusted as the
   * final answer: once the mutation is acknowledged, the actually-persisted
   * entity is read back from the repository so the token shown to staff is
   * guaranteed to be the one that was actually hashed and stored, not a value
   * this call merely guessed before the round trip completed.
   */
  createReportShare(reportVersionId: string, guardianId: string, options: CreateReportShareOptions = {}): ReportShare | Promise<ReportShare | null> {
    const database = this.repo.getSnapshot();
    const report = this.requireShareableReport(database, reportVersionId);
    const guardian = this.guardianForShare(database, report, guardianId);
    const alreadyActive = database.reportShares.some((item) =>
      item.reportVersionId === reportVersionId && item.guardianId === guardianId && isActiveParentShare(item),
    );
    if (alreadyActive) throw new DomainError("An active share already exists for this guardian — resend it instead of creating a new one");
    const id = options.id ?? nextId("SHR");
    const createdAt = nowIso();
    const share: ReportShare = {
      id,
      reportVersionId,
      guardianId,
      token: randomToken(),
      createdAt,
      expiresAt: defaultShareExpiresAt(createdAt),
      status: "sent",
      firstViewedAt: null,
      lastViewedAt: null,
    };
    const result = this.repo.mutate((current) => ({
      ...current,
      reportShares: [...current.reportShares, share],
      activityRecords: [activity("report_shared", report.studentId, "report_version", reportVersionId, this.actorStaffId ?? guardian.id, "Report shared with guardian", "blue"), ...current.activityRecords],
    }));
    return result instanceof Promise
      ? result.then((acknowledged) => acknowledged ? this.repo.getSnapshot().reportShares.find((item) => item.id === id) ?? null : null)
      : share;
  }

  /**
   * Staff action ("Resend link"): revokes an existing share and issues its
   * replacement in the same mutation, so a caller never observes a state with
   * neither an active link nor a revoked one — they either see the old share
   * still active (mutation not yet applied) or the new one already live.
   */
  /**
   * `expectedReportVersionId`, when passed, must match the share's own
   * `reportVersionId` — this is the domain-layer counterpart of
   * worker/share-api.ts's own wrong-report-binding check on the resend
   * route, so a future caller of this method can't reintroduce that bypass
   * by skipping the route-level check (P5B Task 9 finding: that check
   * previously lived only in the route, not here).
   */
  revokeAndReplaceReportShare(shareId: string, options: CreateReportShareOptions = {}, expectedReportVersionId?: string): ReportShare | Promise<ReportShare | null> {
    const database = this.repo.getSnapshot();
    const existing = database.reportShares.find((item) => item.id === shareId);
    if (!existing) throw new DomainError(`Unknown report share: ${shareId}`);
    if (expectedReportVersionId !== undefined && existing.reportVersionId !== expectedReportVersionId) {
      throw new DomainError(`Unknown report share: ${shareId}`);
    }
    const report = this.requireShareableReport(database, existing.reportVersionId);
    const guardian = this.guardianForShare(database, report, existing.guardianId);
    const id = options.id ?? nextId("SHR");
    const createdAt = nowIso();
    const replacement: ReportShare = {
      id,
      reportVersionId: existing.reportVersionId,
      guardianId: existing.guardianId,
      token: randomToken(),
      createdAt,
      expiresAt: defaultShareExpiresAt(createdAt),
      status: "sent",
      firstViewedAt: null,
      lastViewedAt: null,
    };
    const result = this.repo.mutate((current) => ({
      ...current,
      reportShares: [
        ...current.reportShares.map((item) => item.id === shareId && item.status !== "revoked" ? { ...item, status: "revoked" as const } : item),
        replacement,
      ],
      activityRecords: [activity("report_shared", report.studentId, "report_version", existing.reportVersionId, this.actorStaffId ?? guardian.id, "Report share link resent", "blue"), ...current.activityRecords],
    }));
    return result instanceof Promise
      ? result.then((acknowledged) => acknowledged ? this.repo.getSnapshot().reportShares.find((item) => item.id === id) ?? null : null)
      : replacement;
  }

  /**
   * Staff action: revoke a share immediately, without issuing a replacement.
   * Use when a link needs to die right now (wrong recipient, compromised
   * device) and the decision to re-share is separate from killing the old
   * link. Idempotent — revoking an already-revoked share is a no-op that
   * still resolves successfully. Never mutates the underlying ReportVersion.
   */
  revokeReportShare(shareId: string): ReportShare | Promise<ReportShare | null> {
    const database = this.repo.getSnapshot();
    const existing = database.reportShares.find((item) => item.id === shareId);
    if (!existing) throw new DomainError(`Unknown report share: ${shareId}`);
    if (existing.status === "revoked") return existing;
    const report = this.requireShareableReport(database, existing.reportVersionId);
    const guardian = this.guardianForShare(database, report, existing.guardianId);
    const result = this.repo.mutate((current) => ({
      ...current,
      reportShares: current.reportShares.map((item) =>
        item.id === shareId ? { ...item, status: "revoked" as const } : item,
      ),
      activityRecords: [activity("report_shared", report.studentId, "report_version", existing.reportVersionId, this.actorStaffId ?? guardian.id, "Report share revoked", "amber"), ...current.activityRecords],
    }));
    return result instanceof Promise
      ? result.then((acknowledged) => acknowledged ? this.repo.getSnapshot().reportShares.find((item) => item.id === shareId) ?? null : null)
      : { ...existing, status: "revoked" as const };
  }

  // ---------------------------------------------------------------------
  // Enrolments & lessons
  // ---------------------------------------------------------------------

  /**
   * Starts delivery on an accepted enrolment: sets dates, materialises lesson
   * sessions from the pinned curriculum version templates, activates first
   * lesson. Idempotent when already in flight.
   */
  startEnrolment(enrolmentId: string): MutationAcknowledgement {
    const db = this.repo.getSnapshot();
    const enrolment = db.enrolments.find((item) => item.id === enrolmentId);
    if (!enrolment) throw new DomainError(`Unknown enrolment: ${enrolmentId}`);
    if (enrolment.status !== "parent_accepted" && enrolment.status !== "enrolled" && enrolment.status !== "in_progress") {
      throw new DomainError(`Enrolment cannot start from status "${enrolment.status}"`);
    }
    assertEnrolmentCanStartDelivery(db, enrolment);
    const today = nowIso().slice(0, 10);

    const result = this.repo.mutate((database) => {
      const version = database.curriculumVersions.find((item) => item.id === enrolment.curriculumVersionId);
      if (!version) throw new DomainError("Enrolment references missing curriculum version");
      const templates = database.lessonTemplates
        .filter((template) => template.curriculumVersionId === version.id)
        .sort((a, b) => a.order - b.order);
      if (templates.length === 0) throw new DomainError("Curriculum version has no lesson templates");

      const existingOrders = new Set(
        database.lessonSessions.filter((session) => session.enrolmentId === enrolmentId).map((s) => s.lessonOrder),
      );
      const newSessions = templates
        .filter((template) => !existingOrders.has(template.order))
        .map<LessonSession>((template) => ({
          id: `${enrolmentId}-LES-${String(template.order).padStart(2, "0")}`,
          enrolmentId,
          studentId: enrolment.studentId,
          lessonTemplateId: template.id,
          lessonOrder: template.order,
          title: template.title,
          status: template.order === 1 ? ("current" as const) : ("upcoming" as const),
          scheduledDate: null,
          conductedAt: null,
          plannedActivitiesSnapshot: [...template.plannedActivities],
          activitiesConducted: [],
          teacherObservations: "",
          resultSummary: null,
          takeHome: null,
        }));

      const allSessions = [
        ...database.lessonSessions.filter((session) => session.enrolmentId === enrolmentId),
        ...newSessions,
      ];
      const currentCandidate = allSessions
        .filter((session) => session.status !== "completed")
        .sort((left, right) => left.lessonOrder - right.lessonOrder)[0] ?? null;
      const repairedSessions = allSessions.map((session) => {
        if (session.status === "completed") return session;
        const status: LessonSessionStatus = currentCandidate && session.id === currentCandidate.id ? "current" : "upcoming";
        return session.status === status ? session : { ...session, status };
      });
      const sessionsChanged = repairedSessions.some((session, index) => JSON.stringify(session) !== JSON.stringify(allSessions[index]))
        || newSessions.length > 0;
      const nextEnrolment = database.enrolments.find((item) => item.id === enrolmentId);
      if (!nextEnrolment) throw new DomainError(`Unknown enrolment: ${enrolmentId}`);
      const enrolmentNeedsUpdate = nextEnrolment.status !== "in_progress"
        || nextEnrolment.startDate === null
        || nextEnrolment.expectedCompletionDate === null;
      const updatedEnrolment = {
        ...nextEnrolment,
        status: "in_progress" as const,
        startDate: nextEnrolment.startDate ?? today,
        expectedCompletionDate: nextEnrolment.expectedCompletionDate ?? addWeeks(today, Math.ceil(templates.length)),
        updatedAt: enrolmentNeedsUpdate ? nextTimestamp(nextEnrolment.updatedAt) : nextEnrolment.updatedAt,
      };
      const enrolmentChanged = JSON.stringify(updatedEnrolment) !== JSON.stringify(nextEnrolment);
      // Belt-and-suspenders: createEnrolment/createNextEnrolment already scaffold
      // reviews at creation time, but an enrolment can also reach here having
      // been created directly elsewhere (e.g. completeScreening's recommendation
      // enrolment, which is created at "recommended" and never passes through
      // createEnrolment). startEnrolment is the one choke point every enrolment
      // passes through before lesson delivery begins, so it's the last safe place
      // to guarantee reviews exist — idempotent, so it never duplicates for the
      // paths that already have them.
      const missingReviews = !database.reviews.some((review) => review.enrolmentId === enrolmentId);
      const scaffoldedReviews = missingReviews ? scaffoldReviewsForEnrolment(updatedEnrolment, version, updatedEnrolment.updatedAt) : [];
      if (!sessionsChanged && !enrolmentChanged && !missingReviews) return database;

      return {
        ...database,
        enrolments: database.enrolments.map((item) =>
          item.id === enrolmentId ? updatedEnrolment : item,
        ),
        lessonSessions: [
          ...database.lessonSessions.filter((session) => session.enrolmentId !== enrolmentId),
          ...repairedSessions,
        ],
        reviews: missingReviews ? [...database.reviews, ...scaffoldedReviews] : database.reviews,
        activityRecords: [
          {
            id: nextId("ACT"),
            type: "enrolment_created" as const,
            studentId: enrolment.studentId,
            entityType: "enrolment",
            entityId: enrolmentId,
            actorStaffId: this.actorStaffId ?? enrolment.teacherId,
            occurredAt: nowIso(),
            summary: "Curriculum delivery started",
            tone: "blue" as const,
          },
          ...database.activityRecords,
        ],
      };
    });
    return mutationAcknowledgement(result);
  }

  /**
   * Records an actual lesson. Idempotent: completing an already-completed
   * session is a no-op (no duplicate activities/events). Never touches the
   * lesson template or any other enrolment's history.
   */
  completeLesson(lessonSessionId: string, input: LessonCompletionInput): MutationAcknowledgement {
    const db = this.repo.getSnapshot();
    const session = db.lessonSessions.find((item) => item.id === lessonSessionId);
    if (!session) throw new DomainError(`Unknown lesson session: ${lessonSessionId}`);
    if (session.status === "completed") return true; // idempotent
    assertOpenLessonContext(db, session);
    const payloadError = lessonMutationValidationError({
      activitiesConducted: input.activitiesConducted,
      teacherObservations: input.teacherObservations,
      resultSummary: input.resultSummary ?? session.resultSummary,
    });
    if (payloadError) throw new DomainError(payloadError);

    const conductedAt = nowIso();
    const result = this.repo.mutate((database) => {
      const updatedSessions = database.lessonSessions.map((item) => {
        if (item.id !== lessonSessionId) return item;
        const updated: LessonSession = {
          ...item,
          status: "completed" as const,
          conductedAt,
          activitiesConducted: input.activitiesConducted,
          teacherObservations: input.teacherObservations,
          resultSummary: input.resultSummary ?? item.resultSummary,
          takeHome: input.issueTakeHome
            ? item.takeHome ?? {
                templateTitle: "Object Matching Exercise",
                objective: "Reinforce word-object association",
                instructions: [
                  "Place five familiar objects on a table.",
                  "Ask the child to identify each object.",
                  "Repeat objects that were not identified correctly.",
                  "Complete the activity on three separate days.",
                ],
                suggestedDuration: "10–15 minutes",
                issuedAt: conductedAt,
              }
            : item.takeHome,
        };
        const transitionError = lessonSessionTransitionError(item, updated);
        if (transitionError) throw new DomainError(transitionError);
        return updated;
      });

      // Advance the next upcoming lesson to current within the same enrolment.
      const enrolmentLessons = updatedSessions
        .filter((item) => item.enrolmentId === session.enrolmentId)
        .sort((a, b) => a.lessonOrder - b.lessonOrder);
      const nextUpcoming = enrolmentLessons.find((item) => item.status === "upcoming");
      const withAdvanced = updatedSessions.map((item) =>
        nextUpcoming && item.id === nextUpcoming.id ? { ...item, status: "current" as const } : item,
      );

      let nextDb: EduTrackDatabase = {
        ...database,
        lessonSessions: withAdvanced,
      };
      const enrolment = database.enrolments.find((item) => item.id === session.enrolmentId);

      const alreadyRecorded = database.activityRecords.some(
        (record) => record.type === "lesson_completed" && record.entityId === lessonSessionId,
      );
      if (!alreadyRecorded) {
        nextDb = {
          ...nextDb,
          activityRecords: [
            {
              id: nextId("ACT"),
              type: "lesson_completed" as const,
              studentId: session.studentId,
              entityType: "lesson_session",
              entityId: lessonSessionId,
              actorStaffId: this.actorStaffId ?? enrolment?.teacherId ?? null,
              occurredAt: conductedAt,
              summary: `Lesson ${session.lessonOrder} completed · ${session.title}`,
              tone: "teal" as const,
            },
            ...(input.issueTakeHome
              ? [
                  {
                    id: nextId("ACT"),
                    type: "take_home_issued" as const,
                    studentId: session.studentId,
                    entityType: "lesson_session",
                    entityId: lessonSessionId,
                    actorStaffId: this.actorStaffId ?? enrolment?.teacherId ?? null,
                    occurredAt: conductedAt,
                    summary: "Take-home activity issued",
                    tone: "blue" as const,
                  },
                ]
              : []),
            ...nextDb.activityRecords,
          ],
        };
      }
      return nextDb;
    });
    return mutationAcknowledgement(result);
  }

  saveLessonProgress(lessonSessionId: string, input: LessonProgressInput): LessonSession | Promise<LessonSession | null> {
    const database = this.repo.getSnapshot();
    const session = database.lessonSessions.find((item) => item.id === lessonSessionId);
    if (!session) throw new DomainError(`Unknown lesson session: ${lessonSessionId}`);
    if (session.status === "completed") throw new DomainError("Completed lesson history cannot be edited");
    assertOpenLessonContext(database, session);

    const updated: LessonSession = {
      ...session,
      activitiesConducted: [...input.activitiesConducted],
      teacherObservations: input.teacherObservations,
      resultSummary: input.resultSummary === undefined ? session.resultSummary : input.resultSummary,
    };
    const payloadError = lessonMutationValidationError({
      activitiesConducted: updated.activitiesConducted,
      teacherObservations: updated.teacherObservations,
      resultSummary: updated.resultSummary,
    });
    if (payloadError) throw new DomainError(payloadError);
    const transitionError = lessonSessionTransitionError(session, updated);
    if (transitionError) throw new DomainError(transitionError);
    if (JSON.stringify(updated) === JSON.stringify(session)) return session;

    const result = this.repo.mutate((current) => ({
      ...current,
      lessonSessions: current.lessonSessions.map((item) => item.id === lessonSessionId ? updated : item),
      activityRecords: [
        activity("lesson_updated", session.studentId, "lesson_session", lessonSessionId, this.actorStaffId ?? null, "Lesson progress saved", "blue"),
        ...current.activityRecords,
      ],
    }));
    return result instanceof Promise ? result.then((acknowledged) => acknowledged ? updated : null) : updated;
  }

  addTakeHomeNote(lessonSessionId: string, input: AddTakeHomeNoteInput): TakeHomeNote | Promise<TakeHomeNote | null> {
    const database = this.repo.getSnapshot();
    const session = database.lessonSessions.find((item) => item.id === lessonSessionId);
    if (!session) throw new DomainError(`Unknown lesson session: ${lessonSessionId}`);
    const enrolment = database.enrolments.find((item) => item.id === session.enrolmentId);
    const template = database.lessonTemplates.find((item) => item.id === session.lessonTemplateId) ?? null;
    const sourceError = takeHomeNoteSourceReferenceError(enrolment ?? null, session, template);
    if (!enrolment || sourceError) throw new DomainError(sourceError ?? "Lesson is not attached to this student enrolment");
    if (enrolment.status === "completed" || enrolment.status === "cancelled") throw new DomainError("Historical enrolments are read only");
    const note = input.note.trim();
    const payloadError = takeHomeNoteValidationError(note);
    if (payloadError) throw new DomainError(payloadError);
    const timestamp = nowIso();
    const record: TakeHomeNote = {
      id: nextId("THN"),
      studentId: session.studentId,
      enrolmentId: session.enrolmentId,
      lessonSessionId,
      authorStaffId: this.actorStaffId ?? enrolment.teacherId,
      note,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    const transitionError = takeHomeNoteTransitionError(null, record);
    if (transitionError) throw new DomainError(transitionError);
    const result = this.repo.mutate((current) => ({
      ...current,
      takeHomeNotes: [...current.takeHomeNotes, record],
      activityRecords: [
        activity("take_home_note_created", record.studentId, "take_home_note", record.id, record.authorStaffId, `Take-home note added · Lesson ${session.lessonOrder}`, "blue"),
        ...current.activityRecords,
      ],
    }));
    return result instanceof Promise ? result.then((acknowledged) => acknowledged ? record : null) : record;
  }

  editTakeHomeNote(noteId: string, input: EditTakeHomeNoteInput): TakeHomeNote | Promise<TakeHomeNote | null> {
    const database = this.repo.getSnapshot();
    const existing = database.takeHomeNotes.find((item) => item.id === noteId);
    if (!existing) throw new DomainError(`Unknown take-home note: ${noteId}`);
    const sourceLesson = database.lessonSessions.find((item) => item.id === existing.lessonSessionId) ?? null;
    const sourceEnrolment = database.enrolments.find((item) => item.id === existing.enrolmentId) ?? null;
    const sourceTemplate = sourceLesson ? database.lessonTemplates.find((item) => item.id === sourceLesson.lessonTemplateId) ?? null : null;
    const sourceError = takeHomeNoteSourceReferenceError(sourceEnrolment, sourceLesson, sourceTemplate);
    if (sourceError) throw new DomainError(sourceError);
    if (!sourceEnrolment || sourceEnrolment.status === "completed" || sourceEnrolment.status === "cancelled") throw new DomainError("Historical enrolments are read only");
    const note = input.note.trim();
    const payloadError = takeHomeNoteValidationError(note);
    if (payloadError) throw new DomainError(payloadError);
    if (note === existing.note) return existing;
    const updated: TakeHomeNote = { ...existing, note, updatedAt: nextTimestamp(existing.updatedAt) };
    const transitionError = takeHomeNoteTransitionError(existing, updated);
    if (transitionError) throw new DomainError(transitionError);
    const result = this.repo.mutate((current) => ({
      ...current,
      takeHomeNotes: current.takeHomeNotes.map((item) => item.id === noteId ? updated : item),
      activityRecords: [
        activity("take_home_note_updated", existing.studentId, "take_home_note", noteId, this.actorStaffId ?? existing.authorStaffId, "Take-home note updated", "blue"),
        ...current.activityRecords,
      ],
    }));
    return result instanceof Promise ? result.then((acknowledged) => acknowledged ? updated : null) : updated;
  }

  // ---------------------------------------------------------------------
  // Reviews
  // ---------------------------------------------------------------------

  startReview(reviewId: string, expectedRevision: number): string {
    const db = this.repo.getSnapshot();
    const review = db.reviews.find((item) => item.id === reviewId);
    if (!review) throw new DomainError(`Unknown review: ${reviewId}`);
    const enrolment = assertReviewOwnership(db, review);
    if (!Number.isInteger(expectedRevision) || expectedRevision < 1) throw new DomainError("Review revision is invalid");
    if (expectedRevision !== (review.revision ?? 1)) throw new DomainError("Review revision is stale");
    if (review.status === "completed") throw new DomainError("Completed review is immutable");
    if (review.status !== "scheduled" && review.status !== "due" && review.status !== "in_progress") {
      throw new DomainError("Review lifecycle transition is invalid");
    }
    if (review.sessionId) {
      const session = db.assessmentSessions.find((item) => item.id === review.sessionId);
      if (!session || session.studentId !== enrolment.studentId || session.enrolmentId !== enrolment.id || session.kind !== review.kind) {
        throw new DomainError("Review session ownership is inconsistent");
      }
      if (session.status === "completed") throw new DomainError("Completed review session is immutable");
      if (review.status !== "in_progress") {
        assertReviewEligibility(db, review, enrolment);
        const timestamp = nowIso();
        this.repo.mutate((database) => ({
          ...database,
          reviews: database.reviews.map((item) => item.id === reviewId ? {
            ...normalizeReview(item, enrolment, timestamp),
            status: "in_progress" as const,
            revision: (item.revision ?? 1) + 1,
            updatedAt: timestamp,
          } : item),
          activityRecords: [
            activity("review_started", review.studentId, "review", reviewId, this.actorStaffId ?? enrolment.teacherId, "Curriculum review started", "blue"),
            ...database.activityRecords,
          ],
        }));
      }
      return session.id;
    }
    assertReviewEligibility(db, review, enrolment);
    const assessmentVersion = db.assessmentVersions.find(
      (version) => version.id === db.assessmentDefinitions[0]?.currentVersionId,
    );
    const rubricVersion = db.rubricVersions.find(
      (version) => version.id === db.rubricDefinitions[0]?.currentVersionId,
    );
    if (!assessmentVersion || !rubricVersion) throw new DomainError("Published assessment/rubric version missing");

    const sessionId = nextId("SES");
    const timestamp = nowIso();
    const normalizedReview = normalizeReview(review, enrolment, timestamp);
    this.repo.mutate((database) => ({
      ...database,
      assessmentSessions: [
        ...database.assessmentSessions,
        {
          id: sessionId,
          studentId: review.studentId,
          enrolmentId: review.enrolmentId,
          kind: review.kind,
          assessmentVersionId: assessmentVersion.id,
          rubricVersionId: rubricVersion.id,
          teacherId: db.enrolments.find((item) => item.id === review.enrolmentId)?.teacherId ?? db.staffUsers[0].id,
          status: "draft" as const,
          observations: "",
          criterionResults: [],
          overallScore: null,
          tierResult: null,
          completedAt: null,
          createdAt: timestamp,
          updatedAt: timestamp,
          draftScores: assessmentVersion.criteria.map(() => null),
        },
      ],
      reviews: database.reviews.map((item) => (item.id === reviewId ? {
        ...normalizedReview,
        status: "in_progress" as const,
        sessionId,
        revision: (normalizedReview.revision ?? 1) + 1,
        updatedAt: timestamp,
      } : item)),
      activityRecords: [
        activity("review_started", review.studentId, "review", reviewId, this.actorStaffId ?? enrolment.teacherId, "Curriculum review started", "blue"),
        ...database.activityRecords,
      ],
    }));
    return sessionId;
  }

  updateReview(reviewId: string, input: UpdateReviewInput): Review | Promise<Review | null> {
    const database = this.repo.getSnapshot();
    const existing = database.reviews.find((item) => item.id === reviewId);
    if (!existing) throw new DomainError(`Unknown review: ${reviewId}`);
    const enrolment = assertReviewOwnership(database, existing);
    if (existing.status === "completed") throw new DomainError("Completed review is immutable");
    if (existing.status !== "in_progress") throw new DomainError("Review must be in progress before it can be saved");
    const currentRevision = existing.revision ?? 1;
    if (input.expectedRevision !== currentRevision) throw new DomainError("Review revision is stale");
    if (input.outcome !== null && input.outcome !== "progressing" && input.outcome !== "needs_support" && input.outcome !== "completed") {
      throw new DomainError("Review outcome is invalid");
    }
    if (!database.assessmentSessions.some((session) => session.id === existing.sessionId && session.status === "draft")) {
      throw new DomainError("Review has no editable draft session");
    }
    const session = database.assessmentSessions.find((item) => item.id === existing.sessionId);
    if (!session) throw new DomainError("Review session missing");
    const assessmentVersion = database.assessmentVersions.find((version) => version.id === session.assessmentVersionId);
    if (!assessmentVersion) throw new DomainError("Pinned assessment version missing");
    const draftScores = reviewDraftScores(input.scores, assessmentVersion.maxCriterionScore, assessmentVersion.criteria.length);
    const observations = boundedReviewText(input.observations, "Review observations", 6000);
    const recommendation = boundedOptionalReviewText(input.recommendation, "Review recommendation", 1200);
    const timestamp = nowIso();
    const updated: Review = {
      ...normalizeReview(existing, enrolment, timestamp),
      status: "in_progress",
      observations,
      outcome: input.outcome,
      recommendation,
      revision: currentRevision + 1,
      updatedAt: timestamp,
    };
    const result = this.repo.mutate((current) => ({
      ...current,
      reviews: current.reviews.map((item) => item.id === reviewId ? updated : item),
      assessmentSessions: current.assessmentSessions.map((item) => item.id === session.id ? {
        ...item,
        observations,
        draftScores,
        updatedAt: timestamp,
      } : item),
      activityRecords: [
        activity("review_updated", existing.studentId, "review", reviewId, this.actorStaffId ?? enrolment.teacherId, "Curriculum review draft saved", "blue"),
        ...current.activityRecords,
      ],
    }));
    return result instanceof Promise ? result.then((acknowledged) => acknowledged ? updated : null) : updated;
  }

  completeReview(reviewId: string, rawScores: string[], observations: string, details: CompleteReviewDetails): MutationAcknowledgement {
    const db = this.repo.getSnapshot();
    const review = db.reviews.find((item) => item.id === reviewId);
    if (!review) throw new DomainError(`Unknown review: ${reviewId}`);
    const enrolment = assertReviewOwnership(db, review);
    if (!details || typeof details !== "object") throw new DomainError("Review completion details are required");
    if (review.status === "completed") {
      if (!review.reportVersionId || !db.reportVersions.some((report) => report.id === review.reportVersionId && report.reviewId === review.id)) {
        throw new DomainError("Completed review is missing its final report");
      }
      return true; // idempotent — matches completeLesson: a stale-revision retry of an already-completed review is a no-op, not a conflict
    }
    const currentRevision = review.revision ?? 1;
    if (!Number.isInteger(details.expectedRevision) || details.expectedRevision < 1) throw new DomainError("Review revision is invalid");
    if (details.expectedRevision !== currentRevision) throw new DomainError("Review revision is stale");
    if (review.status !== "in_progress") throw new DomainError("Review must be in progress before it can be completed");
    assertReviewEligibility(db, review, enrolment);
    if (!review.sessionId) throw new DomainError("Review has no session — start it first");
    const session = db.assessmentSessions.find((item) => item.id === review.sessionId);
    if (!session) throw new DomainError("Review session missing");
    if (session.status === "completed") throw new DomainError("Completed review session cannot be relinked");
    if (!Array.isArray(rawScores) || rawScores.some((score: unknown) => typeof score !== "string")) {
      throw new DomainError("Review scores must be strings");
    }
    const assessmentVersion = db.assessmentVersions.find((version) => version.id === session.assessmentVersionId);
    const rubricVersion = db.rubricVersions.find((version) => version.id === session.rubricVersionId);
    if (!assessmentVersion || !rubricVersion) throw new DomainError("Pinned content versions missing");

    const boundedObservations = boundedReviewText(observations, "Review observations", 6000);
    const recommendation = boundedOptionalReviewText(details.recommendation, "Review recommendation", 1200);
    const criterionResults = buildCriterionResults(assessmentVersion, rawScores);
    const overall = computeOverallScore(assessmentVersion, criterionResults);
    const tier = resolveTier(overall, rubricVersion);
    if (!tier) throw new DomainError("Rubric produced no tier for score");

    const completedAt = nowIso();
    const reportType: ReportType = review.kind === "mid_review" ? "mid_curriculum_progress" : "curriculum_completion";
    const reportId = nextId("RPV");
    const outcome: ReviewOutcome = details.outcome;
    if (outcome !== "progressing" && outcome !== "needs_support" && outcome !== "completed") {
      throw new DomainError("Review outcome is invalid");
    }

    const result = this.repo.mutate((database) => {
      const version = database.curriculumVersions.find((item) => item.id === enrolment.curriculumVersionId);
      if (!version) throw new DomainError("Enrolment references missing curriculum version");
      const priorCurrent = database.reportVersions.find(
        (report) =>
          report.studentId === enrolment.studentId &&
          report.type === reportType &&
          report.enrolmentId === enrolment.id &&
          report.status === "current",
      );
      const priorMaxVersion = database.reportVersions
        .filter((report) => report.studentId === enrolment.studentId && report.type === reportType && report.enrolmentId === enrolment.id)
        .reduce((max, report) => Math.max(max, report.versionNumber), 0);
      const lessons = database.lessonSessions.filter((lesson) => lesson.enrolmentId === enrolment.id && lesson.studentId === enrolment.studentId);
      const takeHomeNotes = database.takeHomeNotes.filter((note) => note.enrolmentId === enrolment.id && note.studentId === enrolment.studentId);
      const baseline = matchingScreening(database, enrolment);
      const updatedReview: Review = {
        ...normalizeReview(review, enrolment, completedAt),
        status: "completed",
        observations: boundedObservations,
        outcome,
        recommendation,
        reportVersionId: reportId,
        revision: currentRevision + 1,
        completedAt,
        updatedAt: completedAt,
      };
      const report: ReportVersion = {
        id: reportId,
        studentId: enrolment.studentId,
        enrolmentId: enrolment.id,
        sessionId: session.id,
        reviewId,
        curriculumVersionId: version.id,
        type: reportType,
        displayType: reportType === "mid_curriculum_progress" ? "Mid-Curriculum Progress" : "Curriculum Completion",
        versionNumber: priorMaxVersion + 1,
        status: "current",
        publishedAt: completedAt,
        authorTeacherId: session.teacherId,
        overallScore: overall,
        criterionBreakdown: criterionResults.map((item) => ({ label: item.label, score: item.score })),
        tierLabel: TIER_PROFILES[tier].label,
        recommendationCurriculumDefinitionId: null,
        recommendationCurriculumVersionId: null,
        teacherSummary: boundedObservations || "Review completed.",
        strengths: ["Completed the planned curriculum lessons", "Engaged with guided activities"],
        developmentAreas: ["Continue building independent communication"],
        lessonsCompleted: lessons.filter((lesson) => lesson.status === "completed").length,
        lessonsTotal: Math.max(lessons.length, version.lessonTemplateIds.length),
        takeHomeNotesCount: takeHomeNotes.length,
        screeningBaselineScore: baseline?.overallScore ?? null,
        reviewOutcome: outcome,
        recommendation,
      };

      return {
        ...database,
        assessmentSessions: database.assessmentSessions.map((item) =>
          item.id === session.id
            ? {
                ...item,
                status: "completed" as const,
                observations: boundedObservations,
                criterionResults,
                overallScore: overall,
                tierResult: tier,
                completedAt,
                updatedAt: completedAt,
                draftScores: criterionResults.map((item) => item.score),
              }
            : item,
        ),
        reviews: database.reviews.map((item) => (item.id === reviewId ? updatedReview : item)),
        enrolments: database.enrolments.map((item) =>
          item.id === enrolment.id && review.kind === "final_review"
            ? { ...item, status: "completed" as const, completedAt, updatedAt: nextTimestamp(item.updatedAt) }
            : item,
        ),
        reportVersions: [
          ...database.reportVersions.map((report) =>
            report.id === priorCurrent?.id ? { ...report, status: "superseded" as const } : report,
          ),
          report,
        ],
        activityRecords: [
          {
            id: nextId("ACT"),
            type: review.kind === "mid_review" ? ("review_completed" as const) : ("curriculum_completed" as const),
            studentId: enrolment.studentId,
            entityType: "assessment_session",
            entityId: session.id,
            actorStaffId: this.actorStaffId ?? session.teacherId,
            occurredAt: completedAt,
            summary: `${review.kind === "mid_review" ? "Mid review" : "Final review"} completed · ${overall} / 100 · ${TIER_PROFILES[tier].label}`,
            tone: "teal" as const,
          },
          {
            id: nextId("ACT"),
            type: "report_finalized" as const,
            studentId: enrolment.studentId,
            entityType: "report_version",
            entityId: reportId,
            actorStaffId: this.actorStaffId ?? session.teacherId,
            occurredAt: completedAt,
            summary: `${report.displayType} report finalized · v${report.versionNumber}`,
            tone: "blue" as const,
          },
          ...database.activityRecords,
        ],
      };
    });
    return mutationAcknowledgement(result);
  }
}

/**
 * Every enrolment needs its review scaffolding created up front — nothing else
 * in the app ever creates a Review row. Without this, an enrolment can never
 * legally reach `completed` (review-gated, see `canTransition`/
 * `enrolment_completion_requires_review`) and `createNextEnrolment` can never
 * find the completed final review it requires. One row per review point:
 * a mid-review (skipped for a single-lesson curriculum, which has no
 * meaningful mid-point) and always exactly one final review.
 */
function scaffoldReviewsForEnrolment(enrolment: Enrolment, version: CurriculumVersion, timestamp: string): Review[] {
  const lastLessonNumber = version.lessonTemplateIds.length;
  const reviews: Review[] = [];
  if (lastLessonNumber > 1) {
    reviews.push({
      id: nextId("REV"),
      enrolmentId: enrolment.id,
      studentId: enrolment.studentId,
      curriculumVersionId: version.id,
      reviewerId: enrolment.teacherId,
      kind: "mid_review",
      status: "due",
      sessionId: null,
      dueAfterLessonOrder: Math.max(1, Math.min(version.midReviewLessonNumber, lastLessonNumber - 1)),
      observations: "",
      outcome: null,
      recommendation: null,
      reportVersionId: null,
      revision: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
      completedAt: null,
    });
  }
  reviews.push({
    id: nextId("REV"),
    enrolmentId: enrolment.id,
    studentId: enrolment.studentId,
    curriculumVersionId: version.id,
    reviewerId: enrolment.teacherId,
    kind: "final_review",
    status: "due",
    sessionId: null,
    dueAfterLessonOrder: Math.max(1, lastLessonNumber),
    observations: "",
    outcome: null,
    recommendation: null,
    reportVersionId: null,
    revision: 1,
    createdAt: timestamp,
    updatedAt: timestamp,
    completedAt: null,
  });
  return reviews;
}

function normalizeReview(review: Review, enrolment: Enrolment, timestamp: string): Review {
  return {
    ...review,
    curriculumVersionId: review.curriculumVersionId ?? enrolment.curriculumVersionId,
    reviewerId: review.reviewerId ?? enrolment.teacherId,
    observations: review.observations ?? "",
    outcome: review.outcome ?? null,
    recommendation: review.recommendation ?? null,
    reportVersionId: review.reportVersionId ?? null,
    revision: review.revision ?? 1,
    createdAt: review.createdAt ?? enrolment.createdAt ?? timestamp,
    updatedAt: review.updatedAt ?? enrolment.updatedAt ?? timestamp,
    completedAt: review.completedAt ?? null,
  };
}

function assertReviewOwnership(database: EduTrackDatabase, review: Review): Enrolment {
  const enrolment = database.enrolments.find((item) => item.id === review.enrolmentId);
  if (!enrolment || enrolment.studentId !== review.studentId) throw new DomainError("Review student enrolment ownership is inconsistent");
  if (review.curriculumVersionId !== undefined && review.curriculumVersionId !== enrolment.curriculumVersionId) {
    throw new DomainError("Review curriculum version does not match the enrolment");
  }
  if (!database.students.some((student) => student.id === review.studentId)) throw new DomainError("Review student is missing");
  if (!database.staffUsers.some((staff) => staff.id === (review.reviewerId ?? enrolment.teacherId))) throw new DomainError("Review reviewer is missing");
  return enrolment;
}

function reviewLessonCounts(database: EduTrackDatabase, enrolment: Enrolment): { completed: number; total: number } {
  const version = database.curriculumVersions.find((item) => item.id === enrolment.curriculumVersionId);
  const lessonSet = version ? exactLessonSetReadiness(database, enrolment, version) : null;
  return lessonSet ? deriveReviewLessonCounts(lessonSet) : { completed: 0, total: 0 };
}

function assertReviewEligibility(database: EduTrackDatabase, review: Review, enrolment: Enrolment): void {
  if (enrolment.status !== "in_progress") throw new DomainError("Review is not available for this enrolment");
  const counts = reviewLessonCounts(database, enrolment);
  if (!isReviewEligible(counts, review)) throw new DomainError("Enrolment is not ready for this review");
}

function reviewDraftScores(rawScores: readonly string[], maximum: number, criterionCount: number): Array<number | null> {
  if (rawScores.length !== criterionCount) throw new DomainError("Every review criterion must be included");
  return rawScores.map((rawScore) => {
    if (rawScore.trim() === "") return null;
    const parsed = parseScore(rawScore, maximum);
    if (parsed === null) throw new DomainError(`Review scores must be whole numbers between 0 and ${maximum}`);
    return parsed;
  });
}

function boundedReviewText(value: unknown, label: string, maximum: number): string {
  if (typeof value !== "string") throw new DomainError(`${label} must be a string`);
  const trimmed = value.trim();
  if (trimmed.length > maximum) throw new DomainError(`${label} must be ${maximum} characters or fewer`);
  return trimmed;
}

function boundedOptionalReviewText(value: unknown, label: string, maximum: number): string | null {
  if (value === null) return null;
  return boundedReviewText(value, label, maximum);
}

function matchingScreening(database: EduTrackDatabase, enrolment: Enrolment): AssessmentSession | null {
  return database.assessmentSessions.find((session) =>
    session.id === enrolment.sourceScreeningId
    && session.studentId === enrolment.studentId
    && session.enrolmentId === null
    && session.kind === "screening"
    && session.status === "completed"
    && session.recommendationCurriculumVersionId === enrolment.curriculumVersionId,
  ) ?? null;
}

function addWeeks(isoDate: string, weeks: number): string {
  const date = new Date(isoDate + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + weeks * 7);
  return date.toISOString().slice(0, 10);
}

function requiredText(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new DomainError(`${label} is required`);
  return trimmed;
}

function validDate(value: string, label: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new DomainError(`${label} must be a valid date`);
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new DomainError(`${label} must be a valid date`);
  }
  return value;
}

function nextTimestamp(previous: string): string {
  const current = Date.now();
  const previousTime = Date.parse(previous);
  const next = Number.isNaN(previousTime) ? current : Math.max(current, previousTime + 1);
  return new Date(next).toISOString();
}

function guardianValues(input: Pick<CreateGuardianInput, "name" | "relationship" | "email" | "phone">): Pick<Guardian, "name" | "relationship" | "email" | "phone"> {
  const name = requiredText(input.name, "Guardian name");
  const relationship = requiredText(input.relationship, "Relationship");
  const email = input.email.trim().toLowerCase();
  if (email && !/^\S+@\S+\.\S+$/.test(email)) throw new DomainError("Guardian email must be valid");
  return { name, relationship, email, phone: input.phone.trim() };
}

function linkGuardian(links: readonly StudentGuardian[], studentId: string, guardianId: string, isPrimary: boolean): StudentGuardian[] {
  const timestamp = nowIso();
  return links.some((link) => link.studentId === studentId && link.guardianId === guardianId)
    ? links.map((link) => link.studentId === studentId && link.guardianId === guardianId ? { ...link, isPrimary } : isPrimary && link.studentId === studentId ? { ...link, isPrimary: false } : link)
    : [...links.map((link) => isPrimary && link.studentId === studentId ? { ...link, isPrimary: false } : link), { studentId, guardianId, isPrimary, createdAt: timestamp }];
}

function promotePrimaryAfterUnlink(links: StudentGuardian[], studentId: string): StudentGuardian[] {
  if (links.some((link) => link.studentId === studentId && link.isPrimary)) return links;
  let promoted = false;
  return links.map((link) => {
    if (!promoted && link.studentId === studentId) {
      promoted = true;
      return { ...link, isPrimary: true };
    }
    return link;
  });
}

/** The `CurriculumVersion.lessonTemplateIds` mirror, recomputed after every draft edit. */
function orderedTemplateIds(templates: readonly LessonTemplate[], versionId: string): string[] {
  return templates
    .filter((template) => template.curriculumVersionId === versionId)
    .sort((left, right) => left.order - right.order)
    .map((template) => template.id);
}

/** Closes the gap left by a removed template so a draft's lesson order stays contiguous 1..N. */
function resequenceTemplates(templates: readonly LessonTemplate[], versionId: string): LessonTemplate[] {
  const inVersion = templates.filter((template) => template.curriculumVersionId === versionId).sort((left, right) => left.order - right.order);
  const renumbered = new Map(inVersion.map((template, index) => [template.id, index + 1]));
  return templates.map((template) => template.curriculumVersionId === versionId ? { ...template, order: renumbered.get(template.id) ?? template.order } : template);
}

function activity(type: ActivityRecord["type"], studentId: string | null, entityType: string, entityId: string, actorStaffId: string | null, summary: string, tone: ActivityRecord["tone"]): ActivityRecord {
  return { id: nextId("ACT"), type, studentId, entityType, entityId, actorStaffId, occurredAt: nowIso(), summary, tone };
}

function canTransition(from: EnrolmentStatus, to: EnrolmentStatus): boolean {
  if (from === "recommended") return ["parent_accepted", "cancelled"].includes(to);
  if (from === "parent_accepted") return ["enrolled", "in_progress", "cancelled"].includes(to);
  if (from === "enrolled") return ["in_progress", "cancelled"].includes(to);
  if (from === "in_progress") return ["completed", "cancelled"].includes(to);
  return false;
}

/**
 * E1 (next-version-local/provisional). Effective relationship type for an
 * enrolment, tolerant of rows/fixtures created before E1 explicitly tagged
 * this field. Not a new decision: this is the exact same deterministic
 * legacy-data rule from
 * docs/product/E1_FLEXIBLE_ENROLMENT_RELATIONSHIPS.md §10, applied at read
 * time instead of only once via migration backfill — a row that already
 * names a predecessor via the existing next-curriculum provenance column is
 * a progression successor; every other row is independent.
 */
export function deriveRelationshipType(enrolment: Enrolment): EnrolmentRelationshipType {
  return enrolment.relationshipType ?? (enrolment.previousEnrolmentId ? "progression" : "independent");
}

/** E1: the effective predecessor link, tolerant of untagged legacy rows (see `deriveRelationshipType`). */
export function deriveRelationshipView(enrolment: Enrolment): { relationshipType: EnrolmentRelationshipType; predecessorEnrolmentId: string | null } {
  const relationshipType = deriveRelationshipType(enrolment);
  const predecessorEnrolmentId = relationshipType === "progression"
    ? enrolment.predecessorEnrolmentId ?? enrolment.previousEnrolmentId ?? null
    : null;
  return { relationshipType, predecessorEnrolmentId };
}

/**
 * E1's authoritative derived start-eligibility guard
 * (docs/product/E1_FLEXIBLE_ENROLMENT_RELATIONSHIPS.md §7). No new persisted
 * field: for a progression enrolment, delivery is blocked until the
 * predecessor reaches `completed` — the only status `completeReview`'s
 * `final_review` branch can produce, so this is exactly equivalent to
 * checking the predecessor's final review completed, not an approximation.
 * Independent enrolments have no additional condition beyond the ordinary
 * preconditions `startEnrolment` already enforces.
 */
export function canStartDelivery(database: EduTrackDatabase, enrolment: Enrolment): boolean {
  const { relationshipType, predecessorEnrolmentId } = deriveRelationshipView(enrolment);
  if (relationshipType !== "progression") return true;
  const predecessor = database.enrolments.find((item) => item.id === predecessorEnrolmentId);
  return predecessor?.status === "completed";
}

function assertEnrolmentCanStartDelivery(database: EduTrackDatabase, enrolment: Enrolment): void {
  if (!canStartDelivery(database, enrolment)) {
    throw new DomainError("Progression successor cannot start delivery until its predecessor enrolment is completed");
  }
}

function assertOpenLessonContext(database: EduTrackDatabase, session: LessonSession): void {
  const enrolment = database.enrolments.find((item) => item.id === session.enrolmentId);
  const template = database.lessonTemplates.find((item) => item.id === session.lessonTemplateId);
  if (!enrolment || enrolment.studentId !== session.studentId) throw new DomainError("Lesson is not attached to this student enrolment");
  if (!template || template.curriculumVersionId !== enrolment.curriculumVersionId || template.order !== session.lessonOrder) {
    throw new DomainError("Lesson template does not belong to the enrolment curriculum version");
  }
  if (enrolment.status !== "in_progress") throw new DomainError("Lesson delivery is not open for this enrolment");
  if (session.status !== "current") throw new DomainError("Only the current lesson can be edited or completed");
}
