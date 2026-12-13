import { describe, expect, it } from '@rstest/core'
import { CubeField } from '../src/cubeField'
import { formationTargets } from '../src/formations'

/**
 * F-20 regression: the reduced-motion still paints without running
 * beats, so the field must be able to settle onto the applied
 * formation's targets synchronously (settle-before-paint). Before
 * the fix, applyFormation(0) only changed the morph targets and
 * the still rendered the initial orbit positions while the HUD
 * reported the custom first formation.
 */
describe('CubeField.settle (F-20 settle-before-paint)', () => {
  it('snaps the field onto a custom formation and zeroes velocities', () => {
    const field = new CubeField(64)
    field.setFormation('ring')
    expect(field.snapshot().formation).toBe('ring')
    expect(field.snapshot().morph).toBe(0)

    field.settle()

    const targets = formationTargets('ring', 64)
    const state = field.currentState
    for (let i = 0; i < 64; i++) {
      expect(state[i * 6]).toBe(targets[i * 3])
      expect(state[i * 6 + 1]).toBe(targets[i * 3 + 1])
      expect(state[i * 6 + 2]).toBe(targets[i * 3 + 2])
      expect(state[i * 6 + 3]).toBe(0)
      expect(state[i * 6 + 4]).toBe(0)
      expect(state[i * 6 + 5]).toBe(0)
    }
    expect(field.snapshot().morph).toBe(1)
    expect(field.snapshot().formation).toBe('ring')
  })

  it('is idempotent on an already-settled field', () => {
    const field = new CubeField(64)
    field.setFormation('grid')
    field.settle()
    const settled = Float64Array.from(field.currentState)
    field.settle()
    expect(Array.from(field.currentState)).toEqual(Array.from(settled))
  })

  it('settles the default orbit formation onto its own targets', () => {
    const field = new CubeField(64)
    field.settle()
    const targets = formationTargets('orbit', 64)
    const state = field.currentState
    for (let i = 0; i < 64; i++) {
      expect(state[i * 6]).toBe(targets[i * 3])
      expect(state[i * 6 + 1]).toBe(targets[i * 3 + 1])
      expect(state[i * 6 + 2]).toBe(targets[i * 3 + 2])
    }
  })
})
