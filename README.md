# Katalyst

A high-performance, no-Vite React framework — an EMP (Rspack + Module
Federation 2) base with the TanStack, Vercel (Turborepo) and Rstack
ecosystems, Biome, Deno as the runtime of record, and a ground-up
napi-rs multithreading module with thread pools and the `useKatalyst`
hook. Katalyst is the base for a future Portfolio website, scaffolded by
Katalyst's own create command.

## Locked stack

EMP + Rspack/MF2 · TanStack Query/Router/Table/Form/Virtual (+ Start via
EMP integration spike) · Turborepo · Rsbuild/Rslib/Rstest/Rsdoctor ·
Biome (sole lint/format) · Deno (runtime of record) · napi-rs v3 +
rayon (multithreading) · packages under `@swcstudio/*` · **no Vite**.

Every ecosystem verdict — include, exclude, defer, each with its
source — is recorded in [docs/DECISIONS.md](docs/DECISIONS.md).

## Status

Program launched 2026-12-08 (gsd-poteto: GSD-Core phases, Linear issues
mirrored in Notion, PRs with all-green CI, Greptile skipped). Planning
lives in `.planning/` — start with `.planning/ROADMAP.md`. Phase 1
(Foundation) is complete: EMP base pinned (@empjs 4.0.1 / MF2), pnpm +
Turborepo + Biome green, and the example app builds and serves under
Deno, the runtime of record (spike verdict: works). Phase 2 (Ecosystem
integration) is complete on branch `phase-2-ecosystem`: TanStack
Query/Router/Table/Form/Virtual exercised in the example app, the
Rstack seam live (Rslib builds `packages/*`, Rstest is the test
runner, Rsdoctor dev-only), `@swcstudio/ai` over the Vercel AI SDK,
and Geist fonts via CSS. Phase 3 (TanStack Start EMP integration
spike) is next. The branches are not yet merged — the PR route waits
on the GitHub-home decision.
