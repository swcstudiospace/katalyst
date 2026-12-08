# Katalyst — Roadmap

## Milestone v0.1.0 — Framework Foundation

### Phase 1: Foundation

Standalone repo (done at program setup: local `main`, no GitHub remote —
name taken by the old archived repo). Import the EMP base and pin the
`@empjs/share` v4 / Module Federation 2 line. Wire pnpm workspaces,
Turborepo pipelines (build/lint/typecheck/test) and a root Biome config.
**Deno runtime-of-record compatibility spike:** prove the EMP CLI and the
example app run under Deno's Node-compat layer; the napi build pipeline
stays on Node tooling. Any hard incompatibility returns to Ove as a HITL
blocker, never a silent workaround.

### Phase 2: Ecosystem integration

Integrate TanStack Query, Router, Table, Form, Virtual and Devtools, each
exercised by an example route or test. Define the Rstack seam: EMP drives
federated apps; Rsbuild/Rslib build libraries; Rstest is the test runner;
Rsdoctor is dev-only analysis. Add the Vercel AI SDK as an optional
package and Geist fonts via CSS. Maintain the decision log recording every
exclude/defer with its source-backed reason (Next.js, Turbopack, SWR,
TanStack AI, Rslint, Vercel platform services; defers: TanStack DB/Pacer,
Rspress docs, @vercel/analytics).

### Phase 3: TanStack Start EMP integration spike

Timeboxed attempt to adapt `@tanstack/react-start/plugin/rsbuild` to
EMP's own plugin chain (`emp.config.ts` / `rsConfig()`), targeting server
functions, streaming SSR and HMR inside an EMP app. **Fallback (already
decided):** if the spike fails, Start ships as a standalone Rsbuild app
inside the Turborepo, federated with the EMP apps, and the spike outcome
is documented in the decision log.

### Phase 4: Multithreading Rust core

Pure-Rust kernel crate (no napi types). Dedicated rayon thread pool with
a bounded crossbeam-channel job queue, napi-rs v3 bindings
(per-Env class handles, ThreadsafeFunction for progress/results,
catch_unwind at the pool boundary, env-cleanup hooks). Typed,
pre-registered kernels plus typed-array batch operations
(map/reduce/filter/sort). Criterion benchmarks for the pool and each
kernel, including the crossover size below which main-thread execution
wins.

### Phase 5: Multithreading TS surface + useKatalyst hooks

Isomorphic TypeScript interface with three capability-detected backends:
native (napi/rayon, server-only export condition), browser (Web Worker
pool, Comlink-style RPC, WASM kernels from the same Rust kernel crate;
transferables by default, SharedArrayBuffer only as an opt-in behind
cross-origin isolation), and a main-thread chunked fallback.
`useKatalyst` (imperative) and `useKatalystQuery` (Suspense, React 19
`use()` over a cached promise) with a discriminated status union and
per-hook cleanup over a refcounted, app-singleton pool. One contract test
suite runs against all three backends with identical results.

### Phase 6: create-katalyst CLI

A `create-katalyst` package whose bin scaffolds new Katalyst projects
from templates dogfooded from this repo, with pinned versions, inherited
Turbo/Biome/Rstack wiring, and a runnable useKatalyst example. Project
name and target path are validated (no traversal, no shell interpolation,
no overwrite of a non-empty directory). CI gains a
scaffold-a-throwaway-app job that runs the scaffold's full pipeline.

### Phase 7: Portfolio scaffold

Create the Portfolio project with the create command, then verify it
builds, lints, typechecks, tests and runs green from the scaffold output
alone. Record the command output and exit codes as the acceptance
receipt. Portfolio content/design is a later program, not this milestone.

## Milestone v0.2.0 — Showcase, Docs & Polish

Planned by Ultrathink session `5ab1443b-521b-4a25-a16f-c78864209baf`
(status: planned). Full plan: `.planning/milestones/v0.2-PLAN.md`.
Ship rule for this milestone: PR merges require **Muse Code Review
5/5 AND all-green CI**; Greptile stays skipped per standing policy.

### Phase 1: Spikes & foundations

De-risk everything downstream, in parallel: (a) EMP TS-config spike —
can EMP 4.0.1 load `emp-config.ts`? Binary outcome recorded in
`.planning/research/EMP-TS-CONFIG-SPIKE.md`; it gates the config
dispositions in Phase 6. (b) Real-browser WASM proof — a Playwright run
loads the Phase 5 multithreading demo in Chromium and asserts the
**worker** backend actually runs (v0.1 proved kernel+protocol depth in
Node only; a real browser has never run it). (c) Brand foundation —
logo produced from AI-generated artwork (Ove's HITL call) with derived
production assets (SVG/PNG lockups, favicon set) + the Anybody
@font-face layer replacing Geist as the default font (Anybody is the
verified "Greptile font" from spectrumwebco-marketing). (d) Tailwind
via PostCSS in apps/example with one shared @theme token layer
(green/charcoal palette, Anybody, motion-playbook duration scale) —
proven by a production build before any consumer inherits it.
(e) `test-scaffold.mjs` converted to TypeScript, run under Deno.

### Phase 2: Named Pools API + Engine kernels

Surface pools as a first-class concept over the shipped engine — no
new engine behaviour. A minimal named-pool registry in
`@swcstudio/multithreading` (`definePool` / `getPool` / `closePool`,
define-once semantics with typed errors, lazy instantiation, measured
stats only) plus `PoolsProvider` / `useNamedPool` in `@swcstudio/react`
on the existing refcounted-singleton pattern. New registered kernel
`physics.integrate` (Rust registry + TS mirror + cross-backend contract
tests) sized for the Engine's particle field. **Benchmark gate:** a
Criterion receipt (`.planning/research/ENGINE-BENCH.md`) must show the
pooled backend beating the main-thread fallback at the chosen particle
count (~500k start) before Phase 3 proceeds — if the pool loses, the
particle count changes, not the story.

### Phase 3: Showcase + pooled 3D Engine

apps/example's first route becomes the Katalyst landing page:
three.js (0.186.x) stacked Engine — rotors/crown/cubes, green on
charcoal — driven by Anime.js 4.x via `animejs/adapters/three` on a
scroll-scrubbed spine timeline, following the motion-playbook house
rules. The particle field is computed through the named pool
"engine-field" on the Web Worker + WASM backend; a telemetry HUD shows
measured pool stats only. Controls: backend toggle (pool vs
main-thread), pause; honest fallbacks for reduced motion, no WebGL and
no worker. Then distilled into the create-katalyst template with
extended scaffold-proof assertions, so every scaffolded app gets the
showcase.

### Phase 4: @swcstudio/ui component layer

Entry gate: Tailwind proven in the template (Phase 3). A curated
subset of MagicUI + Aceternity UI components vendored as copy-in
source and **ported from framer-motion to Anime.js** (Ove's HITL
call: single motion engine), each passing vendoring gates — no
framer-motion or `next/*` imports left, palette remapped via the
shared @theme tokens, provenance + exclusion ledger recorded per
component. A CI grep guard keeps framer-motion out of the tree.

### Phase 5: Rspress documentation site

**Rspress** (`@rspress/core` v2 line, Rstack-native — Ove's HITL call,
overriding the Docusaurus in the original brief) as `apps/docs`, with
an Anybody theme in green/charcoal. Content freezes after the Phase 2
API: getting started + install, `useKatalyst` / `useKatalystQuery`
guides, multithreading concepts, the Pools guide, ecosystem package
pages, and the hosting runs-where matrix. Broken-link checking wired
into CI from the start.

### Phase 6: TS-only, README & hosting proof

Remaining JS conversions: start-rsbuild server to TS under Deno, EMP
configs per the Phase 1 spike outcome, and a **maintained TypeScript
wrapper concealing the generated napi loader** (Ove's HITL call —
`packages/multithreading/index.cjs` becomes an internal build artifact
behind the wrapper). `apps/start-spike` deleted (its evidence already
stands in `.planning/research/START-SPIKE.md` + `docs/DECISIONS.md`).
A CI no-JS guard over `git ls-files` (with a negative test) enforces
no hand-written JS. README gains a banner (logo + "Katalyst" in
Anybody) and a substantial expansion: install command, quickstart,
features with multithreading + pools as headline, runs-where matrix,
docs links. Vercel hosting proof at the locked depth:
**build-output verification** (serve-and-curl receipts against the
production dists, incl. worker script + `.wasm` 200 /
`application/wasm`) plus a documented deploy recipe — no live deploy.
Milestone close-out in STATE.md.
