import type { CurriculumVersion, Enrolment, LessonSession } from "./types";
import type { EduTrackDatabase } from "../../data/storage";

export type LessonSetReadiness = {
  readonly valid: boolean;
  readonly structurallyValid: boolean;
  readonly lessons: readonly LessonSession[];
  readonly expectedTotal: number;
  readonly completed: number;
};

export function exactLessonSetReadiness(
  database: EduTrackDatabase,
  enrolment: Enrolment,
  curriculumVersion: CurriculumVersion,
): LessonSetReadiness {
  const expectedTemplateIds = curriculumVersion.lessonTemplateIds;
  const expectedIds = new Set(expectedTemplateIds);
  const templates = new Map(database.lessonTemplates
    .filter((template) => template.curriculumVersionId === curriculumVersion.id)
    .map((template) => [template.id, template] as const));
  const lessons = database.lessonSessions
    .filter((lesson) => lesson.enrolmentId === enrolment.id && lesson.studentId === enrolment.studentId)
    .sort((left, right) => left.lessonOrder - right.lessonOrder);
  const lessonTemplateIds = new Set(lessons.map((lesson) => lesson.lessonTemplateId));
  const structurallyValid = expectedIds.size === expectedTemplateIds.length
    && lessons.length <= expectedTemplateIds.length
    && lessonTemplateIds.size === lessons.length
    && lessons.every((lesson) => {
      const template = templates.get(lesson.lessonTemplateId);
      return template !== undefined
        && expectedIds.has(lesson.lessonTemplateId)
        && template.curriculumVersionId === enrolment.curriculumVersionId
        && template.order === lesson.lessonOrder;
    });
  const valid = structurallyValid
    && expectedTemplateIds.length > 0
    && lessons.length === expectedTemplateIds.length
    && expectedTemplateIds.every((templateId) => {
      const template = templates.get(templateId);
      const lesson = lessons.find((candidate) => candidate.lessonTemplateId === templateId);
      return template !== undefined
        && lesson !== undefined
        && expectedIds.has(lesson.lessonTemplateId)
        && template.curriculumVersionId === enrolment.curriculumVersionId
        && template.order === lesson.lessonOrder;
    });
  return {
    valid,
    structurallyValid,
    lessons,
    expectedTotal: expectedTemplateIds.length,
    completed: lessons.filter((lesson) => lesson.status === "completed").length,
  };
}
