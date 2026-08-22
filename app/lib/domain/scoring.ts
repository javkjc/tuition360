import type {
  AssessmentVersion,
  CriterionResult,
  PlacementTier,
  RubricVersion,
  TierThreshold,
} from "./types";

/**
 * Shared scoring source of truth: weighting, tier resolution, input parsing.
 * UI and services must use these functions — no local re-implementations.
 */

/** Parses raw user input into a bounded score, or null when invalid.
 * Rejects NaN, negatives above range, empty input; rounds to nearest integer. */
export function parseScore(raw: string, max: number): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return null;
  const clamped = Math.min(max, Math.max(0, Math.round(parsed)));
  return clamped;
}

/** Computes the weighted overall score from criterion results.
 * Weights come from the assessment version criteria (fractions summing to 1). */
export function computeOverallScore(
  version: Pick<AssessmentVersion, "criteria">,
  results: Array<CriterionResult>,
): number {
  let total = 0;
  for (const criterion of version.criteria) {
    const result = results.find((item) => item.criterionId === criterion.id);
    if (result) total += result.score * criterion.weight;
  }
  return Math.round(total);
}

/** Resolves the placement tier from an overall score using a rubric version's
 * thresholds (descending minOverallScore). Returns null when nothing matches. */
export function resolveTier(
  overallScore: number,
  rubricVersion: Pick<RubricVersion, "thresholds">,
): PlacementTier | null {
  const thresholds: Array<TierThreshold> = [...rubricVersion.thresholds].sort(
    (a, b) => b.minOverallScore - a.minOverallScore,
  );
  for (const threshold of thresholds) {
    if (overallScore >= threshold.minOverallScore) return threshold.tier;
  }
  return null;
}

/** Builds frozen criterion results from raw per-criterion scores.
 * Invalid entries (null from parseScore) abort with a descriptive error so
 * NaN can never reach storage. */
export function buildCriterionResults(
  version: Pick<AssessmentVersion, "criteria" | "maxCriterionScore">,
  rawScores: Array<string>,
): Array<CriterionResult> {
  if (rawScores.length !== version.criteria.length) {
    throw new Error(`Expected ${version.criteria.length} scores, received ${rawScores.length}`);
  }
  return version.criteria.map((criterion, index) => {
    const score = parseScore(rawScores[index] ?? "", version.maxCriterionScore);
    if (score === null) {
      throw new Error(`Invalid score for criterion "${criterion.label}"`);
    }
    return { criterionId: criterion.id, label: criterion.label, weight: criterion.weight, score };
  });
}

export function formatDelta(value: number): string {
  return `${value > 0 ? "+" : ""}${value}`;
}
