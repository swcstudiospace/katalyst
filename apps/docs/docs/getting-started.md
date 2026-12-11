---

title: Getting Started
description: Install the workspace packages and run your first kernel.
---

# Getting Started

## Prerequisites

- Node.js 20.19+ or 22.12+ with pnpm 11 (see the repo root `engines`).
- A checkout of the Katalyst monorepo. In v0.3 the six library packages
  are publish-ready (`publishConfig.access: public`; no npm publish
  has been performed yet), so inside the monorepo apps consume them
  as `workspace:*` while the manifests are ready for a registry.
- React apps use the framework's React 19.3.1 (`react: ^19.3.1` peer)
  everywhere, including `apps/docs` (Rspress v2 requires React >= 19)
  — one React line, no isolation exception.

## Install

From the repo root, install once for all workspaces:

```bash
pnpm install
```

Then depend on the framework packages from your app:

```json
{
  "dependencies": {
    "@swcstudio/core": "workspace:*",
    "@swcstudio/react": "workspace:*",
    "@swcstudio/multithreading": "workspace:*"
  }
}
```

React apps also need the peer range `react@^19.3.1` and, for
[`useKatalystQuery`](./hooks), `@tanstack/react-query@5.108.6`.

The native backend is compiled Rust (napi). Server apps importing
`@swcstudio/multithreading` under the `node` export condition get it
automatically after `pnpm install`; nothing extra to download.

## Run your first kernel

`@swcstudio/multithreading` ships a lazily created shared pool path through
the named-pool registry. Define a pool once, then run kernels by id:

```ts
import { definePool, getPool } from '@swcstudio/multithreading'

definePool('default', { backend: 'auto' })

const pool = getPool('default')
const squares = await pool.run('map.square', new Float64Array([1, 2, 3, 4]))
console.log(squares) // Float64Array [1, 4, 9, 16]
```

Kernel payloads are one typed array (`Float64Array` or `Int32Array`), copied
once into the pool. Results are a fresh typed array — or `number`/`bigint`
for reductions such as `reduce.sum`.

Typed helpers cover the common kernels so you don't hand-write params:

```ts
import {
  filterGt,
  getPool,
  mapSquare,
  physicsIntegrate,
  reduceSum,
} from '@swcstudio/multithreading'

const pool = getPool('default')

await mapSquare(pool, new Float64Array([1, 2, 3])) // params: none
await filterGt(pool, new Float64Array([1, 5, 3]), 2) // params: [threshold]
await reduceSum(pool, new Float64Array([1, 2, 3])) // number for f64 input

// physics.integrate takes an 11-field record, not a raw array:
await physicsIntegrate(pool, new Float64Array(6 * 1000), {
  dt: 1 / 60,
  steps: 4,
  gravity: 9.8,
  damping: 0.05,
  attractor: 5.0,
  center: [0, 0, 0],
  bounds: [-10, 10],
  restitution: 0.7,
})
```

Want the executing backend too? Use `runDetailed`:

```ts
import { getPool } from '@swcstudio/multithreading'

const pool = getPool('default')
const outcome = await pool.runDetailed('sort.asc', new Float64Array([3, 1, 2]))
console.log(outcome.result, outcome.backend) // sorted array + 'native' | 'worker' | 'fallback'
```

## Errors worth knowing

Every failure is a typed `KatalystError` subclass — catch by class, not by
message:

```ts
import { CancelledError, getPool, QueueFullError } from '@swcstudio/multithreading'

const pool = getPool('default')
const controller = new AbortController()

try {
  await pool.run('map.square', new Float64Array([1, 2]), {
    signal: controller.signal,
  })
} catch (err) {
  if (err instanceof CancelledError) console.log('cancelled')
  if (err instanceof QueueFullError) console.log('pool saturated — retry later')
  throw err
}
```

Common cases: `UnknownKernelError` (wrong id/version), `TypeMismatchError`
(wrong typed-array dtype for the kernel — `physics.integrate` is f64-only),
`InvalidParamsError` (wrong param count/shape), `InvalidInputError` (e.g.
`reduce.min` on empty input), `ClosedError` (pool already closed),
`PoolNotFoundError` / `PoolAlreadyDefinedError` (registry misuse).

## Troubleshooting

- **`backend: 'native'` throws outside Node**: the native backend is
  server-only via the `node` export condition. Use `backend: 'auto'` or
  `'fallback'` in the browser, `'worker'` for the WASM worker pool.
- **`backend: 'worker'` throws in Node**: the worker backend ships in the
  `browser` export condition. Server code gets native + fallback.
- **Pool never parallelises small inputs**: that is routing, not a bug.
  Light kernels stay on the fallback at or below 1M elements; see
  [Multithreading](./multithreading) for the thresholds.

## Next steps

- [Hooks](./hooks) — `useKatalyst` and `useKatalystQuery` in components.
- [Multithreading](./multithreading) — backends and routing.
- [Pools](./pools) — named pools, `PoolsProvider`, and `useNamedPool`.
