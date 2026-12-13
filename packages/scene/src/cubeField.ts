/**
 * Pooled cube field backing the showcase scene (SPE-47635).
 *
 * Design point from `.planning/research/CUBE-FIELD-BENCH.md`
 * (SPE-47634): **16,000 cubes, 4 substeps per beat**, stepped by
 * `physics.integrate` through the named pool `'showcase-field'`
 * (`definePool` / `getPool` from `@swcstudio/multithreading`). The
 * bench measured the pooled (Worker + WASM) beat at ≈1.1–1.7 ms vs
 * the main-thread fallback's ≈2.7–4.0 ms at this count — the pool
 * wins decisively, and the fallback's cost is large enough for the
 * page's backend toggle to be a measurable difference.
 *
 * Formations are steering, not teleportation: each beat nudges
 * velocities toward the active formation's (possibly mid-morph)
 * targets before the kernel integrates the state, so cubes fly
 * between shapes under the field's own forces. Steering is O(N)
 * main-thread arithmetic, identical on both backends, and is not
 * part of the pooled claim — the integration step is.
 *
 * Scheduler shape is the v0.2 Engine's coalescing discipline: at
 * most one beat in flight; beats requested while one runs collapse
 * into a single pending beat; a `QueueFull` rejection is telemetry,
 * never a freeze.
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
import { blendTargets, type FormationName, formationTargets } from './formations'

export const SHOWCASE_POOL_NAME = 'showcase-field'

/** Shipped design point (CUBE-FIELD-BENCH): 16,000 cubes × 4 steps. */
export const DEFAULT_CUBE_COUNT = 16_000
/** Low-power tier (CUBE-FIELD-BENCH): the reduced parameter set. */
export const LOW_POWER_CUBE_COUNT = 4_000
/** Supported maximum parameter (CUBE-FIELD-BENCH), not the default. */
export const MAX_CUBE_COUNT = 32_000

/**
 * The one cube-count clamp, shared by every layer that sizes itself
 * from a requested count (the fields body buffer, the scenes
 * instanced mesh, the HUD): floor to an integer, at least 1, at most
 * {@link MAX_CUBE_COUNT}. Layers must never clamp independently —
 * a mesh allocated for more bodies than the field holds renders the
 * remainder at their identity matrices, stacked at the origin.
 * A NaN count (an unset or mis-computed prop) falls back to
 * {@link DEFAULT_CUBE_COUNT}: Math.floor/Math.min/Math.max all
 * propagate NaN, so without the guard both layers would be sized
 * from NaN and break outright.
 */
export function clampCubeCount(count: number): number {
  if (Number.isNaN(count)) {
    return DEFAULT_CUBE_COUNT
  }
  return Math.max(1, Math.min(MAX_CUBE_COUNT, Math.floor(count)))
}

/**
 * Cap on impulses queued for the next beat. Impulses drain only at
 * the start of a beat, so an unbounded queue lets clicks made while
 * paused / hidden / reduced-motion accumulate without limit and
 * then apply sequentially over the whole field in a single resumed
 * beat — O(clicks × cubes) of stacked work. Beyond the cap the
 * oldest queued impulse drops.
 */
export const MAX_PENDING_IMPULSES = 4
export const FIELD_STEPS = 4

/**
 * The scene's parameter record. It differs from the bench record
 * (ENGINE-BENCH's gravity 9.8 / attractor 5.0) in exactly two values:
 * the field floats (gravity 0 — a formation cannot hold against a
 * 9.8 pull with any stable steering gain) and the central attraction
 * is gentler (2.0, texture rather than structure; steering keeps
 * the formations). Per-body kernel cost does not depend on these
 * values — the arithmetic is identical — and CUBE-FIELD-BENCH
 * corroborates the shipped record at the decision counts.
 */
export const CUBE_PARAMS: PhysicsParams = {
  dt: 1 / 60,
  steps: FIELD_STEPS,
  gravity: 0,
  damping: 0.05,
  attractor: 2.0,
  center: [0, 0, 0],
  bounds: [-10, 10],
  restitution: 0.7,
}

/** Hard speed cap for every cube, applied after steering and impulses. */
export const MAX_SPEED = 16
/** Largest velocity a single impulse may add to one cube. */
export const IMPULSE_MAX_ADD = 10
/** Per-beat steering gain toward formation targets. */
export const STEER_GAIN = 0.06
/** Per-beat steering damping — the spring's brake, so morphs glide instead of oscillating. */
export const STEER_DAMPING = 0.1
/** Beats over which a formation morph blends (≈1.2 s at 60 beats/s). */
export const MORPH_BEATS = 72

export type FieldBackend = 'pool' | 'fallback'

export interface CubeBeatResult {
  /** The advanced state (or the input state, when the beat was dropped). */
  state: Float64Array
  /** Which backend executed the beat. */
  backend: FieldBackend | 'dropped'
  /** Measured wall time of the beat in ms (0 when dropped). */
  durationMs: number
  /** True when the beat was rejected with QueueFull and counted, not thrown. */
  queueFull: boolean
}

export interface CubeTelemetry {
  beats: number
  droppedStale: number
  queueFull: number
  /** Impulses actually applied (drained into a beat that integrated). */
  impulses: number
  lastDurationMs: number
  lastBackend: FieldBackend | 'dropped' | 'none'
  poolStats: PoolStats | null
  /** True once a pool-routed beat has executed at least once. */
  poolProven: boolean
  cubeCount: number
  steps: number
  formation: FormationName
  /** Formation morph progress 0..1 (1 = settled on the formation). */
  morph: number
}

/** Initial state: the orbit formation with tangential drift velocities. */
export function makeInitialCubeState(count: number, seed = 0x5eed): Float64Array {
  const targets = formationTargets('orbit', count, seed)
  const out = new Float64Array(count * 6)
  for (let i = 0; i < count; i++) {
    const px = targets[i * 3] as number
    const py = targets[i * 3 + 1] as number
    const pz = targets[i * 3 + 2] as number
    out[i * 6] = px
    out[i * 6 + 1] = py
    out[i * 6 + 2] = pz
    // Tangential drift around the Y axis, magnitude ~1.5.
    const len = Math.hypot(px, pz)
    if (len < 1e-6) {
      out[i * 6 + 3] = 1.5
    } else {
      out[i * 6 + 3] = (-pz / len) * 1.5
      out[i * 6 + 5] = (px / len) * 1.5
    }
  }
  return out
}

/** Lazily define (once) and return the named showcase pool. */
export function ensureShowcasePool(): Pool {
  if (!hasPool(SHOWCASE_POOL_NAME)) {
    definePool(SHOWCASE_POOL_NAME, { backend: 'auto' })
  }
  return getPool(SHOWCASE_POOL_NAME)
}

/** Current measured stats for the named pool, or null before first use. */
export function readShowcasePoolStats(): PoolStats | null {
  if (!hasPool(SHOWCASE_POOL_NAME)) {
    return null
  }
  try {
    return getPool(SHOWCASE_POOL_NAME).stats()
  } catch {
    return null
  }
}

/** Clamp every body's speed to `maxSpeed`, in place. NaN velocities are zeroed. */
export function clampSpeeds(state: Float64Array, maxSpeed: number): void {
  for (let i = 0; i < state.length; i += 6) {
    const vx = state[i + 3] as number
    const vy = state[i + 4] as number
    const vz = state[i + 5] as number
    const speed = Math.hypot(vx, vy, vz)
    if (!Number.isFinite(speed)) {
      state[i + 3] = 0
      state[i + 4] = 0
      state[i + 5] = 0
    } else if (speed > maxSpeed) {
      const scale = maxSpeed / speed
      state[i + 3] = vx * scale
      state[i + 4] = vy * scale
      state[i + 5] = vz * scale
    }
  }
}

/**
 * Radial impulse from `origin`, in place: each cube gains velocity
 * away from the origin, falling off with distance and capped per
 * cube at {@link IMPULSE_MAX_ADD}; total speed is then clamped to
 * {@link MAX_SPEED}. A cube sitting exactly on the origin gets a
 * deterministic index-based direction — an impulse can never
 * produce a NaN.
 */
export function applyImpulse(
  state: Float64Array,
  origin: readonly [number, number, number],
  strength = 1,
): void {
  const [ox, oy, oz] = origin
  for (let i = 0; i < state.length; i += 6) {
    const cube = i / 6
    let dx = (state[i] as number) - ox
    let dy = (state[i + 1] as number) - oy
    let dz = (state[i + 2] as number) - oz
    let dist = Math.hypot(dx, dy, dz)
    if (!Number.isFinite(dist)) {
      continue
    }
    if (dist < 1e-6) {
      const angle = cube * 2.399963 // golden angle — deterministic spread
      dx = Math.cos(angle)
      dy = 0.35
      dz = Math.sin(angle)
      dist = Math.hypot(dx, dy, dz)
    }
    const add = Math.min((strength * 8) / (1 + (dist * dist) / 9), IMPULSE_MAX_ADD)
    state[i + 3] = (state[i + 3] as number) + (dx / dist) * add
    state[i + 4] = (state[i + 4] as number) + (dy / dist) * add
    state[i + 5] = (state[i + 5] as number) + (dz / dist) * add
  }
  clampSpeeds(state, MAX_SPEED)
}

/**
 * Damped-spring steering toward formation targets, in place:
 * `v += (target − p) × gain − v × damping` per beat, then speeds
 * are clamped. The damping term is what makes a morph arrive
 * instead of orbiting its target.
 */
export function steerTowardTargets(
  state: Float64Array,
  targets: Float64Array,
  gain = STEER_GAIN,
  damping = STEER_DAMPING,
): void {
  for (let i = 0; i < state.length; i += 6) {
    const t = (i / 6) * 3
    state[i + 3] =
      (state[i + 3] as number) +
      ((targets[t] as number) - (state[i] as number)) * gain -
      (state[i + 3] as number) * damping
    state[i + 4] =
      (state[i + 4] as number) +
      ((targets[t + 1] as number) - (state[i + 1] as number)) * gain -
      (state[i + 4] as number) * damping
    state[i + 5] =
      (state[i + 5] as number) +
      ((targets[t + 2] as number) - (state[i + 2] as number)) * gain -
      (state[i + 5] as number) * damping
  }
  clampSpeeds(state, MAX_SPEED)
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

interface PendingImpulse {
  origin: readonly [number, number, number]
  strength: number
}

/**
 * One cube field: state, formation steering and the coalescing beat
 * scheduler over the named `showcase-field` pool.
 */
export class CubeField {
  readonly count: number
  private state: Float64Array
  private formation: FormationName = 'orbit'
  private morphFrom: Float64Array
  private morphTo: Float64Array
  private morphT = 1
  /** Bumped by every setFormation; a beat captures it so its
   *  rollback can tell its own morph from a newer one. */
  private morphEpoch = 0
  private readonly seed: number
  private inFlight = false
  private pendingBeat = false
  private impulses: PendingImpulse[] = []
  /**
   * The state as of the last completed beat (the initial state
   * before the first). Coalesced callers resolve with this — never
   * the live buffer, which an in-flight pool beat may already have
   * steered, or transferred to a worker (detached, zero-length).
   */
  private lastSettledState: Float64Array
  private telemetry: Omit<
    CubeTelemetry,
    'poolStats' | 'cubeCount' | 'steps' | 'formation' | 'morph'
  > = {
    beats: 0,
    droppedStale: 0,
    queueFull: 0,
    impulses: 0,
    lastDurationMs: 0,
    lastBackend: 'none',
    poolProven: false,
  }

  constructor(count = DEFAULT_CUBE_COUNT, seed = 0x5eed) {
    this.count = clampCubeCount(count)
    this.seed = seed
    this.state = makeInitialCubeState(this.count, seed)
    this.lastSettledState = this.state.slice()
    this.morphFrom = formationTargets('orbit', this.count, seed)
    this.morphTo = this.morphFrom
  }

  /** The live interleaved state — the renderer's source, read-only by convention. */
  get currentState(): Float64Array {
    return this.state
  }

  get activeFormation(): FormationName {
    return this.formation
  }

  /** Begin a physical morph toward `name` (no-op when already there and settled). */
  setFormation(name: FormationName): void {
    if (name === this.formation && this.morphT >= 1) {
      return
    }
    this.morphEpoch += 1
    this.morphFrom = this.effectiveTargets()
    this.morphTo = formationTargets(name, this.count, this.seed)
    this.morphT = 0
    this.formation = name
  }

  /**
   * Settle-before-paint (F-20): snap every body onto the active
   * formation's targets, zero velocities, and mark the morph
   * complete. Beats steer the field toward its targets gradually;
   * a consumer that paints without running beats (the
   * reduced-motion still) calls this first, so the one painted
   * frame shows the formation the field reports — not the initial
   * orbit positions under a different formation's name. Idempotent
   * on an already-settled field. Must not be called while a beat
   * is in flight (the still path runs no beats by construction).
   */
  settle(): void {
    const targets = this.morphTo
    for (let i = 0; i < this.count; i++) {
      const s = i * 6
      const t = i * 3
      this.state[s] = targets[t] as number
      this.state[s + 1] = targets[t + 1] as number
      this.state[s + 2] = targets[t + 2] as number
      this.state[s + 3] = 0
      this.state[s + 4] = 0
      this.state[s + 5] = 0
    }
    this.morphFrom = this.morphTo
    this.morphT = 1
    this.lastSettledState = this.state.slice()
  }

  /**
   * Queue a radial impulse, applied at the start of the next beat.
   * The queue is bounded ({@link MAX_PENDING_IMPULSES}); beyond the
   * cap the oldest queued impulse drops, so clicks made while no
   * beat is running cannot stack unbounded work into the next one.
   */
  impulse(origin: readonly [number, number, number], strength = 1): void {
    this.impulses.push({ origin, strength })
    if (this.impulses.length > MAX_PENDING_IMPULSES) {
      this.impulses.splice(0, this.impulses.length - MAX_PENDING_IMPULSES)
    }
  }

  /** Coalesced telemetry snapshot — measured counters only. */
  snapshot(): CubeTelemetry {
    return {
      ...this.telemetry,
      poolStats: readShowcasePoolStats(),
      cubeCount: this.count,
      steps: FIELD_STEPS,
      formation: this.formation,
      morph: this.morphT,
    }
  }

  /**
   * Request one beat. Concurrent callers coalesce: while a beat is
   * in flight, later requests collapse into a single follow-up beat
   * and resolve as `dropped` — the follow-up's result reaches the
   * original caller, per the v0.2 scheduler's contract.
   */
  async request(backend: FieldBackend): Promise<CubeBeatResult> {
    if (this.inFlight) {
      this.pendingBeat = true
      this.telemetry.droppedStale += 1
      // A copy of the settled snapshot: the snapshot itself stays
      // private, so a caller mutating its result cannot corrupt
      // the state the next coalesced caller resolves with.
      return {
        state: this.lastSettledState.slice(),
        backend: 'dropped',
        durationMs: 0,
        queueFull: false,
      }
    }
    this.inFlight = true
    try {
      let result = await this.runBeat(backend)
      while (this.pendingBeat) {
        this.pendingBeat = false
        result = await this.runBeat(backend)
      }
      return result
    } catch (error) {
      // A failed beat must not leave a coalesced follow-up armed:
      // the next successful request would otherwise run an extra
      // beat nobody asked for.
      this.pendingBeat = false
      throw error
    } finally {
      this.inFlight = false
    }
  }

  private effectiveTargets(): Float64Array {
    if (this.morphT >= 1) {
      return this.morphTo
    }
    // Smoothstep the blend so morphs ease at both ends.
    const t = this.morphT
    return blendTargets(this.morphFrom, this.morphTo, t * t * (3 - 2 * t))
  }

  private async runBeat(backend: FieldBackend): Promise<CubeBeatResult> {
    // A failed or dropped beat must leave the field exactly as it
    // was: the beat's inputs (impulses, morph advance, steering)
    // mutate the live state before integration, so snapshot first
    // and roll back on ANY integration failure, re-queueing the
    // drained impulses; the next beat then applies the inputs
    // exactly once instead of steering a second time from
    // already-steered velocities. The snapshot is one flat copy of
    // the state buffer — small against the beat's own cost, which
    // already hands the buffer to the pool on every beat.
    const snapshot = this.state.slice()
    const morphTBefore = this.morphT
    const morphEpochBefore = this.morphEpoch
    const drained = this.impulses
    this.impulses = []
    // Impulses and steering are inputs to this beat's integration.
    for (const pending of drained) {
      applyImpulse(this.state, pending.origin, pending.strength)
    }
    if (this.morphT < 1) {
      this.morphT = Math.min(1, this.morphT + 1 / MORPH_BEATS)
    }
    steerTowardTargets(this.state, this.effectiveTargets())

    try {
      // Pool acquisition is inside the rollback scope
      // (SOTA-V04-06): a factory failure on first use must roll
      // the beat back like an integration failure - snapshot
      // restored, morph rewound, impulses re-queued - instead of
      // consuming the beat's inputs and leaving the field steered.
      const pool = ensureShowcasePool()
      const started = performance.now()
      const advanced = await physicsIntegrate(pool, this.state, CUBE_PARAMS, { backend })
      const durationMs = performance.now() - started
      this.state = advanced
      // A COPY, never the live buffer (F-26): the next beat steers
      // this.state in place and a pool beat may transfer it to a
      // worker — either would silently rewrite (or detach) the
      // snapshot coalesced callers resolve with.
      this.lastSettledState = advanced.slice()
      this.telemetry.beats += 1
      this.telemetry.impulses += drained.length
      this.telemetry.lastDurationMs = durationMs
      this.telemetry.lastBackend = backend
      if (backend === 'pool') {
        this.telemetry.poolProven = true
      }
      return { state: advanced, backend, durationMs, queueFull: false }
    } catch (error) {
      // Assign, never set(): a pool beat may have TRANSFERRED the
      // state buffer to the worker, detaching this.state — writing
      // into a detached array would throw and leave an empty field.
      // The snapshot copy becomes the live buffer, exactly as the
      // success path assigns the integrated buffer.
      this.state = snapshot
      // Roll the morph back only if it is still this beat's morph:
      // a setFormation that landed while the beat was in flight
      // starts a NEW morph at 0, and restoring the old progress
      // over it would start it part-way through (or settled).
      if (this.morphEpoch === morphEpochBefore) {
        this.morphT = morphTBefore
      }
      this.impulses = [...drained, ...this.impulses]
      if (this.impulses.length > MAX_PENDING_IMPULSES) {
        // The re-queue obeys the same bound as impulse() (F-25):
        // impulses queued while the beat was in flight join the
        // drained ones, and repeated failures must not grow the
        // queue past the cap — the oldest drop, exactly as in
        // impulse().
        this.impulses.splice(0, this.impulses.length - MAX_PENDING_IMPULSES)
      }
      if (isQueueFull(error)) {
        this.telemetry.queueFull += 1
        this.telemetry.lastBackend = 'dropped'
        // Same rule as the coalesced-dropped result (F-29): a copy
        // of the last settled state — the live buffer (the rollback
        // snapshot) is what the next beat steers, so handing it out
        // would let that beat rewrite a result already delivered.
        return {
          state: this.lastSettledState.slice(),
          backend: 'dropped',
          durationMs: 0,
          queueFull: true,
        }
      }
      throw error
    }
  }
}
