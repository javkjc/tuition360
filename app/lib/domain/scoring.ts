import type {
  AssessmentVersion,
  CriterionResult,
  PlacementTier,
  RubricVersion,
  TierThreshold,
} from "./types";
import { TIER_PROFILES } from "./types";

/**
 * Shared scoring source of truth: weighting, tier resolution, input parsing.
 * UI and services must use these functions — no local re-implementations.
 */

/** Parses raw user input into a bounded score, or null when invalid.
 * Rejects NaN, negatives above range, empty input; rounds to nearest integer. */
export function parseScore(raw: unknown, max: number): number | null {
  if (!Number.isFinite(max) || max <= 0) return null;
  if (typeof raw !== "string") return null;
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

export const OVERALL_SCORE_MAX = 100;

export function isValidRubricThresholds(thresholds: readonly TierThreshold[]): boolean {
  if (thresholds.length !== Object.keys(TIER_PROFILES).length || !thresholds.some((threshold) => threshold.minOverallScore === 0)) return false;
  const minimums = new Set<number>();
  const tiers = new Set<PlacementTier>();
  for (const threshold of thresholds) {
    if (!Number.isFinite(threshold.minOverallScore) || threshold.minOverallScore < 0 || threshold.minOverallScore > OVERALL_SCORE_MAX) return false;
    if (!(threshold.tier in TIER_PROFILES) || minimums.has(threshold.minOverallScore) || tiers.has(threshold.tier)) return false;
    minimums.add(threshold.minOverallScore);
    tiers.add(threshold.tier);
  }
  const ordered = [...thresholds].sort((left, right) => right.minOverallScore - left.minOverallScore);
  return tiers.size === Object.keys(TIER_PROFILES).length
    && ordered[0]?.tier === "tier_a"
    && ordered[1]?.tier === "tier_b"
    && ordered[2]?.tier === "tier_c"
    && ordered[0].minOverallScore > ordered[1].minOverallScore
    && ordered[1].minOverallScore > ordered[2].minOverallScore;
}

/** Resolves the placement tier from an overall score using a rubric version's
 * thresholds (descending minOverallScore). Returns null when nothing matches. */
export function resolveTier(
  overallScore: number,
  rubricVersion: Pick<RubricVersion, "thresholds">,
): PlacementTier | null {
  if (!Number.isFinite(overallScore) || overallScore < 0 || overallScore > OVERALL_SCORE_MAX || !isValidRubricThresholds(rubricVersion.thresholds)) return null;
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
  const weightTotal = version.criteria.reduce((total, criterion) => total + criterion.weight, 0);
  if (version.criteria.length === 0 || !Number.isFinite(version.maxCriterionScore) || version.maxCriterionScore <= 0 || new Set(version.criteria.map((criterion) => criterion.id)).size !== version.criteria.length || version.criteria.some((criterion) => !Number.isFinite(criterion.weight) || criterion.weight <= 0) || Math.abs(weightTotal - 1) > 0.000001) {
    throw new Error("Invalid assessment definition");
  }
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
