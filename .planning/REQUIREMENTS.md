# Katalyst — Requirements (v0.1.0)

## Foundation

- R1. Katalyst lives in its own standalone git repository; no files from
  the parent `repos` repository are part of it.
- R2. The EMP base is imported and pinned on the `@empjs/share` v4 /
  Module Federation 2 line; the EMP version split (docs 3.0, cli 3.12.3,
  share 4.0.1) is recorded, not mixed silently.
- R3. A fresh clone builds with Turborepo, lints and formats with Biome,
  and typechecks and tests green. There is no Vite anywhere in the
  dependency tree (`grep -ri vite` over manifests and lockfile is clean,
  except documented exclusions in the decision log).
- R4. Deno is the runtime of record: framework tooling and the example app
  run under Deno, with EMP-under-Deno compatibility proven by the Phase 1
  spike (EMP CLI under Deno's Node-compat layer). The napi build pipeline
  may use Node tooling at build time only.

## Ecosystem integration

- R5. Every TanStack, Vercel and Rstack package is either integrated and
  exercised by a test or example, or listed in the decision log as
  excluded/deferred with a source-backed reason. Known exclusions:
  Next.js, Turbopack, SWR, TanStack AI, Rslint, Vercel platform services.
- R6. TanStack Start is attempted inside EMP (Phase 3 spike, timeboxed).
  If the spike fails, Start ships as a standalone Rsbuild app in the
  Turborepo and the failure + fallback are documented in the decision log.

## Multithreading

- R7. `packages/multithreading` builds via napi-rs v3 on the VPS
  (`napi build` exit 0) and its Rust tests pass (`cargo test` exit 0).
- R8. The pool passes functional and stress tests: bounded queue with
  backpressure surfaced (never silent drops), cooperative cancellation,
  panic-in-kernel becomes a rejected Promise (process stays alive), and
  pool create/destroy cycles do not leak (RSS returns to baseline).
- R9. Kernels are typed and pre-registered; data-parallel ops run over
  typed arrays with one N-API crossing per batch. Benchmarks are real
  (Criterion on the Rust side) — no hardcoded or simulated metrics.
- R10. `useKatalyst` is demonstrated in an example app with pending,
  success and error states, and the same contract test suite passes
  identically against all three backends (native, worker, fallback).

## Create command and Portfolio

- R11. The create command validates project name and target path
  (no path traversal, no shell interpolation, no overwriting a non-empty
  directory) and scaffolds a project that builds, lints, typechecks and
  tests green from the scaffold output alone.
- R12. The Portfolio project is created with that command (not
  hand-assembled) and verified green the same way.

## Ship rules

- R13. Every phase exists as a Linear issue with sub-issues, mirrored by
  a Notion page, before execution starts.
- R14. Merges to `main` are via PRs only, with all CI green. Greptile
  review is skipped per standing policy; this never weakens the CI rule.
## v0.2.0 — Showcase, Docs & Polish

- R15. A freshly scaffolded app's `pnpm run dev` serves the Katalyst
  showcase landing page (logo, Anybody typography, green-on-charcoal
  theme, install command, feature grid with multithreading as
  headline), verified by serve + HTTP receipts. The same showcase
  ships in the create-katalyst template.
- R16. Anime.js (4.x) is the single motion engine. Framer-motion is
  excluded from the tree, enforced by a CI grep guard (Ove's HITL
  decision, 2026-12-08). Motion follows the motion-playbook house
  rules: duration scale, playbook easings, scroll scrubbed never
  hijacked, content visible without JS, nothing rendered while idle.
- R17. The 3D Katalyst Engine (three.js 0.186.x, Anime.js spine via
  `animejs/adapters/three`) computes its particle field through a
  **named pool** on the Web Worker + WASM backend, with a telemetry
  HUD showing measured pool stats only. Backend toggle demonstrates
  the main-thread fallback; reduced-motion, no-WebGL and no-worker
  states land on a static, branded, fully readable hero.
- R18. Pools are first-class: `definePool` / `getPool` / `closePool`
  named-pool registry in `@swcstudio/multithreading` (define-once,
  typed errors, lazy creation, explicit disposal) and
  `PoolsProvider` / `useNamedPool` in `@swcstudio/react`. No new
  engine behaviour — v0.2 surfaces the Phase 4/5 engine.
- R19. A registered `physics.integrate` kernel (Rust + TS mirror)
  passes the cross-backend contract suite, and a Criterion benchmark
  receipt shows the pooled backend beating the fallback at the
  chosen particle count before the showcase claims it.
- R20. The Katalyst logo is produced from AI-generated artwork
  (Ove's HITL decision) with derived production assets (page lockup,
  favicon set, README banner). Anybody — the verified house
  "Greptile font" — is the default font in the showcase app, the
  template and the docs site (@font-face, display swap).
- R21. Tailwind CSS is preconfigured via PostCSS (no Vite plugin) in
  the app and template, with one shared @theme token layer designed
  before its consumers. `@swcstudio/ui` vendors a curated
  MagicUI/Aceternity subset ported to Anime.js, with a per-component
  provenance + exclusion ledger; the scaffold proof verifies
  scaffolded apps receive Tailwind + the component set working.
- R22. Documentation lives in an Rspress site (`@rspress/core` v2,
  `apps/docs` — Ove's HITL decision, overriding the Docusaurus in
  the original brief), Anybody-themed, covering getting started,
  the hooks, multithreading, the Pools guide, ecosystem packages
  and the runs-where matrix. The docs build + broken-link check
  run in CI.
- R23. TypeScript-only: no hand-written `.js`/`.mjs`/`.cjs` remains.
  The napi-rs generated loader is concealed behind a maintained
  TypeScript wrapper and treated as an internal build artifact
  (Ove's HITL decision). A CI guard over `git ls-files`, with a
  negative test, fails the build if hand-written JS reappears.
- R24. README.md carries a banner (logo + "Katalyst" in Anybody) and
  a substantial expansion: install command, quickstart, features,
  runs-where matrix summary, docs links, and the TS-only claim in
  its honest (wrapper) form.
- R25. Vercel hostability is proven at build-output depth (Ove's
  HITL decision): production dists of showcase + docs served
  locally with serve-and-curl receipts (including worker script and
  `.wasm` returning 200 with `application/wasm`), plus a documented
  deploy recipe. The browser path is transferables-only (no
  SharedArrayBuffer dependency); the native backend is claimed for
  Node/Deno servers only.
- R26. Ship rules (v0.2): every phase exists as a Linear issue with
  sub-issues, mirrored by a Notion page, before execution starts.
  Merges to `main` are via PRs only, gated on **Muse Code
  Review 5/5 AND all-green CI**. Greptile review stays skipped per
  standing policy; this never weakens the CI rule.

## v0.4.0 — Full Stack

- R27. A full-stack inventory artefact (`docs/FULL-STACK-INVENTORY.md`)
  maps every production Web App/Website capability to exactly one
  disposition (ALREADY_COVERED with the shipped package cited /
  ADOPT with the ecosystem package named / BUILD_THIN with the
  in-repo package sketched). Per Ove's HITL ruling (2026-12-11) no
  capability is dispositioned recipe-only as a substitute for code:
  everything listed ships as framework code.
- R28. One shared Standard Schema validator, chosen between Zod and
  Valibot on four recorded criteria (Standard Schema compatibility,
  TanStack Form adapter, Deno behaviour, bundle size), is wired into
  TanStack Form and the server endpoints and proven identical across
  client, server and Deno by cross-runtime contract tests.
- R29. The server template is productised from the proven
  `apps/start-rsbuild` pattern (SSR, server functions, API endpoints,
  middleware composition, health endpoint) and proven over HTTP
  under Node AND Deno. TanStack Start stays out of EMP
  (START-SPIKE verdict).
- R30. Thin builds ship with tests: an SEO/meta helper whose output
  is identical in the EMP client path and the SSR path (parity
  tests); env-config validation on the adopted validator;
  observability hooks (structured logging, error reporting) that
  are no-op-safe at zero config and redact secrets by default,
  proven by a planted-secret test.
- R31. The full-stack capabilities ship as framework code, each with
  CI proof via embedded/test adapters + contract tests: auth &
  sessions; database access/ORM & migrations; file upload &
  storage; transactional email; background jobs & queues; caching;
  i18n runtime; deployment targets. Recipes exist only as
  documentation around the shipped code, and the reference example
  app composing them is compile-verified in CI.
- R32. The GitBook migration manifest is generated from the real
  `apps/docs` tree + Rspress config in Phase 1, and a docs
  codeblock/example verification harness runs in CI from Phase 1
  onward (an example that does not compile against the current API
  is a defect).
- R33. The default page (`pnpm run dev` on `apps/example` and on a
  fresh scaffold) shows a centralised 3D object with surrounding
  cubes in charcoal grey + emerald green with Anybody typography:
  fade-in paragraphs on playbook timings, a features list driving
  cube formations via scroll-scrubbed (never hijacking) anime.js
  timelines, and click interactions. The cube field's physics is
  stepped by `physics.integrate` through the named pool
  `showcase-field`, with live telemetry (backend, threads, ms/step,
  cube count) and an honest pool-vs-fallback toggle; the shipped
  cube count is the one `CUBE-FIELD-BENCH.md` proves pool-worthy.
  Degradation ladder: worker → named fallback backend → static
  no-WebGL composition → full no-JS content; reduced-motion
  collapses animation; hidden/off-screen stops rendering; exactly
  one h1.
- R34. The 3D scene lives in a shared package (`packages/scene`)
  consumed by both the default page and the marketing site. The
  default page remains the create-katalyst template default and
  the scaffold proof passes with it.
- R35. A marketing website (`apps/marketing`) is built with
  Katalyst itself — Home, Features, Showcase, Docs entry points,
  Community/GitHub — reusing `@swcstudio/ui`, the @theme tokens
  and `packages/brand`. A claims sweep traces every statement to
  a shipped capability or a measurement. Per Ove's HITL ruling
  the site is deployed live to Vercel and the live URL verified;
  the browser pool path stays transferables-only (no
  SharedArrayBuffer assumption).
- R36. Documentation lives in GitBook form, **self-hosted on the
  VPS** (Ove's HITL ruling): content as in-repo markdown, a
  per-page parity checklist at 100% (second pass: nav diff +
  example compile results) before cutover, and `apps/docs` +
  Rspress removed in the same change. DECISIONS.md records the
  self-host choice and the exit ramp. CI never depends on the
  live GitBook service.
- R37. GitHub brand: a social preview image (1280×640) and a
  refreshed README banner, plus the GitBook logo/favicon set, are
  derived deterministically from `packages/brand`'s committed
  source (logo + Anybody wordmark lockup on charcoal) and wired
  into the README; the social-preview settings upload is recorded
  as an owner step and its source artefact is committed.
- R38. Ship rules (v0.4): every phase exists as a Linear issue
  with sub-issues, mirrored by a Notion page, before execution
  starts; every PR merges only at Muse Code Review 5/5 AND
  all-green CI (Greptile skipped); phase exits are verified on
  merged main with uncached CI; the milestone closes only after
  the SOTA audit register is closed and Linear/Notion are
  reconciled against git merge evidence.
