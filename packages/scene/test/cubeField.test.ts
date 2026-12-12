import { describe, expect, it } from '@rstest/core'
import {
  applyImpulse,
  CubeField,
  clampCubeCount,
  clampSpeeds,
  DEFAULT_CUBE_COUNT,
  IMPULSE_MAX_ADD,
  MAX_CUBE_COUNT,
  MAX_PENDING_IMPULSES,
  MAX_SPEED,
  makeInitialCubeState,
  steerTowardTargets,
} from '../src/cubeField'
import { formationTargets } from '../src/formations'

function maxSpeed(state: Float64Array): number {
  let max = 0
  for (let i = 0; i < state.length; i += 6) {
    const speed = Math.hypot(state[i + 3] as number, state[i + 4] as number, state[i + 5] as number)
    if (speed > max) {
      max = speed
    }
  }
  return max
}

function meanDistanceToTargets(state: Float64Array, targets: Float64Array): number {
  let sum = 0
  for (let i = 0; i < state.length; i += 6) {
    const t = (i / 6) * 3
    sum += Math.hypot(
      (state[i] as number) - (targets[t] as number),
      (state[i + 1] as number) - (targets[t + 1] as number),
      (state[i + 2] as number) - (targets[t + 2] as number),
    )
  }
  return sum / (state.length / 6)
}

describe('makeInitialCubeState', () => {
  it('starts on the orbit formation with finite, capped velocities', () => {
    const state = makeInitialCubeState(200)
    expect(state).toHaveLength(200 * 6)
    for (const value of state) {
      expect(Number.isFinite(value)).toBe(true)
    }
    expect(maxSpeed(state)).toBeLessThanOrEqual(MAX_SPEED)
  })
})

describe('clampSpeeds', () => {
  it('caps over-limit speeds and zeroes NaN velocities', () => {
    const state = new Float64Array([0, 0, 0, 100, 0, 0, 0, 0, 0, Number.NaN, 1, 1])
    clampSpeeds(state, MAX_SPEED)
    expect(state[3]).toBe(MAX_SPEED)
    expect(state[9]).toBe(0)
    expect(state[10]).toBe(0)
    expect(state[11]).toBe(0)
  })
})

describe('applyImpulse', () => {
  it('pushes cubes away from the origin, capped per cube and overall', () => {
    const state = makeInitialCubeState(64)
    const before = Float64Array.from(state)
    applyImpulse(state, [0, 0, 0], 1)
    // Every cube gained speed but none exceeds the global cap, and
    // no cube's velocity jump exceeds the per-cube impulse cap
    // (plus the initial drift).
    expect(maxSpeed(state)).toBeLessThanOrEqual(MAX_SPEED)
    for (let i = 0; i < state.length; i += 6) {
      const dv = Math.hypot(
        (state[i + 3] as number) - (before[i + 3] as number),
        (state[i + 4] as number) - (before[i + 4] as number),
        (state[i + 5] as number) - (before[i + 5] as number),
      )
      expect(dv).toBeLessThanOrEqual(IMPULSE_MAX_ADD + 1e-9)
    }
    for (const value of state) {
      expect(Number.isFinite(value)).toBe(true)
    }
  })

  it('never produces NaN when a cube sits exactly on the impulse origin', () => {
    const state = new Float64Array([0, 0, 0, 0, 0, 0])
    applyImpulse(state, [0, 0, 0], 5)
    for (const value of state) {
      expect(Number.isFinite(value)).toBe(true)
    }
    expect(maxSpeed(state)).toBeGreaterThan(0)
  })
})

describe('steerTowardTargets', () => {
  it('adds velocity toward the targets', () => {
    const state = new Float64Array([0, 0, 0, 0, 0, 0])
    const targets = new Float64Array([10, 0, 0])
    steerTowardTargets(state, targets, 0.05)
    expect(state[3]).toBeCloseTo(0.5)
    expect(state[4]).toBe(0)
    expect(state[5]).toBe(0)
  })
})

describe('CubeField scheduler', () => {
  it('coalesces concurrent beats like the v0.2 field scheduler', async () => {
    const field = new CubeField(8)
    const first = field.request('fallback')
    const dropped = await field.request('fallback')
    expect(dropped.backend).toBe('dropped')
    const result = await first
    expect(result.backend).toBe('fallback')
    const telemetry = field.snapshot()
    expect(telemetry.beats).toBe(2)
    expect(telemetry.droppedStale).toBe(1)
    expect(telemetry.cubeCount).toBe(8)
    expect(telemetry.lastBackend).toBe('fallback')
  }, 30_000)

  it('steers the field toward a new formation over beats', async () => {
    const field = new CubeField(120)
    const grid = formationTargets('grid', 120)
    const before = meanDistanceToTargets(field.currentState, grid)
    field.setFormation('grid')
    for (let beat = 0; beat < 240; beat++) {
      await field.request('fallback')
    }
    const after = meanDistanceToTargets(field.currentState, grid)
    expect(after).toBeLessThan(before * 0.5)
    const telemetry = field.snapshot()
    expect(telemetry.formation).toBe('grid')
    expect(telemetry.morph).toBe(1)
    for (const value of field.currentState) {
      expect(Number.isFinite(value)).toBe(true)
    }
  }, 60_000)

  it('clamps cube counts to the shared [1, MAX_CUBE_COUNT] range', () => {
    expect(clampCubeCount(0)).toBe(1)
    expect(clampCubeCount(-5)).toBe(1)
    expect(clampCubeCount(3.9)).toBe(3)
    expect(clampCubeCount(16_000)).toBe(16_000)
    expect(clampCubeCount(MAX_CUBE_COUNT)).toBe(MAX_CUBE_COUNT)
    expect(clampCubeCount(100_000)).toBe(MAX_CUBE_COUNT)
    expect(new CubeField(100_000).snapshot().cubeCount).toBe(MAX_CUBE_COUNT)
  })

  it('falls back to the default count for a NaN count instead of sizing from NaN', () => {
    // Math.floor/Math.min/Math.max all propagate NaN, so an
    // unguarded clamp would size the field (and the mesh) from NaN.
    expect(clampCubeCount(Number.NaN)).toBe(DEFAULT_CUBE_COUNT)
    expect(clampCubeCount(Number.POSITIVE_INFINITY)).toBe(MAX_CUBE_COUNT)
    expect(new CubeField(Number.NaN).snapshot().cubeCount).toBe(DEFAULT_CUBE_COUNT)
  })

  it('bounds the pending-impulse queue, dropping the oldest beyond the cap', async () => {
    // Regression: the queue drained only at the start of a beat, so
    // clicks made while paused stacked unbounded work into the
    // resumed beat. Queue cap+3 impulses — the first three (at a
    // far origin) must drop, leaving exactly the last cap impulses,
    // so the beat must land bitwise-identical to a field that only
    // ever queued those.
    const dropped = new CubeField(32)
    const reference = new CubeField(32)
    for (let i = 0; i < 3; i++) {
      dropped.impulse([9, 9, 9], 1)
    }
    for (let i = 0; i < MAX_PENDING_IMPULSES; i++) {
      dropped.impulse([0, 0, 0], 1)
      reference.impulse([0, 0, 0], 1)
    }
    const a = await dropped.request('fallback')
    const b = await reference.request('fallback')
    expect(Array.from(a.state)).toEqual(Array.from(b.state))
  }, 30_000)

  it('applies a queued impulse on the next beat without NaN', async () => {
    const field = new CubeField(32)
    field.impulse([0, 0, 0], 2)
    const result = await field.request('fallback')
    expect(result.backend).toBe('fallback')
    for (const value of result.state) {
      expect(Number.isFinite(value)).toBe(true)
    }
    expect(maxSpeed(result.state)).toBeLessThanOrEqual(MAX_SPEED)
  }, 30_000)
})
