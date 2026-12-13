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

Which entry you import selects the backends on offer: the default entry
serves the fallback everywhere (asking it for `native` or `worker` throws
and points at the right entry); the `node` condition adds the napi/rayon
pool; the `browser` condition adds the WASM worker pool.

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
Rust registry's and are mirrored, never re-invented, by every backend. The
full per-kernel table lives in the [Kernel Reference](./api.md).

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

## Auto-routing thresholds

`decideRoute` (in `routing.ts`) applies the benchmark evidence per kernel
kind. An explicit per-call `backend: 'pool' | 'fallback'` always wins;
otherwise:

| Kernel kind                 | Constant (state elements)             | Behaviour                                                                                                                                                                          |
| --------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sort`                      | `SORT_POOL_MIN_ELEMENTS = 1_000_000`  | Pool at or above 1M elements (8-thread pool 26.2 ms vs 32.4 ms sequential at 1M; loses at 100k). Below → fallback.                                                                 |
| `map` / `reduce` / `filter` | `LIGHT_POOL_MIN_ELEMENTS = 1_000_000` | Fallback at or below 1M — sequential wins outright (255 µs vs ≥1.09 ms at 1M). Pool only _above_ 1M **and** with `preferPool: true` (the keep-the-UI-thread-unblocked case).       |
| `physics`                   | `PHYSICS_POOL_MIN_ELEMENTS = 60_000`  | Pool at or above 60,000 state elements (10,000 particles × 6), where pooled already wins 1.8× native / 2.6× WASM at steps = 4. Below → fallback (≤ 2.5 ms, dispatch not worth it). |
| `debug`                     | —                                     | Always pool: `debug.panic` exists to verify the pool's panic-to-error path.                                                                                                        |

```ts
import {
  LIGHT_POOL_MIN_ELEMENTS,
  PHYSICS_POOL_MIN_ELEMENTS,
  SORT_POOL_MIN_ELEMENTS,
} from '@swcstudio/multithreading'

console.log(SORT_POOL_MIN_ELEMENTS) // 1000000
console.log(LIGHT_POOL_MIN_ELEMENTS) // 1000000
console.log(PHYSICS_POOL_MIN_ELEMENTS) // 60000
```

The design point behind the physics constant is N = 100,000 particles at
steps = 4 (`ENGINE-BENCH.md`): native-4 runs the frame in 4.88 ms vs
20.74 ms fallback (4.3×), and the WASM kernel layer in 7.77 ms (2.7×) —
inside a 16.7 ms frame budget. Low-power tier: 50,000 particles.

## physics.integrate

The compute-dense kernel: interleaved state `[px,py,pz,vx,vy,vz]×N`
advanced by semi-implicit Euler substeps (softened central attraction +
gravity, rational damping, cube-bounds bounce). f64-only; the input is
never mutated. Use the typed helper — it flattens the 11-field record into
wire order via `physicsParamsArray`:

```ts
import { getPool, physicsIntegrate } from '@swcstudio/multithreading'

const pool = getPool('default')
const next = await physicsIntegrate(pool, new Float64Array(6 * 100_000), {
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

## Backpressure and cancellation

- **Backpressure**: `queueCapacity` (default 256, mirroring the Rust pool)
  bounds the queue. Submissions past it reject with `QueueFullError` — work
  is never silently dropped. Shed, retry, or raise the cap deliberately.
- **Cancellation**: pass an `AbortSignal`. Queued jobs are cancelled before
  they run; running jobs stop at their next chunk boundary and reject with
  `CancelledError`. (`sort.asc` is not interruptible mid-sort.)
- **Progress**: `onProgress` reports 0..1 at chunk boundaries — including on
  the fallback, which is chunked precisely so progress and cancellation
  behave like the pooled backends.
- **Shutdown**: `close()` cancels queued work; `close(true)` drains it.
  Close is idempotent.

## Next steps

- [Kernel Reference](./api.md) — every built-in kernel, parameter shape, and error code.
- [Pools](./pools.md) — `definePool`, `getPool`, and `closePool` in detail.
- [Hosting](./hosting.md) — which backend runs on which platform.
