# Katalyst — Project

## What this is

Katalyst is a high-performance, no-Vite React framework. It is the base for a
future Portfolio website, which will be scaffolded by Katalyst's own create
command once the framework exists.

## Locked stack (HITL, Ove, 2026-12-08)

- **Base:** EMP — Rspack + Module Federation 2 micro-frontend build system.
  EMP supplies the federation/build shell; it is not an app framework
  (no routing, SSR or data layer of its own).
- **Ecosystems:** TanStack (Query, Router, Table, Form, Virtual, Devtools;
  Start via the EMP integration spike in Phase 3), Vercel (Turborepo as the
  task runner; AI SDK as an optional package; Geist fonts), and the full
  Rstack ecosystem (Rspack via EMP, Rsbuild/Rslib/Rstest/Rsdoctor in their
  defined roles).
- **No Vite anywhere**, including tooling that secretly requires it.
- **Turbo = Turborepo** (task orchestration and caching, not a bundler).
- **Biome** is the sole linter and formatter.
- **Deno is the runtime of record** for framework tooling and apps.
  The napi-rs build pipeline stays on Node tooling (build-time only).
- **Package scope:** `@swcstudio/*`.
- **Repository:** standalone local git repo in this folder. No GitHub remote
  yet — the name `swcstudiospace/katalyst` is taken by the old archived repo.

## Centrepiece: multithreading

A ground-up napi-rs v3 multithreading module:

- A pure-Rust kernel crate (no napi/JS types) holding all kernel logic.
- A dedicated rayon thread pool fed by a bounded crossbeam-channel queue,
  exposed to JS/TS through napi-rs bindings. Typed, pre-registered Rust
  kernels plus typed-array batch operations — never string-named ops, and
  never a claim that arbitrary JS closures run on Rust threads.
- One isomorphic TypeScript interface with three backends, resolved by
  export conditions: native (napi/rayon, server/desktop), Web Worker +
  WASM kernels (browser), and a main-thread fallback.
- `useKatalyst` / `useKatalystQuery`: Suspense-aware React 19 hooks over
  that interface, upgrading the ergonomics of React hooks for off-main-
  thread work. They compose React's own hooks; they do not patch React.

## Program shape

GSD-Core owns the outer loop (this `.planning/` tree, the roadmap, phase
order); poteto-mode owns execution inside each phase plan. Work is tracked
as Linear issues + sub-issues mirrored in Notion. Merges to `main` happen
only via PRs with all CI green; Greptile review is skipped by standing
policy.

## Out of scope for v0.1.0

- Portfolio site content/design (Phase 7 scaffolds it only).
- Production deployment of Katalyst or the Portfolio.
- Publishing packages to npm.
- Mobile/native targets.
