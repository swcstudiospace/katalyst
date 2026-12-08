# Phase 7 — Portfolio scaffold: ACCEPTANCE (SPE-46126)

Status: **ACCEPTED** on 2026-12-08. The Portfolio exists at
`/root/src/repos/Portfolio` as a sibling of the framework repo,
created by `create-katalyst` itself (no hand-assembly, no hand-edits
to the scaffold output), and verified green from the scaffold output
alone. This document is the program-level acceptance receipt for the
whole v0.1.0 Framework Foundation milestone.

## The recipe (Phase 6, executed as proven)

1. Framework build, so the `file:` packs carry current dists:
   `pnpm build` at the framework root — **exit 0** (7/7 tasks).
2. Scaffold (external mode), from the framework repo:
   `node packages/create-katalyst/dist/cli.js portfolio --dir /root/src/repos/Portfolio`
   — **exit 0**. Output: "Created portfolio (external scaffold) in
   /root/src/repos/Portfolio — 35 files written — framework packages:
   file: specs into the framework checkout — pnpm install: done"
   (the CLI ran its own install).

The target path was checked absent before scaffolding; nothing was
overwritten. No file in the Portfolio was edited after scaffolding —
the only post-scaffold actions were the pipeline runs, the serve
runs and `git init` + initial commit below.

## Portfolio pipeline (cwd /root/src/repos/Portfolio)

| Command          | Exit | Evidence                                                                      |
| ---------------- | ---- | ----------------------------------------------------------------------------- |
| `pnpm install`   | 0    | Idempotence re-run after the CLI's own install                                |
| `pnpm build`     | 0    | Turbo, dist emitted (index.html, mf-manifest.json, hashed chunks)             |
| `pnpm lint`      | 0    | Turbo (Biome)                                                                 |
| `pnpm typecheck` | 0    | Turbo (tsc)                                                                   |
| `pnpm test`      | 0    | Rstest: 4 test files, **6 tests passed** (incl. the multithreading demo test) |

## Run evidence

- **Node dev flow** — `pnpm dev` in `apps/portfolio` (EMP 4.0.1 dev):
  `GET http://localhost:8000/` -> **HTTP 200**; `GET /multithreading`
  -> **HTTP 200**; the served shell carries `<div id="emp-root">`.
  The app is an SPA, so page content lives in the JS chunks: the
  production `dist/` chunks contain the markers "Framework modules"
  (home), "TanStack showcase" (showcase route) and "Multithreading"
  - `useKatalyst` (the `/multithreading` demo chunk).
- **Deno (runtime of record)** — in `apps/portfolio` with Deno 2.9.6:
  `deno task build` from a clean `dist/` — **exit 0**;
  `deno task dev` — **HTTP 200** on `/` and `/multithreading`, shell
  marker present, and the serving process was verified to be the
  Deno task itself (`deno run --allow-* npm:@empjs/cli@4.0.1/emp dev`).
- **Multithreading demo route** — present in the scaffold output:
  `apps/portfolio/src/pages/MultithreadingPage.tsx` (imports
  `useKatalyst` from `@swcstudio/react/multithreading`), routed at
  `/multithreading` in `apps/portfolio/src/router.tsx`.
- **Git** — the Portfolio is its own repository: `git init -b main`,
  initial commit **`9aa75c0f93c2f2de2692217a58d546e1a6aa43ff`**
  (36 files; author = the VPS git identity the framework repo uses).
  No remote — the GitHub-home decision is still Ove's (see below).

No CLI or template defects were surfaced by this dogfood run: the
Phase 6 proof's recipe worked first try against the real target.

## Framework final verification (branch `phase-7-portfolio`)

- `pnpm exec turbo build lint typecheck test --force` — **31/31
  tasks successful, 0 cached** (run completed server-side through an
  SSH drop; summary verified from its log), and a cached re-run
  observed directly at **exit 0** (31/31).
- `pnpm exec biome check .` — **exit 0** (3 warnings / 1 info, the
  documented baseline). Getting there surfaced one pre-existing
  drift: the Phase 5/6 SUMMARY.md files failed the formatter.
  Fixed formatting-only on this branch (commit `4a1c701`; word
  counts identical before/after: 1070 / 1066).
- Vite presence: **0** (no `vite@` entries in `pnpm-lock.yaml`, no
  vite package dirs in the store).
- Disk: `/` at 75% (101G free) at close-out.

## Program summary — v0.1.0 Framework Foundation

| Phase                         | Branch (tip)                      | Headline outcome                                                                                                                                                                                                                                                                  |
| ----------------------------- | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 Foundation (SPE-46092)      | `phase-1-foundation` (`773c620`)  | EMP 4.0.1 / MF2 base imported; pnpm + Turborepo + Biome green; Deno spike verdict WORKS (EMP build/dev run under Deno itself).                                                                                                                                                    |
| 2 Ecosystem (SPE-46098)       | `phase-2-ecosystem` (`772dc93`)   | TanStack Query/Router/Table v9/Form/Virtual exercised; Rstack seam (Rslib/Rstest/Rsdoctor); `@swcstudio/ai` over Vercel AI SDK 7.1.1; decision log.                                                                                                                               |
| 3 Start spike (SPE-46104)     | `phase-3-start-spike` (`b2ad32e`) | Verdict FAILS: TanStack Start cannot integrate into EMP 4.0.1 (root cause proven); standalone Rsbuild fallback serves SSR + server functions under Node and Deno.                                                                                                                 |
| 4 Rust core (SPE-46109)       | `phase-4-rust-core` (`cdcf4e7`)   | Pure kernel crate (12 typed kernels) + rayon pool / bounded crossbeam queue + napi-rs v3 bindings; cargo 28 tests, Node smoke 15/15; honest benchmarks (sort ~2.6x at 1M; light kernels no pool crossover <= 1M).                                                                 |
| 5 TS surface (SPE-46115)      | `phase-5-ts-surface` (`f5d53e2`)  | Isomorphic Pool interface, three backends (native / Worker+WASM / fallback), benchmark-cited routing, `useKatalyst` + `useKatalystQuery`; contract suite 38 tests x 4 backend configs. Browser backend verified at kernel+protocol level in Node — no real-browser proof claimed. |
| 6 create-katalyst (SPE-46121) | `phase-6-create-cli` (`cad6011`)  | CLI + dogfooded template + scaffold proof green with no hand-fixes; external resolution settled empirically on `file:` packing (`link:`/`portal:` failed the proof).                                                                                                              |
| 7 Portfolio (SPE-46126)       | `phase-7-portfolio` (this branch) | Portfolio scaffolded by the CLI at `/root/src/repos/Portfolio` and verified green from scaffold output alone (this document); initial commit `9aa75c0`.                                                                                                                           |

## Carried open item

The branches above are stacked and **unmerged**: the PR-to-main
route still waits on Ove's GitHub-home decision (`swcstudiospace/katalyst`
is taken by the old archived repo). That decision blocks the first
push, the PR flow and GitHub CI activation — not any local result
recorded here.
