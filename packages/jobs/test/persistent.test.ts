import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from '@rstest/core'
import { createSqliteJobQueue } from '../src/index'

/**
 * Persistent queue (v0.5.0): identical JobQueue semantics to
 * the in-process adapter, with survival proofs the embedded
 * queue cannot offer — queued jobs, schedules, dead letters
 * and counters outlive the queue instance (dispose + reopen
 * on the same file).
 */

let fileCounter = 0
function tempDbPath(): string {
  fileCounter += 1
  return join(mkdtempSync(join(tmpdir(), 'katalyst-jobs-')), `queue-${fileCounter}.db`)
}

describe('persistent queue', () => {
  it('runs due jobs in enqueue order and persists completed stats', async () => {
    const queue = createSqliteJobQueue(':memory:')
    const seen: Array<string> = []
    queue.register<{ label: string }>('record', (data) => {
      seen.push(data.label)
    })
    await queue.enqueue('record', { label: 'first' })
    await queue.enqueue('record', { label: 'second' })
    await queue.drain()
    expect(seen).toEqual(['first', 'second'])
    expect(queue.stats()).toMatchObject({ completed: 2, due: 0, waiting: 0 })
    queue.dispose()
  })

  it('survives dispose + reopen: queued jobs and dead letters persist', async () => {
    const path = tempDbPath()
    const first = createSqliteJobQueue(path)
    first.register('boom', () => {
      throw new Error('always fails')
    })
    first.register<{ ok: boolean }>('later', () => undefined)
    await first.enqueue('boom', { n: 1 }, { maxAttempts: 1 })
    await first.enqueue('later', { ok: true }, { delayMs: 60_000 })
    await first.drain()
    expect(first.deadLetters()).toHaveLength(1)
    expect(first.stats()).toMatchObject({ waiting: 1, deadLettered: 1 })
    first.dispose()

    const reopened = createSqliteJobQueue(path)
    const seen: Array<boolean> = []
    reopened.register<{ ok: boolean }>('later', (data) => {
      seen.push(data.ok)
    })
    expect(reopened.deadLetters()).toHaveLength(1)
    expect(reopened.deadLetters()[0]?.error.message).toBe('always fails')
    expect(reopened.stats()).toMatchObject({ waiting: 1, deadLettered: 1, completed: 0 })
    reopened.dispose()
    expect(seen).toEqual([])
  })

  it('retries with persisted attempt counts before dead-lettering', async () => {
    let now = 1_700_000_000_000
    const queue = createSqliteJobQueue(':memory:', { clock: { now: () => now } })
    const attempts: Array<number> = []
    queue.register('flaky', (_data, context) => {
      attempts.push(context.attempt)
      throw new Error('nope')
    })
    await queue.enqueue('flaky', null, { maxAttempts: 3, backoffMs: 1000 })
    await queue.drain()
    expect(attempts).toEqual([1])
    now += 1000
    await queue.drain()
    expect(attempts).toEqual([1, 2])
    now += 2000
    await queue.drain()
    expect(attempts).toEqual([1, 2, 3])
    expect(queue.deadLetters()).toHaveLength(1)
    expect(queue.stats()).toMatchObject({ completed: 0, deadLettered: 1 })
    queue.dispose()
  })

  it('fires cron schedules on drain and rejects unserialisable data', async () => {
    let now = new Date('2026-12-14T10:00:30').getTime()
    const queue = createSqliteJobQueue(':memory:', { clock: { now: () => now } })
    const seen: Array<string> = []
    queue.register<{ tick: string }>('tick', (data) => {
      seen.push(data.tick)
    })
    queue.schedule('tick', '* * * * *', { tick: 'tock' })
    await queue.drain()
    expect(seen).toEqual([])
    now = new Date('2026-12-14T10:01:00').getTime()
    await queue.drain()
    expect(seen).toEqual(['tock'])
    await expect(queue.enqueue('tick', { fn: () => 1 } as never)).rejects.toMatchObject({
      code: 'unserializable_data',
    })
    // Arrays with extra own properties would silently lose them in JSON.
    const arrayWithExtra = [1, 2] as unknown as Record<string, unknown>
    arrayWithExtra.extra = 'lost-by-json'
    await expect(queue.enqueue('tick', arrayWithExtra as never)).rejects.toMatchObject({
      code: 'unserializable_data',
    })
    queue.dispose()
  })

  it('rejects circular and non-plain data, fires each missed cron occurrence, and rejects enqueue after dispose', async () => {
    let now = new Date('2026-12-14T10:00:30').getTime()
    const queue = createSqliteJobQueue(':memory:', { clock: { now: () => now } })
    const seen: Array<string> = []
    queue.register<{ tick: string }>('tick', (data) => {
      seen.push(data.tick)
    })
    const circular: Record<string, unknown> = {}
    circular.self = circular
    await expect(queue.enqueue('tick', circular as never)).rejects.toMatchObject({
      code: 'unserializable_data',
    })
    await expect(queue.enqueue('tick', { at: new Date() } as never)).rejects.toMatchObject({
      code: 'unserializable_data',
    })
    await expect(queue.enqueue('tick', { m: new Map() } as never)).rejects.toMatchObject({
      code: 'unserializable_data',
    })
    queue.schedule('tick', '* * * * *', { tick: 'tock' })
    now = new Date('2026-12-14T10:10:00').getTime()
    await queue.drain()
    // 10:01..10:10 — one execution per missed occurrence.
    expect(seen).toEqual(Array.from({ length: 10 }, () => 'tock'))
    queue.dispose()
    await expect(queue.enqueue('tick', { tick: 'late' })).rejects.toMatchObject({
      code: 'queue_closed',
    })
    expect(() => queue.schedule('tick', '* * * * *', { tick: 'late' })).toThrow(
      expect.objectContaining({ code: 'queue_closed' }),
    )
    const closed = createSqliteJobQueue(':memory:')
    closed.register('tick', () => undefined)
    await closed.close()
    expect(() => closed.schedule('tick', '* * * * *', { tick: 'late' })).toThrow(
      expect.objectContaining({ code: 'queue_closed' }),
    )
    closed.dispose()
  })

  it('leaves jobs queued when no handler is registered after reopen', async () => {
    const path = tempDbPath()
    const first = createSqliteJobQueue(path)
    first.register('later', () => undefined)
    await first.enqueue('later', { ok: true })
    first.dispose()

    const reopened = createSqliteJobQueue(path)
    await reopened.drain()
    expect(reopened.stats()).toMatchObject({ due: 1, deadLettered: 0 })
    expect(reopened.deadLetters()).toHaveLength(0)
    const seen: Array<boolean> = []
    reopened.register<{ ok: boolean }>('later', (data) => {
      seen.push(data.ok)
    })
    await reopened.drain()
    expect(seen).toEqual([true])
    reopened.dispose()
  })

  it('skips unregistered earliest rows and still runs later known jobs', async () => {
    const path = tempDbPath()
    const first = createSqliteJobQueue(path)
    first.register('ghost', () => undefined)
    first.register('known', () => undefined)
    await first.enqueue('ghost', {})
    await first.enqueue('known', {})
    first.dispose()

    const reopened = createSqliteJobQueue(path)
    const seen: Array<string> = []
    reopened.register('known', () => {
      seen.push('known')
    })
    await reopened.drain()
    expect(seen).toEqual(['known'])
    expect(reopened.stats()).toMatchObject({ due: 1, completed: 1 })
    reopened.dispose()
  })

  it('dispose during a handler does not throw a raw SQLite error from drain', async () => {
    const queue = createSqliteJobQueue(':memory:')
    queue.register('self-disposing', () => {
      queue.dispose()
    })
    await queue.enqueue('self-disposing', {})
    await expect(queue.drain()).resolves.toBeUndefined()
  })

  it('close/stats/deadLetters after dispose are lifecycle-safe', async () => {
    const queue = createSqliteJobQueue(':memory:')
    queue.register('tick', () => undefined)
    queue.dispose()
    await expect(queue.close()).resolves.toBeUndefined()
    expect(() => queue.stats()).toThrow(expect.objectContaining({ code: 'queue_closed' }))
    expect(() => queue.deadLetters()).toThrow(expect.objectContaining({ code: 'queue_closed' }))
  })

  it('close() does not wait on ghost rows and resolves when dispose() lands mid-drain', async () => {
    const path = tempDbPath()
    const first = createSqliteJobQueue(path)
    first.register('ghost', () => undefined)
    await first.enqueue('ghost', {})
    first.dispose()

    const reopened = createSqliteJobQueue(path)
    const started = Date.now()
    await reopened.close({ timeoutMs: 2000 })
    expect(Date.now() - started).toBeLessThan(1000)
    reopened.dispose()

    const queue = createSqliteJobQueue(':memory:')
    queue.register('self-disposing', () => {
      queue.dispose()
    })
    await queue.enqueue('self-disposing', {})
    await expect(queue.close()).resolves.toBeUndefined()
  })

  it('#fireSchedules inserts no orphan jobs without a registered handler', async () => {
    const path = tempDbPath()
    let now = new Date('2026-12-14T10:00:30').getTime()
    const first = createSqliteJobQueue(path, { clock: { now: () => now } })
    first.register<{ tick: string }>('tick', () => undefined)
    first.schedule('tick', '* * * * *', { tick: 'tock' })
    first.dispose()

    const reopened = createSqliteJobQueue(path, { clock: { now: () => now } })
    now = new Date('2026-12-14T10:05:00').getTime()
    await reopened.drain()
    expect(reopened.stats()).toMatchObject({ due: 0 })
    const seen: Array<string> = []
    reopened.register<{ tick: string }>('tick', (data) => {
      seen.push(data.tick)
    })
    await reopened.drain()
    // 10:01..10:05 — one execution per missed occurrence.
    expect(seen).toEqual(Array.from({ length: 5 }, () => 'tock'))
    reopened.dispose()
  })

  it('replays only the most recent missed cron occurrences per drain', async () => {
    let now = new Date('2026-12-14T10:00:30').getTime()
    const queue = createSqliteJobQueue(':memory:', { clock: { now: () => now } })
    const seen: Array<number> = []
    queue.register('tick', (_data, context) => {
      seen.push(context.scheduledFor)
    })
    queue.schedule('tick', '* * * * *', {})
    now = new Date('2026-12-14T10:20:30').getTime()
    await queue.drain()
    expect(seen).toEqual(
      Array.from({ length: 10 }, (_, i) => new Date('2026-12-14T10:11:00').getTime() + i * 60_000),
    )
    queue.dispose()
  })

  it('fast-forwards cron catch-up after a long outage', async () => {
    let now = new Date('2026-01-01T00:00:30').getTime()
    const queue = createSqliteJobQueue(':memory:', { clock: { now: () => now } })
    const seen: Array<string> = []
    queue.register<{ tick: string }>('tick', (data) => {
      seen.push(data.tick)
    })
    queue.schedule('tick', '* * * * *', { tick: 'tock' })
    now = new Date('2027-06-01T00:00:00').getTime()
    await queue.drain()
    expect(seen).toEqual(['tock'])
    queue.dispose()
  })

  it('rolls back a whole cron firing pass when an insert fails mid-pass', async () => {
    const path = tempDbPath()
    let now = new Date('2026-12-14T10:00:30').getTime()
    const queue = createSqliteJobQueue(path, { clock: { now: () => now } })
    const seen: Array<string> = []
    queue.register<{ tick: string }>('tick', (data) => {
      seen.push(data.tick)
    })
    queue.schedule('tick', '* * * * *', { tick: 'tock' })

    // Sabotage the second insert of the firing pass: pre-occupy the
    // job id it will allocate (counter+2) with a far-future row, so
    // its INSERT fails on the primary key after the first insert has
    // already succeeded inside the pass.
    const raw = new DatabaseSync(path)
    const counter = raw
      .prepare('SELECT value FROM katalyst_counters WHERE name = ?')
      .get('counter') as { value: number }
    raw
      .prepare(
        'INSERT INTO katalyst_jobs (id, name, data, attempts, max_attempts, backoff_ms, run_at, seq, enqueued_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(`job-${counter.value + 2}`, 'blocker', '{}', 0, 1, 0, 9_999_999_999_999, 0, now)
    const nextAtBefore = (
      raw.prepare('SELECT next_at FROM katalyst_schedules').get() as { next_at: number }
    ).next_at
    raw.close()

    now = new Date('2026-12-14T10:03:00').getTime()
    await expect(queue.drain()).rejects.toThrow()

    // Nothing from the failed pass may survive: no inserted jobs and
    // next_at unadvanced, so the occurrences are not lost either.
    const check = new DatabaseSync(path)
    const inserted = check
      .prepare('SELECT COUNT(*) AS n FROM katalyst_jobs WHERE name = ?')
      .get('tick') as { n: number }
    expect(Number(inserted.n)).toBe(0)
    const nextAtAfter = (
      check.prepare('SELECT next_at FROM katalyst_schedules').get() as { next_at: number }
    ).next_at
    expect(nextAtAfter).toBe(nextAtBefore)
    check.prepare('DELETE FROM katalyst_jobs WHERE name = ?').run('blocker')
    check.close()

    // With the blocker gone the same occurrences fire exactly once.
    await queue.drain()
    expect(seen).toEqual(['tock', 'tock', 'tock'])
    queue.dispose()
  })

  it('recovers a job whose claimant crashed before recording the outcome', async () => {
    const path = tempDbPath()
    let now = new Date('2026-12-14T10:00:00').getTime()
    const clock = { now: () => now }
    const crashed = createSqliteJobQueue(path, { clock })
    let entered = false
    crashed.register('work', () => {
      entered = true
      // The handler never settles: the claimant dies here, after
      // claiming and before any outcome could be recorded.
      return new Promise(() => undefined)
    })
    await crashed.enqueue('work', { n: 1 })
    void crashed.drain()
    while (!entered) {
      await new Promise((resolve) => setTimeout(resolve, 1))
    }
    crashed.dispose()

    const reopened = createSqliteJobQueue(path, { clock })
    const seen: Array<number> = []
    reopened.register<{ n: number }>('work', (data) => {
      seen.push(data.n)
    })
    // Still inside the claim lease: not yet claimable again.
    await reopened.drain()
    expect(seen).toEqual([])
    // Once the lease lapses the job resurfaces and runs (the
    // delete-on-claim design lost it at this point).
    now += 30_001
    await reopened.drain()
    expect(seen).toEqual([1])
    reopened.dispose()
  })
})
