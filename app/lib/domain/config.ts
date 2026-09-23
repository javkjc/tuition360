import type { CurriculumDefinition, PlacementTier } from "./types";
import type { EduTrackDatabase } from "../../data/storage";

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

/**
 * Resolves the curriculum definition a screening tier should recommend,
 * from whatever curricula a centre has actually created and published for
 * that tier — not a fixed set of ids. `TIER_CURRICULUM_RECOMMENDATION`
 * is used only as a tie-break preference among equally-eligible
 * candidates (so seeded/demo data keeps its historical recommendation),
 * never as the sole source of truth. Returns null if the centre has no
 * published curriculum version targeting this tier yet.
 */
export function resolveTierCurriculumDefinition(
  database: Pick<EduTrackDatabase, "curriculumDefinitions" | "curriculumVersions">,
  tier: PlacementTier,
): CurriculumDefinition | null {
  const eligible = database.curriculumDefinitions
    .filter((definition) => definition.targetTier === tier)
    .filter((definition) =>
      database.curriculumVersions.some(
        (version) =>
          version.id === definition.currentVersionId &&
          version.definitionId === definition.id &&
          version.status === "published",
      ),
    );
  if (eligible.length === 0) return null;
  const preferredId = TIER_CURRICULUM_RECOMMENDATION[tier];
  const preferred = eligible.find((definition) => definition.id === preferredId);
  if (preferred) return preferred;
  return [...eligible].sort((a, b) => a.code.localeCompare(b.code))[0];
}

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
