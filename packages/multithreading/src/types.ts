/**
 * The isomorphic Katalyst multithreading contract (SPE-46116).
 *
 * One interface, three backends:
 * - `native` — the Phase 4 napi/rayon pool (server-only; the `node`
 *   export condition).
 * - `worker` — a Web Worker pool running the same Rust kernels
 *   compiled to WASM (the `browser` export condition).
 * - `fallback` — pure-TS kernels on the caller's thread, chunked so
 *   cancellation and progress behave like the pooled backends.
 *
 * `createPool` in each entry returns a {@link Pool}; with the default
 * `backend: 'auto'` the returned pool routes each call between the
 * environment's pool backend and the fallback per the Phase 4
 * benchmark evidence (see `routing.ts`). Kernel semantics — ids,
 * versions, parameter shapes, error behaviour — are the Rust
 * registry's (crates/kernels) and are mirrored, never re-invented,
 * by every backend.
 */

/** Element type of a kernel payload. Mirrors the Rust `DType`. */
export type DTypeName = 'f64' | 'i32'

/** What a caller hands to a kernel: one typed array, copied once. */
export type KernelPayload = Float64Array | Int32Array

/**
 * What a kernel returns: a fresh typed array (map / filter / sort),
 * a `number` (f64 and i32 reduce results) or a `bigint` (i64 reduce
 * results — integer sums/products accumulate in i64 in Rust and keep
 * full precision across the boundary, exactly as the napi binding
 * delivers them).
 */
export type KernelResult = Float64Array | Int32Array | number | bigint

/** The Rust registry's kernel kinds. */
export type KernelKindName = 'map' | 'reduce' | 'filter' | 'sort' | 'debug' | 'physics'

/** A concrete execution backend. */
export type BackendKind = 'native' | 'worker' | 'fallback'

/** Static metadata for one registered kernel, mirrored from Rust. */
export interface KernelInfo {
  id: string
  version: number
  kind: KernelKindName
  /** Element types this kernel accepts. */
  inputs: readonly DTypeName[]
  /**
   * Parameter shape: the exact number of numeric parameters.
   * The original kernels take 0, 1 or 2; `physics.integrate`
   * takes an 11-parameter record (see {@link PhysicsParams}).
   */
  paramCount: number
  description: string
}

/**
 * The parameter record of `physics.integrate` (SPE-46326).
 * Flattened into the kernel's wire order — `[dt, steps, gravity,
 * damping, attractor, centerX, centerY, centerZ, boundMin,
 * boundMax, restitution]` — by `physicsParamsArray` in
 * `kernels.ts`; the Rust kernel validates every field.
 */
export interface PhysicsParams {
  /** Substep length in seconds; finite and > 0. */
  dt: number
  /** Substeps per call; an integer in 1..=10000. */
  steps: number
  /** Constant acceleration toward −Y; finite. */
  gravity: number
  /** Velocity damping rate; finite and >= 0. */
  damping: number
  /** Strength of the softened central attraction; finite. */
  attractor: number
  /** Attraction centre `[x, y, z]`; all finite. */
  center: readonly [number, number, number]
  /** Cube bounds `[min, max]` with min < max; both finite. */
  bounds: readonly [number, number]
  /** Bounce restitution in [0, 1]. */
  restitution: number
}

export interface PoolOptions {
  /**
   * Which backend to build. `'auto'` (the default) builds the
   * environment's pool backend plus the fallback and routes per
   * call; a concrete kind builds exactly that backend.
   */
  backend?: 'auto' | BackendKind
  /** Pool worker threads (native backend). Omit for the CPU count. */
  threads?: number
  /**
   * Bounded queue capacity; submissions past it reject with
   * `QueueFullError` — work is never silently dropped. Mirrors the
   * Rust pool's default of 256.
   */
  queueCapacity?: number
  /** Worker count (worker backend). Defaults to `hardwareConcurrency`, capped at 8. */
  workerCount?: number
  /**
   * Worker backend only: transport payloads through a
   * `SharedArrayBuffer` instead of transferring a copy. Honoured
   * only when the page is cross-origin isolated; otherwise the
   * backend silently uses transferables (the default).
   */
  sharedArrayBuffer?: boolean
}

export interface RunOptions {
  /** Kernel version. Defaults to 1 (every built-in is v1). */
  version?: number
  /** Kernel parameters, matching the kernel's typed shape (0, 1 or 2 numbers). */
  params?: readonly number[]
  /**
   * Cooperative cancellation. Queued jobs are cancelled before they
   * run; running jobs stop at their next chunk boundary where the
   * backend can interrupt them (see each backend's notes — the
   * native binding exposes no per-job cancel handle, so there an
   * abort rejects the caller's promise and the job's result is
   * discarded).
   */
  signal?: AbortSignal
  /** Completion fraction in `0..=1`, reported at chunk boundaries. */
  onProgress?: (fraction: number) => void
  /**
   * Force a route in an auto pool: `'pool'` always dispatches to
   * the pool backend, `'fallback'` always runs on the caller's
   * thread. Default `'auto'` applies the benchmark routing table.
   */
  backend?: 'auto' | 'pool' | 'fallback'
  /**
   * Auto routing only: for light streaming kernels above the
   * measured range, prefer the pool anyway — the caller's thread
   * stays unblocked at the cost of raw speed (the server
   * request-path case in the Phase 4 bench report).
   */
  preferPool?: boolean
}

/** Measured pool statistics. Counters move only when jobs move. */
export interface PoolStats {
  threads: number
  queueDepth: number
  active: number
  submitted: number
  completed: number
  failed: number
  cancelled: number
}

/** A run's result plus the backend that actually executed it. */
export interface RunOutcome {
  result: KernelResult
  backend: BackendKind
}

export interface Pool {
  /**
   * The pool's own kind. Auto pools report `'auto'`; use
   * {@link Pool.runDetailed} to learn which backend executed a
   * given call.
   */
  readonly kind: BackendKind | 'auto'
  /** Run a kernel. Rejects with a typed `KatalystError` subclass. */
  run(kernelId: string, payload: KernelPayload, options?: RunOptions): Promise<KernelResult>
  /** Run a kernel and report the executing backend alongside the result. */
  runDetailed(kernelId: string, payload: KernelPayload, options?: RunOptions): Promise<RunOutcome>
  /** Measured statistics snapshot (auto pools aggregate their backends). */
  stats(): PoolStats
  /**
   * Shut the pool down. `drain = true` runs queued jobs to
   * completion; otherwise queued work is cancelled. Idempotent;
   * later `run` calls reject with `ClosedError`.
   */
  close(drain?: boolean): Promise<void>
}
