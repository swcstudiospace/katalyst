import type { DatabaseSync } from 'node:sqlite'
import type { Database, RunResult, SqlParams, SqlValue } from './index'

/**
 * `node:sqlite` is loaded when a database is opened, not when this package
 * is imported: Postgres-only consumers, and runtimes without the module
 * (Node 20) or without `process.getBuiltinModule` (before Node 20.16/22.3),
 * import `@swcstudio/db` without ever touching it.
 */
function openSqlite(path: string): DatabaseSync {
  const sqlite = process.getBuiltinModule?.('node:sqlite')
  if (sqlite === undefined) {
    throw new Error('createSqliteDatabase needs node:sqlite, which this runtime does not provide')
  }
  return new sqlite.DatabaseSync(path)
}

/**
 * The embedded adapter: SQLite through `node:sqlite`
 * (`DatabaseSync`). Synchronous by design — SQLite is an
 * in-process store, and a synchronous core keeps the typed layer
 * and the migration runner free of async plumbing. Rows are
 * returned as plain objects (the driver hands back null-prototype
 * objects; consumers get ordinary ones).
 */
class SqliteDatabase implements Database {
  readonly #db: DatabaseSync
  #txDepth = 0

  constructor(path: string, busyTimeoutMs = 5000) {
    this.#db = openSqlite(path)
    // Wait, bounded (`busyTimeoutMs`, default 5s), for another
    // writer's lock instead of failing at once. Set at open, before
    // any transaction, so it is never a no-op inside one (SQLite
    // ignores this PRAGMA mid-transaction; `openSqlite` never opens
    // one). This bounds each statement/transaction, not a whole
    // multi-migration run (N transactions can wait up to
    // N × timeout). A lock held longer surfaces as a busy error,
    // which `migrate`/`rollback` convert to `MigrationError`
    // (`migration_busy`) for the caller to retry; retries are safe
    // (each migration and the checksum adoption are transactional).
    const timeout = Math.max(0, Math.trunc(busyTimeoutMs))
    this.#db.exec(`PRAGMA busy_timeout = ${timeout}`)
    this.#db.exec('PRAGMA foreign_keys = ON')
  }

  exec(sql: string): void {
    this.#db.exec(sql)
  }

  run(sql: string, params?: SqlParams): RunResult {
    const stmt = this.#db.prepare(sql)
    // SqlValue and the driver's SQLInputValue are the same union;
    // the casts bridge the readonly/named-object shapes.
    const result =
      params === undefined
        ? stmt.run()
        : Array.isArray(params)
          ? stmt.run(...(params as Array<SqlValue>))
          : stmt.run(params as Record<string, SqlValue>)
    return { changes: Number(result.changes), lastInsertRowid: Number(result.lastInsertRowid) }
  }

  get<T extends Record<string, unknown>>(sql: string, params?: SqlParams): T | undefined {
    const stmt = this.#db.prepare(sql)
    const row =
      params === undefined
        ? stmt.get()
        : Array.isArray(params)
          ? stmt.get(...(params as Array<SqlValue>))
          : stmt.get(params as Record<string, SqlValue>)
    return row === undefined ? undefined : ({ ...row } as T)
  }

  all<T extends Record<string, unknown>>(sql: string, params?: SqlParams): Array<T> {
    const stmt = this.#db.prepare(sql)
    const rows =
      params === undefined
        ? stmt.all()
        : Array.isArray(params)
          ? stmt.all(...(params as Array<SqlValue>))
          : stmt.all(params as Record<string, SqlValue>)
    return rows.map((row) => ({ ...row }) as T)
  }

  transaction<T>(fn: () => T): T {
    const depth = this.#txDepth
    if (depth === 0) {
      this.#db.exec('BEGIN IMMEDIATE')
    } else {
      this.#db.exec(`SAVEPOINT katalyst_tx_${depth}`)
    }
    this.#txDepth = depth + 1
    try {
      const result = fn()
      this.#txDepth = depth
      if (depth === 0) {
        this.#db.exec('COMMIT')
      } else {
        this.#db.exec(`RELEASE katalyst_tx_${depth}`)
      }
      return result
    } catch (error) {
      this.#txDepth = depth
      if (depth === 0) {
        this.#db.exec('ROLLBACK')
      } else {
        this.#db.exec(`ROLLBACK TO katalyst_tx_${depth}`)
        this.#db.exec(`RELEASE katalyst_tx_${depth}`)
      }
      throw error
    }
  }

  close(): void {
    this.#db.close()
  }
}

/**
 * Open a SQLite database. `path` is a file path, or `:memory:` for
 * an ephemeral database (the CI/test shape). The parent directory
 * of a file path must already exist.
 */
export interface SqliteDatabaseOptions {
  /** Per-statement SQLite lock wait in ms. Default 5000. */
  busyTimeoutMs?: number
}

export function createSqliteDatabase(
  path = ':memory:',
  options?: SqliteDatabaseOptions,
): Database {
  return new SqliteDatabase(path, options?.busyTimeoutMs ?? 5000)
}
