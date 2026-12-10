/**
 * Pooled particle field backing the Phase 3 Engine scene.
 *
 * Design point from `.planning/research/ENGINE-BENCH.md` (SPE-46329):
 * N = 100,000 particles, steps = 4 substeps per beat, computed through
 * `physics.integrate` on the named pool `'engine-field'` (`definePool` /
 * `getPool` from `@swcstudio/multithreading`). The browser export
 * condition routes pool-destined calls to the Worker + WASM backend and
 * keeps everything else on the main-thread fallback — the `backend`
 * toggle below just selects the route per beat.
 *
 * Coalescing scheduler: at most one beat is in flight. Beats requested
 * while one is running collapse into a single pending beat holding the
 * latest state — stale beats are dropped, never queued. A `QueueFull`
 * rejection is telemetry (counted, HUD-visible), never a freeze: the
 * previous state is kept and the loop continues on the next frame.
 */

import {
  definePool,
  getPool,
  hasPool,
  type PhysicsParams,
  type Pool,
  type PoolStats,
  physicsIntegrate,
} from '@swcstudio/multithreading'

/** Showcase design point: 100k particles, 4 substeps per beat. */
export const FIELD_PARTICLES = 100_000
export const FIELD_STEPS = 4

export const ENGINE_POOL_NAME = 'engine-field'

export const FIELD_PARAMS: PhysicsParams = {
  dt: 1 / 60,
  steps: FIELD_STEPS,
  gravity: 9.8,
  damping: 0.05,
  attractor: 5.0,
  center: [0, 0, 0],
  bounds: [-10, 10],
  restitution: 0.7,
}

export type FieldBackend = 'pool' | 'fallback'

export interface FieldBeatResult {
  /** The advanced state (or the input state, when the beat was dropped). */
  state: Float64Array
  /** Which backend executed the beat. */
  backend: FieldBackend | 'dropped'
  /** Measured wall time of the beat in ms (0 when dropped). */
  durationMs: number
  /** True when the beat was rejected with QueueFull and counted, not thrown. */
  queueFull: boolean
}

export interface FieldTelemetry {
  beats: number
  droppedStale: number
  queueFull: number
  lastDurationMs: number
  lastBackend: FieldBackend | 'dropped' | 'none'
  poolStats: PoolStats | null
  /** True once a worker-backed pool has executed at least one beat. */
  poolProven: boolean
}

/** Deterministic LCG field in [−10, 10], matching the bench workload. */
export function makeInitialField(count: number, seed = 0x5eed): Float64Array {
  let state = seed >>> 0
  const next = (): number => {
    state = (state * 1664525 + 1013904223) >>> 0
    return (state / 0xffffffff) * 20 - 10
  }
  const out = new Float64Array(count * 6)
  for (let i = 0; i < out.length; i++) {
    out[i] = next()
  }
  return out
}

/** Lazily define (once) and return the named engine pool. */
export function ensureEnginePool(): Pool {
  if (!hasPool(ENGINE_POOL_NAME)) {
    definePool(ENGINE_POOL_NAME, { backend: 'auto' })
  }
  return getPool(ENGINE_POOL_NAME)
}

/** Current measured stats for the named pool, or null before first use. */
export function readPoolStats(): PoolStats | null {
  if (!hasPool(ENGINE_POOL_NAME)) {
    return null
  }
  try {
    return getPool(ENGINE_POOL_NAME).stats()
  } catch {
    return null
  }
}

function isQueueFull(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false
  }
  if ('code' in error && error.code === 'QueueFull') {
    return true
  }
  return 'name' in error && error.name === 'QueueFullError'
}

/**
 * One coalescing beat scheduler over a single mutable field state.
 *
 * `request()` collapses concurrent callers: while a beat is in flight
 * only the latest state is retained as pending; everything in between
 * is counted as `droppedStale` and never submitted.
 */
export class FieldScheduler {
  private inFlight = false
  private pending: Float64Array | null = null
  private telemetry: FieldTelemetry = {
    beats: 0,
    droppedStale: 0,
    queueFull: 0,
    lastDurationMs: 0,
    lastBackend: 'none',
    poolStats: null,
    poolProven: false,
  }

  /** Coalesced telemetry snapshot — measured counters only. */
  snapshot(): FieldTelemetry {
    return { ...this.telemetry, poolStats: readPoolStats() }
  }

  async request(state: Float64Array, backend: FieldBackend): Promise<FieldBeatResult> {
    if (this.inFlight) {
      this.pending = state
      this.telemetry.droppedStale += 1
      return { state, backend: 'dropped', durationMs: 0, queueFull: false }
    }
    this.inFlight = true
    try {
      let current = state
      let result = await this.runBeat(current, backend)
      let next = this.pending
      this.pending = null
      while (next !== null && next !== current) {
        current = next
        result = await this.runBeat(current, backend)
        next = this.pending
        this.pending = null
      }
      return result
    } finally {
      this.inFlight = false
    }
  }

  private async runBeat(state: Float64Array, backend: FieldBackend): Promise<FieldBeatResult> {
    const pool = ensureEnginePool()
    const started = performance.now()
    try {
      const advanced = await physicsIntegrate(pool, state, FIELD_PARAMS, { backend })
      const durationMs = performance.now() - started
      this.telemetry.beats += 1
      this.telemetry.lastDurationMs = durationMs
      this.telemetry.lastBackend = backend
      if (backend === 'pool') {
        this.telemetry.poolProven = true
      }
      return { state: advanced, backend, durationMs, queueFull: false }
    } catch (error) {
      if (isQueueFull(error)) {
        this.telemetry.queueFull += 1
        this.telemetry.lastBackend = 'dropped'
        return { state, backend: 'dropped', durationMs: 0, queueFull: true }
      }
      throw error
    }
  }
}
