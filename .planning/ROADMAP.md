# Katalyst — Roadmap

## Milestone v0.1.0 — Framework Foundation

### Phase 1: Foundation

Standalone repo (done at program setup: local `main`, no GitHub remote —
name taken by the old archived repo). Import the EMP base and pin the
`@empjs/share` v4 / Module Federation 2 line. Wire pnpm workspaces,
Turborepo pipelines (build/lint/typecheck/test) and a root Biome config.
**Deno runtime-of-record compatibility spike:** prove the EMP CLI and the
example app run under Deno's Node-compat layer; the napi build pipeline
stays on Node tooling. Any hard incompatibility returns to Ove as a HITL
blocker, never a silent workaround.

### Phase 2: Ecosystem integration

Integrate TanStack Query, Router, Table, Form, Virtual and Devtools, each
exercised by an example route or test. Define the Rstack seam: EMP drives
federated apps; Rsbuild/Rslib build libraries; Rstest is the test runner;
Rsdoctor is dev-only analysis. Add the Vercel AI SDK as an optional
package and Geist fonts via CSS. Maintain the decision log recording every
exclude/defer with its source-backed reason (Next.js, Turbopack, SWR,
TanStack AI, Rslint, Vercel platform services; defers: TanStack DB/Pacer,
Rspress docs, @vercel/analytics).

### Phase 3: TanStack Start EMP integration spike

Timeboxed attempt to adapt `@tanstack/react-start/plugin/rsbuild` to
EMP's own plugin chain (`emp.config.ts` / `rsConfig()`), targeting server
functions, streaming SSR and HMR inside an EMP app. **Fallback (already
decided):** if the spike fails, Start ships as a standalone Rsbuild app
inside the Turborepo, federated with the EMP apps, and the spike outcome
is documented in the decision log.

### Phase 4: Multithreading Rust core

Pure-Rust kernel crate (no napi types). Dedicated rayon thread pool with
a bounded crossbeam-channel job queue, napi-rs v3 bindings
(per-Env class handles, ThreadsafeFunction for progress/results,
catch_unwind at the pool boundary, env-cleanup hooks). Typed,
pre-registered kernels plus typed-array batch operations
(map/reduce/filter/sort). Criterion benchmarks for the pool and each
kernel, including the crossover size below which main-thread execution
wins.

### Phase 5: Multithreading TS surface + useKatalyst hooks

Isomorphic TypeScript interface with three capability-detected backends:
native (napi/rayon, server-only export condition), browser (Web Worker
pool, Comlink-style RPC, WASM kernels from the same Rust kernel crate;
transferables by default, SharedArrayBuffer only as an opt-in behind
cross-origin isolation), and a main-thread chunked fallback.
`useKatalyst` (imperative) and `useKatalystQuery` (Suspense, React 19
`use()` over a cached promise) with a discriminated status union and
per-hook cleanup over a refcounted, app-singleton pool. One contract test
suite runs against all three backends with identical results.

### Phase 6: create-katalyst CLI

A `create-katalyst` package whose bin scaffolds new Katalyst projects
from templates dogfooded from this repo, with pinned versions, inherited
Turbo/Biome/Rstack wiring, and a runnable useKatalyst example. Project
name and target path are validated (no traversal, no shell interpolation,
no overwrite of a non-empty directory). CI gains a
scaffold-a-throwaway-app job that runs the scaffold's full pipeline.

### Phase 7: Portfolio scaffold

Create the Portfolio project with the create command, then verify it
builds, lints, typechecks, tests and runs green from the scaffold output
alone. Record the command output and exit codes as the acceptance
receipt. Portfolio content/design is a later program, not this milestone.

## Milestone v0.2.0 — Showcase, Docs & Polish

Planned by Ultrathink session `5ab1443b-521b-4a25-a16f-c78864209baf`
(status: planned). Full plan: `.planning/milestones/v0.2-PLAN.md`.
Ship rule for this milestone: PR merges require **Muse Code Review
5/5 AND all-green CI**; Greptile stays skipped per standing policy.

### Phase 1: Spikes & foundations

De-risk everything downstream, in parallel: (a) EMP TS-config spike —
can EMP 4.0.1 load `emp-config.ts`? Binary outcome recorded in
`.planning/research/EMP-TS-CONFIG-SPIKE.md`; it gates the config
dispositions in Phase 6. (b) Real-browser WASM proof — a Playwright run
loads the Phase 5 multithreading demo in Chromium and asserts the
**worker** backend actually runs (v0.1 proved kernel+protocol depth in
Node only; a real browser has never run it). (c) Brand foundation —
logo produced from AI-generated artwork (Ove's HITL call) with derived
production assets (SVG/PNG lockups, favicon set) + the Anybody
@font-face layer replacing Geist as the default font (Anybody is the
verified "Greptile font" from spectrumwebco-marketing). (d) Tailwind
via PostCSS in apps/example with one shared @theme token layer
(green/charcoal palette, Anybody, motion-playbook duration scale) —
proven by a production build before any consumer inherits it.
(e) `test-scaffold.mjs` converted to TypeScript, run under Deno.

### Phase 2: Named Pools API + Engine kernels

Surface pools as a first-class concept over the shipped engine — no
new engine behaviour. A minimal named-pool registry in
`@swcstudio/multithreading` (`definePool` / `getPool` / `closePool`,
define-once semantics with typed errors, lazy instantiation, measured
stats only) plus `PoolsProvider` / `useNamedPool` in `@swcstudio/react`
on the existing refcounted-singleton pattern. New registered kernel
`physics.integrate` (Rust registry + TS mirror + cross-backend contract
tests) sized for the Engine's particle field. **Benchmark gate:** a
Criterion receipt (`.planning/research/ENGINE-BENCH.md`) must show the
pooled backend beating the main-thread fallback at the chosen particle
count (~500k start) before Phase 3 proceeds — if the pool loses, the
particle count changes, not the story.

### Phase 3: Showcase + pooled 3D Engine

apps/example's first route becomes the Katalyst landing page:
three.js (0.186.x) stacked Engine — rotors/crown/cubes, green on
charcoal — driven by Anime.js 4.x via `animejs/adapters/three` on a
scroll-scrubbed spine timeline, following the motion-playbook house
rules. The particle field is computed through the named pool
"engine-field" on the Web Worker + WASM backend; a telemetry HUD shows
measured pool stats only. Controls: backend toggle (pool vs
main-thread), pause; honest fallbacks for reduced motion, no WebGL and
no worker. Then distilled into the create-katalyst template with
extended scaffold-proof assertions, so every scaffolded app gets the
showcase.

### Phase 4: @swcstudio/ui component layer

Entry gate: Tailwind proven in the template (Phase 3). A curated
subset of MagicUI + Aceternity UI components vendored as copy-in
source and **ported from framer-motion to Anime.js** (Ove's HITL
call: single motion engine), each passing vendoring gates — no
framer-motion or `next/*` imports left, palette remapped via the
shared @theme tokens, provenance + exclusion ledger recorded per
component. A CI grep guard keeps framer-motion out of the tree.

### Phase 5: Rspress documentation site

**Rspress** (`@rspress/core` v2 line, Rstack-native — Ove's HITL call,
overriding the Docusaurus in the original brief) as `apps/docs`, with
an Anybody theme in green/charcoal. Content freezes after the Phase 2
API: getting started + install, `useKatalyst` / `useKatalystQuery`
guides, multithreading concepts, the Pools guide, ecosystem package
pages, and the hosting runs-where matrix. Broken-link checking wired
into CI from the start.

### Phase 6: TS-only, README & hosting proof

Remaining JS conversions: start-rsbuild server to TS under Deno, EMP
configs per the Phase 1 spike outcome, and a **maintained TypeScript
wrapper concealing the generated napi loader** (Ove's HITL call —
`packages/multithreading/index.cjs` becomes an internal build artifact
behind the wrapper). `apps/start-spike` deleted (its evidence already
stands in `.planning/research/START-SPIKE.md` + `docs/DECISIONS.md`).
A CI no-JS guard over `git ls-files` (with a negative test) enforces
no hand-written JS. README gains a banner (logo + "Katalyst" in
Anybody) and a substantial expansion: install command, quickstart,
features with multithreading + pools as headline, runs-where matrix,
docs links. Vercel hosting proof at the locked depth:
**build-output verification** (serve-and-curl receipts against the
production dists, incl. worker script + `.wasm` 200 /
`application/wasm`) plus a documented deploy recipe — no live deploy.
Milestone close-out in STATE.md.

## Milestone v0.3.0 — React 19, Publish & Proof

Planned by gsd-poteto (HITL-locked 2026-12-10, Ove). Full plan:
`.planning/milestones/v0.3-PLAN.md`. Ship rule for this milestone:
PRs merge on **all-green CI only — review skipped** (Greptile and
Muse review both skipped, owner's call, superseding the v0.2
5/5 rule).

### Phase 1: React 19 upgrade

Migrate apps/example, apps/start-rsbuild, packages/react,
packages/ui and the create-katalyst template from React 18.2.0 to
the React 19.3.1 line (types ^19.3.3 / ^19.3.0), matching
apps/docs. Delete the docs React-isolation workaround. EMP
adapter resolved 2026-12-10 (Ove HITL: bundle React): the
`@empjs/libs-18` frameworkLib external is removed from
`apps/example/emp-config.ts` and the template copy — React 19 is
bundled per-entry, so there is no second React (null-dispatcher
failure mode, v0.1 Phase 5). Lockfile regen via `pnpm install`
required (host-side gate).

### Pre-phase: Showcase 3D redesign (after Phase 1 gate)

Remodel the default-page 3D object after the one in
spectrumwebco-marketing, per motion-playbook house rules, still
driven by Anime.js on the multithreading pool (`engine-field`,
100,000 × 4). Added 2026-12-10 (Ove HITL: rescope_3d); executes
after the Phase 1 gate so it verifies against a working React 19
bundled build. Spectrum extraction is host-side. Detail:
`.planning/phases/v0.3-PHASE-PLANS.md`.

### Phase 2: Publish readiness

The six library packages lose `private: true`, gain
`publishConfig.access: public`, and keep their `files` whitelists.
Apps and the scaffold template stay private. No npm publish in
this phase — publishing is an external action and waits for an
explicit go (prep-only HITL, 2026-12-10).

### Phase 3: TanStack DB + Pacer evaluation

Re-evaluate the v0.1 deferrals (`.planning/DECISIONS.md` entries:
DB beta/overlaps Query; Pacer beta utilities). Integrate only if
stable and non-overlapping; otherwise record a renewed deferral
with dated evidence.

### Phase 4: TanStack Start hardening

EMP integration verdict stands unless EMP/Start versions moved
(`.planning/research/START-SPIKE.md`). Harden the standalone
Rsbuild app at `apps/start-rsbuild` as the supported Start path.

### Phase 5: Engine v2 + SharedArrayBuffer production path

SAB plumbing already exists (transferable protocol `sab` kind;
`worker-pool.ts` honours `sharedArrayBuffer` only behind
`crossOriginIsolated`). This phase adds COOP/COEP hosting headers
and a real-browser SAB proof; particle field stays at the
ENGINE-BENCH design point (100,000 × 4) on pool `engine-field`.

### Phase 6: Docs expansion + live hosting proof

React-19 migration guide and React-docs-parity API expansion in
`apps/docs`; live Vercel deploy proof superseding the v0.2
build-output-only depth. The deploy itself is an owner action —
config and recipe land in-repo first (prep-only HITL, 2026-12-10:
no live deploy or npm publish this run).

### v0.3 progress (2026-12-10, gsd-poteto continuation)

- Pre-phase (Showcase 3D redesign): **code COMPLETE** — spectrum
  engine rig ported to `apps/example/src/engine/scene.ts` +
  byte-identical template copy (Katalyst green ink, owner HITL
  palette=katalyst_green). EngineScene contract, Anime.js spine,
  `engine-field` pool (100k × 4), HUD and fallbacks unchanged.
  Graph-proven against real three 0.186.1 (27 swarm / 3 rotors /
  19 crown, 8 instanced systems, one Points call, fixed DPR,
  dispose). Browser receipt: host-side (`tools/browser-proof`
  `pnpm proof:v03`).
- Phase 1 (React 19): edits landed; host gate pending — lockfile
  regen (`pnpm install`), full gates, single-React browser proof,
  jsx-runtime shim deletion after proof.
- Phase 2 (publish readiness): edits landed; host
  `npm publish --dry-run` pending. No publish (prep-only HITL).
- Phase 3 (DB + Pacer): **COMPLETE** — renewed dated deferral
  (owner HITL db_pacer=defer); `docs/DECISIONS.md` rows updated.
- Phase 4 (Start hardening): EMP verdict stands (pins unmoved);
  `apps/start-rsbuild` React-19 build/test is a host gate.
- Phase 5 (SAB): `/sab-probe` page + route (example + template),
  COOP=1 proof-server mode, `v03.spec.ts`, jsdom component test
  landed. Protocol-depth proof passed in-realm (WorkerPoolCore
  useSab=true over real WASM kernels, 100k × 4, 600k-element
  result). Real-browser COOP/COEP receipt: host-side
  (`pnpm proof:v03:sab`).
- Phase 6 (docs): Showcase Engine guide landed
  (`apps/docs/docs/showcase.md`, nav/sidebar/index wired);
  parity expansion continues; live deploy owner-gated.
- Cross-backend parity re-proven at the design point: bitwise
  EQUAL wasm vs fallback (N = 0/1/8192/100000); WASM 17.4 ms vs
  fallback 51.8 ms at 100k × 4.
- Ship rule unchanged: PR to `main` on all-green CI, review
  skipped; `muse-review.yml` removal is part of the v0.3 PR
  (host runbook: `.planning/phases/v0.3-HOST-RUN.md`).

## Milestone v0.4.0 — Full Stack

Planned by Ultrathink session `a649934b-0331-409f-bbed-8dba405b82f5`
(status: planned). Full plan: `.planning/milestones/v0.4-PLAN.md`.
Ship rule for this milestone: PR merges require **Muse Code Review
5/5 AND all-green CI**; Greptile stays skipped per standing policy.
Phase exits are verified on merged main with uncached CI.

Locked HITL decisions (Ove, 2026-12-11, via cards — these override
the plan's defaults; full record in `docs/DECISIONS.md`):

1. Milestone name: **v0.4.0 Full Stack**.
2. Scope line: **ship EVERYTHING listed as framework code** — the
   plan's "recipes for stateful" default is superseded. This ruling
   split the plan's Phase 1 into Phase 1 + Phase 2 below.
3. GitBook hosting: **self-hosted open-source GitBook on the VPS**
   (supersedes the plan's SaaS default).
4. Marketing site: **live deployment to Vercel is authorised** in
   this programme (supersedes the plan's recipe-only default).

### Phase 1: Full-Stack Foundation

The capability inventory as a committed artefact
(`docs/FULL-STACK-INVENTORY.md`) with a disposition per capability —
under the scope-line ruling every listed capability ships as
framework code (Phase 2), so dispositions are ALREADY_COVERED /
ADOPT / BUILD_THIN, never recipe-only. One Standard Schema validator
(Zod vs Valibot on four measurable criteria, recorded in
DECISIONS.md) integrated with cross-runtime contract tests (client,
server, Deno). The proven `apps/start-rsbuild` SSR + server-function
pattern productised as the framework's server template, proven over
HTTP under Node AND Deno. Thin builds: SEO/meta helper with
client/SSR output parity, env-config validation, observability
hooks with secret-redaction tests. The GitBook docs manifest is
generated and the docs example-verification harness enters CI.
Exit: all of the above merged; battery green on merged main
(uncached CI). Linear: SPE-47614.

### Phase 2: Full-Stack Capabilities

Every remaining capability shipped as framework code: auth &
sessions, database access/ORM & migrations, file upload/storage,
transactional email, background jobs/queues, caching, i18n runtime,
deployment targets. Stateful pieces are designed testable-in-CI —
embedded/test adapters plus contract tests; no capability's only
proof is a live external service. Capability recipes document the
shipped code, and a reference example app composes the capabilities
under CI compile verification. Linear: SPE-47615.

### Phase 3: Default Page & Scene Package

Measurement first: the cube-field bench
(`.planning/research/CUBE-FIELD-BENCH.md`) picks the shipped cube
count where the pooled backend decisively wins. `packages/scene`:
central brand-motif 3D object + surrounding cube field stepped by
`physics.integrate` through the named pool `showcase-field`,
formations, clamped click impulses, telemetry HUD, pool-vs-fallback
toggle. The redesigned default page composes it in `apps/example`
and the create-katalyst template (fade-in sections on playbook
timings, scroll-scrubbed formations, five-rung degradation ladder,
exactly one h1). Exit: browser proof + scaffold proof green on
main, then a HITL checkpoint card to Ove. Linear: SPE-47616.

### Phase 4: Marketing Website & Vercel Deploy

`apps/marketing`, built with Katalyst itself: Home, Features,
Showcase (measured multithreading numbers with provenance), Docs
entry points, Community/GitHub — reusing `@swcstudio/ui`, the
@theme tokens, `packages/brand` and `packages/scene`. The site is
a claims surface: a claims sweep traces every statement to a
shipped capability or a measurement before deploy. Per HITL
ruling 4 the site is deployed live to Vercel in this phase and
the live URL verified (transferables-only pool path). Linear:
SPE-47617.

### Phase 5: GitBook Migration & Brand

Brand kit: `packages/brand/derive.py` emits the GitHub social
preview (1280×640), refreshed README banner and the GitBook
logo/favicon set from the one committed source; README wired.
Documentation migrates from Rspress (`apps/docs`) to GitBook:
per-page parity checklist (from the Phase 1 manifest) at 100% on
a second pass, every example compile-verified. Per HITL ruling 3
GitBook is **self-hosted on the VPS** — this phase stands the
service up (deployment, patching ownership, uptime); content
stays as in-repo markdown and the exit ramp is recorded in
DECISIONS.md. `apps/docs` + Rspress are deleted in the same
change as the parity sign-off. Linear: SPE-47618.

### Phase 6: SOTA Closeout

A fresh SOTA audit over the whole v0.4 programme diff (findings
register with severity + FIX / ACCEPT-WITH-REASON verdicts;
remediation PRs through the same 5/5 gate), then records
reconciliation — Linear/Notion states checked against git merge
evidence — and the milestone marked complete. Linear: SPE-47619.


## v0.5.0 - Production Adapters (COMPLETE 2026-12-17)

Three adapter PRs, serialised so the review loop converges one at
a time; each merges only at Muse Code Review driver 5/5 +
all-green CI + no open review threads, no owner exception.
Sole deviation: PR #35 merged 2026-12-17 under a documented
owner exception (Ove, 2026-12-17 08:15 AEDT) after the review
machinery proved unable to produce a terminal verdict (see
V05-TAKEOVER.md); no 5/5 is claimed for it. Second deviation:
PR #36 merged 2026-12-17 under a FRESH owner exception (Ove,
2026-12-17 09:34 AEDT) after an independent review pass
created the findings register it never had; no 5/5 is
claimed for it either. PR #37 remains under the original
rule - no exception covers it.

- PR #35 - data adapters: Postgres, S3 and Redis production
  adapters for @swcstudio/db, @swcstudio/storage and
  @swcstudio/cache. MERGED 2026-12-17 under owner exception,
  squash commit d941514; CI repaired at root first (ee5daee,
  CI run 49908310914 all 6 checks SUCCESS); post-merge battery
  on main all exit 0 except one pre-existing multithreading
  progress-callback flake in the test leg (untouched package,
  15/15 on isolated reruns - recorded in V05-TAKEOVER.md).
- PR #36 - server adapters: jobs SQLite persistence, auth
  OIDC/RBAC/CSRF/rate-limit. MERGED 2026-12-17 under the
  fresh owner exception, squash commit 29524fb; independent
  review pass register on the PR (comment 7789681664): 16
  findings, 15 fixed at root with regression tests, 1
  contested accepted-with-reason; CI run 49933049836 all 6
  checks SUCCESS on final head cf48f75; post-merge battery
  on main all exit 0 except one pre-existing @swcstudio/react
  timing flake in the forced test leg (untouched package,
  isolated reruns 1 fail / 1 pass - recorded in
  V05-TAKEOVER.md, which also records further undispositioned
  Medium/Low findings from late-arriving reviewer reports,
  owed a follow-up pass).
- PR #37 - Engine scene (Catalytic Lattice). MERGED
  2026-12-17 under a fresh owner exception (Ove, 2026-12-17
  11:34 AEDT: fix-forward pass first, then #37 on the same
  pattern), squash commit 8c95424; independent review pass
  with the hard completeness checkpoint (register: PR
  comment 7792660749 - 1 High, 7 Medium, 15 Low;
  dispositions: comment 7793596998 - 22 fixed at root, 1
  accepted-with-reason, 0 undispositioned); CI run
  49964977961 all 6 checks SUCCESS on final head 291359f;
  post-merge battery on main all exit 0 except the known
  @swcstudio/react Suspense timing flake (untouched package,
  byte-identical pre/post merge, 15/15 on pre-#37 main -
  recorded in V05-TAKEOVER.md).
- Fix-forward pass on the 27 Medium/Low findings (owed from
  PR #36 late-arriving reviewer reports): MERGED
  2026-12-17 as PR #38 (jobs, squash 5e4778f) and PR #39
  (app template, squash c760389); register closed 26 fixed
  at root with regression tests, 1 accepted-with-reason, 0
  undispositioned. Linear SPE-51263 Done.

Programme complete: all three adapter PRs and the
fix-forward pass are on main. Every v0.5 merge was made
under a documented per-PR owner exception with no 5/5
claimed, because the Muse Review machinery cannot produce
a terminal verdict (defect owned by P-SPE-21). Full record:
.planning/V05-TAKEOVER.md.

Linear: milestone v0.5.0 Production Adapters on P-SPE-12,
parent SPE-51170, issues SPE-51171 (#35), SPE-51172 (#36),
SPE-51173 (#37). Takeover record: .planning/V05-TAKEOVER.md.

## Milestone v0.6.0 — Marketing Redesign (COMPLETE 2026-12-19)

Planned by Ultrathink session `4337c63d-8093-4cdd-b3bb-68050aa27994`
(status: planned, 2026-12-19). Full plan:
`.planning/milestones/v0.6-PLAN.md`. Spec:
`.planning/MARKETING-SITE-DESIGN-AUDIT.md` (owner palette ruling
2026-12-17 16:04 AEDT: spectrumwebco design language in Katalyst
charcoal + emerald, Anybody). Ship rule for this milestone: **all-green
CI**; Muse Code Review skipped per owner instruction 2026-12-19;
Greptile skipped per standing policy. Phase exits are verified on
merged main.

### Phase 1: Design audit spec (Wave 1)

Commit the marketing-site design audit spec: the spectrumwebco design
language (numbered chapters, hairline rows, scroll-scrubbed anime
motion, fixed blur-bar header/footer furniture, alternating spine)
rendered in Katalyst charcoal + emerald with Anybody; gap dispositions
G1-G14 (cut-corner plates and scanlines rejected; token sync; GitBook
association); feature-page architecture and verbatim example policy;
verification and deploy plan. Linear: SPE-51272 (sub SPE-52113).
Merged via PR #41 (7a0ec03).

### Phase 2: Feature pages (Wave 2)

`/features` becomes a hairline-row index over six per-area pages
(`/features/multithreading`, `/features/full-stack`,
`/features/data-interface`, `/features/scene-motion`,
`/features/server-deploy`, `/features/validation-dx`) covering the 22
capabilities; numbered eyebrows, fixed blur header, full footer, button
hover language, scrubbed anime motion, tone alternation, fluid display
type, proof badges, stage furniture, token sync; verbatim docs examples
with guard tests; SPA rewrites for the new routes. Linear: SPE-51274
(sub SPE-52114). Merged via PR #42 (d171796).

### Phase 3: GitBook association (Wave 3)

DOCS_SITE_URL wiring (`https://katalyst-docs.vercel.app`) in
`apps/marketing/src/lib/site.ts`; the in-app `/docs` route becomes an
overview page presenting the book's 11 pages as numbered chapter cards
(retiring GitHub-blob links); router + re-targeted tests;
`docs/SUMMARY.md` external Katalyst Website entry and `docs/README.md`
back-link; docs brand layer restyled to dark charcoal/emerald per HITL
2026-12-19 (`docs_theme=restyle to dark charcoal`). Wave 3 was
re-landed on a fresh branch off main (`feat/spe-51275-gitbook-association`)
with only the six semantic files from 21199c3, preserving PR #42's
formatter state; PR #43 closed as superseded. Linear: SPE-51275 (subs
SPE-52115, SPE-52116).

### Phase 4: Build, browser proof & production deploy (Wave 4)

Sequential battery (turbo build/lint/typecheck/test filtered to
`@swcstudio/marketing`) + root `docs:check` + manifest freshness;
Playwright browser proof against a local production build covering all
routes including the six `/features/<slug>` routes, Home scene
worker-pool engagement and zero console errors (screenshots + receipts);
production deploys of katalyst-marketing and katalyst-docs (HITL
2026-12-19: deploy both); live verification of both sites (routes 200,
COOP/COEP + wasm headers, docs pages render, two-way cross-links,
`POST /api/subscribe` 422/202). Linear: SPE-51279 (subs SPE-52117,
SPE-52118, SPE-52119).

### Phase 5: Code-quality SOTA audit & closeout

Whole-monorepo code-quality SOTA sweep (HITL 2026-12-19: whole
monorepo sweep): read-only audit across packages, apps, docs, tools,
scripts and crates; findings register `.planning/research/SOTA-AUDIT-V06.md`
with severity, file:line evidence and FIX / ACCEPT-WITH-REASON verdicts
(including the recorded @swcstudio/react Suspense timing flake);
root-cause fixes with regression tests; records reconciliation
(ROADMAP/STATE/Linear/Notion vs merge evidence) and milestone close.
Linear: SPE-52112 (subs SPE-52120, SPE-52121, SPE-52122).

## Milestone v0.7.0 — SOTA Hardening (IN PROGRESS, 2026-12-20)

Scope (HITL, Ove, 2026-12-19): all 90 deferred High + Medium findings of
the v0.6 register (`.planning/research/SOTA-AUDIT-V06.md`, Linear
SPE-52314), Highs first. Ship rule: PRs into main with a Muse 5/5 and
green CI. Linear project P-SPE-12, milestone "v0.7.0 SOTA Hardening".

### Phase 6: Review gate restoration (SPE-52528) — done

Muse Review re-enabled; PR #52 (Claude + DeepSeek legs, pin `d88edb35`)
merged `da3b4e6` under an owner waiver (driver 0/5: the diff adds two
API keys to a `pull_request` workflow, which the reviewer re-raised in
every round; fork heads excluded, no `pull_request_target`, fail-closed
pin-ancestry check). PR #28 superseded by #53 (template deltas), closed
by owner decision.

### Phase 7: SOTA remediation (SPE-52529..52534)

All 10 High findings fixed: #54 apps S1-S3, #55 multithreading contract
timeout (CI flake), #56 Rust CI job F1, #57 DB-01 + JOB-01, #58
CACHE-01, #59 UI-01 + UI-02, #60 MAIL-01. #55 and #56 merged at Muse 5/5;
#54, #57, #58, #59, #60 merged on green CI under an owner waiver
(2026-12-20) because the review hierarchy could not score any PR (Claude
credits exhausted; DeepSeek, Qwen, OpenRouter returned no verdict). The
18 Medium findings are fixed (#62 multithreading/react, #63 deploy, #64 db/jobs/email, #65 apps, #66 ui, #69 db/auth/storage, #70 react; merged under the standing owner waiver, HITL 2026-12-20), 1 partly (A-07); 61 remain. F2 (licence, High in the scout text) fixed in #68 with AGPL-3.0-only per the owner.

### Phase 8: Close-out (SPE-52535) — pending

Remaining: 61 Medium findings (and UI-03, rated High in the scout text); re-run Muse on #54/#57/#58/#59/#60/#62-#66
once review capacity is restored.

