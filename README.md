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

## Status

Program launched 2026-12-08 (gsd-poteto: GSD-Core phases, Linear issues
mirrored in Notion, PRs with all-green CI, Greptile skipped). Planning
lives in `.planning/` — start with `.planning/ROADMAP.md`. No framework
code yet; Phase 1 (Foundation) is next.
