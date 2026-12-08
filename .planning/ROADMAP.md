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
