/**
 * Design-point field for the SAB probe (v0.3 Phase 5).
 *
 * This module once carried the v0.2 landing Engine's pooled
 * particle field (scheduler, pool wiring, telemetry). That Engine
 * was superseded in v0.4 Phase 3 by `@swcstudio/scene` — the
 * pooled cube field (`CubeField`, named pool `showcase-field`) —
 * and the scheduler/pool half of this file was retired with it.
 *
 * What remains is the SAB probe's own domain: the ENGINE-BENCH
 * design point (`.planning/research/ENGINE-BENCH.md`, SPE-46329) —
 * N = 100,000 particles, steps = 4 — as a deterministic field and
 * the parameter record the probe steps through
 * `physics.integrate` on its own named pool.
 */

import type { PhysicsParams } from '@swcstudio/multithreading'

/** ENGINE-BENCH design point: 100k particles, 4 substeps per call. */
export const FIELD_PARTICLES = 100_000
export const FIELD_STEPS = 4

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
