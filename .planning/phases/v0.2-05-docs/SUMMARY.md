# Phase 5 (v0.2) — Rspress documentation site: Summary

Linear: SPE-46342 (phase), SPE-46344 / 46345 / 46346 / 46347
(plans). Branch: scaffold landed on `v0.2/phase-3-showcase`
(PR #11), content expanded on `v0.2/phase-4-ui` (PR #12).
Status: **COMPLETE** (2026-12-10), merged via PRs #11 + #12
(genuine 5/5s, all-green CI).

## Outcome

`apps/docs` is an Rspress v2 site (`@rspress/core` 2.2.0,
Rstack-native — the locked HITL override of the Docusaurus
brief), React 19.3.1 isolated from the framework's 18.2.0 with
the isolation recorded in config, Anybody default font
(self-hosted `fonts/Anybody.ttf`, swap + system fallback),
green-on-charcoal theme, brand favicon. Seven guides cover
getting started, `useKatalyst` / `useKatalystQuery`, the three
multithreading backends + auto-routing, the Pools guide
(`definePool` / `getPool` / `closePool` / `namedPoolStats` +
`PoolsProvider` / `useNamedPool`), ecosystem packages, and the
hosting runs-where matrix. Rspress's dead-anchor check runs on
every build — the broken-link gate is the build itself.

## Per-plan evidence

### SPE-46344 — Getting started + hooks guides

- Install (workspace-private note), minimal runnable quickstart
  (`mapSquare`, `filterGt`, `reduceSum`, `physicsIntegrate`
  with the full 11-field record), typed errors, troubleshooting.
- `KatalystProvider` setup, `useKatalyst` status union +
  options, `useKatalystQuery` Suspense bridge + `payloadCacheKey`
  (import corrected to `@swcstudio/react/multithreading`).

### SPE-46345 — Multithreading concepts + Pools guide

- Export conditions, routing thresholds
  (`SORT/LIGHT/PHYSICS_POOL_MIN_ELEMENTS` = 1M/1M/60k, verified
  against `routing.ts`), ENGINE-BENCH design point (N = 100,000,
  steps = 4; 4.3× native / 2.7× WASM margins), `physicsIntegrate`
  example, backpressure (`queueCapacity` + `QueueFullError`
  shedding), cancellation/close semantics, refcount sharing.

### SPE-46346 — Ecosystem + runs-where matrix

- Per-package pages with exports verified from source
  (pool registry, hooks, core, ai). Hosting matrix: static docs
  output, browser WASM + Worker behind COOP/COEP, native
  backends Node + Deno only, Vercel static-output recipe.

### SPE-46347 — Docs build + broken-link check in CI

- `rspress build` green locally and in CI (`turbo build`
  includes `apps/docs`; `outDir: 'dist'` aligns with the root
  `dist/**` outputs). A dead anchor introduced during content
  expansion failed the build and was fixed — the gate proves
  itself. Font 404 (`docs/public` vs root `public`) and CSS
  `/fonts` resolution fixed the same way.

## Verification (on merged mains)

- `turbo run build` (incl. `apps/docs`): **exit 0**
  (33/33 and 34/34 gates on PRs #11/#12).
- Expanded content built green; every API name/option verified
  against `packages/multithreading/src/*` and
  `packages/react/src/multithreading.ts` at authoring time.
