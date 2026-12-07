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

- Phase 1: **COMPLETE** on branch `phase-1-foundation` (Linear SPE-46092).
  Per-plan evidence: `.planning/phases/01-foundation/SUMMARY.md`.
  Final verification on the branch tip: `pnpm install`, `turbo build`,
  `turbo lint`, `turbo typecheck`, `turbo test`, `biome check` all
  exit 0; lockfile `grep -c vite` = 0. Not merged to main — the PR
  route waits on the GitHub-home decision (see Open items).
  - SPE-46093 (EMP base import): DONE. EMP React+TS template scaffolded via
    `npm create emp@latest` (create-emp 0.0.9, PTY run, Ove-approved) and
    imported as `apps/example` (`@swcstudio/example`). Template junk dropped
    (template README/.gitignore); template typo `boostrap.tsx` renamed to
    `bootstrap.tsx` (async MF bootstrap boundary kept).
  - SPE-46094 (pnpm workspaces + Turborepo): DONE. Root `package.json`
    (private, `packageManager: pnpm@11.8.0`), `pnpm-workspace.yaml`
    (apps/_, packages/_, pnpm-11 `allowBuilds`), `turbo.json`
    (build/lint/typecheck/test). Verified: root `pnpm install` exit 0,
    `turbo build` / `turbo lint` / `turbo typecheck` / `turbo test` all
    exit 0, root lockfile `grep -c vite` = 0. (No package has a test
    script yet — Rstest arrives in Phase 2; the test pipeline currently
    exercises its build dependency only.)
  - SPE-46095 (Biome + CI skeleton): DONE. Root `biome.json` (Biome
    2.6.10, sole lint/format; `biome check --write` applied, check now
    exit 0 with 3 warnings / 1 info, incl. the template's non-null
    assertion in bootstrap.tsx), `.github/workflows/ci.yml` skeleton
    (activates once a GitHub remote exists; says so in its header).
  - SPE-46096 (Deno spike): DONE — verdict WORKS, no HITL blocker.
    `deno run` with granular permissions + `--allow-ffi` runs the EMP
    4.0.1 CLI under Deno 2.9.6: build exit 0, dev server HTTP 200 on
    :8000. Full evidence: `.planning/research/DENO-SPIKE.md`.
  - SPE-46097 (example app under Deno): DONE. `apps/example/deno.json`
    wires `dev`/`build`/`start` tasks in the granular-permission
    `deno run` form (E7 flag set). Close-out smoke: `deno task build`
    from a clean dist exit 0; `deno task dev` served HTTP 200 on :8000,
    then stopped cleanly.
- Phase 2 (Ecosystem integration, SPE-46098): NEXT, not started.
- Phases 3-7: not started.

## Open items

- **GitHub repo name:** `swcstudiospace/katalyst` is taken by the old
  archived repo. The new repo is local-only until Ove decides the GitHub
  home (rename/archive-old vs new name vs org). Blocks: first push, PR
  flow and CI on GitHub — not local Phase 1 work.

## Pinned versions (Phase 1, Wave 1 — 2026-12-08)

- `@empjs/cli` **4.0.1**, `@empjs/plugin-react` **4.0.1**, `@empjs/share`
  **4.0.1** (exact pins in `apps/example/package.json`, locked in lockfile).
  EMP published a unified v4 line after the research pass (research had
  recorded the split: cli 3.12.3 / share 4.0.1). Mixing cli 3.12.x
  (Rspack 1.7) with share 4 (MF2 on Rspack 2) would clash, so the whole
  EMP line is pinned at 4.0.1 — this is the locked "@empjs/share v4 /
  Module Federation 2" line: resolved `@module-federation/*` 2.9.7,
  `@rspack/core` 2.2.1.
- Node baseline verified BEFORE the Deno spike: `pnpm install` exit 0,
  `emp build` exit 0 (EMP 4.0.1, dist + mf-manifest.json emitted),
  `tsc --noEmit` exit 0, `grep -c vite pnpm-lock.yaml` = 0.
- Toolchain on the VPS: Node v24.18.0, npm 11.16.0, pnpm 11.8.0,
  Deno 2.9.6 (`/root/.deno/bin/deno`). pnpm 11 note: build-script approval
  lives in `pnpm-workspace.yaml` as an `allowBuilds` map (the pnpm-10
  `onlyBuiltDependencies` field is ignored).
