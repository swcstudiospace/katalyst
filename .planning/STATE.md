# Katalyst — State

## Program

- Launched: 2026-12-08 (Ove, gsd-poteto).
- Planning: Ultrathink session `f9c59a11-f645-4f72-83b1-6002773b8081`,
  status planned.
- Tracking: goal `goal_f22cb26315c1` (Katalyst React Framework program).
  Linear project + phase issues and Notion mirrors: see TRACKING-MAP in
  the goal workspace.

## Locked HITL decisions (Ove, 2026-12-08)

1. **Repository:** standalone Katalyst repo (local only for now).
2. **TanStack Start:** attempt EMP integration (Phase 3 spike);
   Rsbuild-app route is the documented fallback.
3. **Deno:** runtime of record. Foundation phase owes the EMP-under-Deno
   compatibility spike; napi builds stay on Node tooling.
4. **Multithreading:** typed Rust kernels + typed-array ops, three
   backends (native / Web Worker+WASM / main-thread fallback).
5. **Package scope:** `@swcstudio/*`.

Standing rules inherited: no Vite; Turbo = Turborepo; Biome sole
lint/format; merges via PR with all CI green; Greptile review skipped.

## Current position

- Phase 1: not started. Repo initialised at program setup (initial commit
  contains `.planning/`, README, .gitignore only — no code yet).
- Phases 2-7: not started.

## Open items

- **GitHub repo name:** `swcstudiospace/katalyst` is taken by the old
  archived repo. The new repo is local-only until Ove decides the GitHub
  home (rename/archive-old vs new name vs org). Blocks: first push, PR
  flow and CI on GitHub — not local Phase 1 work.
