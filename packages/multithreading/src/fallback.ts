/**
 * The main-thread fallback backend (SPE-46117): pure-TS kernels
 * that mirror the Rust kernels in `crates/kernels/src/ops.rs`
 * semantics-for-semantics, plus a `FallbackPool` with the same
 * queue/backpressure/cancellation contract as the Rust pool.
 *
 * Semantic mirrors worth naming (all covered by the contract
 * suite):
 * - Chunk size is the Rust kernels' 8192 elements; cancellation is
 *   checked and progress reported at chunk boundaries, exactly
 *   where the Rust kernels do it (sort and min/max check on entry —
 *   and sort on exit — only, because that is what the Rust code
 *   does).
 * - i32 `map.square` wraps on overflow (`Math.imul`), matching the
 *   release-profile Rust arithmetic the native backend ships.
 * - i32 `map.scale` computes in f64 and converts back with Rust's
 *   float→int `as` cast: truncate toward zero, saturate, NaN → 0.
 * - i32 reduce sum/product accumulate in `BigInt` (the Rust i64)
 *   and return `bigint`, like the napi binding.
 * - f64 sort uses the Rust `total_cmp` total order (NaN last,
 *   -0 before +0); f64 min/max ignore NaN unless both sides are
 *   NaN, like `f64::min`/`f64::max`.
 * - Input payloads are never mutated; kernels work on a copy and
 *   return fresh arrays, as the Rust kernels do.
 *
 * The pool executes one job at a time from a bounded FIFO queue —
 * the honest main-thread analogue of the Rust pool's contract.
 * Chunk loops yield to the microtask queue per chunk so progress
 * callbacks and abort signals interleave.
 */

import {
  CancelledError,
  ClosedError,
  InvalidInputError,
  InvalidParamsError,
  PanickedError,
  QueueFullError,
  TypeMismatchError,
} from './errors'
import { assertPayloadType, lookupKernel, paramsFor } from './kernels'
import type {
  KernelInfo,
  KernelPayload,
  KernelResult,
  Pool,
  PoolOptions,
  PoolStats,
  RunOptions,
  RunOutcome,
} from './types'

/** Elements per chunk — the Rust kernels' `CHUNK` constant. */
export const FALLBACK_CHUNK = 8192

const I32_MIN = -2147483648
const I32_MAX = 2147483647

/** Rust's float→int `as` cast for i32: truncate toward zero, saturate, NaN → 0. */
export function f64ToI32(value: number): number {
  if (Number.isNaN(value)) {
    return 0
  }
  if (value >= I32_MAX) {
    return I32_MAX
  }
  if (value <= I32_MIN) {
    return I32_MIN
  }
  return Math.trunc(value)
}

const f64View = new DataView(new ArrayBuffer(8))
const SIGN_BIT = 1n << 63n

function totalOrderKey(x: number): bigint {
  f64View.setFloat64(0, x)
  const bits = f64View.getBigUint64(0)
  return (bits & SIGN_BIT) !== 0n ? ~bits : bits | SIGN_BIT
}

/** Rust `f64::total_cmp`: a total order — NaN last, -NaN first, -0 before +0. */
export function totalCmp(a: number, b: number): number {
  if (a === b) {
    if (a === 0) {
      const aNeg = Object.is(a, -0)
      const bNeg = Object.is(b, -0)
      if (aNeg !== bNeg) {
        return aNeg ? -1 : 1
      }
    }
    return 0
  }
  if (a < b) {
    return -1
  }
  if (a > b) {
    return 1
  }
  // Unordered: at least one side is NaN — resolve by total-order key.
  const ka = totalOrderKey(a)
  const kb = totalOrderKey(b)
  return ka < kb ? -1 : ka > kb ? 1 : 0
}

export interface KernelHooks {
  /** Cooperative cancellation probe, checked at chunk boundaries. */
  isCancelled: () => boolean
  /** Progress sink; only map/filter (per chunk) and sort (final 1) report. */
  onProgress?: (fraction: number) => void
}

function throwIfCancelled(hooks: KernelHooks): void {
  if (hooks.isCancelled()) {
    throw new CancelledError()
  }
}

async function mapPar<T extends Float64Array | Int32Array>(
  data: T,
  hooks: KernelHooks,
  f: (x: number) => number,
): Promise<T> {
  const out = data.slice() as T
  const n = out.length
  if (n === 0) {
    hooks.onProgress?.(1)
    return out
  }
  throwIfCancelled(hooks)
  for (let start = 0; start < n; start += FALLBACK_CHUNK) {
    throwIfCancelled(hooks)
    const end = Math.min(start + FALLBACK_CHUNK, n)
    for (let i = start; i < end; i++) {
      out[i] = f(out[i] as number)
    }
    hooks.onProgress?.(end / n)
    await Promise.resolve()
  }
  return out
}

async function filterPar<T extends Float64Array | Int32Array>(
  data: T,
  hooks: KernelHooks,
  keep: (x: number) => boolean,
): Promise<T> {
  const n = data.length
  if (n === 0) {
    hooks.onProgress?.(1)
    return data.slice() as T
  }
  throwIfCancelled(hooks)
  const kept: number[] = []
  for (let start = 0; start < n; start += FALLBACK_CHUNK) {
    throwIfCancelled(hooks)
    const end = Math.min(start + FALLBACK_CHUNK, n)
    for (let i = start; i < end; i++) {
      const x = data[i] as number
      if (keep(x)) {
        kept.push(x)
      }
    }
    hooks.onProgress?.(end / n)
    await Promise.resolve()
  }
  throwIfCancelled(hooks)
  return (data instanceof Float64Array ? new Float64Array(kept) : new Int32Array(kept)) as T
}

// ---------------------------------------------------------------------------
// physics.integrate (SPE-46326)
//
// The fallback mirror of the Rust kernel in
// `crates/kernels/src/ops.rs`. The operation order IS the
// numerical contract: identical operations in identical order,
// only IEEE-exact ops (sqrt is correctly rounded in both
// engines), so results are bitwise equal to the native and WASM
// backends — the contract suite asserts exactly that. Validation
// mirrors `validate_physics`: same checks, same order, same
// messages.
// ---------------------------------------------------------------------------

/** Softening length squared — the Rust kernel's `PHYSICS_SOFTENING2`. */
const PHYSICS_SOFTENING2 = 1e-4
/** Elements per particle: `[px, py, pz, vx, vy, vz]`. */
const PARTICLE_STRIDE = 6

function bounceAxis(
  pos: number,
  vel: number,
  lo: number,
  hi: number,
  restitution: number,
): [number, number] {
  let p = pos
  let v = vel
  if (p < lo) {
    p = 2 * lo - p
    v = -v * restitution
  } else if (p > hi) {
    p = 2 * hi - p
    v = -v * restitution
  }
  // Clamp into the box, comparison-style (Rust f64::clamp
  // semantics: a NaN position passes through as itself).
  // biome-ignore lint/complexity/useMathMinMax: mirrors Rust clamp exactly (a NaN position passes through as self, unlike Math.min/max)
  p = p < lo ? lo : p > hi ? hi : p
  return [p, v]
}

async function physicsIntegrateFallback(
  payload: KernelPayload,
  params: number[],
  hooks: KernelHooks,
): Promise<Float64Array> {
  const kernel = 'physics.integrate'
  if (!(payload instanceof Float64Array)) {
    throw new TypeMismatchError(kernel, 'f64', 'i32')
  }
  const [dt, stepsRaw, gravity, damping, attractor, cx, cy, cz, lo, hi, restitution] = params as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ]
  if (!Number.isFinite(dt) || dt <= 0) {
    throw new InvalidParamsError(kernel, 'dt must be a positive finite number')
  }
  if (
    !Number.isFinite(stepsRaw) ||
    Math.trunc(stepsRaw) !== stepsRaw ||
    stepsRaw < 1 ||
    stepsRaw > 10_000
  ) {
    throw new InvalidParamsError(kernel, 'steps must be an integer in 1..=10000')
  }
  if (!Number.isFinite(gravity)) {
    throw new InvalidParamsError(kernel, 'gravity must be finite')
  }
  if (!Number.isFinite(damping) || (damping as number) < 0) {
    throw new InvalidParamsError(kernel, 'damping must be a finite number >= 0')
  }
  if (!Number.isFinite(attractor)) {
    throw new InvalidParamsError(kernel, 'attractor must be finite')
  }
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(cz)) {
    throw new InvalidParamsError(kernel, 'center coordinates must be finite')
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo >= hi) {
    throw new InvalidParamsError(kernel, 'bounds must be finite with boundMin < boundMax')
  }
  if (!Number.isFinite(restitution) || restitution < 0 || restitution > 1) {
    throw new InvalidParamsError(kernel, 'restitution must be in [0, 1]')
  }
  if (payload.length % PARTICLE_STRIDE !== 0) {
    throw new InvalidInputError(
      kernel,
      `state length ${payload.length} is not a multiple of the ${PARTICLE_STRIDE}-element particle stride`,
    )
  }
  const out = payload.slice()
  if (out.length === 0) {
    hooks.onProgress?.(1)
    return out
  }
  const steps = stepsRaw
  const dampFactor = 1 / (1 + damping * dt)
  const particles = out.length / PARTICLE_STRIDE
  for (let step = 0; step < steps; step++) {
    for (let base = 0; base < particles; base += FALLBACK_CHUNK) {
      throwIfCancelled(hooks)
      const end = Math.min(base + FALLBACK_CHUNK, particles)
      for (let i = base; i < end; i++) {
        const o = i * PARTICLE_STRIDE
        const px = out[o] as number
        const py = out[o + 1] as number
        const pz = out[o + 2] as number
        let vx = out[o + 3] as number
        let vy = out[o + 4] as number
        let vz = out[o + 5] as number
        const dx = cx - px
        const dy = cy - py
        const dz = cz - pz
        const r2 = dx * dx + dy * dy + dz * dz + PHYSICS_SOFTENING2
        const invR3 = 1 / (r2 * Math.sqrt(r2))
        const pull = attractor * invR3
        vx = (vx + dx * pull * dt) * dampFactor
        vy = (vy + (dy * pull - gravity) * dt) * dampFactor
        vz = (vz + dz * pull * dt) * dampFactor
        const bx = bounceAxis(px + vx * dt, vx, lo, hi, restitution)
        const by = bounceAxis(py + vy * dt, vy, lo, hi, restitution)
        const bz = bounceAxis(pz + vz * dt, vz, lo, hi, restitution)
        out[o] = bx[0]
        out[o + 1] = by[0]
        out[o + 2] = bz[0]
        out[o + 3] = bx[1]
        out[o + 4] = by[1]
        out[o + 5] = bz[1]
      }
      await Promise.resolve()
    }
    hooks.onProgress?.((step + 1) / steps)
  }
  return out
}

/**
 * Execute one built-in kernel with the fallback implementations.
 * Exported for the worker-protocol harness (SPE-46118), whose fake
 * endpoints run this in-process; production code should go through
 * a `Pool`.
 */
export async function runFallbackKernel(
  info: KernelInfo,
  payload: KernelPayload,
  params: number[],
  hooks: KernelHooks,
): Promise<KernelResult> {
  const isF64 = payload instanceof Float64Array
  switch (info.id) {
    case 'map.square':
      return mapPar(payload, hooks, (x) => (isF64 ? x * x : Math.imul(x, x)))
    case 'map.scale': {
      const factor = params[0] as number
      return mapPar(payload, hooks, (x) => (isF64 ? x * factor : f64ToI32(x * factor)))
    }
    case 'map.clamp': {
      const [min, max] = params as [number, number]
      // Mirrors the Rust kernel: NaN bounds are invalid parameters, not a panic.
      if (Number.isNaN(min) || Number.isNaN(max)) {
        throw new InvalidParamsError('map.clamp', 'min and max must not be NaN')
      }
      if (min > max) {
        throw new InvalidParamsError('map.clamp', `min (${min}) must not exceed max (${max})`)
      }
      if (isF64) {
        // biome-ignore lint/complexity/useMathMinMax: mirrors Rust clamp exactly (a NaN element and -0 pass through as self, unlike Math.min/max)
        return mapPar(payload, hooks, (x) => (x < min ? min : x > max ? max : x))
      }
      const lo = f64ToI32(min)
      const hi = f64ToI32(max)
      if (lo > hi) {
        // Rust `i32::clamp` panics when the converted bounds invert.
        throw new PanickedError('kernel panicked: assertion failed: min <= max (converted bounds)')
      }
      // biome-ignore lint/complexity/useMathMinMax: mirrors Rust clamp exactly
      return mapPar(payload, hooks, (x) => (x < lo ? lo : x > hi ? hi : x))
    }
    case 'reduce.sum': {
      throwIfCancelled(hooks)
      if (!isF64) {
        let acc = 0n
        for (let start = 0; start < payload.length; start += FALLBACK_CHUNK) {
          throwIfCancelled(hooks)
          const end = Math.min(start + FALLBACK_CHUNK, payload.length)
          for (let i = start; i < end; i++) {
            acc += BigInt(payload[i] as number)
          }
          await Promise.resolve()
        }
        return acc
      }
      // Chunk partial sums combined in order (the Rust kernel tree-
      // reduces chunk partials; contract data keeps f64 sums exact
      // under any association).
      let total = 0
      for (let start = 0; start < payload.length; start += FALLBACK_CHUNK) {
        throwIfCancelled(hooks)
        const end = Math.min(start + FALLBACK_CHUNK, payload.length)
        let partial = 0
        for (let i = start; i < end; i++) {
          partial += payload[i] as number
        }
        total += partial
        await Promise.resolve()
      }
      return total
    }
    case 'reduce.product': {
      throwIfCancelled(hooks)
      if (!isF64) {
        let acc = 1n
        for (let start = 0; start < payload.length; start += FALLBACK_CHUNK) {
          throwIfCancelled(hooks)
          const end = Math.min(start + FALLBACK_CHUNK, payload.length)
          for (let i = start; i < end; i++) {
            acc *= BigInt(payload[i] as number)
          }
          await Promise.resolve()
        }
        return acc
      }
      let total = 1
      for (let start = 0; start < payload.length; start += FALLBACK_CHUNK) {
        throwIfCancelled(hooks)
        const end = Math.min(start + FALLBACK_CHUNK, payload.length)
        let partial = 1
        for (let i = start; i < end; i++) {
          partial *= payload[i] as number
        }
        total *= partial
        await Promise.resolve()
      }
      return total
    }
    case 'reduce.min':
    case 'reduce.max': {
      const isMin = info.id === 'reduce.min'
      if (payload.length === 0) {
        throw new InvalidInputError(info.id, 'cannot reduce an empty array')
      }
      throwIfCancelled(hooks)
      if (isF64) {
        const pick = isMin
          ? (a: number, b: number) => (Number.isNaN(a) ? b : Number.isNaN(b) ? a : Math.min(a, b))
          : (a: number, b: number) => (Number.isNaN(a) ? b : Number.isNaN(b) ? a : Math.max(a, b))
        let acc = payload[0] as number
        for (let i = 1; i < payload.length; i++) {
          acc = pick(acc, payload[i] as number)
        }
        return acc
      }
      let acc = payload[0] as number
      for (let i = 1; i < payload.length; i++) {
        const x = payload[i] as number
        acc = isMin ? Math.min(acc, x) : Math.max(acc, x)
      }
      return acc
    }
    case 'filter.gt':
    case 'filter.lt':
    case 'filter.eq': {
      const raw = params[0] as number
      const cmp =
        info.id === 'filter.gt'
          ? (x: number, t: number) => x > t
          : info.id === 'filter.lt'
            ? (x: number, t: number) => x < t
            : (x: number, t: number) => x === t
      if (isF64) {
        return filterPar(payload, hooks, (x) => cmp(x, raw))
      }
      const threshold = f64ToI32(raw)
      return filterPar(payload, hooks, (x) => cmp(x, threshold))
    }
    case 'sort.asc': {
      throwIfCancelled(hooks)
      const out = payload.slice()
      if (isF64) {
        ;(out as Float64Array).sort(totalCmp)
      } else {
        ;(out as Int32Array).sort((a, b) => a - b)
      }
      throwIfCancelled(hooks)
      hooks.onProgress?.(1)
      return out
    }
    case 'debug.panic':
      throw new PanickedError(
        'kernel panicked: debug.panic kernel executed (intentional panic for error-path verification)',
      )
    case 'physics.integrate':
      return physicsIntegrateFallback(payload, params, hooks)
    default:
      // Unreachable: callers validate through the registry first.
      throw new InvalidInputError(info.id, `no fallback implementation for kernel ${info.id}`)
  }
}

interface QueuedJob {
  info: KernelInfo
  payload: KernelPayload
  params: number[]
  options?: RunOptions
  resolve: (outcome: RunOutcome) => void
  reject: (err: unknown) => void
  abortListener?: () => void
}

/** The main-thread fallback pool. See the module docs for semantics. */
export class FallbackPool implements Pool {
  readonly kind = 'fallback' as const

  #capacity: number
  #queue: QueuedJob[] = []
  #running = false
  #closed = false
  #cancelAll = false
  #submitted = 0
  #completed = 0
  #failed = 0
  #cancelled = 0

  constructor(options?: PoolOptions) {
    this.#capacity = options?.queueCapacity ?? 256
  }

  run(kernelId: string, payload: KernelPayload, options?: RunOptions): Promise<KernelResult> {
    return this.runDetailed(kernelId, payload, options).then((o) => o.result)
  }

  runDetailed(kernelId: string, payload: KernelPayload, options?: RunOptions): Promise<RunOutcome> {
    let info: KernelInfo
    let params: number[]
    try {
      if (this.#closed) {
        throw new ClosedError()
      }
      info = lookupKernel(kernelId, options?.version ?? 1)
      assertPayloadType(info, payload)
      params = paramsFor(info, options?.params)
      if (options?.signal?.aborted) {
        throw new CancelledError()
      }
      if (this.#queue.length >= this.#capacity) {
        throw new QueueFullError()
      }
    } catch (err) {
      return Promise.reject(err)
    }
    this.#submitted++
    return new Promise<RunOutcome>((resolve, reject) => {
      const job: QueuedJob = { info, payload, params, options, resolve, reject }
      const signal = options?.signal
      if (signal) {
        const onAbort = () => {
          const index = this.#queue.indexOf(job)
          if (index >= 0) {
            // Still queued: cancel before it ever runs, like the
            // Rust pool's queued-job cancellation.
            this.#queue.splice(index, 1)
            this.#cancelled++
            reject(new CancelledError())
          }
          // A running job is cancelled by the kernel's own chunk
          // checks on the same signal.
        }
        job.abortListener = onAbort
        signal.addEventListener('abort', onAbort, { once: true })
      }
      this.#queue.push(job)
      this.#pump()
    })
  }

  #pump(): void {
    if (this.#running) {
      return
    }
    const job = this.#queue.shift()
    if (!job) {
      return
    }
    this.#running = true
    const signal = job.options?.signal
    runFallbackKernel(job.info, job.payload, job.params, {
      isCancelled: () => this.#cancelAll || signal?.aborted === true,
      onProgress: job.options?.onProgress,
    })
      .then(
        (result) => {
          this.#completed++
          job.resolve({ result, backend: 'fallback' })
        },
        (err: unknown) => {
          if (err instanceof CancelledError) {
            this.#cancelled++
          } else {
            this.#failed++
          }
          job.reject(err)
        },
      )
      .finally(() => {
        if (signal && job.abortListener) {
          signal.removeEventListener('abort', job.abortListener)
        }
        this.#running = false
        this.#pump()
      })
  }

  stats(): PoolStats {
    return {
      threads: 1,
      queueDepth: this.#queue.length,
      active: this.#running ? 1 : 0,
      submitted: this.#submitted,
      completed: this.#completed,
      failed: this.#failed,
      cancelled: this.#cancelled,
    }
  }

  async close(drain = false): Promise<void> {
    if (this.#closed) {
      return
    }
    this.#closed = true
    if (!drain) {
      this.#cancelAll = true
      const queued = this.#queue.splice(0)
      for (const job of queued) {
        this.#cancelled++
        job.reject(new CancelledError())
      }
    }
    // Wait for the running job (and, when draining, the queue).
    while (this.#running || this.#queue.length > 0) {
      await new Promise((resolve) => setTimeout(resolve, 1))
    }
  }
}
