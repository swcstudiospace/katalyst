# Claims sweep — apps/marketing (SPE-47638)

The marketing site is a claims surface. Every feature or
performance statement in its copy is traced below to a shipped
capability (in `docs/FULL-STACK-INVENTORY.md`, the Phase 1/2
record) or a measurement (a bench record in `.planning/research/`).
An untraceable claim is a defect; none ships.

Swept 2026-12-13 against main at `1095c26` + this branch. Two
guards keep the sweep true in CI:

- `apps/marketing/tests/numbers.test.ts` pins every cited figure
  to the value in its bench record;
- `apps/marketing/tests/capabilities.test.ts` asserts every
  capability surface named on the Features page exists in the
  workspace and carries its evidence text.

## Performance claims → measurements

| Claim (where) | Figure | Evidence |
| --- | --- | --- |
| physics.integrate design point (Home, Showcase) | 100,000 particles × 4 steps | ENGINE-BENCH gate statement |
| Native pool per call (Home, Showcase) | 4.88 ms (4 threads) | ENGINE-BENCH, Node bench table, steps = 4 |
| Main-thread fallback per call (Home, Showcase) | 20.74 ms | ENGINE-BENCH, same table |
| WASM kernel layer per call (Home, Showcase) | 7.77 ms | ENGINE-BENCH, same table |
| Ratios ≈4.3× / ≈2.7× (Showcase) | 20.74/4.88 = 4.25; 20.74/7.77 = 2.67 | Arithmetic on the same table |
| Default page field (Showcase) | 16,000 cubes × 4: pooled ≈1.11 ms, fallback ≈3.31 ms | CUBE-FIELD-BENCH, shipped-record addendum |
| Marketing hero field (Home caption, Showcase) | 4,000 cubes × 4: pooled ≈0.28 ms, fallback ≈0.79 ms | CUBE-FIELD-BENCH, shipped-record addendum (0.276 / 0.790 ms, rounded on the page and marked ≈) |
| Scene supported maximum (Showcase) | 32,000 cubes | CUBE-FIELD-BENCH decision section |
| Bench host (Showcase) | AMD EPYC 9354P, 8 vCPU, medians | Both bench records' method sections |
| Cross-backend parity (Home caption, Showcase) | 58 contract tests, bitwise-identical physics | Pool contract suite (v0.2 Phase 2 record; inventory: contract + parity suites) |
| Validator bundle (Home bento, Features) | Valibot 1,560 B gzip vs Zod 23,471 B | VALIDATOR-SPIKE via FULL-STACK-INVENTORY (3,984 B min / 1,560 B gzip vs 81,779 / 23,471) |

Browser-evidence basis is stated on the Showcase page itself:
this repo's browser proofs run under SwiftShader software
rendering, the step-time figures are kernel measurements, and no
real-GPU frame rate is claimed anywhere on the site.

## Capability claims → shipped code

The Features page renders `apps/marketing/src/data/capabilities.ts`,
whose 22 entries each name the disposition and proving evidence
recorded in `docs/FULL-STACK-INVENTORY.md`:

- Foundation (8): multithreading (contract + parity suites,
  browser proof), TanStack Query 5.108.6, TanStack Router
  1.171.0, TanStack Table 9.3.1 + Virtual 3.14.32, TanStack Form
  1.33.6, Anime.js 4.5.0 (CI motion-engine guard), create-katalyst
  (scaffold-proof CI job), @swcstudio/ai.
- Adopted / built thin (5): @swcstudio/validation (Valibot 1.6.0,
  cross-runtime contract tests), the Start-on-Rsbuild server
  template (HTTP-proven under Node and Deno), @swcstudio/seo
  (client/SSR parity test), env validation (planted-secret test),
  @swcstudio/observability (planted-secret tests).
- Full-stack packages (9): @swcstudio/auth (11 contract tests),
  db (12 + Deno leg; SQLite via node:sqlite), storage (18 incl.
  traversal set), email (8; SMTP double over a real socket), jobs
  (17, injectable clock), cache (7), i18n (9), deploy (7;
  byte-equal vercel.json assertion), apps/reference (boot-proven
  over HTTP in CI).

Versions were read from the workspace manifests and the
inventory, not from memory. Nothing in the inventory is
recipe-only (HITL ruling 2), so no page labels a capability a
"recipe"; the docs' recipes document shipped code only, as the
inventory states.

## Behavioural claims → code + tests

| Claim | Where proven |
| --- | --- |
| The hero scene is stepped by the named pool `showcase-field` at 4,000 cubes | Browser proof (local build): HUD backend `pool`, pool counters move, HUD cubes read `4,000 × 4 steps`; the suite's LIVE_URL mode is the post-deploy re-verification |
| The signup form validates through @swcstudio/validation and records through the app's own endpoint | `tests/form.test.tsx` (client rejection without a fetch; 202 → recorded; network failure → honest error; 422 → endpoint issues surfaced); endpoint code in `apps/marketing/api/subscribe.ts` sharing `src/lib/subscribeSchema.ts` |
| GitHub stats fail open | `src/components/GitHubStats.tsx`: any fetch/parse failure leaves the plain repository link; no stale number is ever rendered |
| Docs examples compile against the documented APIs | `docs:check` in CI — 35/35 verifiable blocks verified at this phase's head |
| Reduced motion honoured; scene degrades gracefully | The scene package's degradation ladder (no-WebGL / no-WASM / no-worker rungs) + the apps' CSS pattern (JS-armed reveal only, so a reduced-motion or failed-animation visit still shows content). **Correction (PR #32 review round 2, F-14):** an earlier draft of this sweep claimed content is readable without JavaScript. The app is a client-rendered SPA on the EMP shell — content requires JavaScript, and no such claim stands. |

## Known unverified surface (stated, not hidden)

- **The live deployment itself.** The Vercel team account is
  suspended (see SUMMARY.md), so `/api/subscribe`'s live
  behaviour and the live build's scene run are **not yet
  verified**. The form's copy describes what the code does; the
  moment the deploy lands, the marketing suite's LIVE_URL run is
  the verification, and this sweep's behavioural rows for the
  endpoint become live-verified.
- **Docs hosting.** The Docs page links to the docs source in
  this repo and says the GitBook migration is Phase 5 — it does
  not claim a hosted docs site exists.
