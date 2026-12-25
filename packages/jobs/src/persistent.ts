import type { DatabaseSync, StatementSync } from 'node:sqlite'
import { type CronSchedule, nextCronTime, parseCron } from './cron'
import { JobError } from './errors'
import type {
  DeadLetter,
  EnqueueOptions,
  JobHandler,
  JobQueue,
  JobQueueOptions,
  QueueStats,
  ScheduleOptions,
} from './index'
import { settlesWithin, validateEnqueueOptions } from './index'

/**
 * Persistent queue (v0.5.0): the same `JobQueue` surface and
 * semantics as the in-process adapter — serial execution in due
 * order, exponential backoff, dead letters, cron schedules,
 * graceful close — with jobs, schedules, dead letters and
 * counters stored in SQLite (`node:sqlite`, no dependency), so
 * enqueued work survives process restarts.
 *
 * The one deliberate contract difference: job data crosses a
 * JSON boundary. Data must be JSON-serialisable (enqueue
 * rejects with `unserializable_data` otherwise) and handlers
 * receive a parsed copy, never the caller's reference.
 *
 * Claiming is a lease (a visibility timeout), not a delete: the
 * Durability: file-backed queues run WAL with
 * `PRAGMA synchronous = FULL`, so a committed enqueue survives an
 * OS crash, not just a process crash.
 *
 * Claiming is a lease (a visibility timeout), not a delete: the
 * claimed row stays in the table, stamped invisible until
 * CLAIM_LEASE_MS, and is deleted only when its outcome is
 * recorded. A claimant that crashes mid-handler therefore loses
 * nothing - the job resurfaces when the lease lapses and runs
 * again (at-least-once delivery). A live claimant renews its lease
 * while the handler runs, so a slow but healthy handler is not
 * reclaimed; only a claimant that stalls past the lease or cannot
 * renew it may see its job executed again by another process
 * sharing the file, so handlers must tolerate duplicates.
 */

/**
 * `node:sqlite` is loaded when a persistent queue is opened, not when this
 * package is imported: in-memory-queue consumers, and runtimes without the
 * module (Node 20) or without `process.getBuiltinModule` (before Node
 * 20.16/22.3), import `@swcstudio/jobs` without ever touching it.
 */
function openSqlite(path: string): DatabaseSync {
  const sqlite = process.getBuiltinModule?.('node:sqlite')
  if (sqlite === undefined) {
    throw new JobError(
      'sqlite_unavailable',
      'the persistent queue needs node:sqlite, which this runtime does not provide',
    )
  }
  return new sqlite.DatabaseSync(path)
}

export interface PersistentJobQueue extends JobQueue {
  /** Close the underlying SQLite handle (queued data persists on disk). */
  dispose(): void
}

const DRAIN_EXECUTION_LIMIT = 10_000
const MAX_CRON_CATCHUP_ITERATIONS = 10_000
// At most this many most-recent missed occurrences are replayed per schedule
// per drain; older misses are coalesced away instead of a thundering herd.
const MAX_CRON_CATCHUP_REPLAY = 10
// How long a claimed job stays invisible to other claimants while
// its handler runs (the claim lease; see the header note). A live
// claimant renews it every CLAIM_RENEW_MS until the handler settles.
const CLAIM_LEASE_MS = 30_000
const CLAIM_RENEW_MS = CLAIM_LEASE_MS / 3

interface JobRow {
  id: string
  name: string
  data: string
  attempts: number
  max_attempts: number
  backoff_ms: number
  run_at: number
  seq: number
  enqueued_at: number
}

interface ScheduleRow {
  n: number
  name: string
  expression: string
  data: string
  options: string | null
  next_at: number
}

function serialize(data: unknown, name: string): string {
  // JSON.stringify silently DROPS function/symbol values and
  // rewrites Dates/bigints, so a structured walk rejects the
  // non-JSON types up front instead of persisting a mutilated
  // copy. Circular structures throw in stringify below.
  const reject = (): never => {
    throw new JobError(
      'unserializable_data',
      `Job "${name}" data must be JSON-serialisable for the persistent queue`,
    )
  }
  const seen = new Set<object>()
  const walk = (value: unknown, root = false): void => {
    const kind = typeof value
    if (
      kind === 'function' ||
      kind === 'symbol' ||
      kind === 'bigint' ||
      (kind === 'undefined' && !root)
    ) {
      reject()
    }
    if (kind === 'number' && !Number.isFinite(value as number)) {
      reject()
    }
    if (typeof value === 'object' && value !== null) {
      if (seen.has(value)) {
        reject()
      }
      const isArray = Array.isArray(value)
      const proto = Object.getPrototypeOf(value)
      if (!isArray && proto !== Object.prototype && proto !== null) {
        reject()
      }
      seen.add(value)
      try {
        if (isArray) {
          // Extra own properties on an array are silently dropped by
          // JSON.stringify — reject instead of persisting a mutilated copy.
          if (Object.keys(value).length !== (value as unknown[]).length) {
            reject()
          }
          for (let i = 0; i < (value as unknown[]).length; i += 1) {
            walk((value as unknown[])[i])
          }
        } else {
          for (const child of Object.values(value as Record<string, unknown>)) {
            walk(child)
          }
        }
      } finally {
        seen.delete(value)
      }
    }
  }
  try {
    walk(data, true)
  } catch (error) {
    if (error instanceof JobError) throw error
    reject()
  }
  let text: string | undefined
  try {
    text = JSON.stringify(data)
  } catch {
    text = undefined
  }
  if (text === undefined && data !== undefined) {
    reject()
  }
  return text ?? 'null'
}

class SqliteJobQueue implements PersistentJobQueue {
  readonly #db: DatabaseSync
  readonly #handlers = new Map<string, JobHandler>()
  readonly #clock: { now(): number }
  readonly #pollMs: number
  readonly #onDeadLetter: ((letter: DeadLetter) => void) | undefined
  readonly #onError: ((error: unknown) => void) | undefined
  readonly #statements = new Map<string, StatementSync>()
  readonly #inFlight = new Set<string>()
  #active = 0
  #timer: ReturnType<typeof setInterval> | undefined
  #pumping: Promise<void> | undefined
  #closed = false
  #closing = false
  #disposed = false

  constructor(path: string, options: JobQueueOptions) {
    this.#db = openSqlite(path)
    this.#db.exec('PRAGMA foreign_keys = ON')
    this.#db.exec('PRAGMA busy_timeout = 5000')
    // WAL's default synchronous=NORMAL can lose the last committed
    // transactions in an OS crash; FULL fsyncs on commit so the
    // durability this adapter advertises actually holds (F12).
    this.#db.exec('PRAGMA synchronous = FULL')
    if (path !== ':memory:') {
      this.#db.exec('PRAGMA journal_mode = WAL')
    }
    this.#db.exec(`CREATE TABLE IF NOT EXISTS katalyst_jobs (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, data TEXT NOT NULL,
      attempts INTEGER NOT NULL, max_attempts INTEGER NOT NULL,
      backoff_ms INTEGER NOT NULL, run_at INTEGER NOT NULL,
      seq INTEGER NOT NULL, enqueued_at INTEGER NOT NULL)`)
    this.#db.exec(`CREATE TABLE IF NOT EXISTS katalyst_dead_letters (
      n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL, name TEXT NOT NULL,
      data TEXT NOT NULL, attempts INTEGER NOT NULL,
      error_name TEXT NOT NULL, error_message TEXT NOT NULL,
      enqueued_at INTEGER NOT NULL, failed_at INTEGER NOT NULL)`)
    this.#db.exec(`CREATE TABLE IF NOT EXISTS katalyst_schedules (
      n INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
      expression TEXT NOT NULL, data TEXT NOT NULL,
      options TEXT, next_at INTEGER NOT NULL)`)
    this.#db.exec(`CREATE TABLE IF NOT EXISTS katalyst_counters (
      name TEXT PRIMARY KEY, value INTEGER NOT NULL)`)
    this.#db.exec(
      `INSERT OR IGNORE INTO katalyst_counters (name, value) VALUES ('seq', 0), ('counter', 0), ('completed', 0)`,
    )
    // Columns added after the first release, for files created before them.
    this.#transaction(() => {
      this.#addColumn('katalyst_schedules', 'schedule_key', 'TEXT')
      this.#addColumn('katalyst_dead_letters', 'backoff_ms', 'INTEGER')
    })
    // Rows written before keys existed hold NULL, which never collides.
    this.#db.exec(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_schedules_key ON katalyst_schedules (schedule_key)',
    )
    // Claim/stats scans filter and order by run_at; schedules scan
    // by next_at. Without indexes every pump tick is a full scan.
    this.#db.exec('CREATE INDEX IF NOT EXISTS idx_jobs_due ON katalyst_jobs (run_at, seq)')
    this.#db.exec('CREATE INDEX IF NOT EXISTS idx_jobs_name_due ON katalyst_jobs (name, run_at)')
    this.#db.exec('CREATE INDEX IF NOT EXISTS idx_schedules_next ON katalyst_schedules (next_at)')
    this.#clock = options.clock ?? { now: () => Date.now() }
    this.#pollMs = options.pollMs ?? 250
    this.#onDeadLetter = options.onDeadLetter
    this.#onError = options.onError
  }

  /** Run `work` in one immediate (write-locked) transaction. */
  #transaction<T>(work: () => T): T {
    this.#db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      this.#db.exec('COMMIT')
      return result
    } catch (error) {
      try {
        this.#db.exec('ROLLBACK')
      } catch {
        // No transaction was active (e.g. COMMIT already landed).
      }
      throw error
    }
  }

  #addColumn(table: string, column: string, type: string): void {
    const columns = this.#db.prepare(`PRAGMA table_info(${table})`).all() as Array<{
      name: string
    }>
    if (!columns.some((existing) => existing.name === column)) {
      this.#db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`)
    }
  }

  /** Prepared statements are cached and reused (F10). */
  #prepare(sql: string): StatementSync {
    let statement = this.#statements.get(sql)
    if (statement === undefined) {
      statement = this.#db.prepare(sql)
      this.#statements.set(sql, statement)
    }
    return statement
  }

  #nextCounter(name: 'seq' | 'counter' | 'completed'): number {
    // Single-statement UPDATE ... RETURNING: increment-and-read is
    // atomic, so two processes sharing the file cannot both read
    // back the same incremented value (duplicate job ids/seq).
    const row = this.#prepare(
      'UPDATE katalyst_counters SET value = value + 1 WHERE name = ? RETURNING value',
    ).get(name) as { value: number } | undefined
    return Number(row?.value ?? 0)
  }

  #counter(name: 'completed'): number {
    const row = this.#prepare('SELECT value FROM katalyst_counters WHERE name = ?').get(name) as
      | { value: number }
      | undefined
    return Number(row?.value ?? 0)
  }

  #insertJob(fields: {
    name: string
    dataText: string
    attempts: number
    maxAttempts: number
    backoffMs: number
    runAt: number
    enqueuedAt: number
    id?: string
    seq?: number
  }): string {
    // Counter allocation + insert in one immediate transaction, so
    // two processes sharing the file cannot interleave id/seq
    // allocation with another process's insert.
    return this.#transaction(() => this.#insertJobRow(fields))
  }

  /** Counter allocation + INSERT only; the caller must hold a transaction. */
  #insertJobRow(fields: {
    name: string
    dataText: string
    attempts: number
    maxAttempts: number
    backoffMs: number
    runAt: number
    enqueuedAt: number
    id?: string
    seq?: number
  }): string {
    const id = fields.id ?? `job-${this.#nextCounter('counter')}`
    const seq = fields.seq ?? this.#nextCounter('seq')
    this.#prepare(
      'INSERT INTO katalyst_jobs (id, name, data, attempts, max_attempts, backoff_ms, run_at, seq, enqueued_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      id,
      fields.name,
      fields.dataText,
      fields.attempts,
      fields.maxAttempts,
      fields.backoffMs,
      fields.runAt,
      seq,
      fields.enqueuedAt,
    )
    return id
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
    let dataText: string
    try {
      validateEnqueueOptions(options)
      dataText = serialize(data, name)
    } catch (error) {
      return Promise.reject(error as Error)
    }
    const now = this.#clock.now()
    try {
      const id = this.#insertJob({
        name,
        dataText,
        attempts: 0,
        maxAttempts: options?.maxAttempts ?? 3,
        backoffMs: options?.backoffMs ?? 1000,
        runAt: now + (options?.delayMs ?? 0),
        enqueuedAt: now,
      })
      return Promise.resolve(id)
    } catch (error) {
      // enqueue() is async by contract: a DB failure (read-only
      // file, disk full) must surface as a rejection, not a
      // synchronous throw callers cannot .catch().
      return Promise.reject(error as Error)
    }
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
    const dataText = serialize(data, name)
    const { key = name, ...enqueueOptions } = options ?? {}
    const optionsText =
      Object.keys(enqueueOptions).length === 0 ? null : JSON.stringify(enqueueOptions)
    // Read and write under one lock, so processes sharing the file
    // cannot both insert the same schedule.
    this.#transaction(() => {
      // The row for this key, else an identical one written before keys
      // existed: an unchanged expression keeps its pending occurrence.
      const keyed = this.#prepare(
        'SELECT expression, next_at FROM katalyst_schedules WHERE schedule_key = ?',
      ).get(key)
      const unkeyed = this.#prepare(
        'SELECT expression, next_at FROM katalyst_schedules WHERE schedule_key IS NULL AND name = ? AND expression = ? AND data = ? AND options IS ?',
      ).get(name, parsed.expression, dataText, optionsText)
      const previous = (keyed ?? unkeyed) as { expression: string; next_at: number } | undefined
      // Unkeyed rows of this job are superseded by the keyed one.
      this.#prepare('DELETE FROM katalyst_schedules WHERE schedule_key IS NULL AND name = ?').run(
        name,
      )
      this.#prepare(
        'INSERT INTO katalyst_schedules (schedule_key, name, expression, data, options, next_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (schedule_key) DO UPDATE SET name = excluded.name, expression = excluded.expression, data = excluded.data, options = excluded.options, next_at = excluded.next_at',
      ).run(
        key,
        name,
        parsed.expression,
        dataText,
        optionsText,
        previous?.expression === parsed.expression
          ? previous.next_at
          : nextCronTime(parsed, new Date(this.#clock.now())).getTime(),
      )
    })
  }

  unschedule(key: string): boolean {
    if (this.#closed) {
      throw new JobError('queue_closed', 'The queue is closed')
    }
    const removed = this.#prepare(
      'DELETE FROM katalyst_schedules WHERE schedule_key = ? OR (schedule_key IS NULL AND name = ?)',
    ).run(key, key)
    return Number(removed.changes) > 0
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
    if (this.#disposed) {
      this.#closing = false
      return
    }
    try {
      const timeoutMs = options?.timeoutMs ?? 5000
      const deadline = Date.now() + timeoutMs
      for (;;) {
        if (this.#disposed) {
          return
        }
        try {
          if (!(await settlesWithin(this.drain(), deadline - Date.now()))) {
            return
          }
        } catch (error) {
          if (this.#disposed) {
            return
          }
          throw error
        }
        if (this.#disposed) {
          return
        }
        // Only due rows this process can run count towards draining;
        // orphan rows for unregistered handlers stay for a future process.
        const names = [...this.#handlers.keys()]
        let dueCount = 0
        if (names.length > 0) {
          const placeholders = names.map(() => '?').join(', ')
          const due = this.#prepare(
            `SELECT COUNT(*) AS n FROM katalyst_jobs WHERE run_at <= ? AND name IN (${placeholders})`,
          ).get(this.#clock.now(), ...names) as { n: number }
          dueCount = Number(due.n)
        }
        if (this.#active === 0 && dueCount === 0) {
          return
        }
        if (Date.now() >= deadline) {
          return
        }
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
    } finally {
      this.#closing = false
      // close() is the graceful-shutdown path: release the SQLite
      // handle here too, not only in dispose() — a host that only
      // ever calls close() otherwise leaks the file handle (and
      // the WAL files stay pinned). dispose() stays idempotent.
      if (!this.#disposed) {
        this.#disposed = true
        try {
          this.#db.close()
        } catch {
          // Already closed by a racing dispose().
        }
      }
    }
  }

  deadLetters(): Array<DeadLetter> {
    if (this.#disposed) {
      throw new JobError('queue_closed', 'The queue is closed')
    }
    const rows = this.#prepare(
      'SELECT id, name, data, attempts, error_name, error_message, enqueued_at, failed_at FROM katalyst_dead_letters ORDER BY n',
    ).all() as Array<{
      id: string
      name: string
      data: string
      attempts: number
      error_name: string
      error_message: string
      enqueued_at: number
      failed_at: number
    }>
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      data: JSON.parse(row.data) as unknown,
      attempts: row.attempts,
      error: { name: row.error_name, message: row.error_message },
      enqueuedAt: row.enqueued_at,
      failedAt: row.failed_at,
    }))
  }

  requeue(id: string): Promise<boolean> {
    if (this.#closed) {
      return Promise.reject(new JobError('queue_closed', 'The queue is closed'))
    }
    try {
      // Delete and insert commit together: the job is always exactly one of
      // dead-lettered or queued, even with another process requeueing it.
      const moved = this.#transaction(() => {
        const row = this.#prepare(
          'DELETE FROM katalyst_dead_letters WHERE id = ? RETURNING name, data, attempts, backoff_ms, enqueued_at',
        ).get(id) as
          | {
              name: string
              data: string
              attempts: number
              backoff_ms: number | null
              enqueued_at: number
            }
          | undefined
        if (row === undefined) {
          return false
        }
        this.#insertJobRow({
          id,
          name: row.name,
          dataText: row.data,
          attempts: 0,
          maxAttempts: row.attempts,
          backoffMs: row.backoff_ms ?? 1000,
          runAt: this.#clock.now(),
          enqueuedAt: row.enqueued_at,
        })
        return true
      })
      return Promise.resolve(moved)
    } catch (error) {
      return Promise.reject(error as Error)
    }
  }

  stats(): QueueStats {
    if (this.#disposed) {
      throw new JobError('queue_closed', 'The queue is closed')
    }
    const now = this.#clock.now()
    // A leased in-flight row still sits in the table (stamped with
    // its lease expiry) and would be counted a second time as
    // waiting/due on top of `active` — exclude claimed rows.
    const inFlight = [...this.#inFlight]
    const exclusion =
      inFlight.length > 0 ? ` WHERE id NOT IN (${inFlight.map(() => '?').join(', ')})` : ''
    const counts = this.#prepare(
      `SELECT COALESCE(SUM(CASE WHEN run_at <= ? THEN 1 ELSE 0 END), 0) AS due, COALESCE(SUM(CASE WHEN run_at > ? THEN 1 ELSE 0 END), 0) AS waiting FROM katalyst_jobs${exclusion}`,
    ).get(now, now, ...inFlight) as { due: number; waiting: number }
    const dead = this.#prepare('SELECT COUNT(*) AS n FROM katalyst_dead_letters').get() as {
      n: number
    }
    return {
      waiting: Number(counts.waiting),
      due: Number(counts.due),
      active: this.#active,
      completed: this.#counter('completed'),
      deadLettered: Number(dead.n),
    }
  }

  dispose(): void {
    this.#closed = true
    if (this.#timer !== undefined) {
      clearInterval(this.#timer)
      this.#timer = undefined
    }
    if (!this.#disposed) {
      this.#disposed = true
      this.#db.close()
    }
  }

  #fireSchedules(): void {
    if (this.#closed && !this.#closing) {
      return
    }
    const now = this.#clock.now()
    // Cheap read-only probe first: an idle tick must not take a
    // BEGIN IMMEDIATE write transaction (it serialises against
    // every other process sharing the file for nothing).
    const dueSchedules = this.#prepare(
      'SELECT COUNT(*) AS n FROM katalyst_schedules WHERE next_at <= ?',
    ).get(now) as { n: number }
    if (Number(dueSchedules.n) === 0) {
      return
    }
    // The whole pass is one immediate transaction: due-schedule read,
    // job inserts, and next_at advance commit or roll back together.
    // A second process sharing the file blocks on the write lock
    // (busy_timeout) and then reads the advanced next_at, so due
    // occurrences are claimed exactly once across processes; a crash
    // mid-pass leaves no partial inserts behind to duplicate on the
    // next pass.
    this.#db.exec('BEGIN IMMEDIATE')
    try {
      const rows = this.#prepare(
        'SELECT n, name, expression, data, options, next_at FROM katalyst_schedules WHERE next_at <= ? ORDER BY n',
      ).all(now) as unknown as Array<ScheduleRow>
      for (const row of rows) {
        // No handler in this process: leave next_at untouched so no
        // orphan jobs accumulate; a later registration coalesces misses.
        if (!this.#handlers.has(row.name)) {
          continue
        }
        const schedule = parseCron(row.expression)
        const options =
          row.options === null ? undefined : (JSON.parse(row.options) as EnqueueOptions)
        let nextAt = row.next_at
        const fireAts: Array<number> = []
        let missed = 0
        while (nextAt <= now) {
          fireAts.push(nextAt)
          // Bound replay to the most recent occurrences (see constant).
          if (fireAts.length > MAX_CRON_CATCHUP_REPLAY) {
            fireAts.shift()
          }
          missed += 1
          if (missed > MAX_CRON_CATCHUP_ITERATIONS) {
            // Long outage/clock jump: fast-forward to the next
            // occurrence after now with a single job at `now`
            // instead of enqueuing an unbounded catch-up backlog.
            fireAts.length = 0
            fireAts.push(now)
            nextAt = nextCronTime(schedule, new Date(now)).getTime()
            break
          }
          nextAt = nextCronTime(schedule, new Date(nextAt)).getTime()
        }
        // One job per missed occurrence, each stamped at its own fire time.
        for (const fireAt of fireAts) {
          this.#insertJobRow({
            name: row.name,
            dataText: row.data,
            attempts: 0,
            maxAttempts: options?.maxAttempts ?? 3,
            backoffMs: options?.backoffMs ?? 1000,
            runAt: fireAt,
            enqueuedAt: fireAt,
          })
        }
        this.#prepare('UPDATE katalyst_schedules SET next_at = ? WHERE n = ?').run(nextAt, row.n)
      }
      this.#db.exec('COMMIT')
    } catch (error) {
      try {
        this.#db.exec('ROLLBACK')
      } catch {
        // No transaction was active (e.g. COMMIT already landed).
      }
      throw error
    }
  }

  async #pump(): Promise<void> {
    let executions = 0
    for (;;) {
      if (this.#disposed) {
        return
      }
      this.#fireSchedules()
      const now = this.#clock.now()
      // Skip due rows whose handler is not registered here (left
      // queued untouched for a future process) instead of letting
      // the earliest such row head-of-line block every later job.
      const names = [...this.#handlers.keys()]
      if (names.length === 0) {
        return
      }
      const placeholders = names.map(() => '?').join(', ')
      // Read-only probe before the write transaction, same reason
      // as in #fireSchedules: idle ticks stay lock-free. The claim
      // transaction below re-checks authoritatively.
      const dueJobs = this.#prepare(
        `SELECT COUNT(*) AS n FROM katalyst_jobs WHERE run_at <= ? AND name IN (${placeholders})`,
      ).get(now, ...names) as { n: number }
      if (Number(dueJobs.n) === 0) {
        return
      }
      // Transactional claim: SELECT + DELETE under BEGIN IMMEDIATE
      // so two processes sharing the file cannot both select the
      // same row and execute it twice (a plain SELECT then DELETE
      // interleaves freely between processes).
      this.#db.exec('BEGIN IMMEDIATE')
      let row: JobRow | undefined
      let leaseUntil: number
      try {
        row = this.#prepare(
          `SELECT id, name, data, attempts, max_attempts, backoff_ms, run_at, seq, enqueued_at FROM katalyst_jobs WHERE run_at <= ? AND name IN (${placeholders}) ORDER BY run_at, seq LIMIT 1`,
        ).get(now, ...names) as unknown as JobRow | undefined
        if (row === undefined) {
          this.#db.exec('COMMIT')
          return
        }
        executions += 1
        if (executions > DRAIN_EXECUTION_LIMIT) {
          this.#db.exec('COMMIT')
          throw new JobError(
            'drain_limit_exceeded',
            `drain() stopped after ${DRAIN_EXECUTION_LIMIT} executions — a handler is likely enqueueing itself unconditionally`,
          )
        }
        if (row.attempts >= row.max_attempts) {
          // Every attempt was claimed and none recorded an outcome: the
          // claimants died mid-handler (a poison job that kills the
          // process; live claimants renew their lease, so their jobs
          // are never reclaimed). Dead-letter it instead of leasing it
          // forever.
          const letter = this.#deadLetterExhausted(row)
          this.#db.exec('COMMIT')
          this.#notifyDeadLetter(letter)
          continue
        }
        // Lease, not delete: stamp the row invisible-until so a
        // crash before the outcome is recorded cannot lose it. The
        // attempt is counted here, in the claim, so a claimant that
        // crashes before recording an outcome still spends it.
        leaseUntil = now + CLAIM_LEASE_MS
        this.#prepare(
          'UPDATE katalyst_jobs SET run_at = ?, attempts = attempts + 1 WHERE id = ?',
        ).run(leaseUntil, row.id)
        this.#db.exec('COMMIT')
      } catch (error) {
        if (error instanceof JobError) {
          throw error
        }
        try {
          this.#db.exec('ROLLBACK')
        } catch {
          // No transaction was active (e.g. COMMIT already landed).
        }
        throw error
      }
      this.#inFlight.add(row.id)
      try {
        await this.#execute(row, leaseUntil)
      } finally {
        this.#inFlight.delete(row.id)
      }
    }
  }

  /**
   * Record `row` as a dead letter and delete it, inside the caller's open
   * transaction. Returns the letter for `#notifyDeadLetter` after COMMIT.
   */
  #deadLetterRow(
    row: JobRow,
    attempts: number,
    error: { name: string; message: string },
  ): DeadLetter {
    const letter: DeadLetter = {
      id: row.id,
      name: row.name,
      data: JSON.parse(row.data) as unknown,
      attempts,
      error,
      enqueuedAt: row.enqueued_at,
      failedAt: this.#clock.now(),
    }
    this.#prepare(
      'INSERT INTO katalyst_dead_letters (id, name, data, attempts, backoff_ms, error_name, error_message, enqueued_at, failed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      letter.id,
      letter.name,
      row.data,
      letter.attempts,
      row.backoff_ms,
      letter.error.name,
      letter.error.message,
      letter.enqueuedAt,
      letter.failedAt,
    )
    this.#prepare('DELETE FROM katalyst_jobs WHERE id = ?').run(row.id)
    return letter
  }

  #notifyDeadLetter(letter: DeadLetter): void {
    try {
      this.#onDeadLetter?.(letter)
    } catch {
      // The letter is durably recorded; a throwing host callback must
      // not break the drain.
    }
  }

  #deadLetterExhausted(row: JobRow): DeadLetter {
    return this.#deadLetterRow(row, row.attempts, {
      name: 'LeaseExpired',
      message: `claimed ${row.attempts} time(s) without recording an outcome (the claimant died mid-handler)`,
    })
  }

  async #execute(row: JobRow, claimedUntil: number): Promise<void> {
    const handler = this.#handlers.get(row.name)
    if (handler === undefined) {
      // The claim only selects registered names, so this is a
      // belt-and-braces path: release the lease by restoring the
      // original due time and attempt count and leave the row for a
      // future claimant.
      this.#prepare('UPDATE katalyst_jobs SET run_at = ?, attempts = ? WHERE id = ?').run(
        row.run_at,
        row.attempts,
        row.id,
      )
      return
    }
    const attempt = row.attempts + 1
    this.#active += 1
    // The handler outcome and the outcome RECORDING are separate
    // steps with separate failure handling: a recording error
    // (storage fault while deleting/counting) must not be read as
    // a handler failure — the old shape dead-lettered or retried
    // jobs whose handlers had SUCCEEDED whenever the completed
    // counter write threw.
    let handlerError: unknown
    let handlerFailed = false
    // Renew the lease while the handler runs, conditional on still
    // holding it: a slow but healthy handler must not be reclaimed
    // and, after enough reclaims, dead-lettered as LeaseExpired.
    let leaseUntil = claimedUntil
    const renewal = setInterval(() => {
      if (this.#disposed) {
        clearInterval(renewal)
        return
      }
      const next = this.#clock.now() + CLAIM_LEASE_MS
      try {
        const renewed = this.#prepare(
          'UPDATE katalyst_jobs SET run_at = ? WHERE id = ? AND run_at = ?',
        ).run(next, row.id, leaseUntil)
        if (Number(renewed.changes) > 0) {
          leaseUntil = next
        }
      } catch {
        // Storage fault: the lease may lapse and the job run again
        // elsewhere (at-least-once); the next tick retries.
      }
    }, CLAIM_RENEW_MS)
    renewal.unref?.()
    try {
      await handler(JSON.parse(row.data) as unknown, {
        id: row.id,
        name: row.name,
        attempt,
        scheduledFor: row.run_at,
      })
    } catch (error) {
      handlerFailed = true
      handlerError = error
    } finally {
      clearInterval(renewal)
    }
    try {
      // dispose() during the handler closed the DB: skip outcome
      // recording instead of throwing on a dead handle.
      if (this.#disposed) {
        return
      }
      if (!handlerFailed) {
        // Success outcome is atomic: row delete + completed
        // counter commit in one transaction, or neither does.
        this.#db.exec('BEGIN IMMEDIATE')
        try {
          this.#prepare('DELETE FROM katalyst_jobs WHERE id = ?').run(row.id)
          this.#nextCounter('completed')
          this.#db.exec('COMMIT')
        } catch (error) {
          try {
            this.#db.exec('ROLLBACK')
          } catch {
            // No transaction was active (e.g. COMMIT already landed).
          }
          throw error
        }
      } else if (attempt >= row.max_attempts) {
        // Letter insert + row delete commit together: a crash
        // between them must neither lose nor duplicate the letter.
        this.#db.exec('BEGIN IMMEDIATE')
        let letter: DeadLetter
        try {
          letter = this.#deadLetterRow(row, attempt, {
            name: handlerError instanceof Error ? handlerError.name : 'Error',
            message: handlerError instanceof Error ? handlerError.message : String(handlerError),
          })
          this.#db.exec('COMMIT')
        } catch (error) {
          try {
            this.#db.exec('ROLLBACK')
          } catch {
            // No transaction was active (e.g. COMMIT already landed).
          }
          throw error
        }
        this.#notifyDeadLetter(letter)
      } else {
        // Reschedule the leased row in place: same id and seq, backoff
        // from now (the attempt was already counted when it was claimed).
        this.#prepare('UPDATE katalyst_jobs SET run_at = ? WHERE id = ?').run(
          this.#clock.now() + row.backoff_ms * 2 ** (attempt - 1),
          row.id,
        )
      }
    } catch {
      // Outcome-recording failure: the row stays leased and
      // resurfaces when the lease lapses (at-least-once), rather
      // than the job being retried as a failed attempt or
      // dead-lettered despite its handler's actual outcome. This
      // claimant is alive, so refund the attempt it claimed: only a
      // claimant that dies mid-handler spends one. The refund is
      // conditional on still holding the lease, so it never
      // overwrites the attempt count of a claimant that re-claimed
      // the row after the lease lapsed.
      try {
        this.#prepare('UPDATE katalyst_jobs SET attempts = ? WHERE id = ? AND run_at = ?').run(
          row.attempts,
          row.id,
          leaseUntil,
        )
      } catch {
        // Storage is still faulty; the row falls back to the
        // died-mid-handler accounting on its next claim.
      }
    } finally {
      this.#active -= 1
    }
  }
}

/**
 * Open (or create) a persistent job queue at `path` — a file
 * path, or `:memory:` for an ephemeral queue with identical
 * semantics. Reopening the same file resumes queued jobs,
 * schedules, dead letters and counters.
 */
export function createSqliteJobQueue(
  path = ':memory:',
  options: JobQueueOptions = {},
): PersistentJobQueue {
  return new SqliteJobQueue(path, options)
}
