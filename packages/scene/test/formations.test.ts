import { describe, expect, it } from '@rstest/core'
import { blendTargets, formationTargets, makeRng } from '../src/formations'

const COUNT = 500

describe('formationTargets', () => {
  it('produces count×3 finite positions for every formation', () => {
    for (const name of ['orbit', 'ring', 'grid', 'scatter'] as const) {
      const targets = formationTargets(name, COUNT)
      expect(targets).toHaveLength(COUNT * 3)
      for (const value of targets) {
        expect(Number.isFinite(value)).toBe(true)
      }
    }
  })

  it('is deterministic per seed and differs across seeds', () => {
    const a = formationTargets('scatter', COUNT, 7)
    const b = formationTargets('scatter', COUNT, 7)
    const c = formationTargets('scatter', COUNT, 8)
    expect(Array.from(a)).toEqual(Array.from(b))
    expect(Array.from(a)).not.toEqual(Array.from(c))
  })

  it('keeps every formation inside the physics bounds (±10, with margin)', () => {
    for (const name of ['orbit', 'ring', 'grid', 'scatter'] as const) {
      const targets = formationTargets(name, COUNT)
      for (const value of targets) {
        expect(Math.abs(value)).toBeLessThanOrEqual(9.5)
      }
    }
  })

  it('places orbit targets on the benched shell (radius 6..9)', () => {
    const targets = formationTargets('orbit', COUNT)
    for (let i = 0; i < COUNT; i++) {
      const r = Math.hypot(
        targets[i * 3] as number,
        targets[i * 3 + 1] as number,
        targets[i * 3 + 2] as number,
      )
      expect(r).toBeGreaterThanOrEqual(5.9)
      expect(r).toBeLessThanOrEqual(9.1)
    }
  })

  it('keeps grid targets inside the bounds at the low-power and shipped counts', () => {
    // Regression: at a fixed 1.6 spacing the lattice spans ±20 at
    // 16,000 cubes and ±12 at 4,000 — outside the ±10 physics
    // bounds, where the grid formation could never form.
    for (const count of [4_000, 16_000]) {
      const targets = formationTargets('grid', count)
      let max = 0
      for (const value of targets) {
        max = Math.max(max, Math.abs(value))
      }
      expect(max).toBeLessThanOrEqual(9.5)
    }
  })

  it('places grid targets on a regular lattice', () => {
    const targets = formationTargets('grid', 27)
    const xs = new Set<number>()
    for (let i = 0; i < 27; i++) {
      xs.add(Math.round((targets[i * 3] as number) * 10) / 10)
    }
    // 3×3×3 lattice at spacing 1.6 centred on the origin.
    expect([...xs].sort((a, b) => a - b)).toEqual([-1.6, 0, 1.6])
  })
})

describe('makeRng', () => {
  it('never leaves [0, 1) \u2014 the grid shuffle indexes with floor(rng() * (i + 1))', () => {
    // Dividing the LCG state by 2^32 - 1 could return exactly 1.0
    // (state 0xffffffff), indexing one past the shuffle's end.
    const rng = makeRng(0x5eed)
    for (let i = 0; i < 100_000; i++) {
      const value = rng()
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThan(1)
    }
  })
})

describe('blendTargets', () => {
  it('returns the endpoints at t=0 and t=1 and clamps outside', () => {
    const a = new Float64Array([0, 10, -4])
    const b = new Float64Array([4, -10, 8])
    expect(Array.from(blendTargets(a, b, 0))).toEqual([0, 10, -4])
    expect(Array.from(blendTargets(a, b, 1))).toEqual([4, -10, 8])
    expect(Array.from(blendTargets(a, b, -3))).toEqual([0, 10, -4])
    expect(Array.from(blendTargets(a, b, 2))).toEqual([4, -10, 8])
    expect(Array.from(blendTargets(a, b, 0.5))).toEqual([2, 0, 2])
  })
})
