/**
 * Database access (SPE-47626, extended in v0.5.0). The
 * framework's data layer, in four parts:
 *
 * - `Database` — the synchronous adapter interface:
 *   parameterised statements, transactions, nothing else. The
 *   embedded adapter is SQLite via `node:sqlite`
 *   (`createSqliteDatabase`), chosen on evidence recorded in
 *   docs/DECISIONS.md. Hosted databases are network-async, so
 *   they implement the sibling `AsyncDatabase` (`./postgres`,
 *   driver-free over a `pg`-shaped client) with identical
 *   statement semantics and the same typed layer via
 *   `createAsyncDb`.
 * - The typed layer (`./schema`, `./query`) — `defineTable`
 *   schemas with typed rows, and a query builder (conditions,
 *   joins, keyset pagination) over any adapter. Statement
 *   generation is shared verbatim between sync and async.
 * - Migrations (`./migrate`) — ordered, checksummed,
 *   idempotent, with rollback of applied steps.
 */

export type SqlValue = string | number | bigint | null | Uint8Array
export type SqlParams = ReadonlyArray<SqlValue> | Record<string, SqlValue>

export interface RunResult {
  changes: number
  lastInsertRowid: number
}

export interface Database {
  /** Run a statement (or several) with no result rows. */
  exec(sql: string): void
  /** Run one parameterised statement; returns change metadata. */
  run(sql: string, params?: SqlParams): RunResult
  /** First row of a parameterised query, or undefined. */
  get<T extends Record<string, unknown>>(sql: string, params?: SqlParams): T | undefined
  /** All rows of a parameterised query. */
  all<T extends Record<string, unknown>>(sql: string, params?: SqlParams): Array<T>
  /**
   * Run `fn` inside a transaction: commit on return, roll back on
   * throw. Nested calls join via savepoints.
   */
  transaction<T>(fn: () => T): T
  close(): void
}

export {
  type Migration,
  MigrationChecksumError,
  MigrationError,
  type MigrationStatus,
  migrate,
  migrationChecksum,
  migrationStatus,
  rollback,
} from './migrate'
export {
  type AsyncDatabase,
  AsyncTypedDb,
  createAsyncDb,
  createPostgresDatabase,
  type PostgresClient,
  toPostgresPlaceholders,
} from './postgres'
export {
  and,
  assertSortDirection,
  type Condition,
  condition,
  countStatement,
  createDb,
  decodeCursor,
  deleteStatement,
  encodeCursor,
  eq,
  gt,
  gte,
  inList,
  insertStatement,
  isNotNull,
  isNull,
  type JoinedRow,
  JoinedSelectBuilder,
  like,
  lt,
  lte,
  ne,
  onEq,
  or,
  type Page,
  type SelectOrder,
  type SortDirection,
  type Statement,
  selectStatement,
  sortOrder,
  type TypedDb,
  updateStatement,
} from './query'
export {
  type ColumnBuilder,
  type ColumnType,
  column,
  defineTable,
  type InsertOf,
  type RowOf,
  type TableDef,
} from './schema'
export { createSqliteDatabase, type SqliteDatabaseOptions } from './sqlite'
