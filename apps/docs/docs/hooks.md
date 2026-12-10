---

title: Hooks
description: Run kernels from React with useKatalyst and useKatalystQuery.
---

# Hooks

`@swcstudio/react/multithreading` runs kernels from components against a
refcounted app-singleton shared pool. Both hooks default to that pool; pass
`pool` to inject your own (tests, advanced apps) or `poolOptions` for the
shared pool (first mount wins while it lives).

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

Options (`UseKatalystOptions`) extend `RunOptions` minus `signal` and
`onProgress`, and add:

- `pool` / `poolOptions` — pool injection or shared-pool creation options.
- `enabled` — auto-run on mount and when inputs change (default `true`).
- `suspense` — throw the pending promise to the nearest `<Suspense>`
  boundary and failures to the error boundary instead of returning the
  status union. A mount-time choice; Suspense runs are cached by
  `cacheKey` and shared between consumers.
- `cacheKey` — override the default [`payloadCacheKey`](#payloadcachekey).

Each state-path run is aborted on unmount or input change; only the latest
run can settle the hook.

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

## payloadCacheKey

The documented payload-identity strategy for caches and query keys:

```ts
import { payloadCacheKey } from '@swcstudio/react/multithreading'

const key = payloadCacheKey('map.square', 1, undefined, new Float64Array([1, 2]))
```

Same kernel id, version, params, and payload bytes produce the same key, so
Suspense caches and query keys stay stable across renders.

## Next steps

- [Multithreading](./multithreading) — what `backend` and `durationMs` mean.
- [Pools](./pools) — scoping pools to a subtree instead of the singleton.
