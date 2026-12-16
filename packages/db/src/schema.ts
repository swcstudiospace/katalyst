import type { SqlValue } from './index'

/**
 * Typed table schemas (SPE-47626). `defineTable` declares a table
 * once — column names, SQLite types, nullability, keys, defaults —
 * and the declaration drives three things that must never drift:
 * the `CREATE TABLE` SQL (used by fixtures and tests), the
 * `RowOf`/`InsertOf` types the query builder speaks, and the
 * column references conditions are built from.
 *
 * Nullability and insert-optionality are tracked in the type
 * parameters: a column starts nullable and omittable; `.notNull()`
 * makes it required on insert and non-null on read; `.defaultTo()`
 * and `.autoIncrement()` make it omittable again.
 */
export type ColumnType = 'integer' | 'text' | 'real' | 'blob'

export class ColumnBuilder<T, Nullable extends boolean = true, HasDefault extends boolean = false> {
  readonly sqlType: ColumnType
  /**
   * Phantom flag carrier — never assigned. Without it, `Nullable`
   * and `HasDefault` appear only in method return types, are
   * structurally invisible, and `IsRequiredColumn` cannot
   * discriminate (every column looked required on insert — caught
   * by the reference app's typecheck, SPE-47633).
   */
  readonly __flags?: { nullable: Nullable; hasDefault: HasDefault }
  #nullable = true
  #primaryKey = false
  #autoIncrement = false
  #unique = false
  #default: { value: SqlValue } | undefined

  /** True for PRIMARY KEY / UNIQUE columns (paginate uniqueness gate, F-5). */
  get isUniqueKey(): boolean {
    return this.#primaryKey || this.#unique
  }

  /** True for PRIMARY KEY columns (paginate NOT-NULL gate, F-22). */
  get isPrimaryKey(): boolean {
    return this.#primaryKey
  }

  /** True when the column was not declared `.notNull()` (paginate NOT-NULL gate, F-22). */
  get isNullable(): boolean {
    return this.#nullable
  }

  constructor(sqlType: ColumnType) {
    this.sqlType = sqlType
  }

  notNull(): ColumnBuilder<T, false, HasDefault> {
    this.#nullable = false
    return this as unknown as ColumnBuilder<T, false, HasDefault>
  }

  primaryKey(): this {
    this.#primaryKey = true
    return this
  }

  autoIncrement(): ColumnBuilder<T, Nullable, true> {
    this.#autoIncrement = true
    return this as unknown as ColumnBuilder<T, Nullable, true>
  }

  unique(): this {
    this.#unique = true
    return this
  }

  defaultTo(value: T): ColumnBuilder<T, Nullable, true> {
    this.#default = { value: value as unknown as SqlValue }
    return this as unknown as ColumnBuilder<T, Nullable, true>
  }

  /** Render this column's definition inside a CREATE TABLE. */
  describe(name: string): string {
    const parts = [`"${name}"`, this.sqlType]
    if (this.#primaryKey) {
      parts.push('PRIMARY KEY')
      if (this.#autoIncrement) {
        parts.push('AUTOINCREMENT')
      }
    }
    if (!this.#nullable && !this.#primaryKey) {
      parts.push('NOT NULL')
    }
    if (this.#unique && !this.#primaryKey) {
      parts.push('UNIQUE')
    }
    if (this.#default !== undefined) {
      parts.push(`DEFAULT ${defaultLiteral(this.#default.value)}`)
    }
    return parts.join(' ')
  }
}

function defaultLiteral(value: SqlValue): string {
  if (value === null) {
    return 'NULL'
  }
  if (typeof value === 'number' || typeof value === 'bigint') {
    return String(value)
  }
  if (typeof value === 'string') {
    return `'${value.replaceAll("'", "''")}'`
  }
  throw new Error('Blob columns cannot declare a literal default')
}

export const column = {
  integer: () => new ColumnBuilder<number>('integer'),
  text: () => new ColumnBuilder<string>('text'),
  real: () => new ColumnBuilder<number>('real'),
  blob: () => new ColumnBuilder<Uint8Array>('blob'),
}

type AnyColumn = ColumnBuilder<never, boolean, boolean>

// biome-ignore lint/correctness/noUnusedVariables: T is a phantom type parameter - it carries the column value type so the query builder can infer it (eq(table.c.id, value) typechecks value against the column); removing it would silently degrade that inference (SOTA-V04-08)
export interface ColumnRef<T> {
  readonly table: string
  readonly name: string
  /** `"table"."column"` — safe to interpolate into SQL. */
  readonly qualified: string
}

export interface TableDef<
  Name extends string = string,
  Cols extends Record<string, AnyColumn> = Record<string, AnyColumn>,
> {
  readonly name: Name
  readonly columns: Cols
  /** Column references for conditions and ordering: `table.c.<name>`. */
  readonly c: { [K in keyof Cols]: ColumnRef<ColumnValue<Cols[K]>> }
  /** The CREATE TABLE statement for this schema. */
  createSql(): string
}

export type ColumnValue<C> =
  C extends ColumnBuilder<infer T, infer Nullable, boolean>
    ? Nullable extends false
      ? T
      : T | null
    : never

export type RowOf<T extends TableDef> = { [K in keyof T['columns']]: ColumnValue<T['columns'][K]> }

/** A column is required on insert iff it is NOT NULL and has no default/autoincrement. */
type IsRequiredColumn<C> = C extends ColumnBuilder<unknown, false, false> ? true : false

export type InsertOf<T extends TableDef> = {
  [K in keyof T['columns'] as IsRequiredColumn<T['columns'][K]> extends true
    ? K
    : never]: ColumnValue<T['columns'][K]>
} & {
  [K in keyof T['columns'] as IsRequiredColumn<T['columns'][K]> extends true
    ? never
    : K]?: ColumnValue<T['columns'][K]>
}

export function defineTable<Name extends string, Cols extends Record<string, AnyColumn>>(
  name: Name,
  columns: Cols,
): TableDef<Name, Cols> {
  const refs = {} as { [K in keyof Cols]: ColumnRef<ColumnValue<Cols[K]>> }
  for (const key of Object.keys(columns)) {
    refs[key as keyof Cols] = {
      table: name,
      name: key,
      qualified: `"${name}"."${key}"`,
    } as ColumnRef<never>
  }
  return {
    name,
    columns,
    c: refs,
    createSql(): string {
      const defs = Object.entries(columns).map(([key, col]) => col.describe(key))
      return `CREATE TABLE IF NOT EXISTS "${name}" (${defs.join(', ')})`
    },
  }
}
