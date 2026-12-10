---

title: Getting Started
description: Install the workspace packages and run your first kernel.
---

# Getting Started

## Prerequisites

- Node.js 20.19+ or 22.12+ with pnpm 11 (see the repo root `engines`).
- A checkout of the Katalyst monorepo. In v0.2 the packages are
  workspace-private, so apps consume them as `workspace:*`, not from a registry.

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

React apps also need the peer range `react@^18.2.0` and, for
[`useKatalystQuery`](./hooks), `@tanstack/react-query@5.108.6`.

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

## Next steps

- [Hooks](./hooks) — `useKatalyst` and `useKatalystQuery` in components.
- [Multithreading](./multithreading) — backends and routing.
- [Pools](./pools) — named pools, `PoolsProvider`, and `useNamedPool`.
