export const GUARDIAN_MUTATION_LIMITS = {
  maxNameLength: 160,
  maxRelationshipLength: 120,
  maxEmailLength: 254,
  maxPhoneLength: 32,
} as const;

export type GuardianMutationPayload = Readonly<{
  readonly name: string;
  readonly relationship: string;
  readonly email: string;
  readonly phone: string;
}>;

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Note: deliberately a literal space (" "), not `\s` — `\s` also matches
// tabs, newlines and other unicode whitespace, which would let a phone
// number like "1\t2\n3(4)5-6\t7\n8 9" through as long as its digit count
// happened to land in range (found by M2 fuzz testing — see
// tests/m2-fuzz-validators.test.mjs).
const PHONE_ALLOWED_CHARACTERS = /^[+0-9() -]+$/;

/** Guardians may legitimately have no email on file (phone-only contact), so an
 * empty string is allowed; a non-empty value must at least look like an email. */
function isPlausibleEmail(value: string): boolean {
  return value.length === 0 || EMAIL_SHAPE.test(value);
}

/** Same reasoning as email: empty is allowed, but a non-empty value must be built
 * from phone-number characters and carry a plausible number of digits. */
function isPlausiblePhone(value: string): boolean {
  if (value.length === 0) return true;
  if (!PHONE_ALLOWED_CHARACTERS.test(value)) return false;
  const digitCount = value.replace(/\D/g, "").length;
  return digitCount >= 6 && digitCount <= 15;
}

export function guardianMutationValidationError(input: GuardianMutationPayload): string | null {
  if (input.name.length > GUARDIAN_MUTATION_LIMITS.maxNameLength) {
    return `Guardian name must be ${GUARDIAN_MUTATION_LIMITS.maxNameLength} characters or fewer`;
  }
  if (input.relationship.length > GUARDIAN_MUTATION_LIMITS.maxRelationshipLength) {
    return `Relationship must be ${GUARDIAN_MUTATION_LIMITS.maxRelationshipLength} characters or fewer`;
  }
  if (input.email.length > GUARDIAN_MUTATION_LIMITS.maxEmailLength) {
    return `Guardian email must be ${GUARDIAN_MUTATION_LIMITS.maxEmailLength} characters or fewer`;
  }
  if (!isPlausibleEmail(input.email)) {
    return "Guardian email must be a valid email address";
  }
  if (input.phone.length > GUARDIAN_MUTATION_LIMITS.maxPhoneLength) {
    return `Guardian phone must be ${GUARDIAN_MUTATION_LIMITS.maxPhoneLength} characters or fewer`;
  }
  if (!isPlausiblePhone(input.phone)) {
    return "Guardian phone must be a valid phone number";
  }
  return null;
}
