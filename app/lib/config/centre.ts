/**
 * Centre configuration — the single source of truth for centre-identity
 * display strings (product branding shown in the UI, e.g. workspace chrome,
 * page titles, parent-facing report headers).
 *
 * These values are read from `APPLICATION_DISPLAY_NAME` / `APPLICATION_SHORT_NAME`
 * (declared in `wrangler.jsonc` `vars`, already deployment configuration —
 * not touched by this module) using the same build-time `process.env`
 * pattern as `app/lib/runtime/mode.ts`. They are display-only: nothing in
 * `app/lib/domain` or `worker/` reads them, so they cannot affect product
 * invariants (validation, authorization, scoring, historical integrity).
 */

const DEFAULT_DISPLAY_NAME = "Tuition360";
const DEFAULT_SHORT_NAME = "Tuition";

function readConfiguredValue(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : fallback;
}

export function getCentreDisplayName(): string {
  const configuredValue = typeof process === "undefined" ? undefined : process.env.APPLICATION_DISPLAY_NAME;
  return readConfiguredValue(configuredValue, DEFAULT_DISPLAY_NAME);
}

export function getCentreShortName(): string {
  const configuredValue = typeof process === "undefined" ? undefined : process.env.APPLICATION_SHORT_NAME;
  return readConfiguredValue(configuredValue, DEFAULT_SHORT_NAME);
}
