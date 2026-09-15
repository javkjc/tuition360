import vinext from "vinext";
import { defineConfig } from "vite";

// macOS Seatbelt blocks FSEvents, so Codex previews need polling for HMR.
const isCodexSeatbeltSandbox = process.env.CODEX_SANDBOX === "seatbelt";

export default defineConfig(async () => {
  // Keep Wrangler and Miniflare state project-local. These are non-secret tool
  // settings; application environment belongs in ignored `.env*` files.
  process.env.WRANGLER_WRITE_LOGS ??= "false";
  process.env.WRANGLER_LOG_PATH ??= ".wrangler/logs";
  process.env.MINIFLARE_REGISTRY_PATH ??= ".wrangler/registry";

  const isDemoMode = String(process.env.TUITION360_MODE ?? "demo") === "demo";
  // Wrangler snapshots its log path while the Cloudflare plugin is imported.
  const { cloudflare } = await import("@cloudflare/vite-plugin");

  return {
    server: isCodexSeatbeltSandbox
      ? { watch: { useFsEvents: false, usePolling: true } }
      : undefined,
    plugins: [
      vinext(),
      cloudflare({
        configPath: isDemoMode ? "./wrangler.demo.jsonc" : undefined,
        viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] },
        inspectorPort: false,
        assetsOnly: isDemoMode,
      }),
    ],
    define: {
      "process.env.TUITION360_MODE": JSON.stringify(process.env.TUITION360_MODE ?? "demo"),
      "process.env.NEXT_PUBLIC_TUITION360_MODE": JSON.stringify(process.env.NEXT_PUBLIC_TUITION360_MODE ?? process.env.TUITION360_MODE ?? "demo"),
      "process.env.APPLICATION_DISPLAY_NAME": JSON.stringify(process.env.APPLICATION_DISPLAY_NAME ?? "Tuition360"),
      "process.env.APPLICATION_SHORT_NAME": JSON.stringify(process.env.APPLICATION_SHORT_NAME ?? "Tuition"),
    },
  };
});
