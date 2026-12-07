# Phase 1 — Foundation: Summary

Linear: SPE-46092 (phase), SPE-46093…SPE-46097 (plans).
Branch: `phase-1-foundation`. Status: **COMPLETE** (2026-12-08).

## Outcome

The Katalyst foundation stands: the EMP base is imported and pinned on
the unified `@empjs` v4 / Module Federation 2 line, the monorepo runs on
pnpm workspaces + Turborepo with Biome as sole lint/format, and the Deno
runtime-of-record spike returned a clear verdict — **WORKS**: the EMP
CLI executes under the Deno runtime itself for both build and dev, and
the example app is wired to run that way via `apps/example/deno.json`.

## Per-plan evidence

### SPE-46093 — EMP base import (commit `b5dd48c`)

- `npm create emp@latest` (create-emp 0.0.9) run under a PTY
  (Ove-approved scaffolding flow); React+TS template imported as
  `apps/example` (`@swcstudio/example`). Template junk dropped; template
  typo `boostrap.tsx` renamed to `bootstrap.tsx`, async MF bootstrap
  boundary (`src/index.ts` → `import("./bootstrap")`) kept.
- Pins (exact, in `apps/example/package.json` + lockfile):
  `@empjs/cli` 4.0.1, `@empjs/plugin-react` 4.0.1, `@empjs/share` 4.0.1;
  resolved `@module-federation/*` 2.9.7, `@rspack/core` 2.2.1. EMP had
  published a unified v4 line (cli 4.0.0 2026-07-16, 4.0.1 2026-09-01),
  superseding the split line recorded in research (cli 3.12.3 / share
  4.0.1); cli 3.12.x ships Rspack 1.7 while share 4.x is MF2 on
  Rspack 2, so the whole line is pinned at 4.0.1 — still the locked
  "@empjs/share v4 / MF2" decision.
- Node baseline (before Deno): `pnpm install` exit 0, `emp build`
  exit 0 (dist + `mf-manifest.json` emitted), `tsc --noEmit` exit 0,
  `grep -c vite pnpm-lock.yaml` = 0.

### SPE-46094 — pnpm workspaces + Turborepo (commit `afa9955`)

- Root `package.json` (private, `packageManager: pnpm@11.8.0`),
  `pnpm-workspace.yaml` (apps/_, packages/_; pnpm-11 `allowBuilds` map
  for build-script approval), `turbo.json` (build/lint/typecheck/test).
- Verified at the time: root `pnpm install` exit 0; `turbo build`,
  `turbo lint`, `turbo typecheck`, `turbo test` all exit 0; lockfile
  `grep -c vite` = 0. Caveat: no package has a test script yet (Rstest
  arrives in Phase 2); the test pipeline currently exercises its build
  dependency only.

### SPE-46095 — Biome + CI skeleton (commit `d2d70f3`)

- Root `biome.json` (Biome 2.6.10, sole lint/format). `biome check`
  exit 0 with 3 warnings / 1 info (incl. the template's non-null
  assertion in `bootstrap.tsx`) — warnings are the standing baseline.
- `.github/workflows/ci.yml` skeleton; its header states it activates
  once a GitHub remote exists.

### SPE-46096 — Deno spike (commit `c731cae`)

- Verdict: **WORKS — no HITL blocker.** Full evidence:
  `.planning/research/DENO-SPIKE.md` (experiments E1–E7).
- `deno run -A npm:@empjs/cli@4.0.1/emp build` exit 0 under the Deno
  runtime itself; `emp dev` under Deno served HTTP 200 on :8000.
- The granular permission set baked into `deno.json`:
  `--allow-env --allow-read --allow-write --allow-net --allow-run
  --allow-sys --allow-ffi` (E7 exit 0; without `--allow-ffi` the Rspack
  `.node` binding fails, E6 exit 1; with no flags, E5 exit 1
  `NotCapable` — permission model, not incompatibility).
- Honest note (E1): a bare `deno task build` without deno.json falls
  back to the package.json script and shells to the Node-shebang `emp`
  shim — green, but not Deno-runtime execution; never cited as such.

### SPE-46097 — Example app under Deno (commits `369db30`, `1e8c208`)

- `apps/example/deno.json` defines `dev` / `build` / `start` tasks in
  the granular-permission `deno run … npm:@empjs/cli@4.0.1/emp …` form
  (real Deno-runtime execution, not the Node shim).
- Close-out smoke (2026-12-08, under Ove's close-out approval):
  - `deno task build` from a clean `rm -rf dist`: **exit 0** ("Built in
    1.09 s"; dist emitted incl. `mf-manifest.json`).
  - `deno task dev`: dev server up, `curl http://localhost:8000/`
    returned **HTTP 200** (EMP index.html served); server then stopped
    cleanly (port 8000 closed, no leftover processes).
- `1e8c208`: `biome check --write` formatting for `deno.json`,
  `DENO-SPIKE.md`, `STATE.md` — the close-out verification pass first
  caught `biome check` exit 1 on format diffs in those files; fixed at
  the root (formatter applied, no rules suppressed).

## Final verification pass (branch tip, after all commits above)

| Command                       | Exit                                           |
| ----------------------------- | ---------------------------------------------- |
| `pnpm install`                | 0                                              |
| `turbo build`                 | 0                                              |
| `turbo lint`                  | 0                                              |
| `turbo typecheck`             | 0                                              |
| `turbo test`                  | 0                                              |
| `biome check .`               | 0 (3 warnings / 1 info, the standing baseline) |
| `grep -c vite pnpm-lock.yaml` | 0 matches                                      |

Toolchain: Node v24.18.0, npm 11.16.0, pnpm 11.8.0, Deno 2.9.6,
Biome 2.6.10.

## Ship state

Phase 1 is **not merged to main and has no remote**: the PR route waits
on Ove's GitHub-home decision (`swcstudiospace/katalyst` is taken by the
old archived repo). The verified `phase-1-foundation` branch is the ship
state until that decision lands. Next: Phase 2 — Ecosystem integration
(SPE-46098).
