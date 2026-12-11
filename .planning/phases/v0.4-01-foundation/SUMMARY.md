# v0.4 Phase 1 — Full-Stack Foundation: SUMMARY

**Linear:** SPE-47614 (subs SPE-47620–47624) · **Branch:**
`v0.4/phase-1-foundation` · **Executed:** 2026-12-11

One commit per plan, in dependency order:

| Commit    | Plan                      | Outcome                                                                                                                                                                                                                                                                    |
| --------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `a1ee895` | SPE-47621 validator       | Valibot 1.6.0 adopted behind `@swcstudio/validation` (Standard Schema surface). Spike on the plan's four criteria — bundle decisive (3,984 B min vs Zod 81,779 B). Contract: rstest 9/9 + Deno leg 7/7 over one canonical case file; example form rewired to field schemas |
| `9325c51` | SPE-47623 thin builds     | `@swcstudio/seo` (client/SSR parity test), `@swcstudio/observability` (no-op-safe logger + error hook, planted-secret redaction), `@swcstudio/validation/env` (`defineEnv`, value-free errors). Tests 4 + 8 + 3                                                            |
| `ff1e65b` | SPE-47622 server template | `apps/start-rsbuild` productised: validated server function, `/api/health`, request middleware in `createStart`, seo head, boot env contract. HTTP-proven under Node AND Deno (`.planning/research/SERVER-TEMPLATE-PROOF.md`). App tests 8/8                               |
| `6593666` | SPE-47624 docs harness    | `pnpm docs:check` extracts + typechecks every docs example in CI (job `docs-examples`) and regenerates the GitBook manifest: 10 pages, 32 blocks, 29/29 verifiable verified. Six docs defects fixed at root on first runs                                                  |
| `2d3ada6` | SPE-47620 inventory       | `docs/FULL-STACK-INVENTORY.md`: every capability dispositioned under ship-everything; Phase 2 list (SPE-47625–47633) with CI-provable design sketches; DECISIONS.md Phase 1 record                                                                                         |

## Defects found and fixed at root during the phase

- Node strip-types could not resolve the server template's
  extensionless `./host` import (Node 24 ESM) — host files now use
  explicit `.ts` extensions; the template's `pnpm start` path works
  on Node and Deno.
- TanStack Start's validator builder is `.validator()`, not
  `.inputValidator()` — caught by typecheck before any runtime
  claim.
- Six docs examples did not compile standalone (five continuation
  fragments, one React 19 component-shape violation) — fixed in the
  docs; the harness now keeps them honest.
- The validation contract's Deno leg needs `deno run` in CI — the
  build job gained the pinned setup-deno step.

## Phase exit

Verified on the branch pre-PR by the full battery (install frozen,
turbo build/lint/typecheck/test --force, cargo test baseline,
guards, deno builds, scaffold proof, browser proof, docs:check)
and re-verified on merged main uncached after the PR merges at
Muse Code Review 5/5 + all-green CI. The PR number, review rounds
and merge commit are recorded on SPE-47614.
