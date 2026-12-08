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
lives in `.planning/` — start with `.planning/ROADMAP.md`. **Status: v0.1.0
Framework Foundation complete — Portfolio scaffolded.** All seven
phases are done (2026-12-08): the EMP base and ecosystem integrations
are green, the napi-rs multithreading module ships with three
backends and the `useKatalyst` hook, and `create-katalyst` scaffolds
working projects — proven by the Portfolio itself, created with the
CLI at `../Portfolio` and verified green from the scaffold output
alone (`.planning/phases/07-portfolio/ACCEPTANCE.md`). TanStack Start
does not integrate into EMP (Phase 3 spike verdict, root cause
recorded); the supported Start path is a standalone Rsbuild app. The
phase branches are not yet merged — the PR route waits on the
GitHub-home decision.
