/**
 * Database access (SPE-47626). The framework's data layer, in
 * three parts:
 *
 * - `Database` — the adapter interface: parameterised statements,
 *   transactions, nothing else. The embedded adapter is SQLite via
 *   `node:sqlite` (`createSqliteDatabase`), chosen on evidence
 *   recorded in docs/DECISIONS.md: it is built into both runtimes
 *   of record (Node and Deno), needs no native build step and no
 *   registry dependency, and runs identically in CI, in the server
 *   template and in the reference app. A hosted-database adapter
 *   implements the same interface and must pass the same contract
 *   suite (`test/contract.ts`).
 * - The typed layer (`./schema`, `./query`) — `defineTable`
 *   schemas with typed rows, and a small query builder over any
 *   `Database`, in the framework's TypeScript idiom.
 * - Migrations (`./migrate`) — ordered, checksummed, idempotent,
 *   with rollback of applied steps.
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

export { createSqliteDatabase } from './sqlite'
export {
  type ColumnBuilder,
  column,
  type ColumnType,
  defineTable,
  type InsertOf,
  type RowOf,
  type TableDef,
} from './schema'
export {
  and,
  type Condition,
  createDb,
  eq,
  gt,
  gte,
  isNotNull,
  isNull,
  like,
  lt,
  lte,
  ne,
  or,
  type TypedDb,
} from './query'
export {
  type Migration,
  migrate,
  MigrationChecksumError,
  MigrationError,
  migrationChecksum,
  type MigrationStatus,
  migrationStatus,
  rollback,
} from './migrate'
