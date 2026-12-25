import { describe, expect, it } from '@rstest/core'
import type { JobQueue } from '../src/index'
import { JobError } from '../src/index'

/**
 * The jobs contract suite (SPE-47629): every `JobQueue` adapter
 * must pass these tests — due-order execution, delay, retry with
 * backoff, dead-lettering, lifecycle. The embedded in-process
 * queue runs them here against a fake clock.
 */
export interface FakeClock {
  now(): number
  advance(ms: number): void
}

export function createFakeClock(start = 1_700_000_000_000): FakeClock {
  let current = start
  return {
    now: () => current,
    advance(ms: number) {
      current += ms
    },
  }
}

export function describeJobsContract(
  name: string,
  make: () => { queue: JobQueue; clock: FakeClock },
): void {
  describe(`jobs contract: ${name}`, () => {
    it('runs due jobs serially in FIFO order', async () => {
      const { queue } = make()
      const seen: Array<string> = []
      queue.register('record', (data: { label: string }) => {
        seen.push(data.label)
      })
      await queue.enqueue('record', { label: 'first' })
      await queue.enqueue('record', { label: 'second' })
      await queue.enqueue('record', { label: 'third' })
      await queue.drain()
      expect(seen).toEqual(['first', 'second', 'third'])
      expect(queue.stats()).toMatchObject({ completed: 3, due: 0, waiting: 0 })
    })

    it('holds delayed jobs until their time, per the queue clock', async () => {
      const { queue, clock } = make()
      const seen: Array<string> = []
      queue.register('record', (data: { label: string }) => {
        seen.push(data.label)
      })
      await queue.enqueue('record', { label: 'later' }, { delayMs: 5000 })
      await queue.drain()
      expect(seen).toEqual([])
      expect(queue.stats().waiting).toBe(1)
      clock.advance(4999)
      await queue.drain()
      expect(seen).toEqual([])
      clock.advance(1)
      await queue.drain()
      expect(seen).toEqual(['later'])
    })

    it('retries with exponential backoff and succeeds within maxAttempts', async () => {
      const { queue, clock } = make()
      const attempts: Array<number> = []
      queue.register('flaky', (_data: unknown, context) => {
        attempts.push(context.attempt)
        if (context.attempt < 3) {
          throw new Error(`failure ${context.attempt}`)
        }
      })
      await queue.enqueue('flaky', {}, { maxAttempts: 3, backoffMs: 100 })
      await queue.drain()
      expect(attempts).toEqual([1])
      clock.advance(99)
      await queue.drain()
      expect(attempts).toEqual([1])
      clock.advance(1)
      await queue.drain()
      expect(attempts).toEqual([1, 2])
      clock.advance(200)
      await queue.drain()
      expect(attempts).toEqual([1, 2, 3])
      expect(queue.stats().completed).toBe(1)
      expect(queue.deadLetters()).toEqual([])
    })

    it('dead-letters a job that exhausts its attempts, with the error recorded', async () => {
      const { queue, clock } = make()
      queue.register('doomed', () => {
        throw new Error('always fails')
      })
      await queue.enqueue('doomed', { payload: 7 }, { maxAttempts: 2, backoffMs: 50 })
      await queue.drain()
      clock.advance(50)
      await queue.drain()
      const letters = queue.deadLetters()
      expect(letters).toHaveLength(1)
      expect(letters[0]).toMatchObject({
        name: 'doomed',
        data: { payload: 7 },
        attempts: 2,
        error: { name: 'Error', message: 'always fails' },
      })
      expect(queue.stats()).toMatchObject({ completed: 0, deadLettered: 1 })
    })

    it('refuses unknown jobs, duplicate handlers, and enqueues after close', async () => {
      const { queue } = make()
      queue.register('known', () => {})
      expect(() => queue.register('known', () => {})).toThrow(JobError)
      await expect(queue.enqueue('ghost', {})).rejects.toMatchObject({ code: 'unknown_job' })
      await queue.close()
      await expect(queue.enqueue('known', {})).rejects.toMatchObject({ code: 'queue_closed' })
    })

    it('runs jobs enqueued by handlers in the same drain', async () => {
      const { queue } = make()
      const seen: Array<string> = []
      queue.register('child', () => {
        seen.push('child')
      })
      queue.register('parent', async () => {
        seen.push('parent')
        await queue.enqueue('child', {})
      })
      await queue.enqueue('parent', {})
      await queue.drain()
      expect(seen).toEqual(['parent', 'child'])
    })

    it('close() drains due jobs and waits for an in-flight job', async () => {
      const { queue } = make()
      const seen: Array<string> = []
      let release: (() => void) | undefined
      queue.register('slow', async () => {
        await new Promise<void>((resolve) => {
          release = resolve
        })
        seen.push('slow')
      })
      queue.register('queued', () => {
        seen.push('queued')
      })
      await queue.enqueue('slow', {})
      await queue.enqueue('queued', {})
      const draining = queue.drain()
      // Let the slow job start, then close while it is in flight.
      await new Promise((resolve) => setTimeout(resolve, 10))
      const closing = queue.close({ timeoutMs: 2000 })
      release?.()
      await Promise.all([draining, closing])
      expect(seen).toEqual(['slow', 'queued'])
    })

    it('rescheduling a key replaces the schedule; unschedule() removes it', async () => {
      const { queue, clock } = make()
      const seen: Array<string> = []
      queue.register('tick', (data: { v: string }) => {
        seen.push(data.v)
      })
      queue.schedule('tick', '* * * * *', { v: 'old' })
      queue.schedule('tick', '* * * * *', { v: 'new' })
      queue.schedule('tick', '* * * * *', { v: 'other' }, { key: 'second' })
      clock.advance(60_000)
      await queue.drain()
      expect(seen).toEqual(['new', 'other'])
      expect(queue.unschedule('tick')).toBe(true)
      expect(queue.unschedule('tick')).toBe(false)
      clock.advance(60_000)
      await queue.drain()
      expect(seen).toEqual(['new', 'other', 'other'])
    })

    it('requeue() runs a dead letter again with a fresh attempt budget', async () => {
      const { queue, clock } = make()
      const attempts: Array<number> = []
      let broken = true
      queue.register('held', (_data: unknown, context) => {
        attempts.push(context.attempt)
        if (broken) {
          throw new Error('dependency down')
        }
      })
      const id = await queue.enqueue('held', { n: 1 }, { maxAttempts: 2, backoffMs: 50 })
      await queue.drain()
      clock.advance(50)
      await queue.drain()
      expect(queue.deadLetters()).toHaveLength(1)

      expect(await queue.requeue(id)).toBe(true)
      expect(await queue.requeue(id)).toBe(false)
      expect(queue.stats()).toMatchObject({ due: 1, deadLettered: 0 })
      await queue.drain()
      broken = false
      clock.advance(50)
      await queue.drain()
      expect(attempts).toEqual([1, 2, 1, 2])
      expect(queue.stats()).toMatchObject({ completed: 1, deadLettered: 0 })
    })
  })
}
