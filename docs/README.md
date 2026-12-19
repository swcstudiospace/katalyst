---
title: Katalyst
description: Isomorphic multithreaded compute for React — one pool interface over native, worker, and fallback backends.
---

# Katalyst

One pool interface over three backends: a native rayon pool on the server,
a Web Worker pool running the same Rust kernels as WASM in the browser, and a
pure-TS fallback that keeps kernel semantics on the caller's thread.

**Website:** the [Katalyst marketing site](https://katalyst-marketing.vercel.app) — feature tour, showcase and launch list.

```ts
import { getPool } from '@swcstudio/multithreading'

const pool = getPool('default')
const total = await pool.run('reduce.sum', new Float64Array([1, 2, 3]))
```

## What it is

- **One `Pool` contract** (`run`, `runDetailed`, `stats`, `close`) implemented
  by every backend, so kernel code never changes between server and browser.
- **One kernel registry**, mirrored from the Rust core (`crates/kernels`):
  `map.*`, `reduce.*`, `filter.*`, `sort.asc`, `debug.panic`, and
  `physics.integrate` — all at version 1.
- **Benchmark-driven auto-routing**: with the default `backend: 'auto'` each
  call is routed between the pool backend and the fallback using measured
  thresholds, not guesses.
- **React bindings** (`useKatalyst`, `useKatalystQuery`, `PoolsProvider`,
  `useNamedPool`) over a refcounted app-singleton shared pool.

## The three backends

| Backend    | Where it runs | What it is                                                                                                   |
| ---------- | ------------- | ------------------------------------------------------------------------------------------------------------ |
| `native`   | Server only   | napi/rayon pool (`node` export condition)                                                                    |
| `worker`   | Browser       | Web Worker pool running the same kernels as WASM                                                             |
| `fallback` | Anywhere      | Pure-TS kernels on the caller's thread, chunked so cancellation and progress behave like the pooled backends |

With `backend: 'auto'` a pool builds the environment's pool backend plus the
fallback and routes each call between them. A concrete `backend` builds
exactly that backend. [Multithreading](./multithreading.md) covers the routing
thresholds; [Hosting](./hosting.md) covers where each backend runs.

## Kernels at a glance

| Kernel              | Params          | Returns                         |
| ------------------- | --------------- | ------------------------------- |
| `map.square`        | —               | Squared elements                |
| `map.scale`         | `factor`        | Elements × factor               |
| `map.clamp`         | `min, max`      | Elements clamped to `[min,max]` |
| `reduce.sum`        | —               | `number` (f64) / `bigint` (i32) |
| `reduce.product`    | —               | `number` (f64) / `bigint` (i32) |
| `reduce.min/max`    | —               | Extreme element (empty → error) |
| `filter.gt/lt/eq`   | `threshold`     | Matching elements, order kept   |
| `sort.asc`          | —               | Ascending sort (NaN last, f64)  |
| `debug.panic`       | —               | Always panics (pool path check) |
| `physics.integrate` | 11-field record | Advanced particle state         |

Payloads are one typed array (`Float64Array` or `Int32Array`); results are a
fresh typed array — or `number`/`bigint` for reductions.

## Guide map

- New here? Start with [Getting Started](./getting-started.md).
- Running kernels from components? Read [Hooks](./hooks.md).
- How execution is routed? See [Multithreading](./multithreading.md).
- Sharing pools by name? See [Pools](./pools.md).
- The 3D landing stage and its pool contract? See [Showcase Engine](./showcase.md).
- What lives where? See [Ecosystem](./ecosystem.md).
- Where each backend runs? See [Hosting](./hosting.md).
