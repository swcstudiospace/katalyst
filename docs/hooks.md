---
title: Hooks
description: Run kernels from React with useKatalyst and useKatalystQuery.
---

# Hooks

`@swcstudio/react/multithreading` runs kernels from components against a
refcounted app-singleton shared pool. Both hooks default to that pool; pass
`pool` to inject your own (tests, advanced apps) or `poolOptions` for the
shared pool (first mount wins while it lives).

Both hooks need the app wrapped in a QueryClient provider — the framework's
`KatalystProvider` (from `@swcstudio/react`) supplies the shared conventions
(30 s freshness, one retry), or pass your own client:

```tsx
import { KatalystProvider } from '@swcstudio/react'

export function App({ children }: { children: React.ReactNode }) {
  return <KatalystProvider>{children}</KatalystProvider>
}
```

Payload identity is by reference: memoise the typed array (or accept a
re-run on every render). Changing the kernel id, payload reference, or
options re-runs the kernel.

## useKatalyst

Runs a kernel and returns a discriminated status union plus `progress` and a
manual `run`:

```tsx
import { useKatalyst } from '@swcstudio/react/multithreading'

function Squares({ values }: { values: number[] }) {
  const { status, data, error, backend, durationMs, progress, run } = useKatalyst(
    'map.square',
    new Float64Array(values),
  )

  if (status === 'pending') return <p>Computing… {Math.round(progress * 100)}%</p>
  if (status === 'error') return <p>Failed: {error.message}</p>
  if (status === 'success') {
    return (
      <p>
        {String(data)} via {backend} in {durationMs}ms <button onClick={run}>Re-run</button>
      </p>
    )
  }
  return null // idle
}
```

The status union:

| `status`    | `data`         | `error` | `backend`     | `durationMs` |
| ----------- | -------------- | ------- | ------------- | ------------ |
| `'idle'`    | `null`         | `null`  | `null`        | `null`       |
| `'pending'` | `null`         | `null`  | `null`        | `null`       |
| `'success'` | `KernelResult` | `null`  | `BackendKind` | `number`     |
| `'error'`   | `null`         | `Error` | `null`        | `null`       |

Narrow on `status` — `data` is non-null exactly when `status === 'success'`,
and `backend` names the backend that actually executed the call
(`'native' | 'worker' | 'fallback'`).

Options (`UseKatalystOptions`) extend `RunOptions` minus `signal` and
`onProgress`, and add:

- `pool` / `poolOptions` — pool injection or shared-pool creation options.
- `enabled` — auto-run on mount and when inputs change (default `true`).
  With `enabled: false` the hook stays `'idle'` until `run()` is called.
- `suspense` — throw the pending promise to the nearest `<Suspense>`
  boundary and failures to the error boundary instead of returning the
  status union. A mount-time choice; Suspense runs are cached by
  `cacheKey` and shared between consumers.
- `cacheKey` — override the default [`payloadCacheKey`](#payloadcachekey).

Each state-path run is aborted on unmount or input change; only the latest
run can settle the hook. No state is ever set after unmount.

```tsx
import { Suspense } from 'react'
import { useKatalyst } from '@swcstudio/react/multithreading'

function SquaresSuspense({ values }: { values: number[] }) {
  const { data } = useKatalyst('map.square', new Float64Array(values), {
    suspense: true,
  })
  return <p>{String(data)}</p>
}

export function Page(props: { values: number[] }) {
  return (
    <Suspense fallback={<p>Computing…</p>}>
      <SquaresSuspense {...props} />
    </Suspense>
  )
}
```

Note the lifetime difference: the state path aborts per-hook on unmount,
while Suspense runs are shared cached promises and are _not_ aborted on
unmount.

## useKatalystQuery

The TanStack Query bridge: a Suspense-aware query whose `queryFn` runs the
kernel on a pool. It suspends while pending, throws failures to the error
boundary, and resolves `data` to the full `RunOutcome` (result plus executing
backend). TanStack's own `AbortSignal` is wired into the run, so query
cancellation cancels the kernel.

```tsx
import { useKatalystQuery } from '@swcstudio/react/multithreading'

function Total({ values }: { values: number[] }) {
  const { data } = useKatalystQuery('reduce.sum', new Float64Array(values))
  return (
    <p>
      {String(data.result)} via {data.backend}
    </p>
  )
}
```

Options (`UseKatalystQueryOptions`) extend `RunOptions` minus `signal`, and
add `pool` / `poolOptions` plus query-level overrides: `queryKey` (default
`['katalyst', kernelId, version, params, payloadKey]`), `payloadKey`, and
`staleTime`.

Equal payloads share a cache entry; different payloads never collide
silently, because the default key includes the content hash (see below).
Override `queryKey` only when you need cross-kernel grouping; override
`payloadKey` only when you hold a cheaper identity (e.g. a content hash you
already computed).

```tsx
import { physicsParamsArray } from '@swcstudio/multithreading'
import { useKatalystQuery } from '@swcstudio/react/multithreading'

// Custom freshness for an expensive physics frame:
const state = new Float64Array(6 * 100_000) // interleaved particle state, stride 6
const { data } = useKatalystQuery('physics.integrate', state, {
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
  staleTime: 60_000,
})
```

`useKatalystQuery` is `useSuspenseQuery` underneath, so the component must
sit under a `<Suspense>` boundary _and_ a QueryClient provider
(`KatalystProvider`).

## payloadCacheKey

The documented payload-identity strategy for caches and query keys:

```ts
import { payloadCacheKey } from '@swcstudio/react/multithreading'

const key = payloadCacheKey('map.square', 1, undefined, new Float64Array([1, 2]))
```

Same kernel id, version, params, and payload bytes produce the same key, so
Suspense caches and query keys stay stable across renders.

Use it when building your own cache layer around `pool.run` / `pool.runDetailed`:

```ts
import { getPool } from '@swcstudio/multithreading'
import { payloadCacheKey } from '@swcstudio/react/multithreading'

const cache = new Map<string, unknown>()
const pool = getPool('default')
const payload = new Float64Array([1, 2])
const key = payloadCacheKey('map.square', 1, undefined, payload)
cache.set(key, await pool.run('map.square', payload))
```

## Next steps

- [Multithreading](./multithreading.md) — what `backend` and `durationMs` mean.
- [Pools](./pools.md) — scoping pools to a subtree instead of the singleton.
