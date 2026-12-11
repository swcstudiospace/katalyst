import type { Database, RunResult, SqlValue } from './index'
import type { ColumnRef, InsertOf, RowOf, TableDef } from './schema'

/**
 * The typed query layer (SPE-47626): conditions and builders over
 * a `defineTable` schema. Values are always bound parameters —
 * never interpolated — so the builder cannot be used to smuggle
 * SQL. Column references render as quoted, qualified identifiers
 * from the schema declaration.
 */
export interface Condition {
  readonly sql: string
  readonly params: ReadonlyArray<SqlValue>
}

function comparison<T>(ref: ColumnRef<T>, operator: string, value: T): Condition {
  return { sql: `${ref.qualified} ${operator} ?`, params: [value as SqlValue] }
}

export function eq<T>(ref: ColumnRef<T>, value: T): Condition {
  return comparison(ref, '=', value)
}

export function ne<T>(ref: ColumnRef<T>, value: T): Condition {
  return comparison(ref, '<>', value)
}

export function gt<T>(ref: ColumnRef<T>, value: T): Condition {
  return comparison(ref, '>', value)
}

export function gte<T>(ref: ColumnRef<T>, value: T): Condition {
  return comparison(ref, '>=', value)
}

export function lt<T>(ref: ColumnRef<T>, value: T): Condition {
  return comparison(ref, '<', value)
}

export function lte<T>(ref: ColumnRef<T>, value: T): Condition {
  return comparison(ref, '<=', value)
}

export function like(ref: ColumnRef<string>, pattern: string): Condition {
  return { sql: `${ref.qualified} LIKE ?`, params: [pattern] }
}

export function isNull<T>(ref: ColumnRef<T>): Condition {
  return { sql: `${ref.qualified} IS NULL`, params: [] }
}

export function isNotNull<T>(ref: ColumnRef<T>): Condition {
  return { sql: `${ref.qualified} IS NOT NULL`, params: [] }
}

export function and(...conditions: Array<Condition>): Condition {
  return joinConditions(conditions, 'AND')
}

export function or(...conditions: Array<Condition>): Condition {
  return joinConditions(conditions, 'OR')
}

function joinConditions(conditions: Array<Condition>, joiner: string): Condition {
  if (conditions.length === 0) {
    return { sql: joiner === 'AND' ? '1 = 1' : '1 = 0', params: [] }
  }
  return {
    sql: conditions.map((condition) => `(${condition.sql})`).join(` ${joiner} `),
    params: conditions.flatMap((condition) => [...condition.params]),
  }
}

function whereClause(condition: Condition | undefined): { sql: string; params: Array<SqlValue> } {
  if (condition === undefined) {
    return { sql: '', params: [] }
  }
  return { sql: ` WHERE ${condition.sql}`, params: [...condition.params] }
}

export class InsertBuilder<T extends TableDef> {
  readonly #db: Database
  readonly #table: T
  #rows: Array<InsertOf<T>> = []

  constructor(db: Database, table: T) {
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

  run(): RunResult {
    let result: RunResult = { changes: 0, lastInsertRowid: 0 }
    for (const row of this.#rows) {
      result = this.#insertOne(row)
    }
    return result
  }

  /** Insert and return the stored rows (SQLite RETURNING). */
  returning(): Array<RowOf<T>> {
    const inserted: Array<RowOf<T>> = []
    for (const row of this.#rows) {
      const keys = Object.keys(row)
      const sql = `INSERT INTO "${this.#table.name}" (${keys.map((k) => `"${k}"`).join(', ')}) VALUES (${keys.map(() => '?').join(', ')}) RETURNING *`
      const params = keys.map((k) => (row as Record<string, SqlValue>)[k] ?? null)
      const stored = this.#db.get<RowOf<T>>(sql, params)
      if (stored !== undefined) {
        inserted.push(stored)
      }
    }
    return inserted
  }

  #insertOne(row: InsertOf<T>): RunResult {
    const keys = Object.keys(row)
    if (keys.length === 0) {
      return this.#db.run(`INSERT INTO "${this.#table.name}" DEFAULT VALUES`)
    }
    const sql = `INSERT INTO "${this.#table.name}" (${keys.map((k) => `"${k}"`).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`
    const params = keys.map((k) => (row as Record<string, SqlValue>)[k] ?? null)
    return this.#db.run(sql, params)
  }
}

export class SelectBuilder<T extends TableDef> {
  readonly #db: Database
  readonly #table: T
  #condition: Condition | undefined
  #order: string | undefined
  #limit: number | undefined
  #offset: number | undefined

  constructor(db: Database, table: T) {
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

  all(): Array<RowOf<T>> {
    const where = whereClause(this.#condition)
    let sql = `SELECT * FROM "${this.#table.name}"${where.sql}`
    if (this.#order !== undefined) {
      sql += ` ORDER BY ${this.#order}`
    }
    if (this.#limit !== undefined) {
      sql += ` LIMIT ${this.#limit}`
    }
    if (this.#offset !== undefined) {
      sql += ` OFFSET ${this.#offset}`
    }
    return this.#db.all<RowOf<T>>(sql, where.params)
  }

  get(): RowOf<T> | undefined {
    return this.limit(1).all()[0]
  }
}

export class UpdateBuilder<T extends TableDef> {
  readonly #db: Database
  readonly #table: T
  #patch: Partial<RowOf<T>> = {}
  #condition: Condition | undefined

  constructor(db: Database, table: T) {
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

  run(): RunResult {
    const keys = Object.keys(this.#patch)
    if (keys.length === 0) {
      throw new Error('UpdateBuilder.set() needs at least one column')
    }
    const where = whereClause(this.#condition)
    const sql = `UPDATE "${this.#table.name}" SET ${keys.map((k) => `"${k}" = ?`).join(', ')}${where.sql}`
    const params = [
      ...keys.map((k) => (this.#patch as Record<string, SqlValue>)[k] ?? null),
      ...where.params,
    ]
    return this.#db.run(sql, params)
  }
}

export class DeleteBuilder<T extends TableDef> {
  readonly #db: Database
  readonly #table: T
  #condition: Condition | undefined

  constructor(db: Database, table: T) {
    this.#db = db
    this.#table = table
  }

  where(condition: Condition): this {
    this.#condition = this.#condition === undefined ? condition : and(this.#condition, condition)
    return this
  }

  run(): RunResult {
    const where = whereClause(this.#condition)
    return this.#db.run(`DELETE FROM "${this.#table.name}"${where.sql}`, where.params)
  }
}

/** The typed facade over a `Database` adapter. */
export class TypedDb {
  readonly raw: Database

  constructor(raw: Database) {
    this.raw = raw
  }

  insert<T extends TableDef>(table: T): InsertBuilder<T> {
    return new InsertBuilder(this.raw, table)
  }

  select<T extends TableDef>(table: T): SelectBuilder<T> {
    return new SelectBuilder(this.raw, table)
  }

  update<T extends TableDef>(table: T): UpdateBuilder<T> {
    return new UpdateBuilder(this.raw, table)
  }

  delete<T extends TableDef>(table: T): DeleteBuilder<T> {
    return new DeleteBuilder(this.raw, table)
  }
}

export function createDb(raw: Database): TypedDb {
  return new TypedDb(raw)
}
