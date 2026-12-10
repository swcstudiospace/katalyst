---

title: Pools
description: Named pools with definePool, getPool, and closePool, plus PoolsProvider and useNamedPool for React subtrees.
---

# Pools

Named pools let one process (or one React subtree) share several pools with
different options. The registry has three operations: define, get, close.

## definePool / getPool / closePool

```ts
import {
  closeAllPools,
  closePool,
  definedPoolNames,
  definePool,
  getPool,
  hasPool,
  namedPoolStats,
} from '@swcstudio/multithreading'

definePool('images', { backend: 'auto', workerCount: 4 })
definePool('physics', { backend: 'native', threads: 8 })

if (hasPool('images')) {
  const pool = getPool('images') // created on first access through the registered factory
  await pool.run('map.square', new Float64Array([1, 2]))
}

console.log(definedPoolNames()) // ['images', 'physics'] in definition order
console.log(namedPoolStats()) // per-pool PoolStats, null for never-instantiated pools

await closePool('physics') // closes and removes the definition; drain = true to finish queued work
await closeAllPools() // closes everything; the registry is cleared even if one close rejects
```

Rules to remember:

- `definePool` only registers options — no pool instance exists until the
  first `getPool`. Defining an existing name throws
  `PoolAlreadyDefinedError`; getting an unknown name throws
  `PoolNotFoundError`.
- `closePool(name, drain?)` closes the pool and removes the definition, so
  the name can be redefined afterwards.
- Advanced setups can swap instantiation through `registerPoolFactory`;
  the registry then creates named pools through the custom factory.

## PoolsProvider and useNamedPool

`PoolsProvider` defines a set of named pools for a React subtree and closes
them when the last provider using them unmounts (after a 250 ms grace period
that survives StrictMode remounts and quick route changes):

```tsx
import { PoolsProvider, useNamedPool } from '@swcstudio/react/multithreading'

function Gallery() {
  const pool = useNamedPool('images') // throws PoolNotFoundError without a provider
  // ... run kernels on pool
}

export function App() {
  return (
    <PoolsProvider pools={['images', { name: 'physics', options: { backend: 'native' } }]}>
      <Gallery />
    </PoolsProvider>
  )
}
```

Each entry of `pools` is a name or a `{ name, options }` pair
(`PoolDefinition`). Definitions happen during render on purpose, so a
child's first `useNamedPool` already resolves. A name that is already defined
— by an ancestor provider or manually via `definePool` — is borrowed, never
redefined, and never closed by the provider; only provider-defined pools are
closed on unmount. Lifetime is refcounted across providers.

## Next steps

- [Hooks](./hooks) — the shared singleton behind `useKatalyst`.
- [Ecosystem](./ecosystem) — where the registry implementation lives.
