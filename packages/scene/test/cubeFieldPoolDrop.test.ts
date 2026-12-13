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
 * F-8/F-12 regression harness: a pool whose behaviour is switched
 * by `gate.mode` — 'full' refuses with QueueFull, 'error' throws a
 * generic integration failure, 'open' delegates to a real fallback
 * pool — registered through the multithreading package's factory
 * seam so the field's named `showcase-field` pool is this fake.
 * A dropped or failed beat must leave the field bitwise untouched
 * (impulse, steering and morph advance all rolled back, impulses
 * re-queued, no coalesced follow-up left armed), and the next
 * successful beat must apply the inputs exactly once — landing
 * bitwise-identical to a field that never failed.
 */
const gate = { mode: 'full' as 'full' | 'error' | 'open' }

function queueFullError(): Error {
  const error = new Error('QueueFull: fake pool is saturated') as Error & { code: string }
  error.code = 'QueueFull'
  return error
}

function makeFakePool(): Pool {
  const inner = createPool({ backend: 'fallback' })
  const run = async (
    kernelId: string,
    payload: KernelPayload,
    options?: RunOptions,
  ): Promise<KernelResult> => {
    if (gate.mode === 'full') {
      throw queueFullError()
    }
    if (gate.mode === 'error') {
      throw new Error('integration exploded (fake)')
    }
    return inner.run(kernelId, payload, options)
  }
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

registerPoolFactory((_options?: PoolOptions): Pool => makeFakePool())

describe('CubeField dropped beats (QueueFull)', () => {
  it('rolls a dropped beat back completely and applies its inputs exactly once on retry', async () => {
    gate.mode = 'full'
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
    gate.mode = 'open'
    const reference = new CubeField(32)
    reference.impulse([0, 0, 0], 2)
    reference.setFormation('grid')
    await reference.request('pool')
    await dropped.request('pool')
    expect(Array.from(dropped.currentState)).toEqual(Array.from(reference.currentState))
    expect(dropped.snapshot().morph).toBe(reference.snapshot().morph)
    expect(dropped.snapshot().impulses).toBe(1)
  }, 30_000)
})

describe('CubeField failed beats (integration error)', () => {
  it('rolls back on a non-QueueFull failure and leaves no follow-up beat armed', async () => {
    gate.mode = 'error'
    const field = new CubeField(32)
    const before = Float64Array.from(field.currentState)
    field.impulse([0, 0, 0], 2)

    const failing = field.request('pool')
    // A concurrent caller coalesces: it arms the follow-up beat and
    // resolves as dropped.
    const coalesced = await field.request('pool')
    expect(coalesced.backend).toBe('dropped')
    let failure: unknown = null
    try {
      await failing
    } catch (error) {
      failure = error
    }
    expect(failure).toBeInstanceOf(Error)
    // The failed beat left nothing behind: state bitwise untouched.
    expect(Array.from(field.currentState)).toEqual(Array.from(before))

    // The next request runs exactly one beat — a follow-up left
    // armed by the failure would run a second beat and diverge
    // from the reference field.
    gate.mode = 'open'
    const reference = new CubeField(32)
    reference.impulse([0, 0, 0], 2)
    await reference.request('pool')
    await field.request('pool')
    expect(Array.from(field.currentState)).toEqual(Array.from(reference.currentState))
    expect(field.snapshot().impulses).toBe(1)
  }, 30_000)
})

describe('CubeField morph rollback (concurrent setFormation)', () => {
  it("does not roll a newer morph back to the failed beat's progress", async () => {
    gate.mode = 'full'
    const field = new CubeField(32)
    expect(field.snapshot().formation).toBe('orbit')
    expect(field.snapshot().morph).toBe(1)

    const inFlight = field.request('pool')
    // Lands while the beat is in flight: a NEW morph starts at 0.
    field.setFormation('grid')
    const result = await inFlight
    expect(result.queueFull).toBe(true)
    expect(field.snapshot().formation).toBe('grid')
    // The rollback must not restore the old morph's settled
    // progress (1) over the new morph: it starts from 0.
    expect(field.snapshot().morph).toBe(0)
  }, 30_000)
})
