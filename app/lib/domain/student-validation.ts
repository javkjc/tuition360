export const STUDENT_MUTATION_LIMITS = {
  maxNameLength: 160,
  maxSchoolLevelLength: 80,
  maxNotesLength: 4000,
} as const;

export type StudentMutationPayload = Readonly<{
  readonly name: string;
  readonly schoolLevel: string;
  readonly notes: string;
}>;

export function studentMutationValidationError(input: StudentMutationPayload): string | null {
  if (input.name.length > STUDENT_MUTATION_LIMITS.maxNameLength) {
    return `Student name must be ${STUDENT_MUTATION_LIMITS.maxNameLength} characters or fewer`;
  }
  if (input.schoolLevel.length > STUDENT_MUTATION_LIMITS.maxSchoolLevelLength) {
    return `School level must be ${STUDENT_MUTATION_LIMITS.maxSchoolLevelLength} characters or fewer`;
  }
  if (input.notes.length > STUDENT_MUTATION_LIMITS.maxNotesLength) {
    return `Student notes must be ${STUDENT_MUTATION_LIMITS.maxNotesLength} characters or fewer`;
  }
  return null;
}
