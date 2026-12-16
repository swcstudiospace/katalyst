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
