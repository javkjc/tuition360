import { stat } from "node:fs/promises";

export async function resolve(specifier, context, defaultResolve) {
  const extensionless = !/\.[a-z0-9]+$/i.test(specifier);
  if (specifier.startsWith(".") && context.parentURL && (specifier.endsWith(".js") || extensionless)) {
    const candidate = new URL(
      specifier.endsWith(".js") ? specifier.slice(0, -3) + ".ts" : specifier + ".ts",
      context.parentURL,
    );
    try {
      await stat(candidate);
      return defaultResolve(candidate.href, context, defaultResolve);
    } catch (error) {
      if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") throw error;
    }
  }
  return defaultResolve(specifier, context, defaultResolve);
}
