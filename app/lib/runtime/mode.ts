export const TUITION360_MODES = ["production", "demo"] as const;
export type Tuition360Mode = (typeof TUITION360_MODES)[number];

export function parseTuition360Mode(value: string | undefined): Tuition360Mode {
  switch (value) {
    case "production":
      return "production";
    case "demo":
      return "demo";
    default:
      return "demo";
  }
}

export function getTuition360Mode(value?: string): Tuition360Mode {
  if (value !== undefined) return parseTuition360Mode(value);
  const configuredValue =
    typeof process === "undefined"
      ? undefined
      : process.env.TUITION360_MODE ?? process.env.NEXT_PUBLIC_TUITION360_MODE;
  return parseTuition360Mode(configuredValue);
}

export function isDemoMode(mode: Tuition360Mode): mode is "demo" {
  return mode === "demo";
}
