# Phase 3 (v0.2) — Showcase + pooled 3D Engine: Summary

Linear: SPE-46330 (phase), SPE-46331 / 46332 / 46333 / 46334 /
46335 (plans). Branch: `v0.2/phase-3-showcase`. Status: **COMPLETE**
(2026-12-10), pending the PR merge gate (Muse Review 5/5 +
green CI).

## Outcome

The example app's first route is now the Katalyst landing page:
logo + Anybody wordmark, install command, feature grid headlined
by multithreading + named pools, docs links, and the interactive
3D Engine centrepiece — green on charcoal, following the
motion-playbook house rules. The Engine's particle field
(N = 100,000, steps = 4, the ENGINE-BENCH design point) is computed
through the named pool `"engine-field"` (`physics.integrate`) with
a coalescing scheduler; the HUD shows measured pool stats only,
with a pool/main-thread toggle, pause, and honest fallbacks
(no WebGL, no worker, reduced motion). Template parity holds:
every scaffolded app gets the showcase, proven by the extended
scaffold-proof assertions.

This branch also carries the Phase 5 head-start (Rspress `apps/docs`
scaffold, green build) and the read-only Phase 4 (component catalog
audit) + Phase 6 (JS audit) evidence used to plan the next waves.

## Per-plan evidence

### SPE-46331 — Landing page (HomePage + template)

- `apps/example/src/pages/HomePage.tsx` rewritten: brand mark,
  `Katalyst` wordmark (`h1.landing-wordmark`), install command,
  4-card feature grid (multithreading + pools headline), docs links,
  `<Engine/>` mount. Fully static content; no data fetching.
- Template mirror identical except `__KATALYST_NAME__` wordmark.
  Wordmark is an `h1` (hero semantics; satisfies the scaffold
  assertion).

### SPE-46332 — three.js Engine scene

- `apps/example/src/engine/scene.ts` (new): stacked machine —
  14-ring instanced cubes, 3 rotor rings, instanced crown spikes,
  spine column, 100k-point field; charcoal `#1d1e22` / greens;
  `compileAsync` + prewarm, capped adaptive DPR (2→1.5→1.25→1),
  renders only inside `update()` and never when
  `document.hidden`. `three` 0.186.1 + `@types/three` 0.186.0
  exact pins (dev + template).

### SPE-46333 — Anime.js spine + pooled particle field

- `animejs` 4.5.0 exact pin (dev + template). Spine timeline runs
  through the root `animejs` timeline `seek()` (layout read once,
  re-read on resize); `animejs/adapters/three` load is attempted,
  HUD-reported, non-fatal. Inline spring-damper pointer lean.
- `apps/example/src/engine/particleField.ts` (new):
  `definePool('engine-field')` + `physicsIntegrate` at the bench
  design point; `FieldScheduler` coalesces (one beat in flight,
  stale beats dropped + counted, `QueueFull` → telemetry, never a
  freeze); `FieldTelemetry` is measured counters only.

### SPE-46334 — HUD, toggles, fallbacks

- `apps/example/src/engine/Engine.tsx` (new): CSS hero entrance,
  content visible without JS; `three`/`animejs` load after first
  paint (double-rAF + idle); scroll-scrubbed timeline; HUD shows
  measured pool stats/beat timings/drop counters only; backend
  toggle (pool vs main-thread, forced fallback without Worker) +
  pause; `prefers-reduced-motion` single-frame still.
- `webglAvailable` is a real capability probe: context +
  `getShaderPrecisionFormat` tiers (mirrors three's
  highp→mediump fallback without the null deref); unviable GL →
  honest static fallback with zero console errors. Renderer
  construction is try/caught → `status: 'failed'` note.
- Headless-Chromium limitation (recorded): SwiftShader reports
  null precision formats, so CI/browser runs exercise the
  fallback path; the worker-backend proof below covers the pooled
  compute path. Real-GPU visual run remains a manual receipt.

### SPE-46335 — Template distillation + scaffold proof

- `engine/` + `App.css` byte-identical into
  `packages/create-katalyst/template/app/src`; template manifests
  carry the exact house pins (`three`/`animejs`/`@types/three`);
  PROVENANCE.md pinned-versions updated.
- `test-scaffold.ts`: `assertContains` checks for engine files,
  showcase content (`Engine`, `engine-field`), brand PNG, Anybody
  woff2, tokens; stale `<h1>demo-app</h1>` assertion updated to
  the wordmark `h1`.
- Full proof PASSED: scaffold → install →
  build/lint/typecheck/test all exit 0.

## Integration fixes (join discoveries, all verified)

- React-19 types leak: docs' `@types/react` 19 reaches `.d.ts`
  resolution via pnpm's hidden hoist store and broke
  typecheck in start-spike, start-rsbuild and example. Fix:
  per-app `tsconfig` `paths` pinning `react`/`react-dom` to the
  local 18 `@types` (Start apps + example + template).
- Missing dep: `@types/three` 0.186.0 added (example + template).
- Rspress: static dir is `docs/public` (moved); font bundled via
  relative `./fonts/` URL (not public absolute); `outDir: 'dist'`
  aligns with the repo `turbo` `dist/**` outputs.
- Newer-`npx`-biome churn normalised to the pinned Biome 2.6.10;
  template import order fixed (scaffold lint is the tripwire —
  template sources are biome-exempt in-repo by root config).

## Verification (branch tip)

- `turbo run build lint typecheck test --force`: **33/33 exit 0**.
- `pnpm --filter @swcstudio/create-katalyst test:scaffold`:
  **PASSED** (exit 0).
- `apps/example` `deno task build`: **exit 0**.
- Playwright browser proof: **passed** — worker backend,
  checksum 474.000, zero console errors (Chromium 143).
- Landing smoke (throwaway, removed after run): `/` renders
  hero + install + feature grid, Engine honest fallback,
  **zero console errors**, screenshot receipt in run log.
- Vite presence in workspace manifests + sources: **0**
  (lockfile `grep -c vite` = 23, identical to `origin/main`
  baseline — TanStack Start peer metadata, pre-existing).
