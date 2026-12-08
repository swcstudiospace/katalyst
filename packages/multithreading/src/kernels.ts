/**
 * The built-in kernel registry, mirrored from Rust (SPE-46116).
 *
 * Source of truth: `crates/kernels/src/ops.rs` (`builtin_kernels()`).
 * This table exists so every TS backend validates ids, versions,
 * parameter shapes and input types identically *before* dispatch —
 * the same checks the Rust registry performs — and so the routing
 * layer knows each kernel's kind. The cross-backend contract suite
 * (SPE-46120) fails if this table and the Rust registry ever drift.
 */

import { InvalidParamsError, TypeMismatchError, UnknownKernelError } from './errors'
import type { DTypeName, KernelInfo, KernelPayload, PhysicsParams, Pool, RunOptions } from './types'

const BOTH: readonly DTypeName[] = ['f64', 'i32']

/** All built-in kernels, all at version 1 — mirrors `ops::builtin_kernels()`. */
export const KERNELS: readonly KernelInfo[] = [
  {
    id: 'map.square',
    version: 1,
    kind: 'map',
    inputs: BOTH,
    paramCount: 0,
    description: 'Square every element (x * x).',
  },
  {
    id: 'map.scale',
    version: 1,
    kind: 'map',
    inputs: BOTH,
    paramCount: 1,
    description:
      'Multiply every element by a factor (param: factor). i32 results truncate toward zero and saturate.',
  },
  {
    id: 'map.clamp',
    version: 1,
    kind: 'map',
    inputs: BOTH,
    paramCount: 2,
    description: 'Clamp every element into [min, max] (params: min, max).',
  },
  {
    id: 'reduce.sum',
    version: 1,
    kind: 'reduce',
    inputs: BOTH,
    paramCount: 0,
    description: 'Sum all elements. i32 inputs accumulate in i64.',
  },
  {
    id: 'reduce.product',
    version: 1,
    kind: 'reduce',
    inputs: BOTH,
    paramCount: 0,
    description: 'Multiply all elements. i32 inputs accumulate in i64.',
  },
  {
    id: 'reduce.min',
    version: 1,
    kind: 'reduce',
    inputs: BOTH,
    paramCount: 0,
    description: 'Smallest element. Errors on empty input.',
  },
  {
    id: 'reduce.max',
    version: 1,
    kind: 'reduce',
    inputs: BOTH,
    paramCount: 0,
    description: 'Largest element. Errors on empty input.',
  },
  {
    id: 'filter.gt',
    version: 1,
    kind: 'filter',
    inputs: BOTH,
    paramCount: 1,
    description: 'Keep elements greater than the threshold (param: threshold). Order preserved.',
  },
  {
    id: 'filter.lt',
    version: 1,
    kind: 'filter',
    inputs: BOTH,
    paramCount: 1,
    description: 'Keep elements less than the threshold (param: threshold). Order preserved.',
  },
  {
    id: 'filter.eq',
    version: 1,
    kind: 'filter',
    inputs: BOTH,
    paramCount: 1,
    description:
      'Keep elements equal to the threshold (param: threshold). f64 comparison is exact. Order preserved.',
  },
  {
    id: 'sort.asc',
    version: 1,
    kind: 'sort',
    inputs: BOTH,
    paramCount: 0,
    description:
      'Parallel ascending sort. f64 uses a total order (NaN last). Not interruptible mid-sort.',
  },
  {
    id: 'debug.panic',
    version: 1,
    kind: 'debug',
    inputs: BOTH,
    paramCount: 0,
    description: 'Diagnostic kernel that always panics; verifies panic-to-error conversion.',
  },
  {
    id: 'physics.integrate',
    version: 1,
    kind: 'physics',
    inputs: ['f64'],
    paramCount: 11,
    description:
      'Advance an interleaved particle state [px,py,pz,vx,vy,vz]*N by `steps` semi-implicit Euler substeps: softened central attraction + gravity, rational damping, cube-bounds bounce. f64 only.',
  },
]

const REGISTRY = new Map<string, KernelInfo>(KERNELS.map((k) => [`${k.id}@${k.version}`, k]))

/** Look up a kernel by `(id, version)`; unknown pairs throw `UnknownKernelError`. */
export function lookupKernel(id: string, version = 1): KernelInfo {
  const info = REGISTRY.get(`${id}@${version}`)
  if (!info) {
    throw new UnknownKernelError(id, version)
  }
  return info
}

/** The element type of a payload. */
export function dtypeOf(payload: KernelPayload): DTypeName {
  return payload instanceof Float64Array ? 'f64' : 'i32'
}

/**
 * Validate a payload against a kernel's accepted input types.
 * Throws `TypeMismatchError` exactly as the Rust kernels do.
 */
export function assertPayloadType(
  info: KernelInfo,
  payload: unknown,
): asserts payload is KernelPayload {
  if (!(payload instanceof Float64Array) && !(payload instanceof Int32Array)) {
    throw new TypeMismatchError(info.id, 'Float64Array | Int32Array', typeof payload)
  }
  const dtype = dtypeOf(payload)
  if (!info.inputs.includes(dtype)) {
    throw new TypeMismatchError(info.id, info.inputs.join(' | '), dtype)
  }
}

/**
 * Validate and normalise a call's parameters against the kernel's
 * typed shape. Messages mirror the Rust `KernelParams` errors.
 */
export function paramsFor(info: KernelInfo, params: readonly number[] | undefined): number[] {
  const given = params ?? []
  if (given.length !== info.paramCount) {
    const expectation =
      info.paramCount === 0
        ? 'this kernel takes no parameters'
        : info.paramCount === 1
          ? 'expected exactly one numeric parameter'
          : info.paramCount === 2
            ? 'expected exactly two numeric parameters'
            : `expected exactly ${info.paramCount} numeric parameters`
    throw new InvalidParamsError(info.id, expectation)
  }
  return [...given]
}

// ---------------------------------------------------------------------------
// Typed helpers — thin, fully-typed wrappers over `Pool.run` for the
// built-in kernels whose parameter/result shapes earn them.
// ---------------------------------------------------------------------------

type ArrayResult<T> = T extends Float64Array ? Float64Array : Int32Array

/** `map.square` — square every element. */
export function mapSquare<T extends KernelPayload>(
  pool: Pool,
  data: T,
  options?: RunOptions,
): Promise<ArrayResult<T>> {
  return pool.run('map.square', data, options) as Promise<ArrayResult<T>>
}

/** `map.scale` — multiply every element by `factor`. */
export function mapScale<T extends KernelPayload>(
  pool: Pool,
  data: T,
  factor: number,
  options?: RunOptions,
): Promise<ArrayResult<T>> {
  return pool.run('map.scale', data, { ...options, params: [factor] }) as Promise<ArrayResult<T>>
}

/** `map.clamp` — clamp every element into `[min, max]`. */
export function mapClamp<T extends KernelPayload>(
  pool: Pool,
  data: T,
  min: number,
  max: number,
  options?: RunOptions,
): Promise<ArrayResult<T>> {
  return pool.run('map.clamp', data, { ...options, params: [min, max] }) as Promise<ArrayResult<T>>
}

/** `reduce.sum` — f64 in → number out; i32 in → bigint out (i64 accumulation). */
export function reduceSum(pool: Pool, data: Float64Array, options?: RunOptions): Promise<number>
export function reduceSum(pool: Pool, data: Int32Array, options?: RunOptions): Promise<bigint>
export function reduceSum(pool: Pool, data: KernelPayload, options?: RunOptions) {
  return pool.run('reduce.sum', data, options)
}

/** `reduce.product` — f64 in → number out; i32 in → bigint out (i64 accumulation). */
export function reduceProduct(pool: Pool, data: Float64Array, options?: RunOptions): Promise<number>
export function reduceProduct(pool: Pool, data: Int32Array, options?: RunOptions): Promise<bigint>
export function reduceProduct(pool: Pool, data: KernelPayload, options?: RunOptions) {
  return pool.run('reduce.product', data, options)
}

/** `reduce.min` — smallest element. Rejects `InvalidInputError` on empty input. */
export function reduceMin(pool: Pool, data: KernelPayload, options?: RunOptions): Promise<number> {
  return pool.run('reduce.min', data, options) as Promise<number>
}

/** `reduce.max` — largest element. Rejects `InvalidInputError` on empty input. */
export function reduceMax(pool: Pool, data: KernelPayload, options?: RunOptions): Promise<number> {
  return pool.run('reduce.max', data, options) as Promise<number>
}

/** `filter.gt` — keep elements greater than `threshold`, order preserved. */
export function filterGt<T extends KernelPayload>(
  pool: Pool,
  data: T,
  threshold: number,
  options?: RunOptions,
): Promise<ArrayResult<T>> {
  return pool.run('filter.gt', data, { ...options, params: [threshold] }) as Promise<ArrayResult<T>>
}

/** `filter.lt` — keep elements less than `threshold`, order preserved. */
export function filterLt<T extends KernelPayload>(
  pool: Pool,
  data: T,
  threshold: number,
  options?: RunOptions,
): Promise<ArrayResult<T>> {
  return pool.run('filter.lt', data, { ...options, params: [threshold] }) as Promise<ArrayResult<T>>
}

/** `filter.eq` — keep elements equal to `threshold` (exact), order preserved. */
export function filterEq<T extends KernelPayload>(
  pool: Pool,
  data: T,
  threshold: number,
  options?: RunOptions,
): Promise<ArrayResult<T>> {
  return pool.run('filter.eq', data, { ...options, params: [threshold] }) as Promise<ArrayResult<T>>
}

/** `sort.asc` — ascending sort; f64 uses a total order (NaN last). */
export function sortAsc<T extends KernelPayload>(
  pool: Pool,
  data: T,
  options?: RunOptions,
): Promise<ArrayResult<T>> {
  return pool.run('sort.asc', data, options) as Promise<ArrayResult<T>>
}

/** Flatten a {@link PhysicsParams} record into the kernel's wire order. */
export function physicsParamsArray(p: PhysicsParams): number[] {
  return [
    p.dt,
    p.steps,
    p.gravity,
    p.damping,
    p.attractor,
    p.center[0],
    p.center[1],
    p.center[2],
    p.bounds[0],
    p.bounds[1],
    p.restitution,
  ]
}

/**
 * `physics.integrate` — advance an interleaved particle state
 * `[px, py, pz, vx, vy, vz] * N` by `params.steps` semi-implicit
 * Euler substeps (softened central attraction + gravity, rational
 * damping, cube-bounds bounce). The input is never mutated.
 */
export function physicsIntegrate(
  pool: Pool,
  state: Float64Array,
  params: PhysicsParams,
  options?: RunOptions,
): Promise<Float64Array> {
  return pool.run('physics.integrate', state, {
    ...options,
    params: physicsParamsArray(params),
  }) as Promise<Float64Array>
}
