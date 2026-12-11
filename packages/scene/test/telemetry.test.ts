import { describe, expect, it } from '@rstest/core'
import type { PoolStats } from '@swcstudio/multithreading'
import { backendLabel, formatPoolStats, formatStepMs, formatThreads } from '../src/telemetry'

const stats: PoolStats = {
  threads: 8,
  queueDepth: 0,
  active: 1,
  submitted: 120,
  completed: 119,
  failed: 0,
  cancelled: 0,
}

describe('telemetry formatting', () => {
  it('formats step times and the pre-beat placeholder', () => {
    expect(formatStepMs(12.34)).toBe('12.3 ms')
    expect(formatStepMs(0)).toBe('—')
    expect(formatStepMs(null)).toBe('—')
    expect(formatStepMs(undefined)).toBe('—')
  })

  it('labels the backends honestly', () => {
    expect(backendLabel('pool')).toBe('pool (showcase-field)')
    expect(backendLabel('fallback')).toBe('main-thread fallback')
  })

  it('formats pool stats and threads, with placeholders before measurement', () => {
    expect(formatPoolStats(null)).toBe('not yet measured')
    expect(formatPoolStats(stats)).toBe(
      'submitted 120 · completed 119 · failed 0 · active 1 · depth 0',
    )
    expect(formatThreads(null)).toBe('—')
    expect(formatThreads(stats)).toBe('8')
  })
})
