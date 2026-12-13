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
 * F-22 / F-25 regression harness: a pool whose run can be held
 * open by the test (`gate.hold`), released to a real fallback
 * pool, or released with an error — registered through the
 * factory seam so the field's named `showcase-field` pool is
 * this fake.
 *
 * F-22: a caller coalesced while a beat is in flight resolved
 * with the LIVE state buffer — already steered by the in-flight
 * beat, and on the worker path transferred/detached (zero-length).
 * It must resolve with the last settled state instead.
 *
 * F-25: the failure rollback re-queued impulses as
 * [...drained, ...queued] with no cap, so failures while clicking
 * grew the queue past MAX_PENDING_IMPULSES. The re-queue must obey
 * the same bound as impulse() — the retry then applies exactly
 * the newest MAX_PENDING_IMPULSES impulses, landing bitwise on a
 * reference field that queued only those.
 */
const gate: {
  mode: 'open' | 'hold'
  hold: { release: () => void; fail: (error: Error) => void } | null
} = { mode: 'open', hold: null }

function makeFakePool(): Pool {
  const inner = createPool({ backend: 'fallback' })
  const run = async (
    kernelId: string,
    payload: KernelPayload,
    options?: RunOptions,
  ): Promise<KernelResult> => {
    if (gate.mode === 'hold') {
      return new Promise<KernelResult>((resolve, reject) => {
        gate.hold = {
          release: () => {
            inner.run(kernelId, payload, options).then(resolve, reject)
          },
          fail: (error: Error) => reject(error),
        }
      })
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

describe('CubeField coalesced callers (F-22)', () => {
  it('resolve with the last settled state, never the in-flight live buffer', async () => {
    gate.mode = 'hold'
    gate.hold = null
    const field = new CubeField(32)
    const initial = Float64Array.from(field.currentState)

    const inFlight = field.request('pool')
    const coalesced = await field.request('pool')
    expect(coalesced.backend).toBe('dropped')
    // Full-length and bitwise the state as of the last completed
    // beat (the initial state) — the live buffer at this moment
    // has already been steered by the in-flight beat.
    expect(coalesced.state).toHaveLength(32 * 6)
    expect(Array.from(coalesced.state)).toEqual(Array.from(initial))

    // Release into 'open': the coalesced caller armed a follow-up
    // beat, which must delegate straight through, not hold again.
    gate.mode = 'open'
    gate.hold?.release()
    const settled = await inFlight
    expect(settled.backend).toBe('pool')
    // Capture the settled values NOW, before any further beat can
    // mutate the live buffer — comparing two live references after
    // the fact would be tautological (F-27).
    const settledValues = Array.from(settled.state)

    // After the beat, a new coalesced caller resolves with THAT
    // beat's settled state — as an independent buffer, not the
    // live one the in-flight beat is already steering (F-26).
    gate.mode = 'hold'
    gate.hold = null
    const second = field.request('pool')
    const coalescedSecond = await field.request('pool')
    expect(coalescedSecond.backend).toBe('dropped')
    expect(coalescedSecond.state).not.toBe(field.currentState)
    expect(Array.from(coalescedSecond.state)).toEqual(settledValues)
    gate.mode = 'open'
    gate.hold?.release()
    await second
  }, 30_000)
})

describe('CubeField rollback re-queue bound (F-25)', () => {
  it('caps the re-queued impulses at MAX_PENDING_IMPULSES, dropping the oldest', async () => {
    gate.mode = 'hold'
    gate.hold = null
    const field = new CubeField(32)
    // A is drained by the in-flight beat; B..E queue up behind it.
    field.impulse([1, 0, 0], 1)
    const inFlight = field.request('pool')
    field.impulse([2, 0, 0], 1)
    field.impulse([3, 0, 0], 1)
    field.impulse([4, 0, 0], 1)
    field.impulse([5, 0, 0], 1)

    gate.hold?.fail(new Error('integration exploded (fake)'))
    let failure: unknown = null
    try {
      await inFlight
    } catch (error) {
      failure = error
    }
    expect(failure).toBeInstanceOf(Error)

    // The retry applies exactly the newest 4 impulses (B..E): the
    // field lands bitwise on a reference that queued only those,
    // and the applied-impulse counter says 4, not 5.
    gate.mode = 'open'
    const reference = new CubeField(32)
    reference.impulse([2, 0, 0], 1)
    reference.impulse([3, 0, 0], 1)
    reference.impulse([4, 0, 0], 1)
    reference.impulse([5, 0, 0], 1)
    await reference.request('pool')
    await field.request('pool')
    expect(Array.from(field.currentState)).toEqual(Array.from(reference.currentState))
    expect(field.snapshot().impulses).toBe(4)
  }, 30_000)
})
