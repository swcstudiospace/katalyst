# Phase 2 — Ecosystem Integration: Summary

Linear: SPE-46098 (phase), SPE-46099…SPE-46103 (plans).
Branch: `phase-2-ecosystem` (from `phase-1-foundation` tip `773c620`).
Status: **COMPLETE** (2026-12-08).

## Outcome

The three ecosystems are integrated and exercised, not just installed:
TanStack Query/Router/Table/Form/Virtual run in the example app behind
real routes and tests; the Rstack seam is live (EMP for apps, Rslib for
libraries, Rstest as the only test runner, Rsdoctor dev-only); the
Vercel layer exists as an optional `@swcstudio/ai` package plus Geist
fonts. Every verdict is recorded with sources in `docs/DECISIONS.md`.
No package failed to integrate — nothing had to be force-fit or
deferred mid-phase.

## Per-plan evidence

### SPE-46101 — Rstack seam (commit `cb46305`)

- `packages/core` (`@swcstudio/core`) created: framework data layer
  (`fetchProjects` local async source, deterministic `generateRows`)
  consumed by the later plans.
- Rslib 1.1.1 builds `packages/*` (ESM + dts, deps externalised);
  `packages/core` build exit 0. Rstest 0.12.6 runs the core suite
  (3 tests, exit 0) through the turbo `test` pipeline.
- Rsdoctor: EMP 4.0.1 bundles `@rsdoctor/rspack-plugin` 1.6.3 and
  exposes `debug.rsdoctor` — the example's `analyze` script
  (`RSDOCTOR=true emp build`) enables it with no extra dependency.
  Verified: build completed, `dist/.rsdoctor` report data written,
  analyzer served on a local port and was stopped afterwards
  (on-demand tool; never in CI).
- Seam recorded in `.planning/research/RSTACK-SEAM.md`, including the
  reserved Rsbuild role (standalone apps; Phase 3 fallback).

### SPE-46099 — TanStack Query + Router (commit `9ea97ee`)

- Pins: `@tanstack/react-query` 5.108.6, `@tanstack/react-router`
  1.171.0, devtools 5.108.6 / 1.167.5.
- `packages/react` (`@swcstudio/react`): `createKatalystQueryClient`
  (30s staleTime, one retry) + `KatalystProvider` with dev-only Query
  devtools; built by Rslib, react/TanStack externalised in dist.
- Example rewired to **code-based** routes (choice recorded in the
  decision log): `/` renders a Query-backed project list (local async
  source from `@swcstudio/core` — no network dependency), `/about`,
  nav with active states, Router devtools in development only.
- Verified: turbo build/typecheck exit 0; example `deno task build`
  exit 0.

### SPE-46100 — Table/Form/Virtual exercised (commit `1abb20f`)

- Pins: `@tanstack/react-table` 9.3.1 + `@tanstack/table-core` 9.3.1,
  `@tanstack/react-form` 1.33.6, `@tanstack/react-virtual` 3.14.32.
- Table v9 is a new API (`useTable`, `tableFeatures`, feature slots);
  the showcase table sorts via `rowSortingFeature` +
  `createSortedRowModel`. The v8 shape exists only in the package's
  `./legacy` entry and was deliberately not used.
- `/showcase` route: sortable people table (12 rows), validated
  person form (name/email/age validators), virtualised list
  (500 rows, windowed rendering).
- Rstest + jsdom component tests in `apps/example/tests` (5 tests,
  exit 0): table renders rows and sorts on header click; form blocks
  an invalid submit and shows the error, and submits valid values;
  virtual list renders a window subset (< 100 of 500 rows). Two
  jsdom facts worth keeping: Rstest needs `@rsbuild/plugin-react`
  for JSX, and virtual-core measures the scroll element via
  `clientWidth`/`clientHeight` (the test defines them; a
  ResizeObserver mock lives in `tests/setup.ts`).

### SPE-46102 — Vercel layer (commit `99d3da6`)

- `packages/ai` (`@swcstudio/ai`): provider-agnostic `generate` /
  `stream` facade over the Vercel AI SDK. Pinned `ai` 7.1.1 — the
  current maintained major (v5/v6 survive on dist-tags); the facade
  isolates future major bumps to this package.
- Tests (2, exit 0) run entirely on `MockLanguageModelV3` from
  `ai/test`: generate returns the mock text, stream concatenates the
  mock deltas. No API keys, no network.
- Geist: Sans (400/500/600/700) and Mono (400/500) woff2 copied from
  `geist` 1.9.2 into `apps/example/src/assets/fonts`, loaded via
  `@font-face` in `src/fonts.css`; the EMP build emits them into
  `dist/assets`. `next/font` is not used (Next-only).

### SPE-46103 — Decision log (commit `3fd34de`)

- `docs/DECISIONS.md`: Include (EMP, Rspack, Rslib seam, Rstest,
  Rsdoctor, Turborepo, Query/Router/Table/Form/Virtual/Devtools, AI
  SDK, Geist, Biome, Deno), Exclude (Vite, Next.js, standalone
  Turbopack, SWR, TanStack AI, Rslint, Vercel platform services,
  @vercel/analytics for now), Defer (TanStack Start → Phase 3 spike,
  TanStack DB/Pacer/Store-as-public-API, Rspress — with the
  `@rspress/core` naming trap recorded). Each entry carries a
  one-line reason and a source. Linked from the README.

## Final verification (branch tip)

| Check                             | Result                                           |
| --------------------------------- | ------------------------------------------------ |
| `pnpm install`                    | exit 0                                           |
| `turbo build`                     | exit 0                                           |
| `turbo lint`                      | exit 0                                           |
| `turbo typecheck`                 | exit 0                                           |
| `turbo test`                      | exit 0 — 10 tests: core 3, example 5, ai 2       |
| `biome check .`                   | exit 0 (2 warnings / 1 info — standing baseline) |
| `grep -c vite pnpm-lock.yaml`     | 0                                                |
| `apps/example`: `deno task build` | exit 0                                           |

The branch is not merged to main and has no remote — the PR route
still waits on Ove's GitHub-home decision. Next: Phase 3, the
TanStack Start EMP integration spike (SPE-46104).
