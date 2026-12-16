import type { RunResult, SqlValue } from './index'
import {
  and,
  type Condition,
  countStatement,
  decodeCursor,
  deleteStatement,
  encodeCursor,
  gt,
  insertStatement,
  isNotNull,
  lt,
  type Page,
  selectStatement,
  unjoinRow,
  updateStatement,
} from './query'
import type { ColumnRef, InsertOf, RowOf, TableDef } from './schema'

/**
 * Hosted-Postgres adapter. The embedded core (`Database`) is
 * synchronous because SQLite is in-process; a network database
 * cannot be, so hosted adapters implement the asynchronous
 * sibling `AsyncDatabase` with identical statement semantics.
 *
 * The adapter is driver-free: it speaks to any client with the
 * `pg`-compatible `query(text, params)` shape (node-postgres
 * Pool/Client, or any structural equivalent), so the framework
 * carries no registry dependency for its data layer. Typed
 * queries run through `createAsyncDb`, which reuses the exact
 * statement generation of the sync layer (`./query`) and
 * translates `?` placeholders to `$n` here.
 */
export interface PostgresClient {
  query(
    text: string,
    params?: Array<unknown>,
  ): Promise<{ rows: Array<Record<string, unknown>>; rowCount: number | null }>
}

export interface AsyncDatabase {
  exec(sql: string): Promise<void>
  run(sql: string, params?: ReadonlyArray<SqlValue>): Promise<RunResult>
  get<T extends Record<string, unknown>>(
    sql: string,
    params?: ReadonlyArray<SqlValue>,
  ): Promise<T | undefined>
  all<T extends Record<string, unknown>>(
    sql: string,
    params?: ReadonlyArray<SqlValue>,
  ): Promise<Array<T>>
  /** Run `fn` inside a transaction; nested calls join via savepoints. */
  transaction<T>(fn: () => Promise<T>): Promise<T>
  close(): Promise<void>
}

/**
 * Translate sync-layer SQL (`?` positional placeholders) to
 * Postgres `$1..$n`. Named `@param` placeholders (a SQLite
 * idiom) are rejected: hosted SQL must be positional so one
 * statement shape serves both adapters.
 */
export function toPostgresPlaceholders(sql: string): string {
  if (/@[A-Za-z_]/.test(sql)) {
    throw new Error(
      'Postgres adapter takes positional (?) parameters only; named @param placeholders are a SQLite idiom',
    )
  }
  let index = 0
  return sql.replaceAll('?', () => `$${++index}`)
}

class PostgresDatabase implements AsyncDatabase {
  readonly #client: PostgresClient
  readonly #onClose: (() => Promise<void>) | undefined
  #txDepth = 0

  constructor(client: PostgresClient, onClose?: () => Promise<void>) {
    this.#client = client
    this.#onClose = onClose
  }

  async #query(sql: string, params: ReadonlyArray<SqlValue> = []) {
    return this.#client.query(toPostgresPlaceholders(sql), [...params])
  }

  async exec(sql: string): Promise<void> {
    await this.#client.query(sql)
  }

  async run(sql: string, params: ReadonlyArray<SqlValue> = []): Promise<RunResult> {
    const result = await this.#query(sql, params)
    return { changes: result.rowCount ?? 0, lastInsertRowid: 0 }
  }

  async get<T extends Record<string, unknown>>(
    sql: string,
    params: ReadonlyArray<SqlValue> = [],
  ): Promise<T | undefined> {
    const result = await this.#query(sql, params)
    return result.rows[0] as T | undefined
  }

  async all<T extends Record<string, unknown>>(
    sql: string,
    params: ReadonlyArray<SqlValue> = [],
  ): Promise<Array<T>> {
    const result = await this.#query(sql, params)
    return result.rows as Array<T>
  }

  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    const depth = this.#txDepth
    await this.#client.query(depth === 0 ? 'BEGIN' : `SAVEPOINT katalyst_tx_${depth}`)
    this.#txDepth = depth + 1
    try {
      const result = await fn()
      this.#txDepth = depth
      await this.#client.query(depth === 0 ? 'COMMIT' : `RELEASE katalyst_tx_${depth}`)
      return result
    } catch (error) {
      this.#txDepth = depth
      if (depth === 0) {
        await this.#client.query('ROLLBACK')
      } else {
        await this.#client.query(`ROLLBACK TO katalyst_tx_${depth}`)
        await this.#client.query(`RELEASE katalyst_tx_${depth}`)
      }
      throw error
    }
  }

  async close(): Promise<void> {
    await this.#onClose?.()
  }
}

/**
 * Create a Postgres `AsyncDatabase` over a `pg`-shaped client.
 * One logical session: for pooled drivers, pass a dedicated
 * client (transactions and savepoints assume a single session).
 * `onClose` is where the caller releases/ends it.
 */
export function createPostgresDatabase(
  client: PostgresClient,
  options: { onClose?: () => Promise<void> } = {},
): AsyncDatabase {
  return new PostgresDatabase(client, options.onClose)
}

type Tables<T extends TableDef, B extends TableDef> = { [K in T['name']]: RowOf<T> } & {
  [K in B['name']]: RowOf<B> | null
}

export class AsyncInsertBuilder<T extends TableDef> {
  readonly #db: AsyncDatabase
  readonly #table: T
  #rows: Array<InsertOf<T>> = []

  constructor(db: AsyncDatabase, table: T) {
    this.#db = db
    this.#table = table
  }

  values(row: InsertOf<T>): this {
    this.#rows = [row]
    return this
  }

  valuesMany(rows: Array<InsertOf<T>>): this {
    this.#rows = [...rows]
    return this
  }

  async run(): Promise<RunResult> {
    let result: RunResult = { changes: 0, lastInsertRowid: 0 }
    for (const row of this.#rows) {
      const statement = insertStatement(this.#table, row as Record<string, SqlValue>)
      result = await this.#db.run(statement.sql, statement.params)
    }
    return result
  }

  async returning(): Promise<Array<RowOf<T>>> {
    const inserted: Array<RowOf<T>> = []
    for (const row of this.#rows) {
      const statement = insertStatement(this.#table, row as Record<string, SqlValue>, true)
      const stored = await this.#db.get<RowOf<T>>(statement.sql, statement.params)
      if (stored) {
        inserted.push(stored)
      }
    }
    return inserted
  }
}

export class AsyncSelectBuilder<T extends TableDef> {
  readonly #db: AsyncDatabase
  readonly #table: T
  #condition: Condition | undefined
  #order: string | undefined
  #limit: number | undefined
  #offset: number | undefined

  constructor(db: AsyncDatabase, table: T) {
    this.#db = db
    this.#table = table
  }

  where(condition: Condition): this {
    this.#condition = this.#condition === undefined ? condition : and(this.#condition, condition)
    return this
  }

  orderBy<V>(ref: ColumnRef<V>, direction: 'asc' | 'desc' = 'asc'): this {
    this.#order = `${ref.qualified} ${direction.toUpperCase()}`
    return this
  }

  limit(count: number): this {
    this.#limit = count
    return this
  }

  offset(count: number): this {
    this.#offset = count
    return this
  }

  async all(): Promise<Array<RowOf<T>>> {
    const statement = selectStatement(this.#table, {
      condition: this.#condition,
      order: this.#order,
      limit: this.#limit,
      offset: this.#offset,
    })
    return this.#db.all<RowOf<T>>(statement.sql, statement.params)
  }

  async get(): Promise<RowOf<T> | undefined> {
    return (await this.limit(1).all())[0]
  }

  async count(): Promise<number> {
    const statement = countStatement(this.#table, { condition: this.#condition })
    const row = await this.#db.get<{ n: number | string }>(statement.sql, statement.params)
    return Number(row?.n ?? 0)
  }

  async joinAll<B extends TableDef>(
    table: B,
    on: Condition,
    kind: 'inner' | 'left' = 'inner',
  ): Promise<Array<Tables<T, B>>> {
    const statement = selectStatement(this.#table, {
      condition: this.#condition,
      order: this.#order,
      limit: this.#limit,
      offset: this.#offset,
      joins: [{ table, kind, on }],
    })
    const flat = await this.#db.all(statement.sql, statement.params)
    return flat.map((row) => unjoinRow([this.#table, table], row) as Tables<T, B>)
  }

  async paginate<K extends string | number>(
    key: ColumnRef<K>,
    options: { limit: number; after?: string; direction?: 'asc' | 'desc' },
  ): Promise<Page<RowOf<T>>> {
    const direction = options.direction ?? 'asc'
    let condition: Condition = isNotNull(key)
    if (options.after !== undefined) {
      const last = decodeCursor(options.after) as K
      condition = and(condition, direction === 'asc' ? gt(key, last) : lt(key, last))
    }
    if (this.#condition !== undefined) {
      condition = and(this.#condition, condition)
    }
    const statement = selectStatement(this.#table, {
      condition,
      order: `${key.qualified} ${direction.toUpperCase()}`,
      limit: options.limit + 1,
    })
    const fetched = await this.#db.all<RowOf<T>>(statement.sql, statement.params)
    const rows = fetched.slice(0, options.limit)
    const lastRow = rows[rows.length - 1] as Record<string, unknown> | undefined
    return {
      rows,
      nextCursor:
        fetched.length > options.limit && lastRow
          ? encodeCursor(lastRow[key.name] as SqlValue)
          : null,
    }
  }
}

export class AsyncUpdateBuilder<T extends TableDef> {
  readonly #db: AsyncDatabase
  readonly #table: T
  #patch: Partial<RowOf<T>> = {}
  #condition: Condition | undefined

  constructor(db: AsyncDatabase, table: T) {
    this.#db = db
    this.#table = table
  }

  set(patch: Partial<RowOf<T>>): this {
    this.#patch = { ...patch }
    return this
  }

  where(condition: Condition): this {
    this.#condition = this.#condition === undefined ? condition : and(this.#condition, condition)
    return this
  }

  async run(): Promise<RunResult> {
    const statement = updateStatement(
      this.#table,
      this.#patch as Record<string, SqlValue>,
      this.#condition,
    )
    return this.#db.run(statement.sql, statement.params)
  }
}

export class AsyncDeleteBuilder<T extends TableDef> {
  readonly #db: AsyncDatabase
  readonly #table: T
  #condition: Condition | undefined

  constructor(db: AsyncDatabase, table: T) {
    this.#db = db
    this.#table = table
  }

  where(condition: Condition): this {
    this.#condition = this.#condition === undefined ? condition : and(this.#condition, condition)
    return this
  }

  async run(): Promise<RunResult> {
    const statement = deleteStatement(this.#table, this.#condition)
    return this.#db.run(statement.sql, statement.params)
  }
}

/** The typed facade over an `AsyncDatabase` (hosted adapters). */
export class AsyncTypedDb {
  readonly raw: AsyncDatabase

  constructor(raw: AsyncDatabase) {
    this.raw = raw
  }

  insert<T extends TableDef>(table: T): AsyncInsertBuilder<T> {
    return new AsyncInsertBuilder(this.raw, table)
  }

  select<T extends TableDef>(table: T): AsyncSelectBuilder<T> {
    return new AsyncSelectBuilder(this.raw, table)
  }

  update<T extends TableDef>(table: T): AsyncUpdateBuilder<T> {
    return new AsyncUpdateBuilder(this.raw, table)
  }

  delete<T extends TableDef>(table: T): AsyncDeleteBuilder<T> {
    return new AsyncDeleteBuilder(this.raw, table)
  }
}

export function createAsyncDb(raw: AsyncDatabase): AsyncTypedDb {
  return new AsyncTypedDb(raw)
}
