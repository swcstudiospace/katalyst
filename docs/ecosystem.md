---
title: Ecosystem
description: The workspace packages around the multithreading core.
---

# Ecosystem

| Package                      | What it is                                                                                                                                                                                 |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@swcstudio/core`            | Framework core the example app and templates build on.                                                                                                                                     |
| `@swcstudio/react`           | React bindings: [`useKatalyst`](./hooks.md), `useKatalystQuery`, [`PoolsProvider`](./pools.md), and friends.                                                                                     |
| `@swcstudio/multithreading`  | The isomorphic pool interface: `Pool`, backends, kernels, and the named-pool registry.                                                                                                     |
| `@swcstudio/ai`              | AI package (v0.2).                                                                                                                                                                         |
| `@swcstudio/ui`              | Component layer: curated MagicUI + Aceternity ports on Anime.js (`./magic/*`, `./aceternity/*`, `./lib/anime`), Tailwind v4 tokens; peers `react ^19.3.1`, `animejs ^4`, `tailwindcss ^4`. |
| `@swcstudio/brand`           | Brand source of truth: logo artwork, derived icons/lockups, and tokens (`#10b050` on `#1d1e22`, Anybody).                                                                                  |
| `@swcstudio/create-katalyst` | Project scaffolder (`create-katalyst <name>`), dogfooded from this repo's own templates.                                                                                                   |

In v0.3 the six library packages are publish-ready
(`publishConfig.access: public`, versions at `0.1.0`; brand stays
workspace-private as the asset source of truth). No npm publish has
been performed yet — inside the monorepo, apps consume the packages
as `workspace:*` so versions move together rather than through a
registry. The [Getting Started](./getting-started.md) guide shows how
apps depend on them.

The Rust kernel core under `@swcstudio/multithreading` defines kernel
semantics once (ids such as `map.square` and `reduce.sum`, versions,
parameter shapes, error behaviour); every backend mirrors them.

## @swcstudio/multithreading

The isomorphic pool contract plus everything around it:

- **Pool surface** — `createPool`, `Pool` (`run` / `runDetailed` / `stats` /
  `close`), `AutoPool`, `FallbackPool`, `runFallbackKernel`.
- **Kernels** — `KERNELS`, `lookupKernel`, `dtypeOf`, `assertPayloadType`,
  `paramsFor`, and typed helpers (`mapSquare`, `mapScale`, `mapClamp`,
  `reduceSum`, `reduceProduct`, `reduceMin`, `reduceMax`, `filterGt`,
  `filterLt`, `filterEq`, `sortAsc`, `physicsParamsArray`,
  `physicsIntegrate`).
- **Routing** — `decideRoute`, `SORT_POOL_MIN_ELEMENTS`,
  `LIGHT_POOL_MIN_ELEMENTS`, `PHYSICS_POOL_MIN_ELEMENTS`.
- **Registry** — `definePool`, `getPool`, `hasPool`, `definedPoolNames`,
  `closePool`, `closeAllPools`, `namedPoolStats`, `registerPoolFactory`.
- **Errors** — `KatalystError` and subclasses (`QueueFullError`,
  `ClosedError`, `UnknownKernelError`, `InvalidParamsError`,
  `InvalidInputError`, `TypeMismatchError`, `CancelledError`,
  `PanickedError`, `PoolAlreadyDefinedError`, `PoolNotFoundError`).

See [Multithreading](./multithreading.md) for backends and routing, and
[Pools](./pools.md) for the registry.

## @swcstudio/react

Two entry points. `@swcstudio/react` is the app shell — `KatalystProvider`
(supplies the shared QueryClient conventions: 30 s freshness, one retry),
`createKatalystQueryClient` (same conventions as a standalone client), and
`isDevEnv`. `@swcstudio/react/multithreading` is the compute surface —
`useKatalyst`, `useKatalystQuery`, `payloadCacheKey`,
`PoolsProvider`/`useNamedPool`, plus the shared-pool primitives
(`ensureSharedPool`, `acquireSharedPool`, `releaseSharedPool`,
`peekSharedPool`) used by tests and advanced apps.

See [Hooks](./hooks.md) for the query hooks.

## @swcstudio/core

Framework core the example app and templates build on: the `Project` /
`PersonRow` domain types with `fetchProjects` (local async stand-in for a
network fetch, so routes never depend on an external service) and
`generateRows` (deterministic seeded row generator shared by the table and
virtual-list examples).

## @swcstudio/ai

Provider-agnostic facade over the Vercel AI SDK (v7 line): pass any
`LanguageModel` as `AiModel`, then `generate({ model, prompt, system? })`
for a single `GenerateResult`, or `stream(options)` for a
`ReadableStream<string>`. The package never reads API keys or the network
itself — the model instance owns that — so tests inject a mock model while
apps pass a real provider model.

## @swcstudio/brand and @swcstudio/create-katalyst

Brand is the visual source of truth: logo artwork, derived icons/lockups,
and the design tokens the docs site itself uses (mark green `#10b050` on
charcoal `#1d1e22`, Anybody typeface). `create-katalyst <name>` scaffolds a
new app from this repo's own templates — the fastest way to get the
`workspace:*` wiring, React 19.3.1 peers, and provider setup right.
