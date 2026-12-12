import { describe, expect, it } from '@rstest/core'
import type {
  KernelPayload,
  KernelResult,
  Pool,
  PoolOptions,
  PoolStats,
  RunOptions,
  RunOutcome,
} from '@swcstudio/multithreading'
import { createPool, registerPoolFactory } from '@swcstudio/multithreading'
import { CubeField } from '../src/cubeField'

/**
 * F-8 regression harness: a pool that refuses with QueueFull while
 * `full` is set and delegates to a real fallback pool otherwise,
 * registered through the multithreading package's factory seam so
 * the field's named `showcase-field` pool is this fake. A dropped
 * beat must leave the field bitwise untouched (impulse, steering
 * and morph advance all rolled back, impulses re-queued), and the
 * follow-up beat must apply the inputs exactly once — landing
 * bitwise-identical to a field that never dropped.
 */
const gate = { full: true }

function queueFullError(): Error {
  const error = new Error('QueueFull: fake pool is saturated') as Error & { code: string }
  error.code = 'QueueFull'
  return error
}

function makeFakePool(): Pool {
  const inner = createPool({ backend: 'fallback' })
  return {
    kind: 'auto',
    async run(
      kernelId: string,
      payload: KernelPayload,
      options?: RunOptions,
    ): Promise<KernelResult> {
      if (gate.full) {
        throw queueFullError()
      }
      return inner.run(kernelId, payload, options)
    },
    async runDetailed(
      kernelId: string,
      payload: KernelPayload,
      options?: RunOptions,
    ): Promise<RunOutcome> {
      if (gate.full) {
        throw queueFullError()
      }
      return inner.runDetailed(kernelId, payload, options)
    },
    stats(): PoolStats {
      return {
        threads: 1,
        queueDepth: 0,
        active: 0,
        submitted: 0,
        completed: 0,
        failed: 0,
        cancelled: 0,
      }
    },
    async close(): Promise<void> {
      await inner.close()
    },
  }
}

registerPoolFactory((_options?: PoolOptions): Pool => makeFakePool())

describe('CubeField dropped beats (QueueFull)', () => {
  it('rolls a dropped beat back completely and applies its inputs exactly once on retry', async () => {
    gate.full = true
    const dropped = new CubeField(32)
    const before = Float64Array.from(dropped.currentState)
    dropped.impulse([0, 0, 0], 2)
    dropped.setFormation('grid')

    const dropResult = await dropped.request('pool')
    expect(dropResult.queueFull).toBe(true)
    expect(dropResult.backend).toBe('dropped')
    // Nothing leaked into the live state: no impulse, no steering,
    // no morph advance.
    expect(Array.from(dropped.currentState)).toEqual(Array.from(before))
    expect(dropped.snapshot().morph).toBe(0)

    // The retry applies the queued inputs exactly once: the field
    // lands bitwise-identical to a reference field that queued the
    // same inputs and never dropped.
    gate.full = false
    const reference = new CubeField(32)
    reference.impulse([0, 0, 0], 2)
    reference.setFormation('grid')
    await reference.request('pool')
    await dropped.request('pool')
    expect(Array.from(dropped.currentState)).toEqual(Array.from(reference.currentState))
    expect(dropped.snapshot().morph).toBe(reference.snapshot().morph)
  }, 30_000)
})
