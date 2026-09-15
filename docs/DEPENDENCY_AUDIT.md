# Dependency vulnerability review

## 2026-09-15 review

Full inventory, `npm audit` (all + `--omit=dev`), `npm outdated`, `npm ls`,
install-script surface, lockfile determinism, vendored-package integrity,
license inventory, and bundle-exposure review. No dependency or lockfile
changes were made in this pass — see "Deferred low-risk fix" below.

### Production attack surface

`npm audit --omit=dev` is **clean: 0 vulnerabilities** across all 8
resolved production nodes (`@zeren/reusable-auth`, `drizzle-orm`, `jose`,
`ky`, `react`, `react-dom`, plus `react`'s `scheduler` and dedup shadow of
`react-dom`). Direct production dependencies:

| Package | Purpose | Imported at | Notes |
| --- | --- | --- | --- |
| `@zeren/reusable-auth` | Auth/session/audit/access-control package (vendored tarball) | `worker/*` via `@zeren/reusable-auth/{auth,integration,logging,security/*}` | See "Vendored auth package" below — investigation only, not modified. |
| `drizzle-orm` | D1/SQLite ORM and schema | `db/index.ts`, `db/schema.ts`, repositories | Necessary; no simpler native alternative for typed D1 access. |
| `jose` | JWT/JOSE primitives | Not imported directly by Tuition360 app/worker code; consumed by `@zeren/reusable-auth` (its own `dependencies`) and by `scripts/perf/harness.mjs` (dev tooling) | Declared as a **devDependency** in `package.json` even though it is also required transitively by the auth package at runtime. This is harmless today (dedup resolves both to `6.2.10`, and `npm ci --omit=dev` still installs it because it's `@zeren/reusable-auth`'s own dependency), but the classification is imprecise. Reclassifying it touches a package that is also the vendored auth package's own dependency, so per the standing rule on that package it is reported here rather than changed. |
| `ky` | Fetch wrapper for client-side list/data requests | `app/data/{lessons-list,students-list,remote-storage,reports-list,reviews-list}.ts` | Used; a thin wrapper, but justified given retry/timeout ergonomics across 5 call sites. |
| `react`, `react-dom` | UI runtime | Throughout `app/` | Core framework dependency, required. |

### Audit findings (dev/build-tooling only)

`npm audit` (all deps) reports **15 findings: 1 low, 6 moderate, 8 high, 0
critical** — up from the 8 findings recorded in the prior 2026-08-31 pass
in this same file, because several previously-patched transitive packages
(`@cloudflare/vite-plugin`, `wrangler`, `miniflare`, `sharp`,
`browserslist`, `baseline-browser-mapping`, `fflate`) have new upstream
advisories since that review. **Every finding is transitive or direct
dev/build tooling; none are reachable from production code**, matching the
clean `--omit=dev` result above.

| Package | Severity | Direct/Transitive | Runtime/Dev | Reachable from prod? | Patched version | Breaking? |
| --- | --- | --- | --- | --- | --- | --- |
| `@babel/core` | low | transitive | dev (build transform chain) | No | Yes | No |
| `@cloudflare/vite-plugin` | high | **direct** (devDependency) | dev | No | Yes (patch, within `^1.54.2` range) | No |
| `@esbuild-kit/core-utils` / `@esbuild-kit/esm-loader` | moderate | transitive via `drizzle-kit` | dev (migration CLI only) | No | Only via `drizzle-kit@0.18.1` (major downgrade) | Yes — deferred |
| `baseline-browser-mapping` | moderate | transitive (Tailwind/browserslist chain) | dev | No | Yes | No |
| `brace-expansion` | high | transitive (lint/tooling chain) | dev | No | Yes | No |
| `browserslist` | high | transitive | dev | No | Yes | No |
| `drizzle-kit` | moderate | **direct** (devDependency) | dev (migration generation only) | No | No non-breaking fix available | Yes — deferred |
| `esbuild` | moderate | transitive via `drizzle-kit` | dev | No | Only via `drizzle-kit` major | Yes — deferred |
| `fast-uri` | high | transitive | dev | No | Yes | No |
| `fflate` | moderate | transitive (wrangler chain) | dev | No | Yes | No |
| `js-yaml` | high | transitive (wrangler chain) | dev | No | Yes | No |
| `miniflare` | high | transitive via `wrangler`/`@cloudflare/vite-plugin` | dev | No | Yes | No |
| `sharp` | high | transitive via `miniflare` (libheif advisories) | dev (Miniflare's local image-processing emulation only) | No | Yes | No |
| `wrangler` | high | **direct** (devDependency) | dev | No | Yes (patch, within `^4.127.1` range) | No |

**Deferred low-risk fix (not applied):** `npm audit fix` (non-`--force`)
reports it can resolve `brace-expansion`, `browserslist`,
`baseline-browser-mapping`, `fast-uri`, `fflate`, `js-yaml`, `sharp`,
`miniflare`, `wrangler`, and `@cloudflare/vite-plugin` entirely within
their already-declared semver ranges — i.e. it would only re-resolve
`package-lock.json`, with no `package.json` range changes and no touch to
any `wrangler.jsonc`/D1/Access configuration. This is exactly the kind of
change the fix policy allows (confirmed, non-breaking, no Cloudflare
config touched, provable via `npm ci`/build/tests). It was not applied in
this session because the sandbox's own auto-mode safeguard blocked the
lockfile-mutating command as a "modify shared resources" action requiring
explicit user approval. **Recommended follow-up:** run `npm audit fix`,
then `npm ci && npm test && npm run build && npm run build:demo && npx tsc
--noEmit && npm run lint && npm audit && npm audit --omit=dev` to confirm
before committing.

The remaining 3 findings (`@esbuild-kit/core-utils`, `@esbuild-kit/esm-loader`,
`esbuild` via `drizzle-kit`, and `drizzle-kit` itself) have no non-breaking
fix; the only path is a `drizzle-kit@0.18.1` downgrade, which is a major
version change to the migration-generation CLI and is explicitly out of
scope for this session (breaking upgrade). Documented as an intentionally
deferred upgrade.

### Package maintenance risk

No installed direct dependency is deprecated or abandoned. `npm ls`
reports three **extraneous** (present in `node_modules` but not required
by the resolved lockfile tree) packages: `@emnapi/runtime`,
`@img/sharp-wasm32`, `tslib` — remnants of `sharp`'s optional
platform-native install variants pulled in transitively by
`miniflare`/`wrangler`'s dev-only image-processing emulation. `npm ci`
from a clean state resolves without these three extras, confirming the
lockfile itself is correct — this is a `node_modules` hygiene artifact,
not a lockfile defect. Classification: **WATCH** (cosmetic; resolved by a
clean reinstall, no action needed now).

No direct or vendored dependency is duplicated at multiple incompatible
major versions.

### Install-script / supply-chain surface

Only two packages in the tree declare `postinstall` scripts:
`esbuild` (`node install.js`, fetches the correct platform-native esbuild
binary) and `workerd` (`node install.js`, fetches the Cloudflare Workers
runtime binary for `wrangler`/Miniflare). Both are well-known, expected
behaviors for these toolchains (native binary resolution, not arbitrary
code execution or unexpected network calls), and both are dev-only build
tooling — neither ships to the Worker or browser bundle. No other package
in the tree declares `preinstall`, `install`, or `prepare` scripts.

### Lockfile / version control

- `npm ci` (dry run) completes cleanly and deterministically from the
  committed `package-lock.json` — no drift between `package.json` and the
  lockfile.
- The only `file:` reference in the tree is the intentionally-vendored
  `@zeren/reusable-auth` tarball (`packages/zeren-reusable-auth.tgz`); no
  other local/`link:` references exist, and no developer-machine absolute
  paths appear in `package.json` or `package-lock.json`.
- Dependency ranges are conventional (caret ranges for tooling, exact pins
  for `drizzle-orm`, `react`, `react-dom`, `typescript`); no changes
  recommended purely for pinning aesthetics, per the task's own guidance.

### Vendored auth package (`@zeren/reusable-auth`) — investigation only, not modified

- **Exact artifact/version:** `@zeren/reusable-auth@0.1.0`, resolved from
  `file:packages/zeren-reusable-auth.tgz`.
- **Integrity/determinism:** `package-lock.json` pins a `sha512` integrity
  hash for the tarball
  (`sha512-AaRyMiOGlZO4pf0JixzXqTc1VKLmBoOtF3rFLZKK3iN8xWdT/+bt8RqeG8+Kqte1hOWQ0RJE2sx3Kqa2rZvpUw==`),
  so installation is deterministic and tamper-evident — `npm ci` will
  refuse to install a tarball whose contents don't match this hash.
- **Single copy:** `npm ls @zeren/reusable-auth` shows exactly one
  resolved copy; no version drift or duplicate installs.
- **Its own dependency tree:** `jose@^6.2.10`, `react@^19.2.8`,
  `react-dom@^19.2.8` — all three dedup to the exact same resolved
  versions already used by Tuition360 itself, so the auth package
  introduces **no additional transitive dependency tree** and **no
  additional advisories** beyond what's already audited above (all clean).

No modification was made to the package, its tarball, its lockfile entry,
or (per the note above) the `jose` classification it shares.

### License inventory

`npx license-checker --summary` over the full installed tree (649
packages): predominantly permissive (393 MIT, 29 Apache-2.0, 16 ISC, 11
BSD-2-Clause, 10 MPL-2.0, 5 BSD-3-Clause, smaller counts of CC0-1.0,
BlueOak-1.0.0, 0BSD, Python-2.0, CC-BY-4.0). Items requiring review:

- **`UNLICENSED`** (2): `tuition360` itself (expected — private project)
  and `@zeren/reusable-auth` (expected — private vendored package, not
  distributed). Not a distribution concern since neither is published.
- **`LGPL-3.0-or-later`** (2, plus 1 combined `Apache-2.0 AND
  LGPL-3.0-or-later AND MIT`): `@img/sharp-libvips-linux-x64`,
  `@img/sharp-libvips-linuxmusl-x64`, `@img/sharp-wasm32` — all
  dev-only, transitive via Miniflare's local dev-mode `sharp` dependency
  (see above; not shipped in the Worker or browser bundle). Flagged for
  review only if `sharp`/native libvips binaries were ever distributed
  as part of a shipped artifact, which they are not here.

No legal conclusion is offered; these are flagged for whoever owns
distribution/licensing policy to confirm.

### Bundle exposure

- `worker/` and `app/` are cleanly separated: no `'use client'` component
  imports `drizzle-orm` or `@zeren/reusable-auth`, so server-only/DB/auth
  code cannot leak into the browser bundle by direct import.
- `jose` is not imported by any client component; its only runtime
  consumer is the auth package's own Worker-side code.
- No devDependency (Tailwind, ESLint, Vite plugins, Wrangler, TypeScript)
  is imported from application source — they're build-time only.
- No duplicate copies of `react`/`react-dom` exist in the resolved tree.

### SBOM

`npm sbom` is supported by the installed npm (10.9.7) and can emit a
CycloneDX 1.5 SBOM directly: `npm sbom --sbom-format cyclonedx`. Not
committed to the repository in this pass (no existing SBOM convention in
the repo); regenerate on demand with the command above when a
point-in-time SBOM is needed for a release or audit.

### Unused dependencies

All direct dependencies and devDependencies were confirmed in use via
source grep and `npm explain` (build/lint/test scripts, or peer
requirements of `vinext`/`@vitejs/plugin-rsc`, e.g.
`react-server-dom-webpack`, which is not imported directly but is a
required peer of the RSC build pipeline). No unused direct dependency was
found.

### Outdated (informational — no upgrades performed)

`npm outdated` shows minor/patch-level updates available for most
devDependencies (e.g. `@cloudflare/vite-plugin` 1.54.2→1.54.9, `wrangler`
4.127.1→4.131.2, `vite` 8.2.2→8.3.0) and a handful of major-version bumps
available upstream that are **not** pursued here as out-of-scope broad
framework upgrades: `eslint` 9→10, `@eslint/js` 9→10, `typescript` 5.9→7.0,
`globals` 16→17, `ky` 1→2. None of these are required to resolve any
audit finding; documented for future consideration only.

## Final verdict

**DEPENDENCY HEALTH: ACCEPTABLE WITH DEBT.** Production surface is clean
(0 vulnerabilities, small and well-justified direct dependency set,
deterministic vendored-auth install). All open findings are dev/build
tooling, mostly fixable non-breakingly via a single `npm audit fix` that
this session identified but did not apply (blocked by sandbox policy —
needs a human `npm audit fix` + validation run). The remaining
`drizzle-kit`/`esbuild-kit`/`esbuild` moderate findings require an
intentionally-deferred breaking `drizzle-kit` downgrade and are correctly
left alone.

---

## 2026-08-31 review (prior)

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
