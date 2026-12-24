import { describe, expect, it } from '@rstest/core'
import { createJobQueue, JobError } from '../src/index'
import { createFakeClock, describeJobsContract } from './contract'

describeJobsContract('in-process queue', () => {
  const clock = createFakeClock()
  return { queue: createJobQueue({ clock }), clock }
})

describe('cron schedules on the queue', () => {
  it('enqueues at each matching minute as the clock advances', async () => {
    const clock = createFakeClock(new Date(2026, 0, 5, 10, 7, 30).getTime())
    const queue = createJobQueue({ clock })
    const seen: Array<string> = []
    queue.register('tick', () => {
      seen.push('tick')
    })
    queue.schedule('tick', '*/15 * * * *', {})
    await queue.drain()
    expect(seen).toEqual([])
    clock.advance(8 * 60 * 1000) // 10:15:30 — the 10:15 boundary has passed
    await queue.drain()
    expect(seen).toEqual(['tick'])
    clock.advance(15 * 60 * 1000) // 10:30:30
    await queue.drain()
    expect(seen).toEqual(['tick', 'tick'])
    await queue.close()
  })

  it('enqueues one job per missed occurrence when the clock jumps', async () => {
    const clock = createFakeClock(new Date(2026, 0, 5, 10, 0, 30).getTime())
    const queue = createJobQueue({ clock })
    const seen: Array<number> = []
    queue.register('tick', (_data, context) => {
      seen.push(context.scheduledFor)
    })
    queue.schedule('tick', '* * * * *', {})
    clock.advance(3 * 60 * 1000) // 10:03:30 — misses 10:01, 10:02, 10:03
    await queue.drain()
    expect(seen).toEqual([
      new Date(2026, 0, 5, 10, 1).getTime(),
      new Date(2026, 0, 5, 10, 2).getTime(),
      new Date(2026, 0, 5, 10, 3).getTime(),
    ])
    await queue.close()
  })

  it('replays only the most recent missed occurrences when many are missed', async () => {
    const clock = createFakeClock(new Date(2026, 0, 5, 10, 0, 30).getTime())
    const queue = createJobQueue({ clock })
    const seen: Array<number> = []
    queue.register('tick', (_data, context) => {
      seen.push(context.scheduledFor)
    })
    queue.schedule('tick', '* * * * *', {})
    clock.advance(20 * 60 * 1000) // misses 10:01..10:20
    await queue.drain()
    expect(seen).toEqual(
      Array.from({ length: 10 }, (_, i) => new Date(2026, 0, 5, 10, 11 + i).getTime()),
    )
    await queue.close()
  })

  it('fires due cron schedules during close()', async () => {
    const clock = createFakeClock(new Date(2026, 0, 5, 10, 0, 30).getTime())
    const queue = createJobQueue({ clock })
    const seen: Array<string> = []
    queue.register('tick', () => {
      seen.push('tick')
    })
    queue.schedule('tick', '* * * * *', {})
    clock.advance(2 * 60 * 1000)
    await queue.close()
    expect(seen).toEqual(['tick', 'tick'])
  })

  it('fast-forwards cron catch-up after a long outage', async () => {
    const clock = createFakeClock(new Date(2026, 0, 1, 0, 0, 30).getTime())
    const queue = createJobQueue({ clock })
    const seen: Array<string> = []
    queue.register('tick', (_data, context) => {
      seen.push(String(context.scheduledFor))
    })
    queue.schedule('tick', '* * * * *', {})
    clock.advance(400 * 24 * 60 * 60 * 1000)
    await queue.drain()
    // Coalesced job is stamped `now`, not the ~10001st missed minute.
    expect(seen).toEqual([String(clock.now())])
    await queue.close()
  })

  it('refuses to schedule an unregistered job or a bad expression', () => {
    const queue = createJobQueue({ clock: createFakeClock() })
    queue.register('known', () => {})
    expect(() => queue.schedule('ghost', '* * * * *', {})).toThrow(JobError)
    expect(() => queue.schedule('known', 'not a cron', {})).toThrow(JobError)
  })
})

describe('timer mode', () => {
  it('start() pumps due jobs on the poll interval with the real clock', async () => {
    const queue = createJobQueue({ pollMs: 10 })
    const seen: Array<string> = []
    queue.register('ping', () => {
      seen.push('ping')
    })
    queue.start()
    await queue.enqueue('ping', {})
    await new Promise((resolve) => setTimeout(resolve, 120))
    expect(seen).toEqual(['ping'])
    await queue.close()
  })
})

describe('fix-forward: in-process regressions', () => {
  it('rejects invalid enqueue options instead of poisoning the job (F4)', async () => {
    const queue = createJobQueue({ clock: createFakeClock() })
    queue.register('known', () => {})
    await expect(queue.enqueue('known', {}, { maxAttempts: 0 })).rejects.toMatchObject({
      code: 'invalid_options',
    })
    await expect(queue.enqueue('known', {}, { maxAttempts: Number.NaN })).rejects.toMatchObject({
      code: 'invalid_options',
    })
    await expect(queue.enqueue('known', {}, { delayMs: Number.NaN })).rejects.toMatchObject({
      code: 'invalid_options',
    })
    await expect(queue.enqueue('known', {}, { delayMs: -1 })).rejects.toMatchObject({
      code: 'invalid_options',
    })
    await expect(queue.enqueue('known', {}, { backoffMs: -5 })).rejects.toMatchObject({
      code: 'invalid_options',
    })
    expect(() => queue.schedule('known', '* * * * *', {}, { maxAttempts: 0 })).toThrow(JobError)
    await queue.close()
  })

  it('schedule() is idempotent for an identical registration (F5)', async () => {
    const clock = createFakeClock(new Date(2026, 0, 5, 10, 0, 30).getTime())
    const queue = createJobQueue({ clock })
    const seen: Array<string> = []
    queue.register('tick', () => {
      seen.push('tick')
    })
    queue.schedule('tick', '* * * * *', {})
    queue.schedule('tick', '* * * * *', {})
    clock.advance(60_000)
    await queue.drain()
    expect(seen).toEqual(['tick'])
    await queue.close()
  })

  it('a throwing onDeadLetter callback does not break the drain (F6)', async () => {
    const queue = createJobQueue({
      clock: createFakeClock(),
      onDeadLetter: () => {
        throw new Error('host callback boom')
      },
    })
    const seen: Array<string> = []
    queue.register('doomed', () => {
      throw new Error('always fails')
    })
    queue.register('after', () => {
      seen.push('after')
    })
    await queue.enqueue('doomed', {}, { maxAttempts: 1 })
    await queue.enqueue('after', {})
    await expect(queue.drain()).resolves.toBeUndefined()
    expect(queue.deadLetters()).toHaveLength(1)
    expect(seen).toEqual(['after'])
    await queue.close()
  })

  it('schedule() after close throws queue_closed like the persistent adapter (F7)', async () => {
    const queue = createJobQueue({ clock: createFakeClock() })
    queue.register('known', () => {})
    await queue.close()
    expect(() => queue.schedule('known', '* * * * *', {})).toThrow(
      expect.objectContaining({ code: 'queue_closed' }),
    )
  })

  it('timer mode reports pump-level failures through onError (F8)', async () => {
    const errors: Array<unknown> = []
    const queue = createJobQueue({
      pollMs: 10,
      onError: (error) => {
        errors.push(error)
      },
    })
    queue.register('loop', async () => {
      await queue.enqueue('loop', {})
    })
    await queue.enqueue('loop', {})
    queue.start()
    const deadline = Date.now() + 8000
    while (errors.length === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    await queue.close()
    expect(errors.length).toBeGreaterThan(0)
    expect(errors[0]).toMatchObject({ code: 'drain_limit_exceeded' })
  })
})

describe('close() honours its deadline (JOB-02)', () => {
  it('returns once timeoutMs elapses even though a handler never settles', async () => {
    const queue = createJobQueue()
    let entered: () => void = () => undefined
    const started = new Promise<void>((resolve) => {
      entered = resolve
    })
    queue.register('hang', () => {
      entered()
      return new Promise<void>(() => undefined)
    })
    await queue.enqueue('hang', {})
    void queue.drain()
    await started

    const startedAt = Date.now()
    await queue.close({ timeoutMs: 100 })
    expect(Date.now() - startedAt).toBeLessThan(2000)
  })
})

describe('close() after its deadline', () => {
  it('starts no further job once it has timed out', async () => {
    const queue = createJobQueue()
    let release: () => void = () => undefined
    let entered: () => void = () => undefined
    const started = new Promise<void>((resolve) => {
      entered = resolve
    })
    const seen: Array<string> = []
    queue.register('slow', () => {
      entered()
      return new Promise<void>((resolve) => {
        release = resolve
      })
    })
    queue.register('next', () => {
      seen.push('next')
    })
    await queue.enqueue('slow', {})
    await queue.enqueue('next', {})
    const draining = queue.drain()
    await started
    await queue.close({ timeoutMs: 20 })
    release()
    await draining
    expect(seen).toEqual([])
    expect(queue.stats()).toMatchObject({ due: 1, completed: 1 })
  })
})
