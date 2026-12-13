# Katalyst

![Katalyst banner: logo mark and wordmark in Anybody on charcoal](docs/assets/banner.png)

A high-performance, no-Vite React framework — an EMP (Rspack +
Module Federation 2) base with the TanStack, Vercel (Turborepo) and
Rstack ecosystems, Biome, Deno as the runtime of record, and a
ground-up napi-rs multithreading module with named thread pools and
the `useKatalyst` hook. Katalyst is the base for a future Portfolio
website, scaffolded by Katalyst's own create command.

## Locked stack

EMP + Rspack/MF2 · TanStack Query/Router/Table/Form/Virtual (+ Start via
EMP integration spike) · Turborepo · Rsbuild/Rslib/Rstest/Rsdoctor ·
Biome (sole lint/format) · Deno (runtime of record) · napi-rs v3 +
rayon (multithreading) · packages under `@swcstudio/*` · **no Vite**.

Every ecosystem verdict — include, exclude, defer, each with its
source — is recorded in [docs/DECISIONS.md](docs/DECISIONS.md). The
short version: no Vite anywhere, including transitive tooling;
TanStack Start fails inside EMP (the supported Start path is a
standalone Rsbuild app); Next.js is excluded as a competing
framework; Vercel platform services and analytics are hosting
decisions for the future Portfolio app, not framework dependencies.

## Install

The framework lives at
[github.com/swcstudiospace/katalyst](https://github.com/swcstudiospace/katalyst)
(v0.3 makes the `@swcstudio/*` packages publish-ready with public
`publishConfig`; until the first npm publish lands, scaffold from a
checkout):

```sh
pnpm install
pnpm --filter @swcstudio/create-katalyst build
node packages/create-katalyst/dist/cli.js my-app
```

This writes a workspace app at `apps/my-app` with framework
dependencies pinned to the exact versions in the framework lockfile.
For a sibling project outside the monorepo, pass `--dir` with
`--framework-path` pointing at the framework checkout. The template
is dogfooded from `apps/example` (see
[packages/create-katalyst/template/PROVENANCE.md](packages/create-katalyst/template/PROVENANCE.md));
how each layout resolves its framework deps is recorded in
[docs/DECISIONS.md](docs/DECISIONS.md) (Phase 6 entry).

## Quickstart

Pooled physics from a component. The pool is named and provided
once; the hook runs the `physics.integrate` kernel on the shared
field state and re-runs when its inputs change (payloads are
identity by reference — memoise them; `enabled: false` plus `run()`
for manual control):

```tsx
import { PoolsProvider, useKatalyst, useNamedPool } from '@swcstudio/react/multithreading'
import { physicsParamsArray } from '@swcstudio/multithreading'

export function App() {
  return (
    <PoolsProvider pools={[{ name: 'engine-field', options: { threads: 4 } }]}>
      <Field state={field} />
    </PoolsProvider>
  )
}

function Field({ state }: { state: Float64Array }) {
  const pool = useNamedPool('engine-field')
  const run = useKatalyst('physics.integrate', state, {
    pool,
    params: physicsParamsArray({
      dt: 1 / 60,
      steps: 4,
      gravity: 9.8,
      damping: 0.05,
      attractor: 5.0,
      center: [0, 0, 0],
      bounds: [-10, 10],
      restitution: 0.7,
    }),
  })
  if (run.status === 'pending') return <p>Integrating…</p>
  if (run.status === 'error') throw run.error
  return (
    <p>
      Backend {run.backend} in {run.durationMs?.toFixed(1)} ms
    </p>
  )
}
```

## Features

- **Multithreading with named pools (headline).** `@swcstudio/multithreading`
  owns the pool registry (`definePool` / `getPool` /
  `closeAllPools` in
  [packages/multithreading/src/pools.ts](packages/multithreading/src/pools.ts)),
  the kernel registry including `physics.integrate`
  ([packages/multithreading/src/kernels.ts](packages/multithreading/src/kernels.ts)),
  and three backends: native napi (rayon), browser Worker + WASM,
  and a main-thread fallback. Routing sends `physics.integrate` to
  the pool from 10,000 particles up
  (`PHYSICS_POOL_MIN_ELEMENTS = 60_000` in
  [packages/multithreading/src/routing.ts](packages/multithreading/src/routing.ts)).
  `@swcstudio/react/multithreading` adds `useKatalyst`,
  `useKatalystQuery`, `PoolsProvider` and `useNamedPool`
  ([packages/react/src/multithreading.ts](packages/react/src/multithreading.ts)).
- **Measured, not claimed.** At the showcase design point
  (N = 100,000 particles, steps = 4) the pooled backend beats the
  fallback **4.3×** on native-4 threads and **2.7×** on the WASM
  kernel layer — full method and tables in
  [.planning/research/ENGINE-BENCH.md](.planning/research/ENGINE-BENCH.md).
  The browser Worker + WASM path is proven in a real Chromium
  (heavy sort on `worker`, light map on the fallback by design,
  zero console errors) — see
  [.planning/research/REAL-BROWSER-PROOF.md](.planning/research/REAL-BROWSER-PROOF.md)
  and [tools/browser-proof](tools/browser-proof).
- **Showcase.** `apps/example` exercises the whole surface: the
  pooled particle Engine
  ([src/engine/particleField.ts](apps/example/src/engine/particleField.ts),
  100k particles × 4 substeps on the `engine-field` pool), the
  multithreading demo page
  ([src/pages/MultithreadingPage.tsx](apps/example/src/pages/MultithreadingPage.tsx)),
  and the TanStack table/form/virtual demos
  ([src/pages](apps/example/src/pages)).
- **Docs.** Decisions live in [docs/DECISIONS.md](docs/DECISIONS.md);
  measurement reports live in [.planning/research](.planning/research).
  The documentation lives in the [docs](docs) tree in GitBook form
  (markdown + `SUMMARY.md`), built with HonKit — the open-source
  GitBook toolchain — and self-hosted on the project VPS
  (deployment: [infra/gitbook](infra/gitbook)); every code example
  in it is compile-verified by `pnpm docs:check`.

## Runs where

| Surface                             | Where it runs                | Multithreading backend                               |
| ----------------------------------- | ---------------------------- | ---------------------------------------------------- |
| Docs site (`docs/`, GitBook/HonKit) | Self-hosted on the project VPS | None — static output                                 |
| Showcase (`apps/example` SPA)       | Static hosting, incl. Vercel | Browser WASM + Worker only — no `.node` in a browser |
| Native pool (napi `.node` binding)  | Node / Deno servers only     | Never claimed for Vercel browser or edge contexts    |

Vercel proof depth is build-output verification plus
serve-and-curl receipts against the production dists (worker
script and `.wasm` emission, correct MIME, 200s) with a documented
deploy recipe. A live deployment on the owner's Vercel account is
an owner decision, not a framework claim.

## Contributing and verification

Local pipeline (same steps CI runs):

```sh
pnpm install --frozen-lockfile && pnpm build && pnpm lint && pnpm typecheck && pnpm test
```

Plus the scaffold proof
(`pnpm --filter @swcstudio/create-katalyst test:scaffold`, Deno
2.9.6), the TS-only guard (`sh scripts/check-no-js.sh`), and the
single-motion-engine guard (`sh scripts/check-no-framer-motion.sh`)
— see [.github/workflows/ci.yml](.github/workflows/ci.yml).
Task orchestration is Turborepo (`turbo run` per root script).

Merge rule (v0.3, owner's call): every PR merges with all-green CI;
code review is skipped (Greptile and Muse review both skipped for
this milestone). Brand assets are derived,
never hand-edited — re-run `python3 packages/brand/derive.py`
(see [packages/brand/README.md](packages/brand/README.md)).

## Status

v0.1.0 Framework Foundation and v0.2.0 Showcase, Docs & Polish are
complete; v0.3.0 (React 19, publish readiness, Engine v2/SAB, docs
expansion, live hosting proof) is in progress. Planning lives in
`.planning/` — start with [.planning/ROADMAP.md](.planning/ROADMAP.md);
current pinned versions are under "Pinned versions" in
[.planning/STATE.md](.planning/STATE.md).
