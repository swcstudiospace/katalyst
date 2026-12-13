---
title: Kernel Reference
description: Every built-in kernel, its typed parameter shape, return type, and error behaviour — mirrored from the Rust registry.
---

# Kernel Reference

The registry is the Rust crate's (`crates/kernels/src/ops.rs`); the
TypeScript table in `@swcstudio/multithreading` (`KERNELS`) mirrors it
one-for-one and validates every call before dispatch. The cross-backend
contract suite fails if the two ever drift. All built-in kernels are
version 1 — `RunOptions.version` defaults to 1.

## Conventions

- **Payloads** are `Float64Array` (f64) or `Int32Array` (i32). A kernel
  accepts only the element types listed below; anything else rejects with
  `TypeMismatchError` before dispatch.
- **Results** are fresh typed arrays (`map` / `filter` / `sort`), a
  `number` (f64 reduces, `reduce.min` / `reduce.max`), or a `bigint`
  (i32 `reduce.sum` / `reduce.product` — Rust accumulates in i64 and the
  full precision crosses the boundary). The input is never mutated.
- **Parameters** are positional numbers with an exact count; a wrong
  count rejects with `InvalidParamsError`. Use the typed helpers below —
  they encode the shapes so the compiler catches mistakes first.

## map

| Kernel       | Params       | Semantics                                                                             |
| ------------ | ------------ | ------------------------------------------------------------------------------------- |
| `map.square` | —            | Square every element (`x * x`).                                                       |
| `map.scale`  | `factor`     | Multiply by `factor`. i32 results truncate toward zero and saturate at the i32 range. |
| `map.clamp`  | `min`, `max` | Clamp every element into `[min, max]`.                                                |

Accepts f64 and i32; returns the same element type as the payload.

```ts
import { getPool, mapClamp, mapScale, mapSquare } from '@swcstudio/multithreading'

const pool = getPool('default')
const squares = await mapSquare(pool, new Float64Array([1, 2, 3])) // [1, 4, 9]
const scaled = await mapScale(pool, new Int32Array([1, 2]), 3) // Int32Array [3, 6]
const clamped = await mapClamp(pool, new Float64Array([-2, 0.5, 9]), 0, 1) // [0, 0.5, 1]
```

## reduce

| Kernel           | Params | f64 result | i32 result                |
| ---------------- | ------ | ---------- | ------------------------- |
| `reduce.sum`     | —      | `number`   | `bigint` (i64 accumulate) |
| `reduce.product` | —      | `number`   | `bigint` (i64 accumulate) |
| `reduce.min`     | —      | `number`   | `number`                  |
| `reduce.max`     | —      | `number`   | `number`                  |

`reduce.min` / `reduce.max` reject with `InvalidInputError` on empty
input; sum and product return the identity (0 / 1) for empty arrays.

```ts
import { getPool, reduceMax, reduceMin, reduceProduct, reduceSum } from '@swcstudio/multithreading'

const pool = getPool('default')
const total = await reduceSum(pool, new Float64Array([1, 2, 3])) // 6 (number)
const big = await reduceSum(pool, new Int32Array([2 ** 30, 2 ** 30])) // 2147483648n (bigint)
const lo = await reduceMin(pool, new Float64Array([3, 1, 2])) // 1
const hi = await reduceMax(pool, new Float64Array([3, 1, 2])) // 3
```

## filter

| Kernel      | Params      | Semantics                                                       |
| ----------- | ----------- | --------------------------------------------------------------- |
| `filter.gt` | `threshold` | Keep elements greater than the threshold. Order preserved.      |
| `filter.lt` | `threshold` | Keep elements less than the threshold. Order preserved.         |
| `filter.eq` | `threshold` | Keep elements equal to the threshold (f64 comparison is exact). |

Accepts f64 and i32; returns the same element type, possibly shorter.

```ts
import { filterEq, filterGt, filterLt, getPool } from '@swcstudio/multithreading'

const pool = getPool('default')
const above = await filterGt(pool, new Float64Array([1, 5, 3]), 2) // [5, 3]
const below = await filterLt(pool, new Int32Array([1, 5, 3]), 5) // Int32Array [1, 3]
const exact = await filterEq(pool, new Float64Array([1, 2, 2]), 2) // [2, 2]
```

## sort

| Kernel     | Params | Semantics                                                                               |
| ---------- | ------ | --------------------------------------------------------------------------------------- |
| `sort.asc` | —      | Parallel ascending sort. f64 uses a total order (NaN last). Not interruptible mid-sort. |

Accepts f64 and i32; returns a sorted copy. Because a sort cannot stop at
a chunk boundary, an `AbortSignal` cancels it only while it is queued —
see [Multithreading](./multithreading.md#backpressure-and-cancellation).

```ts
import { getPool, sortAsc } from '@swcstudio/multithreading'

const sorted = await sortAsc(getPool('default'), new Float64Array([3, 1, 2])) // [1, 2, 3]
```

## physics.integrate

The compute-dense kernel behind the showcase particle field. Advances an
interleaved state `[px, py, pz, vx, vy, vz] × N` by `steps` semi-implicit
Euler substeps: softened central attraction + gravity, rational damping,
cube-bounds bounce. **f64 only.** Eleven positional parameters — use the
`PhysicsParams` record and the `physicsIntegrate` helper, which flattens
it via `physicsParamsArray`:

| Field          | Wire index | Meaning                                 |
| -------------- | ---------- | --------------------------------------- |
| `dt`           | 0          | Substep length in seconds               |
| `steps`        | 1          | Substeps per call                       |
| `gravity`      | 2          | Downward acceleration (−y)              |
| `damping`      | 3          | Rational velocity damping per substep   |
| `attractor`    | 4          | Softened central attraction strength    |
| `center[0..2]` | 5–7        | Attraction centre (x, y, z)             |
| `bounds[0..1]` | 8–9        | Cube bounds `[min, max]` (bounce walls) |
| `restitution`  | 10         | Bounce energy retention                 |

```ts
import { getPool, physicsIntegrate } from '@swcstudio/multithreading'

const state = new Float64Array(6 * 100_000) // interleaved particle state, stride 6
const next = await physicsIntegrate(getPool('engine-field'), state, {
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

Routing pools physics at ≥ 60,000 state elements (`PHYSICS_POOL_MIN_ELEMENTS`)
— see the [thresholds table](./multithreading.md#auto-routing-thresholds).

## debug.panic

Always panics; exists to verify the pool's panic-to-error conversion
(`PanickedError` — the pool survives and keeps serving). Auto routing
always sends it to the pool backend, where that path lives. Never call
it in production code paths.

## Registry introspection

```ts
import {
  KERNELS,
  assertPayloadType,
  dtypeOf,
  lookupKernel,
  paramsFor,
} from '@swcstudio/multithreading'

console.log(KERNELS.map((k) => k.id)) // all 13 built-in ids
const info = lookupKernel('map.scale') // KernelInfo; unknown (id, version) throws UnknownKernelError
console.log(info.kind, info.paramCount, info.inputs) // 'map' 1 ['f64', 'i32']
console.log(dtypeOf(new Int32Array(1))) // 'i32'
assertPayloadType(info, new Float64Array(1)) // throws TypeMismatchError on a wrong element type
paramsFor(info, [3]) // validates the exact parameter count; wrong count throws InvalidParamsError
```

## Errors

Every backend rejects with the same typed taxonomy — branch on `code` /
`instanceof`, never on message text:

| Code                 | Class                     | Raised when                                                           |
| -------------------- | ------------------------- | --------------------------------------------------------------------- |
| `QueueFull`          | `QueueFullError`          | The bounded queue is full; the job was not accepted.                  |
| `Closed`             | `ClosedError`             | `run` after `close()`.                                                |
| `UnknownKernel`      | `UnknownKernelError`      | The `(id, version)` pair is not in the registry.                      |
| `InvalidParams`      | `InvalidParamsError`      | The parameter count does not match the kernel's shape.                |
| `InvalidInput`       | `InvalidInputError`       | The input is invalid for the kernel (e.g. min/max of an empty array). |
| `TypeMismatch`       | `TypeMismatchError`       | The payload element type is not one the kernel accepts.               |
| `Cancelled`          | `CancelledError`          | An `AbortSignal` cancelled the job before or during execution.        |
| `Panicked`           | `PanickedError`           | A kernel panicked; the pool survived.                                 |
| `PoolAlreadyDefined` | `PoolAlreadyDefinedError` | `definePool` on an existing name.                                     |
| `PoolNotFound`       | `PoolNotFoundError`       | `getPool` / `useNamedPool` on an undefined name.                      |
| `Kernel`             | `KatalystError`           | Any other kernel-side failure (base class, code `Kernel`).            |

All classes extend `KatalystError` (`code: KatalystErrorCode`). The
worker protocol and the napi binding transport errors through
`errorFromCode` / `fromNativeError`, so a `QueueFullError` is a
`QueueFullError` on every backend.

## Next steps

- [Multithreading](./multithreading.md) — backends, routing, cancellation.
- [Pools](./pools.md) — named pools and per-workload sizing.
