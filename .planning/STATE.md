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
- Phase 2: **COMPLETE** on branch `phase-2-ecosystem` (Linear SPE-46098).
  Per-plan evidence: `.planning/phases/02-ecosystem/SUMMARY.md`.
  Final verification on the branch tip: `pnpm install`, `turbo build`,
  `turbo lint`, `turbo typecheck`, `turbo test`, `biome check` all
  exit 0; 10 Rstest tests green (core 3, example 5, ai 2); lockfile
  `grep -c vite` = 0; example `deno task build` exit 0. Not merged —
  branched from `phase-1-foundation`, PR route still waits on the
  GitHub-home decision.
  - SPE-46101 (Rstack seam): DONE. `packages/core` created; Rslib
    builds `packages/*`; Rstest is the test runner; Rsdoctor dev-only
    via EMP's built-in `debug.rsdoctor` (analyze script). ADR:
    `.planning/research/RSTACK-SEAM.md`.
  - SPE-46099 (Query + Router): DONE. `@swcstudio/react`
    (createKatalystQueryClient + KatalystProvider, devtools dev-only);
    example rewired to code-based TanStack Router (choice recorded in
    docs/DECISIONS.md) with a Query-backed home route.
  - SPE-46100 (Table/Form/Virtual): DONE. Showcase route exercises
    Table v9 (sortable, `useTable` + table-core features), Form
    (validators block invalid submits) and Virtual (500 rows,
    windowed); 5 Rstest component tests green in the example.
  - SPE-46102 (Vercel layer): DONE. `@swcstudio/ai` facade over AI
    SDK v7 (`ai` 7.1.1) with mock-model tests (no keys, no network);
    Geist Sans/Mono via CSS `@font-face` from the `geist` package.
  - SPE-46103 (Decision log): DONE. `docs/DECISIONS.md` records every
    include/exclude/defer verdict with sources; linked from README.
- Phase 3 (TanStack Start EMP spike, SPE-46104): **COMPLETE** on branch
  `phase-3-start-spike`. Verdict: **FAILS** — TanStack Start cannot be
  integrated into EMP 4.0.1. Root cause: Start's Rsbuild integration
  requires an environments model, a server-function compiler
  transform, plugin-generated virtual modules and dev-server
  lifecycle hooks; EMP's entire plugin surface is
  `{ name, rsConfig(store) }` over a single web compilation.
  Evidence: `.planning/research/START-SPIKE.md`; per-plan summary:
  `.planning/phases/03-start-spike/SUMMARY.md`.
  - SPE-46105 (Adapt the Rsbuild plugin to EMP's chain): DONE. Two
    attempts recorded with exact errors (plugin-contract
    `t.rsConfig is not a function`; untransformed server graph
    dragging `node:async_hooks` into the web bundle).
  - SPE-46106 (Feature proof inside EMP): DONE as negative evidence.
    No Start feature is reachable inside EMP; server functions
    proven runtime-context-bound (`No Start context found in
    AsyncLocalStorage`); the in-process smoke test is committed as
    `it.skip` with the three-link blocker chain documented in it.
  - SPE-46108 (Fallback): DONE. `apps/start-rsbuild` (official
    Rsbuild path, @rsbuild/core 2.3.8) builds exit 0 and serves
    SSR + server function + streaming over HTTP under Node AND
    Deno (runtime of record).
  - SPE-46107 (Timebox report): DONE. Verdict in START-SPIKE.md;
    DECISIONS.md TanStack Start entry updated from Defer to the
    verdict; the Vite guardrail is now a package-presence check.
- Phase 4 (Multithreading Rust core, SPE-46109): **COMPLETE** on
  branch `phase-4-rust-core`. Per-plan evidence:
  `.planning/phases/04-rust-core/SUMMARY.md`; benchmarks:
  `.planning/research/MULTITHREADING-BENCH.md`. Final verification
  on the branch tip: `cargo test` exit 0 (28 tests), clippy
  `-D warnings` exit 0, Node smoke tests 15/15 (5 consecutive runs),
  `turbo build lint typecheck test --force` 25/25 exit 0,
  `biome check` exit 0, Vite package presence 0. Not merged —
  branched from `phase-3-start-spike`, PR route still waits on the
  GitHub-home decision.
  - SPE-46110 (Kernel crate + registry): DONE. `katalyst-kernels`
    (pure Rust, no napi types): typed `(id, version)` registry, 12
    built-in kernels; JS closures cannot run on Rust threads —
    stated in the crate docs.
  - SPE-46111 (Pool): DONE. Dedicated rayon pool + bounded
    crossbeam queue, dispatcher-held slot accounted (effective
    backlog = capacity + 1), typed `QueueFull`, parent/child
    cancel tokens, `catch_unwind` -> `Panicked`, drain/cancel
    shutdown, measured-only stats.
  - SPE-46113 (Batch ops): DONE. Correctness vs sequential
    reference at sizes 0, 1, 8191, 8192, 8193, 100003, 1000001
    (Rust suites + Node checks).
  - SPE-46112 (napi bindings): DONE. napi 3.17.0 / derive 3.8.0 /
    build 2.7.0, @napi-rs/cli 3.12.0, rustc 1.98.1.
    `KatalystPool` (constructor / submit -> Promise / stats /
    close), per-Env discipline, TSFN progress with binding-layer
    monotonic forwarding, env cleanup hook backstop, typed-prefix
    rejection errors, i64 results as BigInt.
  - SPE-46114 (Benchmarks): DONE. Dispatch overhead ~5-15 us;
    `sort.asc` 1M elements 12.5 ms kernel-level vs 32.4 ms
    sequential (genuinely parallel); light streaming kernels have
    no crossover <= 1M elements — Phase 5 routing guidance is in
    MULTITHREADING-BENCH.md.
  - Verification-infra fixes landed with this phase: turbo
    `typecheck` now depends on `^build` (a forced parallel run
    exposed it reading a dependency's dist mid-rebuild), and the
    multithreading build script puts `~/.cargo/bin` on PATH so
    `turbo build` works from any shell.
- Phase 5 (Multithreading TS surface + useKatalyst hooks,
  SPE-46115): **COMPLETE** on branch `phase-5-ts-surface`
  (from `phase-4-rust-core` tip `cdcf4e7`). Per-plan evidence:
  `.planning/phases/05-ts-surface/SUMMARY.md`. Final verification
  on the branch tip: `cargo test --workspace` exit 0 (28 tests),
  clippy `-D warnings` exit 0, fmt exit 0, `turbo build lint
  typecheck test --force` 27/27 exit 0 (rstest: multithreading
  74, react hooks 9, example 6 incl. demo), `biome check` exit 0,
  Vite package presence 0, example `deno task build` exit 0,
  browser bundle free of native references. Not merged — PR route
  still waits on the GitHub-home decision.
  - SPE-46116 (Isomorphic interface + routing): DONE. One `Pool`
    contract, kernel registry mirror, typed error taxonomy,
    export conditions (node/browser/default + ./worker-entry).
    Routing cites MULTITHREADING-BENCH.md: sort pools at >= 1M
    elements (crossover band 100k-1M); light kernels have no pool
    crossover <= 1M, so they pool only above 1M with explicit
    `preferPool`.
  - SPE-46117 (Native + fallback backends): DONE. NativePool over
    the napi pool (typed QueueFull, no silent retry; AbortSignal =
    reject + discard mid-flight — no cancel handle in the
    binding). FallbackPool: pure-TS kernels at exact Rust
    semantics (BigInt i32 reduces, total-order f64 sort). Package
    is `"type": "module"`; napi loader is `index.cjs`, smoke
    suite `test/pool.test.cjs` 15/15.
  - SPE-46118 (Browser backend): DONE. `crates/wasm`
    (wasm-bindgen =0.2.125 pinned pair, cargo + CLI build;
    artifact 605,541 bytes, git-ignored). Rayon on wasm32 needs
    the single-thread global pool install (root fix). Worker
    pool core + protocol: bounded queue, transferables by
    default, SAB only opt-in + crossOriginIsolated. Verified at
    kernel-layer + protocol depth in Node — no real-browser
    proof exists in this environment (stated in the SUMMARY).
  - SPE-46119 (Hooks): DONE. `useKatalyst` + `useKatalystQuery`
    in `@swcstudio/react` `./multithreading` subpath over a
    refcounted singleton pool. Repo pins React 18.2.0 (brief said
    19): hooks use the 18/19-common Suspense contract, no
    React-19-only APIs — recorded in DECISIONS.md.
  - SPE-46120 (Contract tests + demo): DONE. One suite, 38 tests
    x 4 backend configurations (native, fallback, WASM layer,
    WASM protocol). Demo page at `apps/example/multithreading`.
    Two latent defects fixed at the root en route: apps/example
    pinned to React 18.2.0 (workspace had drifted to two React
    instances) and `@swcstudio/react` now builds with
    pluginReact (dist was not self-contained).
- Phase 6 (create-katalyst CLI, SPE-46121): **COMPLETE** on branch
  `phase-6-create-cli` (from `phase-5-ts-surface` tip `f5d53e2`).
  Per-plan evidence: `.planning/phases/06-create-cli/SUMMARY.md`.
  Final verification on the branch tip: package Rstest 60 tests,
  scaffold proof all exit 0, `turbo build lint typecheck test
  --force` 31/31 exit 0, `biome check` exit 0, Vite package
  presence 0, example `deno task build` exit 0. Not merged — PR
  route still waits on the GitHub-home decision.
  - SPE-46122 (CLI bin + validation): DONE. npm-name validation
    (scoped ok; traversal/reserved/uppercase rejected), target
    must be absent or empty (never overwrite), inside-target
    write guard on every file, fully non-interactive (prompts
    only on a TTY, only for a missing name). 44 validation/args
    tests at landing (60 package total by close-out).
  - SPE-46123 (Dogfooded template): DONE. `template/app/` =
    `apps/example` distilled, `template/root/` = repo-root
    wiring; versions are the lockfile's exact pins; fonts
    byte-identical; one placeholder (`__KATALYST_NAME__`, text
    files only). Provenance: `template/PROVENANCE.md`.
  - SPE-46124 (Scaffold wiring): DONE. Workspace mode (app at
    `apps/<name>`, `workspace:*`, install at the framework root)
    vs external mode (mini-monorepo sibling; framework deps from
    the local checkout — mechanism settled in SPE-46125);
    generated manifests as parsed JSON; automated install +
    opt-in `--git`.
  - SPE-46125 (Scaffold proof): DONE. `pnpm test:scaffold` +
    `scaffold-proof` CI job. The proof judged the external
    resolution mechanism: `link:` failed (two copies of React in
    the scaffold's tests), `portal:` failed (pnpm 11.8.0 does not
    recognise the spec; relative local specs are mangled in a
    workspace), **`file:` packing won** — with `files` whitelists
    on the framework packages, plain-version cross-deps +
    `linkWorkspacePackages: true` in the framework, and generated
    overrides in the scaffold's `pnpm-workspace.yaml`. Full
    record: `docs/DECISIONS.md` Phase 6 section.
- Phase 7 (Portfolio scaffold, SPE-46126): **COMPLETE** on branch
  `phase-7-portfolio` (from `phase-6-create-cli` tip `cad6011`).
  Acceptance: `.planning/phases/07-portfolio/ACCEPTANCE.md`;
  per-plan summary: `.planning/phases/07-portfolio/SUMMARY.md`.
  - SPE-46127 (Scaffold): DONE. The Phase 6 recipe ran as proven:
    framework `pnpm build` exit 0, then `create-katalyst portfolio
    --dir /root/src/repos/Portfolio` exit 0 (35 files, external
    mode, CLI's own install done). No hand-edits to the scaffold
    output; no CLI/template defect surfaced.
  - SPE-46128 (Verify from scaffold output alone): DONE. Portfolio
    pipeline all exit 0 (install idempotent, build, lint,
    typecheck, test — Rstest 4 files / 6 tests). Served HTTP 200
    on `/` and `/multithreading` under Node `pnpm dev` AND under
    Deno (`deno task build` exit 0 from clean dist; `deno task dev`
    serving process verified as the Deno task). Portfolio is its
    own git repo: initial commit `9aa75c0` on `main`, no remote.
  - SPE-46129 (Acceptance receipt): DONE. ACCEPTANCE.md records
    every command + exit code, the serve/curl evidence, and the
    program summary (all 7 phases -> branch tips + outcomes).
    Framework final verification on this branch: `turbo build lint
    typecheck test --force` 31/31 exit 0, `biome check` exit 0
    (after a formatting-only fix, commit `4a1c701`, to the drifted
    Phase 5/6 SUMMARY files), Vite presence 0.

## Program status: COMPLETE

All 7 phases of the v0.1.0 Framework Foundation milestone are
complete (2026-12-08). The framework is built, the multithreading
module ships in three backends, `create-katalyst` scaffolds working
projects, and the Portfolio — the program's acceptance proof —
exists at `/root/src/repos/Portfolio`, green from scaffold output
alone. The seven phase branches have since landed on `main` via
PRs (see GitHub home + merge, below).

## GitHub home + merge (2026-12-08, Ove's decision)

- Ove decided: retire the archived repo and take the name. The old
  `swcstudiospace/katalyst` was renamed to
  `swcstudiospace/katalyst-legacy` (unarchived, renamed, re-archived;
  contents untouched) and a fresh public repo was created at
  https://github.com/swcstudiospace/katalyst.
- All seven phase branches landed on `main` via stacked PRs #1–#7,
  each merged with a merge commit only after its CI was fully green
  (Greptile skipped per standing policy). Final `main` tip `98533fc`;
  its tree equals the Phase 7 branch tip tree. The Portfolio repo
  stays local and unpublished.
- CI fixes landed at the root along the way: the workflow file was
  registered on `main` so Actions runs on PRs; the Node matrix moved
  to 22/24 (pinned pnpm 11 requires Node >= 22.13); the build job
  gained the wasm32 target + wasm-bindgen CLI setup Phase 5 needs.

## Open items

- None for the v0.1.0 Framework Foundation milestone.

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

## Pinned versions (Phase 2, 2026-12-08)

- TanStack: `@tanstack/react-query` 5.108.6 (+ devtools 5.108.6),
  `@tanstack/react-router` 1.171.0 (+ devtools 1.167.5),
  `@tanstack/react-table` 9.3.1 with `@tanstack/table-core` 9.3.1
  (v9 API — the v8 shape lives in the package's `./legacy` entry and
  is not used), `@tanstack/react-form` 1.33.6,
  `@tanstack/react-virtual` 3.14.32.
- Rstack seam: `@rslib/core` 1.1.1, `@rstest/core` 0.12.6
  (+ `@rsbuild/plugin-react` 2.1.1 for JSX in tests), Rsdoctor
  1.6.3 as bundled by EMP 4.0.1.
- Vercel layer: `ai` 7.1.1 (v7 line pinned deliberately; facade in
  `@swcstudio/ai`), `geist` 1.9.2 (font files only).
- Test support in the example: `@testing-library/react` 16.3.3,
  `@testing-library/dom` 10.4.2, `jsdom` 31.0.1.
## Milestone v0.2.0 — Showcase, Docs & Polish (materialised 2026-12-08)

- Planning: Ultrathink session `5ab1443b-521b-4a25-a16f-c78864209baf`,
  status planned. Full plan: `.planning/milestones/v0.2-PLAN.md`.
- Tracking: goal `goal_2fe5a295b86e`. Linear milestone
  "v0.2.0 Showcase, Docs & Polish" on project P-SPE-12 with 6 phase
  issues + sub-issues; Notion mirrors under the v0.1 program page.
  Full map: TRACKING-MAP.md in the v0.2 goal workspace.
- Status: Phase 1 (SPE-46316) **COMPLETE**, merged via PR #9
  (2026-12-08, genuine 5/5) — summary in
  `.planning/phases/v0.2-01-foundations/SUMMARY.md`. Phase 2
  (SPE-46323, Named Pools API + Engine kernels) **COMPLETE** on
  branch `v0.2/phase-2-pools` (2026-12-09) — summary in
  `.planning/phases/v0.2-02-pools/SUMMARY.md`; merge via the
  5/5 + green-CI PR gate. Headline: named-pool registry +
  PoolsProvider/useNamedPool, physics.integrate kernel with
  bitwise cross-backend parity, ENGINE-BENCH gate passed
  (Phase 3 design point N = 100,000 particles, steps = 4).
  Phase 3 (SPE-46330, Showcase + pooled 3D Engine) **COMPLETE**,
  merged via PR #11 (2026-12-10, genuine 5/5 after one Muse
  review round: scheduler coalesced-retry fix + beat-failure
  telemetry + new particleField test). Live Engine proven in
  Chromium (59 pooled beats, HUD-measured). Summary in
  `.planning/phases/v0.2-03-showcase/SUMMARY.md`.
  Phase 4 (SPE-46336, @swcstudio/ui) **COMPLETE**, merged via
  PR #12 (2026-12-10, genuine 5/5 across three Muse review
  rounds: scheduler/teardown hardening, strip-types flags,
  CSS.escape, division guard + teardown returns). Summary in
  `.planning/phases/v0.2-04-ui/SUMMARY.md`.
  Phase 5 (SPE-46342, Rspress docs) **COMPLETE** — scaffold via
  PR #11, content via PR #12; summary in
  `.planning/phases/v0.2-05-docs/SUMMARY.md`.
  Phase 6 (SPE-46348, TS-only + README + hosting proof)
  **COMPLETE**, merged via PR #13 (2026-12-10, genuine 5/5,
  all-green CI). Summary in
  `.planning/phases/v0.2-06-hosting/SUMMARY.md`.

## Program status: v0.2.0 COMPLETE (2026-12-10)

All 6 phases merged to `main` via stacked PRs #9–#13, each gated
on Muse Code Review 5/5 AND all-green CI (Greptile skipped per
standing policy). Final `main` verification:
`turbo run build lint typecheck test --force` 34/34 exit 0,
no-JS guard clean (generated napi loader only),
motion-engine guard clean, `deno task build` exit 0, scaffold
proof PASSED, browser worker backend (checksum 474.000, zero
console errors), live Engine pooled beats HUD-measured with
zero console errors. Linear: 6 phase issues + all sub-issues
Done; Notion task + node/step rows Done; ultrathink graph
ut-f464eccd35 rows synced (PR links on #11/#12/#13).
Remaining work (if any) belongs to a new milestone, not this one.

- Ship rule (this milestone's brief): PR merges require Muse
  Code Review **5/5** AND all-green CI. Greptile stays skipped.

### Locked HITL decisions (Ove, 2026-12-08 — these override plan defaults)

1. **Motion policy:** curated MagicUI/Aceternity subset ported to
   Anime.js; framer-motion excluded (CI grep guard). _(Plan default
   agreed.)_
2. **Docs engine: Rspress** (`@rspress/core` v2, Rstack-native) —
   **overrides** the plan's Docusaurus 3.10.x design and the original
   brief. Phase 5 is an Rspress site; the Docusaurus React-isolation
   work in the plan is moot.
3. **Vercel proof:** build-output verification + documented deploy
   recipe; no live deployment. _(Plan default agreed.)_
4. **Logo:** AI-generated artwork, production assets derived from
   it — **overrides** the plan's hand-authored SVG default. Derived
   assets (favicon, lockups, banner) are produced from the artwork
   in Phase 1.
5. **TS-only:** a maintained TypeScript wrapper conceals the
   generated napi loader (`index.cjs` becomes an internal build
   artifact behind the wrapper) — **overrides** the plan's
   documented-allowlist-exception default. The no-hand-written-JS CI
   guard still applies.

### Phase map

1. Spikes & foundations — EMP TS-config spike; real-browser WASM
   Playwright proof; AI logo + derived assets; Anybody font layer;
   Tailwind PostCSS + shared tokens; scaffold-test → TS.
2. Named Pools API + Engine kernels — pool registry + React surface;
   `physics.integrate` kernel; Criterion crossover gate.
3. Showcase + pooled 3D Engine — landing page, Anime.js spine,
   pooled particle field, telemetry HUD, toggles/fallbacks; template
   distillation.
4. `@swcstudio/ui` — curated MagicUI/Aceternity Anime.js ports;
   provenance/exclusion ledger; framer-motion CI guard.
5. Rspress documentation site — `apps/docs`; hooks, multithreading,
   Pools guide, ecosystem, runs-where matrix; broken-link CI.
6. TS-only, README & hosting proof — conversions incl. the napi
   loader TS wrapper; start-spike deletion; CI no-JS guard; README
   banner + expansion; Vercel build-output proof + deploy recipe;
   close-out.

## Milestone v0.3.0 — React 19, Publish & Proof (started 2026-12-10)

- HITL locks (Ove, gsd-poteto): scope = all candidate features,
  full milestone (6 phases) plus a spectrum-style 3D redesign
  pre-phase after the Phase 1 gate (2026-12-10 HITL: rescope_3d);
  merge rule = all-green CI, review skipped; tracking = Linear
  milestone + phase/sub-issues and Notion mirrors — code-first
  (2026-12-10 HITL: created host-side after landing; not yet
  created, no MCP/task tools in the executing realm).
- Tracking: **MATERIALISED RETROACTIVELY 2026-12-11** — Linear milestone "v0.3.0 — React 19, Publish & Proof" (id 87955eab-c1ec-4851-8ab8-1e5ea887ad8d) on project P-SPE-12 with phase issues SPE-47499–SPE-47506, all Done; Notion mirrors under the v0.1 program page (v0.3 program page 432bc1a0-c7ae-8183-b9a9-c1b364702aef). This closes audit criterion 5 (.planning/milestones/v0.3-AUDIT.md).
- Plan: `.planning/milestones/v0.3-PLAN.md`; per-phase plans:
  `.planning/phases/v0.3-PHASE-PLANS.md`; HITL record:
  `.planning/v03-HITL-2026-12-10.md`.
- Phase 1 edits landed in the working tree (package pins to
  React 19.3.1 / types ^19.3.3/^19.3.0 in example, start-rsbuild,
  react, ui, template; rspress isolation note replaced). EMP
  adapter resolved 2026-12-10 (HITL: bundle React): `frameworkLib`
  external removed in `apps/example/emp-config.ts` + template copy
  (`node --experimental-strip-types --check` exit 0); jsx-runtime
  shim kept as expected no-op pending host build proof. Pending
  host-side: `pnpm install` lockfile regen (lockfile still
  resolves react@18.2.0), full gate run, PR.
- Phase 2 edits landed: six library packages un-privated with
  `publishConfig.access: public`; README stale GitHub-home text
  and merge-rule paragraph updated; docs workspace-private/React
  18 claims corrected. No publish performed (prep-only HITL).
- Realm limits encountered during execution: no git/gh/network/
  pnpm in the sandbox; commits, PRs and CI are host-side steps.
  Nothing is claimed merged. Planning appendices merged into
  ROADMAP.md / STATE.md / docs/DECISIONS.md 2026-12-10
  (sha-guarded writes; `.github/workflows/muse-review.yml`
  still triggers on PRs — disable/remove it in the v0.3 PR).

### v0.3 continuation (2026-12-10, gsd-poteto — this session)

HITL round 2 (Ove, ask tool): palette = **katalyst_green** (spectrum
geometry, Katalyst tokens); db_pacer = **defer** (renewed dated
deferral). Record: `.planning/v03-HITL-2026-12-10.md`.

Realm outage mid-run: the container crash-looped (AGENTOS_CRASH_LOOP)
after a large /tmp store copy; recovered 16:38 UTC. No edits were lost;
the queued edit set landed after recovery.

**Landed this session (working tree, uncommitted):**

- Pre-phase 3D redesign: `apps/example/src/engine/scene.ts` replaced
  with the spectrum engine rig port (chassis, 6 pistons, glass core +
  emissive crystal + point light, 3 rotors with 14 instanced blades
  each, crown 16 fins + emitter + bead, 4 cartridge bays, 27-unit
  swarm ring, grid + radial shadow) in Katalyst green ink. Same
  `EngineScene` contract — Engine.tsx, Anime.js scrub spine,
  `engine-field` pool (100k × 4), HUD, fallbacks untouched. Template
  copy byte-identical (sha 63afad00…); template also gains the
  fixed-DPR rule (its adaptive frame-time adapter violated the
  2026-10-12 site rule — deleted, not excepted).
- Phase 3 (DB/Pacer): closed as renewed deferral — dated rows in
  `docs/DECISIONS.md`; no code change (owner HITL).
- Phase 5 (SAB): `/sab-probe` route + `SabProbePage` (example +
  template, byte-identical sha e07d6629…) runs physics.integrate at
  the design point through a `sharedArrayBuffer: true` worker pool
  and renders an honest receipt (crossOriginIsolated / sabUsed /
  backend / length / checksum / duration). `tools/browser-proof`
  gains `v03.spec.ts` (React-19 boot, Engine HUD, SAB probe),
  COOP=1 server mode, `proof:v03` / `proof:v03:sab` scripts, and
  `apps/example/tests/sabProbe.test.tsx` (jsdom: pinned worker
  backend must fail visibly, never silently fall back).
- Phase 6 (docs): `apps/docs/docs/showcase.md` (Showcase Engine
  guide: rig, pool contract, motion rules, fallbacks, verification
  depth) wired into nav/sidebar + index guide map.
- `docs/DECISIONS.md`: v0.3 addendum rows dated + Phase 3–6
  execution record (parity receipts, realm limits).
- `template/PROVENANCE.md`: React 19.3.1 pin + v0.3 re-distillation
  note (fixed-DPR rule).

**Verification run in-realm (against the real artifacts):**

- `tsc --noEmit` exit 0: apps/example (incl. new scene + SAB page via
  symlink-shadow tree — new files are root-600, sandbox uid 1001
  cannot read them directly), packages/react, packages/ui, apps/docs.
- Scene graph proof (real three 0.186.1, renderer stubbed): 27 swarm /
  3 rotors / 19 crown pieces, 8 instanced systems, one Points draw
  call, fixed DPR 2, pointer lean moves camera, dispose frees 119
  geometries + renderer.
- Cross-backend parity: physics.integrate bitwise EQUAL wasm vs
  fallback at N = 0 / 1 / 8,192 / 100,000; sort.asc total order
  (signed zero, NaN last), map.square, reduce.sum parity OK.
  WASM 17.4 ms vs fallback 51.8 ms at 100k × 4 (3.0×).
- SAB protocol proof: WorkerPoolCore(useSab=true) + real
  createWorkerHandler over the WASM kernels — 600,000-element
  result, 28.3 ms, submitted/completed = 1.
- FieldScheduler proof: real particleField.ts at 100k — fallback
  beat 35.0 ms, telemetry beats=1, no drops.
- Guards: framer-motion/motion lockfile hits 0; vite package
  presence 0; template scene parity sha-equal.
- `node --experimental-strip-types --check` exit 0: proof server,
  v03 spec, playwright config.

**Realm limits (recorded, not worked around):** sandbox mounts are
noexec — biome binary, rspack native binding and the napi `.node`
all fail `failed to map segment from shared object`; no network
(registry EACCES), no git/gh/deno/chromium; new files written via
the realm file tool are root-600 (sandbox cannot read them; host
chmod/git-add normalises). Rstest suites, EMP builds, deno build,
scaffold proof, browser proofs, lockfile regen, commits/PRs/CI and
Linear/Notion mirrors remain host gates — runbook:
`.planning/phases/v0.3-HOST-RUN.md`.

**Phase status after this session:**

- Phase 1 (React 19 + bundled adapter): edits landed earlier;
  host gate pending (lockfile regen + full gates + single-React
  browser proof; shim deletion after proof).
- Phase 2 (publish readiness): edits landed earlier; host
  `npm publish --dry-run` pending. No publish (prep-only).
- Pre-phase (3D redesign): **code COMPLETE**, graph-proven;
  browser receipt host-side.
- Phase 3 (DB/Pacer): **COMPLETE** (renewed deferral, owner HITL).
- Phase 4 (Start hardening): verdict stands; React-19 build/test
  host gate pending.
- Phase 5 (SAB): probe + harness **landed**, protocol-proven;
  real-browser COOP/COEP receipt host-side.
- Phase 6 (docs): showcase guide **landed**; parity expansion
  continues; live deploy owner-gated (prep-only).

## Milestone v0.4.0 — Full Stack (materialised 2026-12-11)

- Planning: Ultrathink session `a649934b-0331-409f-bbed-8dba405b82f5`,
  status planned. Full plan: `.planning/milestones/v0.4-PLAN.md`;
  brief: `~/workspace/katalyst-v04-uplift-prompt.md` (Muse workspace).
- Tracking: Linear milestone "v0.4.0 Full Stack" (id
  `7f37f425-280f-4200-b71d-4a7da8daa1a3`) on project P-SPE-12 with 6
  phase issues (SPE-47614–SPE-47619) + 26 sub-issues
  (SPE-47620–SPE-47645), all Backlog; Notion mirrors under the v0.1
  program page (v0.4 program page
  `433bc1a0-c7ae-81ba-ad67-ffe8d47a5a18`). Full map: TRACKING-MAP.md
  in the v0.4 goal workspace.
- Planning branch: `planning/v0.4-full-stack` (this section's
  commit) — pushed, NOT merged; it lands with Phase 1's PR, per the
  v0.2 precedent.

### Locked HITL decisions (Ove, 2026-12-11 — these override plan defaults)

1. **Milestone name:** "v0.4.0 Full Stack".
2. **Scope line: ship EVERYTHING as framework code.** Auth &
   sessions, database/ORM & migrations, file upload/storage,
   transactional email, background jobs/queues, caching, i18n
   runtime and deployment targets are all framework code with CI
   proof (embedded/test adapters + contract tests). The plan's
   "recipes for stateful" default is superseded; recipes document
   shipped code only. Consequence: the plan's Phase 1 split into
   Phase 1 (Foundation) + Phase 2 (Full-Stack Capabilities);
   phases renumbered 1–6.
3. **GitBook: self-hosted on the VPS.** The docs phase stands up
   the open-source GitBook service on the VPS (deployment,
   patching/update ownership, uptime). Content stays in-repo
   markdown; exit ramp in DECISIONS.md. Supersedes the plan's
   SaaS + GitHub sync default.
4. **Marketing site: live Vercel deployment authorised.** Phase 4
   includes the deploy step + live-URL verification. Supersedes
   the plan's recipe-only default.

### Phase map

- Phase 1 (SPE-47614) Full-Stack Foundation — 5 subs
  (SPE-47620–47624): inventory, validator, server template, thin
  builds, docs manifest + harness.
- Phase 2 (SPE-47615) Full-Stack Capabilities — 9 subs
  (SPE-47625–47633): auth, database, storage, email, jobs,
  caching, i18n, deployment targets, recipes + reference app.
- Phase 3 (SPE-47616) Default Page & Scene Package — 3 subs
  (SPE-47634–47636): cube-field bench, packages/scene, default
  page + template.
- Phase 4 (SPE-47617) Marketing Website & Vercel Deploy — 3 subs
  (SPE-47637–47639): apps/marketing, claims sweep, live deploy.
- Phase 5 (SPE-47618) GitBook Migration & Brand — 4 subs
  (SPE-47640–47643): brand kit, self-hosted GitBook stand-up,
  content migration + parity, Rspress retirement.
- Phase 6 (SPE-47619) SOTA Closeout — 2 subs (SPE-47644–47645):
  programme-diff audit, records reconciliation + milestone close.

## Current position (v0.4)

- v0.4.0 materialised 2026-12-11. **Phase 1 (SPE-47614)
  COMPLETE** — merged to main as `c7f4dd8` (PR #22) under Ove's
  documented owner exception (2026-12-11): the Muse Review gate
  failed to run (Muse leg quota-exhausted; Qwen/OpenRouter
  fallback legs crashed E2BIG), so the PR merged on its local
  receipts with NO review score claimed. Post-merge battery on
  merged main verified all-green (uncached). Phase 1 delivered:
  inventory (`docs/FULL-STACK-INVENTORY.md`), Valibot adopted
  behind `@swcstudio/validation` with cross-runtime contract
  tests, the Start/Rsbuild server template proven over HTTP under
  Node + Deno, thin builds (`@swcstudio/seo`,
  `@swcstudio/observability`, env validation), and the docs
  manifest + example-verification harness in CI. Phase summary:
  `.planning/phases/v0.4-01-foundation/SUMMARY.md`. **Phase 2
  (SPE-47615) COMPLETE** — merged to main as `cd03f64` (PR #27)
  under Ove's documented owner exception (2026-12-11): the Muse
  Review gate failed to run again (Muse leg quota-exhausted;
  Qwen/OpenRouter fallback legs crashed E2BIG), so the PR merged on
  its local receipts with NO review score claimed. Post-merge
  battery on merged main verified all-green (uncached). Phase 2
  shipped all nine capabilities (SPE-47625–47633) as framework
  code — `@swcstudio/auth`, `db`, `storage`, `email`, `jobs`,
  `cache`, `i18n`, `deploy` plus the `apps/reference` composition
  — each with its adapter + contract-test proof. Phase summary:
  `.planning/phases/v0.4-02-capabilities/SUMMARY.md`. **Phase 3 (SPE-47616) COMPLETE** — merged to main as
  `f65f5ef` (PR #31) under Ove's documented owner exception
  (2026-12-13: fix F-20/F-21 first, then merge on receipts).
  The reviewer pin was re-synced to the E2BIG-fixed driver
  (`782a0c79`) and the gate ran nine rounds on the fallback
  legs; F-1..F-29 were fixed at root with regression tests
  (scene tests 25 → 33) and the reviewer self-assessed 4/5 on
  the final head, but the driver-computed score stayed 0/5 in
  every round — the round-disposition defect proven from the
  driver's source (findings count as addressed only when
  raised in an earlier round; every Actions run restarts at
  round 1). No 5/5 is claimed. Post-merge battery on merged
  main verified all-green (uncached, 86/86 turbo tasks). The
  phase as built: the cube-field bench shipped 16,000
  cubes × 4
  steps through the named pool `showcase-field`
  (`.planning/research/CUBE-FIELD-BENCH.md`), `@swcstudio/scene`
  carries the rig + pooled cube field + formation choreography +
  telemetry HUD, and the default page + create-katalyst template
  were rebuilt on it with the extended browser proof green
  (pooled backend engaged, toggle measurable, zero console
  errors). Phase summary:
  `.planning/phases/v0.4-03-scene/SUMMARY.md`.
  **Phase 4 (SPE-47617) BUILT — PR #32 open, NOT merged.**
  `apps/marketing` ships the dogfooded marketing website (Home
  with the scene package at the bench's 4,000-cube marketing
  tier, Features rendering the capability matrix, Showcase with
  the bench numbers + provenance, Docs entry points, Community)
  plus the launch-list form on `@swcstudio/validation` with its
  `/api/subscribe` serverless endpoint; the claims sweep is
  recorded in `.planning/phases/v0.4-04-marketing/CLAIMS-SWEEP.md`
  and guarded in CI, and the browser-proof harness gained a
  marketing suite (local run green, zero console errors). The
  live Vercel deploy (SPE-47639) is BLOCKED: the swcstudiospace
  team account is suspended (402 — a valid payment method must
  be added by the owner to reactivate); no project was created
  and nothing was deployed or simulated. The merge awaits Ove's
  ruling; no exception is assumed. Phase summary:
  `.planning/phases/v0.4-04-marketing/SUMMARY.md`.
  **Phase 4 code MERGED 2026-12-13** — PR #32 squash-merged as
  `5ead0b9` under Ove's owner exception (merge on receipts,
  recorded on the PR + SPE-47617 before merging; reviewer 4/5,
  driver 2/5, no 5/5 claimed). Post-merge battery on merged
  main all exit 0 (build 23/23, test 45/45, docs:check 35/35,
  scaffold proof, marketing browser proof 2 passed). SPE-47617
  + SPE-47637 + SPE-47638 Done; **SPE-47639 (deploy) remains
  open**, blocked on the swcstudiospace Vercel team billing fix
  — the owner's action; the phase is fully complete only once
  the deploy lands and the live URL is verified.
  **Phase 5 (SPE-47618) COMPLETE — MERGED 2026-12-13.** PR
  #33 squash-merged to main as `0d78e28` under Ove's owner
  exception (merge on receipts, recorded on the PR + SPE-47618
  before merging; reviewer 5/5, driver 4/5 — F-1/F-2 verifiably
  fixed but carried open by the findings ledger; no 5/5
  claimed). Documentation migrated from Rspress to a GitBook
  content tree at `docs/` with the parity checklist at 100%
  (`.planning/phases/v0.4-05-gitbook/PARITY-CHECKLIST.md`;
  docs:check still 35/35 against the new tree), `apps/docs` +
  Rspress deleted in the same change, and the docs package
  wired into turbo as `@swcstudio/docs` (HonKit build). The
  self-hosted service runs from merged main: container
  `katalyst-gitbook` (HonKit 8.1.0 + Caddy, `infra/gitbook/`)
  redeployed per OPS.md, healthy at http://127.0.0.1:4000, all
  11 pages fetched 200 and the browser-proof docs suite green
  against the live service (zero console errors). Engine
  honesty: the renderer is HonKit, the maintained open-source
  GitBook toolchain fork — the modern GitBook Open renderer
  only renders cloud-published sites and cannot ingest an
  in-repo tree (record in `docs/DECISIONS.md`). Post-merge
  battery on merged main, uncached, all exit 0 (install;
  build 23/23; lint; typecheck; test 45/45; docs:check 35/35;
  scaffold proof). SPE-47618 + SPE-47640–47643 Done. Brand kit
  derived (social preview 1280x640 committed; its GitHub
  settings upload remains an owner step, outstanding). Phase
  summary: `.planning/phases/v0.4-05-gitbook/SUMMARY.md`.
  **Phase 6 (SPE-47619) BUILT 2026-12-14 — PR #34 OPEN AT
  ITS GATE.** SOTA closeout: audit register
  `.planning/research/SOTA-AUDIT-V04.md` over the whole v0.4
  diff (314 files) — dimension verdicts clean with evidence;
  8 findings, all low severity: 7 FIXED in PR #34 (auth
  scrypt never-throw contract, SMTP envelope validation, the
  deploy-test turbo dependency, root `pnpm check` green,
  PR #31 follow-ups F-30/F-31/F-32 closed) and 1
  ACCEPT-WITH-REASON (db phantom type parameter; SOTA-05
  reaffirmed). Uncached battery: main at `76fa2e0` all exit 0
  except the root check (= SOTA-V04-04); remediation branch
  all 20 steps exit 0. Review loop, four rounds: every finding
  fixed at root with regression coverage, refuted on evidence
  with the invariant test-pinned, or dispositioned in writing;
  round 4 reviewer self-assessed 5/5 with no new findings,
  driver-computed 1/5 solely from the findings ledger's
  cross-run round-restart defect (0 addressed can never
  register) — no 5/5 claimed, no exception assumed; the PR
  awaits Ove's merge ruling. Records reconciliation
  (SPE-47645): all 32 Linear issues + Notion pages checked
  against merge evidence; drift found — most Done sub-issues
  carried no evidence comment — fixed with reconciliation
  receipts posted to the 19 affected subs. The v0.4.0 Full
  Stack milestone is NOT marked complete: sole outstanding
  items are SPE-47639 (live Vercel deploy, blocked on the
  Vercel team's billing — Ove's action), the GitHub
  social-preview upload (owner step), and PR #34 itself.
  Phase summary: `.planning/phases/v0.4-06-closeout/SUMMARY.md`.
  **PR #34 MERGED 2026-12-14** under Ove's owner exception
  (ruled 2026-12-14 10:47 AEDT; recorded before merging on
  PR #34, comment 7682893694, and on SPE-47619). Squash
  merge `b475277`. Post-merge battery on merged main,
  uncached (fresh temp clone, systemd transient unit,
  sequential form): install, turbo build 23/23, lint 22/22,
  typecheck, test 45/45, root `pnpm check`, docs:check
  35/35, scaffold proof - all exit 0; browser proofs
  marketing 2 passed, docs 1 passed (live service), scene
  3 passed on re-run after the first run failed only the
  known SwiftShader toggle-ratio assertion (1.03 vs the
  1.25 bar; threshold untouched). Milestone posture
  unchanged: NOT complete - sole outstanding items are
  SPE-47639 and the social-preview upload.
- Ship rule (v0.4): Muse Code Review 5/5 + all-green CI on
  every PR; Greptile skipped; phase exits verified on merged main
  with uncached CI.


## Current position - 2026-12-17 (v0.5.0 takeover)

Omp session 01a27d76 died on a 429 at 03:32:39 AEDT 2026-12-17
with PR #35 one todo from merge (Merge only if driver score
5/5 and no open threads). Muse continues the programme on the
evidenced-binding authorisation given by Ove (Realm pre-flight
passed 6 of 7 checks; the labelled MCP probe outcome was None
while the sandbox is active and daemon tool calls were
attributed; receipt katalyst-takeover-binding-receipt.json).
PR #35 gate state: finding F-5 resolved on evidence as a false
positive; zero open review threads; the Actions review loop
cannot terminate because each bot fix push spawns a competing
run in the same concurrency group and every run is cancelled
before posting a terminal verdict, so the pinned review driver
(782a0c79) is being run locally on this host - a designed
host-store token path - to reach a terminal verdict. SPE-47639
(Vercel deploy) and the social-preview upload remain with Ove
alone, untouched by this programme.

## Current position - 2026-12-17 (v0.5.0 PR #35 merged)

PR #35 (production data adapters) is MERGED to main as squash
commit d941514, under Ove's documented owner exception of
2026-12-17 08:15 AEDT ("Repair the CI break, then merge #35
on receipts under my owner exception") - recorded on the PR
(comment 7786379075) and on SPE-51171 (comment d48dd0ec)
before merging; no 5/5 is claimed and the on-record driver
score remains the stale round-1 0/5. The CI break was a
formatter failure in the bot fix generations, repaired at
root in ee5daee; CI run 49908310914 on that head is all-green
(6/6). Post-merge battery on main: install/build/lint/
typecheck/docs:check/scaffold all exit 0; the test leg's
only failure is a pre-existing @swcstudio/multithreading
progress-callback flake in a package #35 does not touch
(15/15 in two isolated reruns; defect note in
V05-TAKEOVER.md). SPE-51171 is Done. Next in the v0.5
serialisation: PR #36 (server adapters, SPE-51172), then
PR #37 (SPE-51173) - both still closed, neither covered by
any owner exception, and the Muse Review machinery defect
(P-SPE-21) is unchanged, so their gates cannot currently
produce a verdict either. The review workflow remains
disabled. SPE-47639 (Vercel deploy) and the social-preview
upload remain with Ove alone.

## Current position - 2026-12-17 (v0.5.0 PR #36 merged)

PR #36 (server adapters: SQLite persistent jobs, auth
OIDC/RBAC/CSRF/rate-limit) is MERGED to main as squash
commit 29524fb, under Ove's fresh owner exception of
2026-12-17 09:34 AEDT (Run the independent review pass on

## Current position - 2026-12-17 (v0.5.0 PR #36 merged)

PR #36 (server adapters: SQLite persistent jobs, auth
OIDC/RBAC/CSRF/rate-limit) is MERGED to main as squash
commit 29524fb, under Ove's fresh owner exception of
2026-12-17 09:34 AEDT ("Run the independent review pass on
#36, then merge on receipts under a fresh exception") -
recorded on the PR (comment 7789696083) and on SPE-51172
(comment 2287db54) before merging; no 5/5 is claimed. The
independent review pass (register: PR comment 7789681664)
dispositioned 16 findings: 15 fixed at root with regression
tests (including both Highs in the SQLite queue - cron
firing atomicity and the claim-lease rework), 1 contested
accepted-with-reason. CI run 49933049836 on final head
cf48f75 is all-green (6/6); post-merge battery on main all
exit 0 except a pre-existing @swcstudio/react timing flake
in the forced test leg (untouched package; isolated reruns
1 fail / 1 pass; defect note in V05-TAKEOVER.md). The full
jobs/app reviewer reports arrived after the merge and carry
further undispositioned Medium/Low findings, recorded in
V05-TAKEOVER.md as an owed follow-up disposition pass.
SPE-51172 is Done. Remaining in v0.5: PR #37 (engine scene,
SPE-51173) - still closed, NOT covered by any exception;
its next move is Ove's (a fresh per-PR ruling on the #36
pattern, or the P-SPE-21 machinery fix). The review
workflow remains disabled. SPE-47639 (Vercel deploy) and
the social-preview upload remain with Ove alone.

## Current position - 2026-12-17 (v0.5.0 COMPLETE)

PR #37 (Engine scene, Catalytic Lattice) is MERGED to main
as squash commit 8c95424, under Ove's fresh owner exception
of 2026-12-17 11:34 AEDT ("Commission the fix-forward pass
on the 27 findings now, then #37 on the same pattern") -
recorded on the PR (comment 7793761559) and on SPE-51173
(comment 124e6496) before merging; no 5/5 is claimed. The
independent review pass ran with the hard completeness
checkpoint (all reviewer reports in hand before fixes):
register PR comment 7792660749 (1 High, 7 Medium, 15 Low),
dispositions comment 7793596998 (22 fixed at root incl. the
B-1 High - the labels/reticle CSS had never shipped; 1
accepted-with-reason; 0 undispositioned). CI run
49964977961 on final head 291359f all-green (6/6); 0 open
review threads. Post-merge battery on main (8c95424):
install/build/lint/typecheck/docs:check/scaffold all exit
0; the test leg's sole failure is the known pre-existing
@swcstudio/react Suspense timing flake - the merge touches
0 files in packages/react or packages/multithreading, the
same test passes 15/15 on pre-#37 main, and it flaked
identically in the PR #36 battery. Recorded, not fixed
forward. Stage 1 of the same ruling closed the 27-finding
register first: PR #38 (5e4778f) + PR #39 (c760389),
SPE-51263 Done. The v0.5.0 programme is COMPLETE:
SPE-51171, SPE-51172, SPE-51173 and SPE-51263 are Done;
SPE-51170 carries the closing record. stash@{0} (the dead
session's 55-file safety copy) is LEFT INTACT, reported as
its disposition. The Muse Review workflow remains
disabled; the machinery defect remains with P-SPE-21.
SPE-47639 (Vercel deploy) and the social-preview upload
remain with Ove alone (v0.4 items, not this milestone).

## Milestone v0.6.0 — Marketing Redesign (materialised 2026-12-19)

Planned by Ultrathink session `4337c63d-8093-4cdd-b3bb-68050aa27994`
(status: planned); plan `.planning/milestones/v0.6-PLAN.md`; spec
`.planning/MARKETING-SITE-DESIGN-AUDIT.md`. Linear milestone:
**v0.6.0 Marketing Redesign** (`3cfe30f3-ca79-4c89-9e54-883de2e85ca3`)
on project P-SPE-12. Notion mirror: "Katalyst v0.6.0 — Marketing
Redesign (Linear P-SPE-12)" (`43bbc1a0-c7ae-81a6-81f7-e2cb41ffe21f`)
with five phase pages under the Katalyst program page.

Locked HITL decisions (Ove, 2026-12-19, via ask tool):
1. Milestone name: **v0.6.0 Marketing Redesign**.
2. Code-quality SOTA scope: **whole monorepo sweep**.
3. Wave 4 production deploys: **deploy both** katalyst-marketing and
   katalyst-docs.
4. Docs GitBook brand layer: **restyle to dark charcoal/emerald**.
5. Ship rule: merge on all-green CI, **Muse Code Review skipped**
   (owner instruction this run); Greptile skipped standing policy.

Phase map: Phase 1 SPE-51272 (sub SPE-52113 Done — PR #41 merged
`7a0ec03`); Phase 2 SPE-51274 (sub SPE-52114 Done — PR #42 merged
`d171796`); Phase 3 SPE-51275 (subs SPE-52115, SPE-52116); Phase 4
SPE-51279 (subs SPE-52117, SPE-52118, SPE-52119); Phase 5 SPE-52112
(subs SPE-52120, SPE-52121, SPE-52122).

## Current position - 2026-12-19 (v0.6.0 materialised; Wave 1-2 merged)

- PR #41 (design audit spec) MERGED `7a0ec03` — six CI checks SUCCESS;
  `.planning/MARKETING-SITE-DESIGN-AUDIT.md` on main. SPE-52113 Done.
- PR #42 (feature pages) MERGED `d171796` — six CI checks SUCCESS.
  SPE-52114 Done. PR #43 was stacked on the #42 branch and conflicting;
  superseded by the fresh-branch re-land.
- Wave 3 re-landed on fresh branch `feat/spe-51275-gitbook-association`
  off main with the six semantic files from `21199c3` (PR #42's
  formatter state preserved) — PR #44 opened (head `b4f3f52`), CI
  running; docs dark theme (`docs/styles/website.css`) follows on the
  same PR per HITL ruling 4.
- Wave 4 (SPE-51279) and Phase 5 SOTA sweep (SPE-52112) in progress;
  SOTA read-only audit pool dispatched across the whole monorepo.

## Current position - 2026-12-19 (v0.6.0 Marketing Redesign COMPLETE)

- Phase 1 (SPE-51272 / SPE-52113): PR #41 merged `7a0ec03` — `.planning/MARKETING-SITE-DESIGN-AUDIT.md`; CI 6/6.
- Phase 2 (SPE-51274 / SPE-52114): PR #42 merged `d171796` — feature pages; CI 6/6.
- Phase 3 (SPE-51275 / SPE-52115, SPE-52116): PR #44 merged `8134fd4` (six Wave 3 files re-landed on a fresh branch; PR #43 closed as superseded) + docs dark charcoal brand layer (`docs/styles/website.css`); CI 6/6; docs:check green; local docs proof PASS.
- Phase 4 (SPE-51279 / SPE-52117, SPE-52118, SPE-52119): battery 7/7 exit 0 (install, build, lint, typecheck, test 28, docs:check, manifest freshness). Wave 4 field findings fixed: PR #45 `aafeab8` (proof routes), PR #46 `6785cd8` (accessible heading assert), PR #47 `293d655` (EMP base '/' nested-route asset 404), PR #48 `3138879` (scene idle clock at ready + proof wake-aware), PR #49 `90f3487` (docs cleanUrls). Proofs: local marketing desktop PASS (receipt 2026-12-19T06:20Z: 11 routes, 4,000 cubes, pool median 599.7 ms vs fallback 14.7 ms, zero console errors), local mobile PASS, local docs PASS, live docs PASS (LIVE_URL); live marketing mobile PASS and live desktop reached the toggle then hit the 420 s ceiling under host load ≈55 (recorded). Deploys (HITL: deploy both): katalyst-marketing and katalyst-docs production Ready; live matrix: 11/11 routes 200, COOP/COEP, wasm headers, /api/subscribe 422/202, docs 11/11 pages 200, two-way cross-links.
- Phase 5 (SPE-52112 / SPE-52120–52122): register `.planning/research/SOTA-AUDIT-V06.md` — 183 findings (26 High, 80 Medium, 77 Low) from six scout sweeps; PR #50 merged `242c094` fixes 16 verified findings with regression tests (validation A-01, observability A-02–A-05, deploy A-06/A-08, i18n A-15/A-16, multithreading M-01–M-03, react flake F-01, CI/turbo F3–F5); deferred High/Medium tracked in Linear SPE-52314; Lows accepted-with-reason; CI 6/6 green.
- Records: Linear SPE-51272/51274/51275/51279/52112 + subs Done; Notion milestone + phase pages updated; ROADMAP/PLAN phase table + phase summaries written.
- Host note: estate load average 30–67 throughout the run; timing-sensitive Playwright/SwiftShader steps verified as load-bound (desktop local proof passed; multithreading contract tests pass with --testTimeout 120000).
- Milestone status: **v0.6.0 Marketing Redesign COMPLETE (2026-12-19)**.

## Current position - 2026-12-20 (v0.7.0 SOTA Hardening: all 10 Highs landed, 80 Mediums open)

- Phase 6 (SPE-52528): PR #52 merged `da3b4e6` (owner waiver; driver 0/5 on the two API keys added to a `pull_request` workflow). PR #28 superseded and closed; template-delta PR #53 closed by owner decision.
- Phase 7: High findings fixed in PRs #54 (apps S1-S3), #55 (multithreading contract timeout), #56 (Rust CI job F1), #57 (DB-01, JOB-01), #58 (CACHE-01), #59 (UI-01, UI-02), #60 (MAIL-01). #55/#56 merged at Muse 5/5; #54, #57, #58, #59, #60 merged on green CI under an owner waiver (HITL 2026-12-20) after every review leg failed (Claude credits exhausted; DeepSeek returned empty content; Qwen and OpenRouter no verdict).
- Proofs: S1 verified in headless Chromium (0 CSP violations vs 3 + pageerror on the old policy); UI-01/UI-02 tests fail on the old source; DB-01 dist imports under `--no-experimental-sqlite`; JOB-01 poison-job test; CACHE-01 leak/restart tests; MAIL-01 over real TLS sockets.
- Open: 80 Medium findings (Linear SPE-52314); re-run Muse on the five waived PRs once review capacity is restored. Host note: a Muse fix-loop bot pushes to PR branches, so rebase before pushing.

## Current position - 2026-12-20 (v0.7.0: 12 Mediums fixed)

- Mediums fixed in PRs #62 (M-07, M-08, R-06), #63 (A-07 partial, A-09), #64 (DB-02, DB-03, JOB-02, MAIL-03), #65 (S5, S7), #66 (UI-04, UI-12). Merged on green CI under a standing owner waiver (HITL 2026-12-20) while every review leg fails (Claude credits exhausted).
- Open: 67 Mediums, UI-03 (High per scout text; needs visual verification), re-review of the waived PRs once Muse capacity returns. Notion workspace is read-only (payment failed); Linear is current.

## Current position - 2026-12-20 (v0.7.0: F2 licence + 16 Mediums fixed)

- F2 (High, scout 6): PR #68 merged `88ed1b1`: AGPL-3.0-only LICENSE (owner decision), licence/repository in 18 manifests, licence guard in CI.
- Mediums: PR #69 (DB-04, AUTH-03, STOR-01, STOR-07) and #70 (R-01) merged under the standing waiver. Open: 63 Mediums, UI-03 (High per scout text), re-review of the waived PRs.

## Current position - 2026-12-20 (v0.7.0: 18 Mediums fixed)

- PRs #72 (T1) and #73 (A-12) merged. Open: 61 Mediums, UI-03 (High per scout text), re-review of the waived PRs once Muse capacity returns.

