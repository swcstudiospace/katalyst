import { describe, expect, it } from '@rstest/core'
import { FieldScheduler, makeInitialField } from '../src/engine/particleField'

describe('FieldScheduler coalescing', () => {
  it('delivers the coalesced retry beat to the original caller instead of dropping it', async () => {
    const scheduler = new FieldScheduler()
    const first = makeInitialField(2, 0x1)
    const latest = makeInitialField(2, 0x2)
    const pending = scheduler.request(first, 'fallback')
    const dropped = await scheduler.request(latest, 'fallback')
    expect(dropped.backend).toBe('dropped')
    const result = await pending
    // The coalesced retry ran and its advanced state reaches the caller.
    expect(result.backend).toBe('fallback')
    expect(result.state).toHaveLength(latest.length)
    expect(Array.from(result.state)).not.toEqual(Array.from(latest))
    const telemetry = scheduler.snapshot()
    expect(telemetry.beats).toBe(2)
    expect(telemetry.droppedStale).toBe(1)
  }, 30000)
})
