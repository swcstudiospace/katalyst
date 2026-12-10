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

## Milestone v0.3.0 — React 19, Publish & Proof

Planned by gsd-poteto (HITL-locked 2026-12-10, Ove). Full plan:
`.planning/milestones/v0.3-PLAN.md`. Ship rule for this milestone:
PRs merge on **all-green CI only — review skipped** (Greptile and
Muse review both skipped, owner's call, superseding the v0.2
5/5 rule).

### Phase 1: React 19 upgrade

Migrate apps/example, apps/start-rsbuild, packages/react,
packages/ui and the create-katalyst template from React 18.2.0 to
the React 19.3.1 line (types ^19.3.3 / ^19.3.0), matching
apps/docs. Delete the docs React-isolation workaround. EMP
adapter resolved 2026-12-10 (Ove HITL: bundle React): the
`@empjs/libs-18` frameworkLib external is removed from
`apps/example/emp-config.ts` and the template copy — React 19 is
bundled per-entry, so there is no second React (null-dispatcher
failure mode, v0.1 Phase 5). Lockfile regen via `pnpm install`
required (host-side gate).

### Pre-phase: Showcase 3D redesign (after Phase 1 gate)

Remodel the default-page 3D object after the one in
spectrumwebco-marketing, per motion-playbook house rules, still
driven by Anime.js on the multithreading pool (`engine-field`,
100,000 × 4). Added 2026-12-10 (Ove HITL: rescope_3d); executes
after the Phase 1 gate so it verifies against a working React 19
bundled build. Spectrum extraction is host-side. Detail:
`.planning/phases/v0.3-PHASE-PLANS.md`.

### Phase 2: Publish readiness

The six library packages lose `private: true`, gain
`publishConfig.access: public`, and keep their `files` whitelists.
Apps and the scaffold template stay private. No npm publish in
this phase — publishing is an external action and waits for an
explicit go (prep-only HITL, 2026-12-10).

### Phase 3: TanStack DB + Pacer evaluation

Re-evaluate the v0.1 deferrals (`.planning/DECISIONS.md` entries:
DB beta/overlaps Query; Pacer beta utilities). Integrate only if
stable and non-overlapping; otherwise record a renewed deferral
with dated evidence.

### Phase 4: TanStack Start hardening

EMP integration verdict stands unless EMP/Start versions moved
(`.planning/research/START-SPIKE.md`). Harden the standalone
Rsbuild app at `apps/start-rsbuild` as the supported Start path.

### Phase 5: Engine v2 + SharedArrayBuffer production path

SAB plumbing already exists (transferable protocol `sab` kind;
`worker-pool.ts` honours `sharedArrayBuffer` only behind
`crossOriginIsolated`). This phase adds COOP/COEP hosting headers
and a real-browser SAB proof; particle field stays at the
ENGINE-BENCH design point (100,000 × 4) on pool `engine-field`.

### Phase 6: Docs expansion + live hosting proof

React-19 migration guide and React-docs-parity API expansion in
`apps/docs`; live Vercel deploy proof superseding the v0.2
build-output-only depth. The deploy itself is an owner action —
config and recipe land in-repo first (prep-only HITL, 2026-12-10:
no live deploy or npm publish this run).

### v0.3 progress (2026-12-10, gsd-poteto continuation)

- Pre-phase (Showcase 3D redesign): **code COMPLETE** — spectrum
  engine rig ported to `apps/example/src/engine/scene.ts` +
  byte-identical template copy (Katalyst green ink, owner HITL
  palette=katalyst_green). EngineScene contract, Anime.js spine,
  `engine-field` pool (100k × 4), HUD and fallbacks unchanged.
  Graph-proven against real three 0.186.1 (27 swarm / 3 rotors /
  19 crown, 8 instanced systems, one Points call, fixed DPR,
  dispose). Browser receipt: host-side (`tools/browser-proof`
  `pnpm proof:v03`).
- Phase 1 (React 19): edits landed; host gate pending — lockfile
  regen (`pnpm install`), full gates, single-React browser proof,
  jsx-runtime shim deletion after proof.
- Phase 2 (publish readiness): edits landed; host
  `npm publish --dry-run` pending. No publish (prep-only HITL).
- Phase 3 (DB + Pacer): **COMPLETE** — renewed dated deferral
  (owner HITL db_pacer=defer); `docs/DECISIONS.md` rows updated.
- Phase 4 (Start hardening): EMP verdict stands (pins unmoved);
  `apps/start-rsbuild` React-19 build/test is a host gate.
- Phase 5 (SAB): `/sab-probe` page + route (example + template),
  COOP=1 proof-server mode, `v03.spec.ts`, jsdom component test
  landed. Protocol-depth proof passed in-realm (WorkerPoolCore
  useSab=true over real WASM kernels, 100k × 4, 600k-element
  result). Real-browser COOP/COEP receipt: host-side
  (`pnpm proof:v03:sab`).
- Phase 6 (docs): Showcase Engine guide landed
  (`apps/docs/docs/showcase.md`, nav/sidebar/index wired);
  parity expansion continues; live deploy owner-gated.
- Cross-backend parity re-proven at the design point: bitwise
  EQUAL wasm vs fallback (N = 0/1/8192/100000); WASM 17.4 ms vs
  fallback 51.8 ms at 100k × 4.
- Ship rule unchanged: PR to `main` on all-green CI, review
  skipped; `muse-review.yml` removal is part of the v0.3 PR
  (host runbook: `.planning/phases/v0.3-HOST-RUN.md`).
