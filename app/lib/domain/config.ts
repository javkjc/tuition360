import type { PlacementTier } from "./types";

/** Canonical seed-time definition ids referenced by rules and seed alike. */
export const DEFINITION_IDS = {
  rubricPlacement: "RUB-placement",
  assessmentCommunication: "ASM-communication",
  curriculumFcpA: "CUR-fcp-a",
  curriculumFdpB: "CUR-fdp-b",
  curriculumAcpC: "CUR-acp-c",
} as const;

/**
 * Tier → recommended curriculum definition. Single source of truth;
 * services must not hardcode their own mappings.
 */
export const TIER_CURRICULUM_RECOMMENDATION: Record<PlacementTier, string> = {
  tier_a: DEFINITION_IDS.curriculumAcpC,
  tier_b: DEFINITION_IDS.curriculumFdpB,
  tier_c: DEFINITION_IDS.curriculumFcpA,
};

/** Default placement thresholds mirroring Rubric v1. */
export const DEFAULT_TIER_THRESHOLDS: Array<{ tier: PlacementTier; minOverallScore: number }> = [
  { tier: "tier_a", minOverallScore: 70 },
  { tier: "tier_b", minOverallScore: 40 },
  { tier: "tier_c", minOverallScore: 0 },
];

export const REPORT_TYPE_DISPLAY: Record<string, string> = {
  screening_evaluation: "Screening Evaluation",
  mid_curriculum_progress: "Mid-Curriculum Progress",
  curriculum_completion: "Curriculum Completion",
};
