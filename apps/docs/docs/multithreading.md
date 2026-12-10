---

title: Multithreading
description: One pool interface over native, worker, and fallback backends with benchmark-driven auto routing.
---

# Multithreading

`@swcstudio/multithreading` is one isomorphic TypeScript interface over the
Rust kernel core, with three backends behind it:

| Backend    | Where it runs | What it is                                                                                                   |
| ---------- | ------------- | ------------------------------------------------------------------------------------------------------------ |
| `native`   | Server only   | napi/rayon pool (`node` export condition)                                                                    |
| `worker`   | Browser       | Web Worker pool running the same kernels as WASM                                                             |
| `fallback` | Anywhere      | Pure-TS kernels on the caller's thread, chunked so cancellation and progress behave like the pooled backends |

With the default `backend: 'auto'`, a pool builds the environment's pool
backend plus the fallback and routes each call between them using the
measured Phase 4 benchmark table. A concrete `backend` builds exactly that
backend.

## PoolOptions

```ts
import { definePool } from '@swcstudio/multithreading'

definePool('images', {
  backend: 'auto', // or 'native' | 'worker' | 'fallback'
  threads: 8, // native backend: worker threads (default: CPU count)
  workerCount: 4, // worker backend (default: hardwareConcurrency, capped at 8)
  queueCapacity: 256, // submissions past this reject with QueueFullError
  sharedArrayBuffer: false, // worker only, and only under cross-origin isolation
})
```

Kernel semantics — ids, versions, parameter shapes, error behaviour — are the
Rust registry's and are mirrored, never re-invented, by every backend.

## Running kernels

`Pool.run` returns the result; `Pool.runDetailed` also reports the backend
that actually executed the call:

```ts
import { getPool } from '@swcstudio/multithreading'

const pool = getPool('images')
const outcome = await pool.runDetailed('filter.gt', new Float64Array([1, 5, 3]), {
  version: 1,
  params: [2], // kernel parameters, matching the kernel's typed shape
  backend: 'auto', // or 'pool' | 'fallback' to force a route
  preferPool: true, // auto-routing: keep light streaming work off the UI thread
  signal: AbortSignal.timeout(1000), // queued work cancels; running work stops at chunk boundaries
  onProgress: (fraction) => console.log(fraction), // 0..1 at chunk boundaries
})
console.log(outcome.result, outcome.backend)
```

`pool.stats()` returns measured counters (`threads`, `queueDepth`, `active`,
`submitted`, `completed`, `failed`, `cancelled`) that move only when jobs
move. `pool.close(drain?)` shuts the pool down — `drain: true` runs queued
jobs to completion, otherwise queued work is cancelled; later `run` calls
reject with `ClosedError`.

## Next steps

- [Pools](./pools) — `definePool`, `getPool`, and `closePool` in detail.
- [Hosting](./hosting) — which backend runs on which platform.
