import { type CronSchedule, nextCronTime, parseCron } from './cron'
import { JobError } from './errors'

export { type CronSchedule, nextCronTime, parseCron } from './cron'
export { JobError } from './errors'
export { createSqliteJobQueue, type PersistentJobQueue } from './persistent'

/**
 * Background jobs (SPE-47629). The embedded adapter is an
 * in-process queue: register named handlers, enqueue data with an
 * optional delay, and the queue runs jobs serially in due order —
 * retrying failures with exponential backoff and dead-lettering
 * jobs that exhaust their attempts. Processing is driven two ways
 * over the same pump: `drain()` (deterministic, what tests and
 * shutdown use) and `start()` (a timer that pumps on an interval).
 *
 * Time comes from an injectable clock, so delay/backoff/cron
 * behaviour is testable without real waiting. The persistent
 * adapter (`./persistent`, v0.5.0) implements the same
 * `JobQueue` surface over SQLite so queued work survives
 * restarts; broker/hosted adapters implement the same surface;
 * ordering promises here are the embedded adapter's: FIFO among
 * jobs due at the same time, serial execution.
 */

export interface Clock {
  now(): number
}

export const systemClock: Clock = { now: () => Date.now() }

export interface JobContext {
  id: string
  name: string
  /** 1-based attempt number for this execution. */
  attempt: number
  /** When this execution became due (ms since epoch, queue clock). */
  scheduledFor: number
}

export type JobHandler<TData = unknown> = (data: TData, context: JobContext) => Promise<void> | void

export interface EnqueueOptions {
  /** Run no earlier than this many ms after enqueue. Default 0. */
  delayMs?: number
  /** Total attempts before dead-lettering. Default 3. */
  maxAttempts?: number
  /** Base backoff: attempt n waits backoffMs * 2^(n-1). Default 1000. */
  backoffMs?: number
}

export interface ScheduleOptions extends EnqueueOptions {
  /**
   * Identity of the schedule, unique across the queue. Scheduling an existing
   * key replaces that schedule. Default: the job name, so give each schedule
   * its own key when one job has several.
   */
  key?: string
}

export interface DeadLetter {
  id: string
  name: string
  data: unknown
  attempts: number
  error: { name: string; message: string }
  enqueuedAt: number
  failedAt: number
}

export interface QueueStats {
  /** Jobs whose time has not come yet (delayed, backing off, or future cron enqueues). */
  waiting: number
  /** Jobs due right now, not yet picked up. */
  due: number
  active: number
  completed: number
  deadLettered: number
}

export interface JobQueueOptions {
  clock?: Clock
  /** Timer-mode pump interval. Default 250ms. */
  pollMs?: number
  onDeadLetter?: (letter: DeadLetter) => void
  /**
   * Timer-mode error signal: called when a timer-driven pump fails
   * at the pump level (a cron firing pass, a storage error, the
   * drain limit) — failures a job's own retry/dead-letter path does
   * not record. Without it, timer ticks swallow such errors by
   * design (there is nowhere to throw to); with it, the host can
   * log/alert. Never called for individual job failures.
   */
  onError?: (error: unknown) => void
}

/**
 * Validate enqueue options at the boundary: a NaN/negative delay
 * or backoff, or a non-positive attempt budget, otherwise poisons
 * the job silently (NaN run_at binds NULL in SQLite; maxAttempts 0
 * dead-letters on the first failure without ever being a budget).
 */
export function validateEnqueueOptions(options: EnqueueOptions | undefined): void {
  if (options === undefined) {
    return
  }
  const { delayMs, maxAttempts, backoffMs } = options
  if (maxAttempts !== undefined && (!Number.isInteger(maxAttempts) || maxAttempts < 1)) {
    throw new JobError(
      'invalid_options',
      `maxAttempts must be a positive integer, got ${maxAttempts}`,
    )
  }
  if (backoffMs !== undefined && (!Number.isFinite(backoffMs) || backoffMs < 0)) {
    throw new JobError(
      'invalid_options',
      `backoffMs must be a finite number >= 0, got ${backoffMs}`,
    )
  }
  if (delayMs !== undefined && (!Number.isFinite(delayMs) || delayMs < 0)) {
    throw new JobError('invalid_options', `delayMs must be a finite number >= 0, got ${delayMs}`)
  }
}

export interface JobQueue {
  register<TData>(name: string, handler: JobHandler<TData>): void
  enqueue<TData>(name: string, data: TData, options?: EnqueueOptions): Promise<string>
  /**
   * Register a cron schedule that enqueues `name` with `data` at each matching
   * minute, replacing any schedule with the same key (see `ScheduleOptions`).
   */
  schedule<TData>(
    name: string,
    expression: string | CronSchedule,
    data: TData,
    options?: ScheduleOptions,
  ): void
  /** Remove the schedule with `key` (the job name unless one was given). Jobs it already enqueued stay. Returns whether one existed. */
  unschedule(key: string): boolean
  /** Process every job that is due (per the queue clock), including retries whose backoff has elapsed and jobs enqueued by handlers, until none remain due. */
  drain(): Promise<void>
  /** Timer mode: pump on the poll interval with the queue clock. */
  start(): void
  /**
   * Graceful shutdown: stop timers, reject new enqueues, wait for
   * the active job, and drain remaining due jobs — bounded by
   * `timeoutMs` of real time (default 5000); jobs still waiting
   * for a future time are left, visible in `stats()`.
   */
  close(options?: { timeoutMs?: number }): Promise<void>
  deadLetters(): Array<DeadLetter>
  /**
   * Move a dead letter back onto the queue, due now, with the same id and a
   * fresh attempt budget, in one atomic step. Resolves `false` when no dead
   * letter has that id.
   */
  requeue(id: string): Promise<boolean>
  stats(): QueueStats
}

interface Entry {
  id: string
  name: string
  data: unknown
  attempts: number
  maxAttempts: number
  backoffMs: number
  runAt: number
  seq: number
  enqueuedAt: number
}

interface ScheduleEntry {
  name: string
  schedule: CronSchedule
  data: unknown
  options: EnqueueOptions | undefined
  nextAt: number
}

const DRAIN_EXECUTION_LIMIT = 10_000
const MAX_CRON_CATCHUP_ITERATIONS = 10_000
// At most this many most-recent missed occurrences are replayed per schedule
// per drain; older misses are coalesced away instead of a thundering herd.
const MAX_CRON_CATCHUP_REPLAY = 10

class InProcessJobQueue implements JobQueue {
  readonly #handlers = new Map<string, JobHandler>()
  readonly #entries: Array<Entry> = []
  readonly #schedules = new Map<string, ScheduleEntry>()
  readonly #dead: Array<{ letter: DeadLetter; backoffMs: number }> = []
  readonly #clock: Clock
  readonly #pollMs: number
  readonly #onDeadLetter: ((letter: DeadLetter) => void) | undefined
  readonly #onError: ((error: unknown) => void) | undefined
  #seq = 0
  #counter = 0
  #active = 0
  #completed = 0
  #timer: ReturnType<typeof setInterval> | undefined
  #pumping: Promise<void> | undefined
  #closed = false
  #closing = false
  /** Real time after which the pump starts no further job: the `close()` deadline. */
  #stopAt = Number.POSITIVE_INFINITY

  constructor(options: JobQueueOptions) {
    this.#clock = options.clock ?? systemClock
    this.#pollMs = options.pollMs ?? 250
    this.#onDeadLetter = options.onDeadLetter
    this.#onError = options.onError
  }

  register<TData>(name: string, handler: JobHandler<TData>): void {
    if (this.#handlers.has(name)) {
      throw new JobError('duplicate_handler', `A handler is already registered for "${name}"`)
    }
    this.#handlers.set(name, handler as JobHandler)
  }

  enqueue<TData>(name: string, data: TData, options?: EnqueueOptions): Promise<string> {
    if (this.#closed) {
      return Promise.reject(new JobError('queue_closed', 'The queue is closed'))
    }
    if (!this.#handlers.has(name)) {
      return Promise.reject(new JobError('unknown_job', `No handler registered for job "${name}"`))
    }
    try {
      validateEnqueueOptions(options)
    } catch (error) {
      return Promise.reject(error as Error)
    }
    const now = this.#clock.now()
    this.#counter += 1
    this.#seq += 1
    const entry: Entry = {
      id: `job-${this.#counter}`,
      name,
      data,
      attempts: 0,
      maxAttempts: options?.maxAttempts ?? 3,
      backoffMs: options?.backoffMs ?? 1000,
      runAt: now + (options?.delayMs ?? 0),
      seq: this.#seq,
      enqueuedAt: now,
    }
    this.#entries.push(entry)
    return Promise.resolve(entry.id)
  }

  schedule<TData>(
    name: string,
    expression: string | CronSchedule,
    data: TData,
    options?: ScheduleOptions,
  ): void {
    if (this.#closed) {
      throw new JobError('queue_closed', 'The queue is closed')
    }
    if (!this.#handlers.has(name)) {
      throw new JobError('unknown_job', `No handler registered for job "${name}"`)
    }
    validateEnqueueOptions(options)
    const parsed = typeof expression === 'string' ? parseCron(expression) : expression
    const key = options?.key ?? name
    const previous = this.#schedules.get(key)
    this.#schedules.set(key, {
      name,
      schedule: parsed,
      data,
      options,
      // An unchanged expression keeps its pending occurrence.
      nextAt:
        previous?.schedule.expression === parsed.expression
          ? previous.nextAt
          : nextCronTime(parsed, new Date(this.#clock.now())).getTime(),
    })
  }

  unschedule(key: string): boolean {
    if (this.#closed) {
      throw new JobError('queue_closed', 'The queue is closed')
    }
    return this.#schedules.delete(key)
  }

  async drain(): Promise<void> {
    if (this.#pumping) {
      return this.#pumping
    }
    const pump = this.#pump()
    this.#pumping = pump
    try {
      await pump
    } finally {
      if (this.#pumping === pump) {
        this.#pumping = undefined
      }
    }
  }

  start(): void {
    if (this.#timer !== undefined || this.#closed) {
      return
    }
    this.#timer = setInterval(() => {
      void this.drain().catch((error: unknown) => {
        // The pump records failures on the jobs themselves; a
        // timer tick has nowhere useful to throw to. Pump-level
        // failures go to the host's onError signal when provided.
        try {
          this.#onError?.(error)
        } catch {
          // A throwing error handler must not kill the timer.
        }
      })
    }, this.#pollMs)
    this.#timer.unref?.()
  }

  async close(options?: { timeoutMs?: number }): Promise<void> {
    this.#closed = true
    this.#closing = true
    if (this.#timer !== undefined) {
      clearInterval(this.#timer)
      this.#timer = undefined
    }
    try {
      const timeoutMs = options?.timeoutMs ?? 5000
      const deadline = Date.now() + timeoutMs
      this.#stopAt = deadline
      for (;;) {
        if (!(await settlesWithin(this.drain(), deadline - Date.now()))) {
          // Timers can fire a moment early; nothing may start after this.
          this.#stopAt = 0
          return
        }
        if (
          this.#active === 0 &&
          !this.#entries.some((entry) => entry.runAt <= this.#clock.now())
        ) {
          return
        }
        if (Date.now() >= deadline) {
          return
        }
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
    } finally {
      this.#closing = false
    }
  }

  deadLetters(): Array<DeadLetter> {
    return this.#dead.map(({ letter }) => letter)
  }

  requeue(id: string): Promise<boolean> {
    if (this.#closed) {
      return Promise.reject(new JobError('queue_closed', 'The queue is closed'))
    }
    const index = this.#dead.findIndex(({ letter }) => letter.id === id)
    const held = this.#dead[index]
    if (held === undefined) {
      return Promise.resolve(false)
    }
    this.#dead.splice(index, 1)
    const { letter, backoffMs } = held
    this.#seq += 1
    this.#entries.push({
      id: letter.id,
      name: letter.name,
      data: letter.data,
      attempts: 0,
      maxAttempts: letter.attempts,
      backoffMs,
      runAt: this.#clock.now(),
      seq: this.#seq,
      enqueuedAt: letter.enqueuedAt,
    })
    return Promise.resolve(true)
  }

  stats(): QueueStats {
    const now = this.#clock.now()
    let waiting = 0
    let due = 0
    for (const entry of this.#entries) {
      if (entry.runAt <= now) {
        due += 1
      } else {
        waiting += 1
      }
    }
    return {
      waiting,
      due,
      active: this.#active,
      completed: this.#completed,
      deadLettered: this.#dead.length,
    }
  }

  /** Fire any cron schedules whose minute has arrived, enqueueing their jobs. */
  #fireSchedules(): void {
    if (this.#closed && !this.#closing) {
      return
    }
    const now = this.#clock.now()
    for (const entry of this.#schedules.values()) {
      const fireAts: Array<number> = []
      let missed = 0
      while (entry.nextAt <= now) {
        fireAts.push(entry.nextAt)
        if (fireAts.length > MAX_CRON_CATCHUP_REPLAY) {
          fireAts.shift()
        }
        missed += 1
        if (missed > MAX_CRON_CATCHUP_ITERATIONS) {
          // Long outage: fast-forward with a single job at `now`
          // instead of enqueuing an unbounded catch-up backlog.
          fireAts.length = 0
          fireAts.push(now)
          entry.nextAt = nextCronTime(entry.schedule, new Date(now)).getTime()
          break
        }
        entry.nextAt = nextCronTime(entry.schedule, new Date(entry.nextAt)).getTime()
      }
      // One job per missed occurrence, each stamped at its own fire time.
      for (const fireAt of fireAts) {
        this.#counter += 1
        this.#seq += 1
        this.#entries.push({
          id: `job-${this.#counter}`,
          name: entry.name,
          data: entry.data,
          attempts: 0,
          maxAttempts: entry.options?.maxAttempts ?? 3,
          backoffMs: entry.options?.backoffMs ?? 1000,
          runAt: fireAt,
          seq: this.#seq,
          enqueuedAt: fireAt,
        })
      }
    }
  }

  async #pump(): Promise<void> {
    let executions = 0
    for (;;) {
      if (Date.now() >= this.#stopAt) {
        return
      }
      this.#fireSchedules()
      const now = this.#clock.now()
      const due = this.#entries
        .filter((entry) => entry.runAt <= now)
        .sort((a, b) => a.runAt - b.runAt || a.seq - b.seq)
      const entry = due[0]
      if (!entry) {
        return
      }
      executions += 1
      if (executions > DRAIN_EXECUTION_LIMIT) {
        throw new JobError(
          'drain_limit_exceeded',
          `drain() stopped after ${DRAIN_EXECUTION_LIMIT} executions — a handler is likely enqueueing itself unconditionally`,
        )
      }
      this.#entries.splice(this.#entries.indexOf(entry), 1)
      await this.#execute(entry)
    }
  }

  async #execute(entry: Entry): Promise<void> {
    const handler = this.#handlers.get(entry.name) as JobHandler
    entry.attempts += 1
    this.#active += 1
    try {
      await handler(entry.data, {
        id: entry.id,
        name: entry.name,
        attempt: entry.attempts,
        scheduledFor: entry.runAt,
      })
      this.#completed += 1
    } catch (error) {
      if (entry.attempts >= entry.maxAttempts) {
        const letter: DeadLetter = {
          id: entry.id,
          name: entry.name,
          data: entry.data,
          attempts: entry.attempts,
          error: {
            name: error instanceof Error ? error.name : 'Error',
            message: error instanceof Error ? error.message : String(error),
          },
          enqueuedAt: entry.enqueuedAt,
          failedAt: this.#clock.now(),
        }
        this.#dead.push({ letter, backoffMs: entry.backoffMs })
        try {
          this.#onDeadLetter?.(letter)
        } catch {
          // The letter is durably recorded above; a throwing host
          // callback must not break the drain or requeue the job.
        }
      } else {
        entry.runAt = this.#clock.now() + entry.backoffMs * 2 ** (entry.attempts - 1)
        this.#seq += 1
        entry.seq = this.#seq
        this.#entries.push(entry)
      }
    } finally {
      this.#active -= 1
    }
  }
}

export function createJobQueue(options: JobQueueOptions = {}): JobQueue {
  return new InProcessJobQueue(options)
}

/**
 * Resolve when `work` settles or `ms` elapse, whichever is first (`true` when
 * it settled). Used so `close({ timeoutMs })` honours its deadline even when a
 * handler never settles.
 */
export async function settlesWithin(work: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), Math.max(0, ms))
  })
  try {
    return await Promise.race([work.then(() => true as const), timedOut])
  } finally {
    clearTimeout(timer)
  }
}
