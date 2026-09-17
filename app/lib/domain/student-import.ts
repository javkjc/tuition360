import { STUDENT_MUTATION_LIMITS, studentMutationValidationError } from "./student-validation";
import { GUARDIAN_MUTATION_LIMITS, guardianMutationValidationError } from "./guardian-validation";

/**
 * CSV import shape for students (+ optional primary guardian), using only
 * fields that already exist on the `Student`/`Guardian` domain types — no
 * invented columns. One row = one student and, optionally, one guardian to
 * link as primary. Mirrors the illustrative shape in
 * docs/implementation/ONBOARDING_PLAYBOOK.md.
 */
export const STUDENT_IMPORT_COLUMNS = [
  "student_name",
  "student_date_of_birth",
  "student_school_level",
  "assigned_teacher_id",
  "student_notes",
  "guardian_name",
  "guardian_relationship",
  "guardian_email",
  "guardian_phone",
] as const;

export const STUDENT_IMPORT_TEMPLATE_CSV =
  "student_name,student_date_of_birth,student_school_level,assigned_teacher_id,student_notes,guardian_name,guardian_relationship,guardian_email,guardian_phone\r\n"
  + "Example Student,2019-03-01,Primary 1,STF-001,,Example Guardian,Mother,guardian@example.invalid,+00 0000 0000\r\n";

export interface StudentImportRowInput {
  readonly student: {
    readonly name: string;
    readonly dateOfBirth: string;
    readonly schoolLevel: string;
    readonly assignedTeacherId: string;
    readonly notes: string;
  };
  readonly guardian: {
    readonly name: string;
    readonly relationship: string;
    readonly email: string;
    readonly phone: string;
    readonly isPrimary: true;
  } | null;
}

export type StudentImportRowResult =
  | { readonly ok: true; readonly rowNumber: number; readonly input: StudentImportRowInput }
  | { readonly ok: false; readonly rowNumber: number; readonly error: string };

const DATE_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

function isValidDate(value: string): boolean {
  if (!DATE_SHAPE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Parses and validates one CSV row against the exact same field-shape rules
 * as manual entry (`studentMutationValidationError`/`guardianMutationValidationError`)
 * — this is structural/shape validation only. It does not check for an
 * existing duplicate or a real teacher id; those require the live database
 * and are checked by the caller against the same paths manual creation uses.
 */
export function parseStudentImportRow(row: Readonly<Record<string, string>>, rowNumber: number): StudentImportRowResult {
  const name = (row.student_name ?? "").trim();
  const dateOfBirth = (row.student_date_of_birth ?? "").trim();
  const schoolLevel = (row.student_school_level ?? "").trim();
  const assignedTeacherId = (row.assigned_teacher_id ?? "").trim();
  const notes = (row.student_notes ?? "").trim();

  if (!name) return { ok: false, rowNumber, error: "student_name is required" };
  if (!dateOfBirth) return { ok: false, rowNumber, error: "student_date_of_birth is required" };
  if (!isValidDate(dateOfBirth)) return { ok: false, rowNumber, error: "student_date_of_birth must be a valid YYYY-MM-DD date" };
  if (!schoolLevel) return { ok: false, rowNumber, error: "student_school_level is required" };
  if (!assignedTeacherId) return { ok: false, rowNumber, error: "assigned_teacher_id is required" };
  const studentError = studentMutationValidationError({ name, schoolLevel, notes });
  if (studentError) return { ok: false, rowNumber, error: studentError };
  if (assignedTeacherId.length > 64) return { ok: false, rowNumber, error: "assigned_teacher_id is too long to be a real staff id" };

  const guardianName = (row.guardian_name ?? "").trim();
  const guardianRelationship = (row.guardian_relationship ?? "").trim();
  const guardianEmail = (row.guardian_email ?? "").trim().toLowerCase();
  const guardianPhone = (row.guardian_phone ?? "").trim();
  let guardian: StudentImportRowInput["guardian"] = null;
  if (guardianName || guardianRelationship || guardianEmail || guardianPhone) {
    if (!guardianName) return { ok: false, rowNumber, error: "guardian_name is required when any guardian column is filled in" };
    if (!guardianRelationship) return { ok: false, rowNumber, error: "guardian_relationship is required when any guardian column is filled in" };
    const guardianError = guardianMutationValidationError({ name: guardianName, relationship: guardianRelationship, email: guardianEmail, phone: guardianPhone });
    if (guardianError) return { ok: false, rowNumber, error: guardianError };
    guardian = { name: guardianName, relationship: guardianRelationship, email: guardianEmail, phone: guardianPhone, isPrimary: true };
  }

  return {
    ok: true,
    rowNumber,
    input: { student: { name, dateOfBirth, schoolLevel, assignedTeacherId, notes }, guardian },
  };
}

export const STUDENT_IMPORT_FIELD_LIMITS = { STUDENT_MUTATION_LIMITS, GUARDIAN_MUTATION_LIMITS } as const;
