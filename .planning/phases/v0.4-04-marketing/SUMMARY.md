# v0.4 Phase 4 — Marketing Website & Vercel Deploy (SPE-47617)

Status: **MERGED — PR #32 squash-merged to main as `5ead0b9`
(2026-12-13) under Ove's documented owner exception** (merge on
receipts; reviewer 4/5, driver 2/5, no 5/5 claimed — see the
merge close-out at the end of this summary). The site, the claims
sweep and the browser proof are complete and verified on merged
main. The live Vercel deploy (SPE-47639) remains **blocked on
the Vercel team account's billing state** (below) — that step is
the owner's alone and is still outstanding.

## What shipped

- **SPE-47637 — `apps/marketing`** (`2455b07`). A marketing
  website built with Katalyst itself: an EMP + Rspack app on the
  proven `apps/example` pattern (bundled per-entry federation
  runtime, Tailwind via PostCSS, Anybody, brand `@theme` tokens),
  reusing `@swcstudio/ui` ports and `packages/brand` assets.
  - **Home** — content-first hero (headline/CTA are the LCP; the
    scene lazy-loads after first paint), highlights marquee, the
    `@swcstudio/scene` stage at the cube-field bench's marketing
    tier (**4,000 cubes × 4 steps** — the bench's
    low-power/marketing count, chosen there for exactly this
    reuse; pooled ≈0.28 ms vs fallback ≈0.79 ms per beat), a
    capability bento, the ENGINE-BENCH numbers chapter, the
    launch-list form, a final CTA. Page structure follows the
    spectrumwebco-marketing rhythm (spine hero → eyebrow chapters
    → signup → final CTA) in Katalyst's charcoal + emerald.
  - **Features** — the committed capability matrix rendered from
    `src/data/capabilities.ts` (22 entries, each with its shipped
    surface and proving evidence).
  - **Showcase** — ENGINE-BENCH + CUBE-FIELD-BENCH tables with
    instruments named and the SwiftShader basis stated.
  - **Docs** — entry points to the docs set as it stands
    (Rspress source in-repo; GitBook is Phase 5).
  - **Community** — GitHub front door; the stats chip fails open
    (live counts when the API answers, plain link otherwise).
  - **The one real form** — launch-list signup validated through
    `@swcstudio/validation` against a schema shared with
    `api/subscribe.ts`, a serverless endpoint on the Phase 1
    server pattern (method check, validated body, structured
    JSON, issue paths/messages only). Signups record to the
    deployment's function log — stated in the sweep; no database
    is pretended. Endpoint failure is surfaced honestly in the UI.
  - Per-route heads from `@swcstudio/seo`; exactly one h1 per
    route; reduced-motion honoured via the scene ladder +
    JS-armed reveal. (The app is a client-rendered SPA — content
    requires JavaScript; corrected in PR #32 round 2, F-14.)
- **SPE-47638 — claims sweep** (this directory's
  `CLAIMS-SWEEP.md`). Every statement traced to the inventory or
  a bench record; two CI guards (`numbers.test.ts`,
  `capabilities.test.ts`) pin the figures and the surfaces. One
  overstatement was caught and fixed during the sweep (docs
  blocks: "every code block" → "every verifiable code block").
- **Browser proof** (`7e99892`). `tools/browser-proof` gains a
  marketing suite: the static server takes `APP_DIR`, the config
  routes `PROOF_SUITE=marketing`, and `LIVE_URL` runs the same
  spec against a deployment. Local run: all five routes (one h1
  each), pool verifiably engaged at 4,000 cubes (HUD backend +
  counters), click impulse through the pool, toggle ratio
  ≥1.25× in both runs taken (1.79 and 11.6 max/min across the two
  directions the SwiftShader harness produces — medians recorded
  in the receipts), zero console errors, desktop + mobile.

## Deploy (SPE-47639) — BLOCKED, precisely

Vercel auth exists and works for reads: CLI 59.10.0 on the VPS is
authenticated, `vercel project ls` lists the team's projects
(spectrum-web-co, ompos-web, kanbanos, …) under the
**swcstudiospace** team — the estate's only team. But project
creation fails:

```text
$ vercel link --yes --project katalyst-marketing
Error: Your account has been suspended. To reactivate your
subscription, add a valid payment method. (402)
Reactivate Pro: https://vercel.com/teams/swcstudiospace/settings/billing
```

The missing step is Ove's alone: **add a valid payment method to
the swcstudiospace team** (billing settings, URL above) to
reactivate the account. No `.vercel` link was written, no project
exists, and no deployment was made or simulated — the local
preview was never presented as live. The moment the account is
reactivated, the remaining steps are mechanical and need no code
change: `vercel link` → `vercel build` → `vercel deploy
--prebuilt --prod` from `apps/marketing` (its `vercel.json`
serves the verified `dist` with SPA rewrites + the COOP/COEP and
wasm headers), then the verification set: routes 200, the
`.wasm` asset at `application/wasm`, `POST /api/subscribe`
202/422 round-trips, and the marketing suite in `LIVE_URL` mode
against the production URL.

The app's deploy configuration ships in this PR regardless, so
the deploy is a pure account action + three commands when
unblocked.

## Proofs (this branch)

- App battery: `pnpm --filter @swcstudio/marketing` build 0,
  lint 0, typecheck 0, test 0 (16/16). Full uncached battery +
  `docs:check` (35/35 verifiable blocks) on the final head —
  recorded in the close-out addendum below.
- Browser proof (local build): marketing suite 2/2, zero console
  errors; receipts in `tools/browser-proof/artifacts/`
  (`marketing-receipt.json`).
- Screenshots (owner checkpoint, from the LOCAL build — the live
  set replaces them when the deploy lands):
  `marketing-desktop-hero.png`, `marketing-desktop-section.png`,
  `marketing-mobile.png` in the goal workspace files, plus copies
  in the harness artifacts.

## Gate

- PR: https://github.com/swcstudiospace/katalyst/pull/32
- CI + review state: recorded in the addendum at the end of this
  summary once the runs settle. The PR is left unmerged for
  Ove's ruling; no owner exception is assumed for this phase.

## Gate addendum (PR #32, recorded at head d3d178c)

- **CI:** all checks green on the final heads (build 22 + 24,
  docs-examples, scaffold-proof, motion-engine-guard,
  no-js-guard). One CI failure en route was a biome format miss
  in the numbers-record parser, fixed in 1d3aee4.
- **Review loop (worked in-session; the bot's own fixer cannot
  run — its runner reports the workspace untrusted):**
  - Round 1 (head 0ef82b2): reviewer 3/5, driver 2/5 — 9 findings
    (F-1 major + 8 minor), all fixed at root in de1ac3b.
  - Round 2 (head 1d3aee4): reviewer 4/5, driver 2/5 — F-1..F-9
    carried as outstanding verbatim (ledger headSha still the
    round-1 head: the stale-anchoring behaviour recorded on
    PR #31) + 5 new findings F-10..F-14, all fixed in a6bfb6a.
  - Round 3 (head 84842d4): reviewer 4/5, driver 2/5 — 14 carried
    + 3 new (F-15..F-17), all fixed in d3d178c.
  - Final reported gate state: **reviewer self-assessment 4/5,
    driver-computed 2/5 — below the 5/5 merge bar.** No exception
    has been granted for this phase; the PR is NOT merged and
    awaits the owner's ruling. A per-finding disposition with
    evidence is posted on PR #32.
- **Deploy (SPE-47639): BLOCKED at the platform, verbatim:**
  `vercel link` → "Your account has been suspended. To reactivate
  your subscription, add a valid payment method. (402)" for the
  swcstudiospace team. The CLI is authenticated (account
  govantarctica-7870) and reads work; no project was created and
  nothing was deployed. The unblock is a billing action only the
  owner can take; the remaining steps (link → build → deploy
  --prebuilt --prod → live verification incl. the WAF rate-limit
  rule for /api/subscribe) are mechanical and recorded in the
  hosting runbook. The checkpoint screenshots in the goal
  workspace are from the LOCAL build, labelled as such.

## Merge close-out (2026-12-13)

- **Ruling:** Ove, 2026-12-13 16:50 AEDT — "Merge PR #32 on its
  receipts (owner exception)." Recorded before merging on the PR
  (comment 7666991273) and on SPE-47617 (Linear comment
  b63eb159-d780-4a4f-bd2f-8bb5ec50977f), following the PR
  #22/#27/#31 pattern: receipts, gate state spelled out
  (reviewer self-assessment 4/5, driver-computed 2/5, capped by
  the known stale-anchoring behaviour), and explicitly no 5/5
  claimed.
- **Merge:** PR #32 squash-merged; merge commit
  `5ead0b9c5d003c8d33d5b21b1f1285f8bc4c8203` verified as main's
  tip.
- **Post-merge verification on merged main** (temp clone,
  uncached, per-step exit codes captured): `pnpm install
  --frozen-lockfile` 0; `turbo run build --force` 0 (23/23
  tasks); `turbo run lint --force` 0; `turbo run typecheck
  --force` 0; `turbo run test --force` 0 (45/45 tasks);
  `docs:check` 0 (11 pages, 39 blocks, 35/35 verifiable
  verified, 0 failed); scaffold proof 0; browser-proof
  marketing suite 0 (2 passed, zero console errors).
  Method note: the battery runs as the repo's own sequential
  turbo invocations — a single combined `turbo run build lint
  typecheck test` invocation lets `packages/deploy`'s on-disk
  template-output test race the `apps/start-rsbuild` build it
  reads (turbo declares no edge for that filesystem dependency);
  run combined, that one test fails on the missing `dist/`
  outputs. Sequential, all green.
- **Tracking:** SPE-47617, SPE-47637, SPE-47638 → Done.
  SPE-47639 stays In Progress, blocked on the billing fix.

## Deploy close-out (2026-12-17, SPE-47639 / SPE-51271)

- **Deploy landed.** The billing block is gone with the retired
  swcstudiospace account; the site is live at
  https://katalyst-marketing.vercel.app (project
  `katalyst-marketing`, team spectrumwebco1). Full record:
  `DEPLOY-RECORD.md` in this directory. SPE-47639 → Done.
- **Endpoint defect found live, fixed under SPE-51271.**
  `POST /api/subscribe` returned 500 on the live deployment:
  `api/subscribe.ts` imported the shared schema extensionless
  (`../src/lib/subscribeSchema`), which Node ESM cannot resolve.
  The app typecheck never saw it: the app tsconfig inherits the
  EMP base config's `moduleResolution: Bundler`, under which the
  extensionless specifier is legal, while the `api/` directory
  is compiled and run by Vercel as Node ESM — never bundled.
  Fix: the explicit `.js` specifier, plus a NodeNext compile
  gate for the api directory (`apps/marketing/tsconfig.api.json`)
  wired into the package `typecheck` script, so CI now compiles
  the function under the resolution rules it actually runs
  under. The held `vercel.json` rewrite-syntax fix (already live
  in the deployment) is committed in the same PR.
- **Remaining from the runbook:** the Vercel WAF rate-limit
  rule for /api/subscribe and the LIVE_URL browser-proof run,
  both at the SPE-51271 redeploy.
