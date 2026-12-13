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
 * SOTA-V04-06 regression harness (PR #31 F-32): the pool factory
 * throws on its first invocation, so `ensureShowcasePool()` fails
 * inside the beat. Pool acquisition sits inside runBeat's
 * rollback scope: the failed beat must leave the field bitwise
 * untouched (impulse, steering and morph advance all rolled
 * back, impulses re-queued), and the retry - the factory now
 * succeeds - must apply the inputs exactly once, landing
 * bitwise-identical to a field that never failed.
 */
const gate = { throwNext: true }

function makeFakePool(): Pool {
  const inner = createPool({ backend: 'fallback' })
  const run = async (
    kernelId: string,
    payload: KernelPayload,
    options?: RunOptions,
  ): Promise<KernelResult> => inner.run(kernelId, payload, options)
  return {
    kind: 'auto',
    run,
    async runDetailed(
      kernelId: string,
      payload: KernelPayload,
      options?: RunOptions,
    ): Promise<RunOutcome> {
      const result = await run(kernelId, payload, options)
      return { result, backend: 'fallback' }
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

registerPoolFactory((_options?: PoolOptions): Pool => {
  if (gate.throwNext) {
    gate.throwNext = false
    throw new Error('pool factory exploded (fake)')
  }
  return makeFakePool()
})

describe('CubeField pool-acquisition failure', () => {
  it('rolls the beat back completely and applies its inputs exactly once on retry', async () => {
    const field = new CubeField(32)
    const before = Float64Array.from(field.currentState)
    field.impulse([0, 0, 0], 2)
    field.setFormation('grid')

    await expect(field.request('pool')).rejects.toThrow('pool factory exploded')
    // Nothing leaked into the live state: no impulse, no steering,
    // no morph advance.
    expect(Array.from(field.currentState)).toEqual(Array.from(before))
    expect(field.snapshot().morph).toBe(0)
    expect(field.snapshot().beats).toBe(0)

    // The retry applies the queued inputs exactly once: the field
    // lands bitwise-identical to a reference field that queued the
    // same inputs and never failed.
    const reference = new CubeField(32)
    reference.impulse([0, 0, 0], 2)
    reference.setFormation('grid')
    await reference.request('pool')
    await field.request('pool')
    expect(Array.from(field.currentState)).toEqual(Array.from(reference.currentState))
    expect(field.snapshot().morph).toBe(reference.snapshot().morph)
    expect(field.snapshot().impulses).toBe(1)
  }, 30_000)
})
