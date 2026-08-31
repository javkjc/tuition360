# Dependency vulnerability review

Reviewed with `npm audit` on 2026-08-31. The initial checkout reported 18
findings: 1 low, 4 moderate, and 13 high, with no critical findings. Safe
non-breaking build-tool updates were applied for the Cloudflare Vite plugin,
Vite, Wrangler, React, React DOM, and React Server DOM Webpack. The current
result is 8 findings: 1 low, 4 moderate, and 3 high.

All remaining findings are development or build tooling. No production
dependency (`@zeren/reusable-auth`, `drizzle-orm`, `jose`, `ky`, `react`, or
`react-dom`) is currently reported by the audit. `npm audit fix --force` was
not run.

| Package | Severity | Classification | Used by | Safe action/status |
| --- | --- | --- | --- | --- |
| `@babel/core` | low | transitive dev/build | build transform chain | Update through the parent toolchain when released; no production path. |
| `@esbuild-kit/core-utils` | moderate | transitive dev/build | `drizzle-kit` | Audit suggests a `drizzle-kit` 0.18.x change marked major; deferred because it is a downgrade/breaking toolchain change. |
| `@esbuild-kit/esm-loader` | moderate | transitive dev/build | `drizzle-kit` | Same deferred major/downgrade path; migration CLI only. |
| `brace-expansion` | high | transitive dev/build | lint/tooling dependency tree | Available transitive update; defer to a lockfile/toolchain refresh because no runtime path is affected. |
| `drizzle-kit` | moderate | direct dev/build | migration generation only | Current safe audit fix is not a compatible upgrade; retain and review before changing migration tooling. |
| `esbuild` | moderate | transitive dev/build | `drizzle-kit` and local dev/build | Findings affect development-server behavior; not bundled as application runtime code. |
| `fast-uri` | high | transitive dev/build | build/tooling dependency tree | Available transitive update; defer to coordinated parent refresh. |
| `js-yaml` | high | transitive dev/build | Wrangler/tooling dependency tree | Available transitive update; defer to coordinated parent refresh. |

The previously reported high findings in `@cloudflare/vite-plugin`, Wrangler,
Vite, React Server DOM Webpack, `miniflare`, `sharp`, `undici`, `ws`, `postcss`,
and `nanoid` were reduced by the compatible direct/toolchain updates. Re-run
`npm audit` in CI and before deployment; do not use a forced fix without
testing the Worker/Vinext and migration toolchains.
