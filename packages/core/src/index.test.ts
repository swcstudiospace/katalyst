import { describe, expect, it } from '@rstest/core'
import { fetchProjects, generateRows } from './index'

describe('fetchProjects', () => {
  it('returns the project list as a fresh copy', async () => {
    const first = await fetchProjects(0)
    const second = await fetchProjects(0)
    expect(first.length).toBeGreaterThan(0)
    expect(first).toEqual(second)
    expect(first).not.toBe(second)
  })
})

describe('generateRows', () => {
  it('is deterministic for a given seed', () => {
    expect(generateRows(25, 7)).toEqual(generateRows(25, 7))
    expect(generateRows(25, 7)).not.toEqual(generateRows(25, 8))
  })

  it('respects the requested count and value ranges', () => {
    const rows = generateRows(500)
    expect(rows).toHaveLength(500)
    for (const row of rows) {
      expect(row.score).toBeGreaterThanOrEqual(0)
      expect(row.score).toBeLessThan(1000)
      expect(row.name.length).toBeGreaterThan(0)
    }
  })
})
