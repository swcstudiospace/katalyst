# ADR: The Rstack seam

Status: accepted, Phase 2 (SPE-46101), 2026-12-08.

## Context

EMP and Rsbuild are both Rspack wrappers that want to own an app's build
config. Stacking them on the same app produces two competing configs, so
Katalyst draws one explicit seam through the Rstack family instead of
adopting every tool everywhere.

## Decision

| Layer                      | Tool                                  | Owns                                                                                                                                                                                                                           |
| -------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Federated apps             | EMP (`@empjs/cli` 4.0.1)              | `apps/*` — dev server, builds, Module Federation 2 sharing                                                                                                                                                                     |
| Library packages           | Rslib (`@rslib/core`, Rsbuild family) | `packages/*` — ESM library builds with generated types, wired into `turbo build`                                                                                                                                               |
| Tests                      | Rstest (`@rstest/core`)               | Every package's `test` script; Rspack-native, Jest/Vitest-shaped APIs                                                                                                                                                          |
| Build analysis             | Rsdoctor (`@rsdoctor/rspack-plugin`)  | Dev-only, via the example app's `analyze` script; never in the CI path. EMP 4.0.1 bundles the plugin itself (1.6.3) and exposes it as `debug.rsdoctor` in `emp-config.js`, toggled by `RSDOCTOR=true` — no separate dependency |
| Standalone apps (reserved) | Rsbuild (`@rsbuild/core`)             | Not used yet. Reserved for non-federated apps — the Phase 3 fallback if TanStack Start cannot live inside EMP                                                                                                                  |

Rules that follow from the seam:

- A package is built by exactly one of EMP or Rslib, never both.
- `packages/*` never import EMP config; `apps/*` never get rslib configs.
- Rstest is the only test runner. No Vitest, no Jest — Vite stays out of
  the dependency tree entirely (verified by a lockfile grep each phase).
- Rsdoctor runs on demand only; it is enabled in `emp-config.js` solely
  when `RSDOCTOR=true` (EMP's built-in `debug.rsdoctor` option).

## Consequences

- Library builds inherit Rsbuild's Rspack pipeline, so a package that
  later needs to ship as a standalone app can move to Rsbuild without a
  bundler change.
- The Phase 3 TanStack Start spike has a pre-agreed home if EMP
  integration fails: a standalone Rsbuild app inside the Turborepo,
  federated with the EMP apps.
