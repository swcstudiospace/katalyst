# Katalyst — Requirements (v0.1.0)

## Foundation

- R1. Katalyst lives in its own standalone git repository; no files from
  the parent `repos` repository are part of it.
- R2. The EMP base is imported and pinned on the `@empjs/share` v4 /
  Module Federation 2 line; the EMP version split (docs 3.0, cli 3.12.3,
  share 4.0.1) is recorded, not mixed silently.
- R3. A fresh clone builds with Turborepo, lints and formats with Biome,
  and typechecks and tests green. There is no Vite anywhere in the
  dependency tree (`grep -ri vite` over manifests and lockfile is clean,
  except documented exclusions in the decision log).
- R4. Deno is the runtime of record: framework tooling and the example app
  run under Deno, with EMP-under-Deno compatibility proven by the Phase 1
  spike (EMP CLI under Deno's Node-compat layer). The napi build pipeline
  may use Node tooling at build time only.

## Ecosystem integration

- R5. Every TanStack, Vercel and Rstack package is either integrated and
  exercised by a test or example, or listed in the decision log as
  excluded/deferred with a source-backed reason. Known exclusions:
  Next.js, Turbopack, SWR, TanStack AI, Rslint, Vercel platform services.
- R6. TanStack Start is attempted inside EMP (Phase 3 spike, timeboxed).
  If the spike fails, Start ships as a standalone Rsbuild app in the
  Turborepo and the failure + fallback are documented in the decision log.

## Multithreading

- R7. `packages/multithreading` builds via napi-rs v3 on the VPS
  (`napi build` exit 0) and its Rust tests pass (`cargo test` exit 0).
- R8. The pool passes functional and stress tests: bounded queue with
  backpressure surfaced (never silent drops), cooperative cancellation,
  panic-in-kernel becomes a rejected Promise (process stays alive), and
  pool create/destroy cycles do not leak (RSS returns to baseline).
- R9. Kernels are typed and pre-registered; data-parallel ops run over
  typed arrays with one N-API crossing per batch. Benchmarks are real
  (Criterion on the Rust side) — no hardcoded or simulated metrics.
- R10. `useKatalyst` is demonstrated in an example app with pending,
  success and error states, and the same contract test suite passes
  identically against all three backends (native, worker, fallback).

## Create command and Portfolio

- R11. The create command validates project name and target path
  (no path traversal, no shell interpolation, no overwriting a non-empty
  directory) and scaffolds a project that builds, lints, typechecks and
  tests green from the scaffold output alone.
- R12. The Portfolio project is created with that command (not
  hand-assembled) and verified green the same way.

## Ship rules

- R13. Every phase exists as a Linear issue with sub-issues, mirrored by
  a Notion page, before execution starts.
- R14. Merges to `main` are via PRs only, with all CI green. Greptile
  review is skipped per standing policy; this never weakens the CI rule.
