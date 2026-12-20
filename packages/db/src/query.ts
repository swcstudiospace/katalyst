import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Database, RunResult, SqlValue } from './index'
import type { ColumnRef, InsertOf, RowOf, TableDef } from './schema'

/**
 * The typed query layer: conditions and builders over a
 * `defineTable` schema. Values are always bound parameters —
 * never interpolated — so the builder cannot be used to smuggle
 * SQL. Column references render as quoted, qualified identifiers
 * from the schema declaration.
 *
 * Statement generation is factored into the exported
 * `*Statement` functions so the synchronous builders here and
 * the asynchronous Postgres adapter (`./postgres`) emit byte-
 * identical SQL from the same schema declarations — one SQL
 * dialect surface (`?` placeholders, quoted identifiers) with
 * the adapter responsible only for placeholder translation.
 */
/**
 * A `Condition` is trusted code, not data: only objects minted by the
 * helpers in this module (`eq`, `and`, `onEq`, …) are accepted by the
 * statement functions. They carry a non-enumerable Symbol brand that
 * JSON revival / object spreads cannot forge, so a deserialized or
 * cast-supplied `{sql, params}` literal is rejected instead of being
 * interpolated as raw SQL.
 */
const CONDITION_BRAND = Symbol('katalyst.condition')

// F-18: branded (opaque) at compile time too — a structural
// `{sql, params}` literal no longer satisfies `Condition`, so the
// registry-only runtime requirement is visible to TypeScript
// callers instead of surfacing as a runtime 'not trusted' throw.
// Mint via eq()/condition()/typed helpers (cast through unknown
// only inside makeCondition).
export interface Condition {
  readonly sql: string
  readonly params: ReadonlyArray<SqlValue>
  readonly [CONDITION_BRAND]: true
}
// Identity registry: a branded symbol can be copied onto a forged
// object via Object.getOwnPropertySymbols/spread, so the brand alone
// is not proof. Only objects minted here are registered.
const CONDITION_REGISTRY = new WeakSet<object>()

function makeCondition(sql: string, params: ReadonlyArray<SqlValue>): Condition {
  const condition = { sql, params: Object.freeze([...params] as Array<SqlValue>) }
  Object.defineProperty(condition, CONDITION_BRAND, { value: true, enumerable: false })
  CONDITION_REGISTRY.add(condition)
  return Object.freeze(condition) as unknown as Condition
}

/**
 * Migration path for formerly structural callers (F-2, breaking):
 * hand-built `{sql, params}` literals and JSON-revived conditions
 * are rejected by the `*Statement` functions; re-mint them via
 * `condition()` (which validates and brands) or the typed helpers.
 */
export function condition(sql: string, params: ReadonlyArray<SqlValue> = []): Condition {
  if (typeof sql !== 'string' || sql.length === 0) {
    throw new Error('condition() needs a non-empty SQL fragment')
  }
  for (const p of params) {
    const t = typeof p
    if (
      !(p === null || t === 'string' || t === 'number' || t === 'bigint' || p instanceof Uint8Array)
    ) {
      throw new Error('condition() params must be SqlValue values')
    }
  }
  return makeCondition(sql, [...params])
}

function assertCondition(condition: unknown): asserts condition is Condition {
  const c = condition as { sql?: unknown; params?: unknown } | null
  if (
    typeof c !== 'object' ||
    c === null ||
    typeof c.sql !== 'string' ||
    !Array.isArray(c.params) ||
    !c.params.every(
      (p) =>
        p === null ||
        typeof p === 'string' ||
        typeof p === 'number' ||
        typeof p === 'bigint' ||
        p instanceof Uint8Array,
    )
  ) {
    throw new Error(
      'Condition must be a {sql: string, params: SqlValue[]} object (see eq()/condition()); raw values are not trusted SQL',
    )
  }
  // Only registry-minted conditions are trusted: a shape-valid
  // hand-built/spread/revived {sql, params} literal is raw SQL
  // from an untrusted source and must be re-minted via condition().
  if (!CONDITION_REGISTRY.has(c)) {
    throw new Error(
      'Condition is not trusted: only conditions minted by eq()/condition() and the typed helpers are accepted; raw {sql, params} literals are not trusted SQL',
    )
  }
}

/** Deep-copy a branded condition (sql + own params array) so builders never share mutable params (F-20). */
export function cloneCondition(condition: Condition): Condition {
  assertCondition(condition)
  return makeCondition(condition.sql, [...condition.params])
}

export interface Statement {
  readonly sql: string
  readonly params: ReadonlyArray<SqlValue>
}

/** Rebuild a qualified name from validated table/name; never trust a caller-supplied `qualified` string (F-16: a qualified-only forged ref is rejected, not parsed). */
function qualifiedColumn(ref: ColumnRef<unknown>): string {
  if (
    typeof ref?.table === 'string' &&
    ref.table.length > 0 &&
    typeof ref?.name === 'string' &&
    ref.name.length > 0
  ) {
    return `${quoteIdentifier(ref.table)}.${quoteIdentifier(ref.name)}`
  }
  throw new Error('Invalid column reference')
}

function comparison<T>(ref: ColumnRef<T>, operator: string, value: T): Condition {
  return makeCondition(`${qualifiedColumn(ref)} ${operator} ?`, [value as SqlValue])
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
  return makeCondition(`${qualifiedColumn(ref)} LIKE ?`, [pattern])
}

export function isNull<T>(ref: ColumnRef<T>): Condition {
  return makeCondition(`${qualifiedColumn(ref)} IS NULL`, [])
}

export function isNotNull<T>(ref: ColumnRef<T>): Condition {
  return makeCondition(`${qualifiedColumn(ref)} IS NOT NULL`, [])
}

/** Membership test. An empty value list matches nothing (`1 = 0`). */
export function inList<T>(ref: ColumnRef<T>, values: ReadonlyArray<T>): Condition {
  const qualified = qualifiedColumn(ref)
  if (values.length === 0) {
    return makeCondition('1 = 0', [])
  }
  return makeCondition(
    `${qualified} IN (${values.map(() => '?').join(', ')})`,
    values.map((value) => value as SqlValue),
  )
}

/** Column-to-column equality, the usual join predicate: `"a"."x" = "b"."y"`. */
export function onEq<T>(left: ColumnRef<T>, right: ColumnRef<T>): Condition {
  return makeCondition(`${qualifiedColumn(left)} = ${qualifiedColumn(right)}`, [])
}

export function and(...conditions: Array<Condition>): Condition {
  return joinConditions(conditions, 'AND')
}

export function or(...conditions: Array<Condition>): Condition {
  return joinConditions(conditions, 'OR')
}

function joinConditions(conditions: Array<Condition>, joiner: string): Condition {
  for (const condition of conditions) {
    assertCondition(condition)
  }
  if (conditions.length === 0) {
    return makeCondition(joiner === 'AND' ? '1 = 1' : '1 = 0', [])
  }
  return makeCondition(
    conditions.map((condition) => `(${condition.sql})`).join(` ${joiner} `),
    conditions.flatMap((condition) => [...condition.params]),
  )
}

function whereClause(condition: Condition | undefined): { sql: string; params: Array<SqlValue> } {
  if (condition === undefined) {
    return { sql: '', params: [] }
  }
  assertCondition(condition)
  return { sql: ` WHERE ${condition.sql}`, params: [...condition.params] }
}

function assertJoin(join: JoinSpec): void {
  if (join.kind !== 'inner' && join.kind !== 'left') {
    throw new Error(`Invalid join kind ${JSON.stringify(join.kind)}: expected 'inner' or 'left'`)
  }
  assertCondition(join.on)
}

export interface JoinSpec {
  readonly table: TableDef
  readonly kind: 'inner' | 'left'
  readonly on: Condition
}

export type SortDirection = 'asc' | 'desc'

/** Runtime whitelist for a sort direction interpolated into SQL. */
export function assertSortDirection(direction: unknown): SortDirection {
  if (direction !== 'asc' && direction !== 'desc') {
    throw new Error(`Invalid sort direction ${JSON.stringify(direction)}: expected 'asc' or 'desc'`)
  }
  return direction
}

/**
 * Structured ordering: a validated column reference plus a
 * whitelisted direction. Raw ORDER BY strings are never accepted
 * by the `*Statement` functions, so a cast/runtime value cannot
 * inject SQL through ordering. The qualified name is rebuilt
 * from the (quoted) table/column names rather than trusting a
 * caller-supplied `qualified` string.
 */
export interface SelectOrder {
  readonly column: ColumnRef<unknown>
  readonly direction: SortDirection
}

export function sortOrder<V>(ref: ColumnRef<V>, direction: SortDirection = 'asc'): SelectOrder {
  const dir = assertSortDirection(direction)
  if (
    typeof ref?.table !== 'string' ||
    ref.table.length === 0 ||
    typeof ref?.name !== 'string' ||
    ref.name.length === 0
  ) {
    // F-16: qualified-only stubs are rejected — only a real
    // ColumnRef (table+name from a schema declaration) may order.
    throw new Error('Invalid column reference for ordering')
  }
  return {
    column: {
      table: ref.table,
      name: ref.name,
      qualified: `${quoteIdentifier(ref.table)}.${quoteIdentifier(ref.name)}`,
    },
    direction: dir,
  }
}

function orderClause(order: SelectOrder): string {
  if (typeof order !== 'object' || order === null || !('column' in order)) {
    throw new Error('Order must be a structured { column, direction } spec, not a raw string')
  }
  const validated = sortOrder(order.column as ColumnRef<unknown>, order.direction)
  return `${validated.column.qualified} ${validated.direction.toUpperCase()}`
}

export interface SelectSpec {
  readonly condition?: Condition
  readonly order?: SelectOrder
  readonly limit?: number
  readonly offset?: number
  readonly joins?: ReadonlyArray<JoinSpec>
}

const JOIN_ALIAS_SEPARATOR = '__'

/**
 * The explicit, alias-qualified column list a joined select
 * projects: every column of every involved table as
 * `"table"."col" AS "table__col"`, so `unjoinRow` can split a
 * flat result row back into per-table rows unambiguously.
 */
export function quoteIdentifier(name: string): string {
  return `"${name.replaceAll('"', '""')}"`
}

/**
 * Paginate gate: the key column must exist in the schema and be
 * declared PRIMARY KEY or UNIQUE. Keyset pagination compares with
 * strict `>`/`<`, so a non-unique key silently skips/duplicates rows
 * sharing the boundary value; that is enforced here at runtime
 * instead of being left as caller-discretion data loss (F-20).
 */
export function assertPaginableKey(table: TableDef, key: ColumnRef<unknown>): void {
  const col = (
    table.columns as Record<
      string,
      { isUniqueKey?: unknown; isNullable?: unknown; isPrimaryKey?: unknown }
    >
  )[key.name]
  if (col === undefined) {
    throw new Error(`paginate() key "${key.name}" on "${table.name}" is not a known column`)
  }
  if (col.isUniqueKey !== true) {
    throw new Error(
      `paginate() key "${key.name}" on "${table.name}" must be a PRIMARY KEY or UNIQUE column: keyset pagination requires a unique key`,
    )
  }
  // F-22: PRIMARY KEY columns are NOT NULL; a nullable UNIQUE column
  // may hold multiple NULLs in Postgres/SQLite, and paginate's
  // IS NOT NULL gate would silently make those rows unreachable.
  // Require NOT NULL instead of omitting data without notice.
  // F-23: require an explicit NOT NULL declaration (isNullable
  // === false); shapes that do not accurately report nullability
  // (undefined) must fail closed rather than silently exclude
  // NULL-key rows through cursor chains.
  if (col.isPrimaryKey !== true && col.isNullable !== false) {
    throw new Error(
      `paginate() key "${key.name}" on "${table.name}" must be a PRIMARY KEY or a NOT NULL UNIQUE column: rows with NULL keys are excluded by keyset pagination and would be permanently unreachable via nextCursor chains`,
    )
  }
}

/** Alias collision guard (F-15): `a__b`+`c` and `a`+`b__c` both alias to `a__b__c`; reject instead of silently overwriting in flat rows. */
function assertNoAliasCollision(tables: ReadonlyArray<TableDef>): void {
  const seen = new Map<string, string>()
  for (const table of tables) {
    for (const col of Object.keys(table.columns)) {
      const alias = `${table.name}${JOIN_ALIAS_SEPARATOR}${col}`
      const source = `${table.name}.${col}`
      const prior = seen.get(alias)
      if (prior !== undefined && prior !== source) {
        throw new Error(
          `Duplicate joined column alias "${alias}" for "${prior}" and "${source}": rename the table or column`,
        )
      }
      seen.set(alias, source)
    }
  }
}

export function joinedColumns(tables: ReadonlyArray<TableDef>): string {
  assertNoAliasCollision(tables)
  return tables
    .flatMap((table) =>
      Object.keys(table.columns).map(
        (col) =>
          `${quoteIdentifier(table.name)}.${quoteIdentifier(col)} AS ${quoteIdentifier(`${table.name}${JOIN_ALIAS_SEPARATOR}${col}`)}`,
      ),
    )
    .join(', ')
}

/**
 * Split one flat joined result row into `{ <table>: row | null }`.
 * A left-joined table whose columns are all NULL is a left-join
 * miss and maps to `null`; base/inner-joined tables keep their
 * row even when every column is NULL. Without join specs the
 * legacy all-NULL-to-`null` mapping applies.
 */
/** Re-exported for adapters that bind cursors to a column type. */
export { cursorExpectedType as _cursorExpectedTypeInternal }

function assertUniqueTableNames(tables: ReadonlyArray<TableDef>): void {
  const seen = new Set<string>()
  for (const table of tables) {
    if (seen.has(table.name)) {
      throw new Error(
        `Duplicate table name "${table.name}" in a joined select: self-joins and joining a table to itself are not supported (rows are keyed by table name)`,
      )
    }
    seen.add(table.name)
  }
}

export function unjoinRow(
  tables: ReadonlyArray<TableDef>,
  flat: Record<string, unknown>,
  joins: ReadonlyArray<JoinSpec> = [],
): Record<string, Record<string, unknown> | null> {
  assertUniqueTableNames(tables)
  assertNoAliasCollision(tables)
  // F-13: a flat row with none of the expected `table__col` aliases
  // (e.g. a bare `SELECT *` row) is a wrong-key caller bug, not an
  // all-NULL row — fail loudly instead of mapping every table to
  // null/all-NULL silently.
  const hasAliasedKey = tables.some((table) =>
    Object.keys(table.columns).some((col) =>
      Object.hasOwn(flat, `${table.name}${JOIN_ALIAS_SEPARATOR}${col}`),
    ),
  )
  if (!hasAliasedKey) {
    throw new Error(
      `unjoinRow expected aliased keys ("${tables[0]?.name ?? '?'}${JOIN_ALIAS_SEPARATOR}<col>"); got keys: ${Object.keys(flat).join(', ') || '(none)'}`,
    )
  }
  const kindByName = new Map(joins.map((join) => [join.table.name, join.kind] as const))
  const out: Record<string, Record<string, unknown> | null> = {}
  for (const table of tables) {
    const row: Record<string, unknown> = {}
    let allNull = true
    for (const col of Object.keys(table.columns)) {
      const value = flat[`${table.name}${JOIN_ALIAS_SEPARATOR}${col}`] ?? null
      row[col] = value
      if (value !== null) {
        allNull = false
      }
    }
    const kind = kindByName.get(table.name)
    out[table.name] = allNull && (kind === 'left' || joins.length === 0) ? null : row
  }
  return out
}

export function selectStatement(table: TableDef, spec: SelectSpec = {}): Statement {
  const joins = spec.joins ?? []
  assertUniqueTableNames([table, ...joins.map((j) => j.table)])
  const where = whereClause(spec.condition)
  const projection = joins.length === 0 ? '*' : joinedColumns([table, ...joins.map((j) => j.table)])
  let sql = `SELECT ${projection} FROM ${quoteIdentifier(table.name)}`
  const params: Array<SqlValue> = []
  for (const join of joins) {
    assertJoin(join)
    sql += ` ${join.kind === 'left' ? 'LEFT JOIN' : 'INNER JOIN'} ${quoteIdentifier(join.table.name)} ON ${join.on.sql}`
    params.push(...join.on.params)
  }
  sql += where.sql
  params.push(...where.params)
  if (spec.order !== undefined) {
    sql += ` ORDER BY ${orderClause(spec.order)}`
  }
  if (spec.limit !== undefined) {
    sql += ` LIMIT ${assertCount(spec.limit, 'limit')}`
  } else if (spec.offset !== undefined) {
    // SQLite rejects OFFSET without LIMIT; Postgres accepts either. The largest
    // signed 64-bit integer means "no limit" on both.
    sql += ' LIMIT 9223372036854775807'
  }
  if (spec.offset !== undefined) {
    sql += ` OFFSET ${assertCount(spec.offset, 'offset')}`
  }
  return { sql, params }
}

export function countStatement(table: TableDef, spec: SelectSpec = {}): Statement {
  const joins = spec.joins ?? []
  assertUniqueTableNames([table, ...joins.map((j) => j.table)])
  const where = whereClause(spec.condition)
  let sql = `SELECT COUNT(*) AS "n" FROM ${quoteIdentifier(table.name)}`
  const params: Array<SqlValue> = []
  for (const join of joins) {
    assertJoin(join)
    sql += ` ${join.kind === 'left' ? 'LEFT JOIN' : 'INNER JOIN'} ${quoteIdentifier(join.table.name)} ON ${join.on.sql}`
    params.push(...join.on.params)
  }
  sql += where.sql
  params.push(...where.params)
  return { sql, params }
}

function assertKnownColumns(table: TableDef, keys: ReadonlyArray<string>): void {
  for (const k of keys) {
    if (!Object.hasOwn(table.columns, k)) {
      throw new Error(`Unknown column "${k}" on table "${table.name}"`)
    }
  }
}

export function insertStatement(
  table: TableDef,
  row: Record<string, SqlValue | undefined>,
  returning = false,
): Statement {
  const present = Object.keys(row)
  assertKnownColumns(table, present)
  // An explicit `undefined` value is stored as NULL (it is a
  // present key), not silently omitted to the column DEFAULT.
  if (present.length === 0) {
    return {
      sql: `INSERT INTO ${quoteIdentifier(table.name)} DEFAULT VALUES${returning ? ' RETURNING *' : ''}`,
      params: [],
    }
  }
  const sql = `INSERT INTO ${quoteIdentifier(table.name)} (${present.map((k) => quoteIdentifier(k)).join(', ')}) VALUES (${present.map(() => '?').join(', ')})${returning ? ' RETURNING *' : ''}`
  return { sql, params: present.map((k) => row[k] ?? null) }
}

export function updateStatement(
  table: TableDef,
  patch: Record<string, SqlValue | undefined>,
  condition?: Condition,
): Statement {
  // `undefined` means "leave this column alone" (a partial-update patch such as
  // `{ name: body.name }` must not wipe columns the caller did not send); write
  // an explicit `null` to clear one.
  const keys = Object.keys(patch).filter((k) => patch[k] !== undefined)
  assertKnownColumns(table, keys)
  if (keys.length === 0) {
    throw new Error('UpdateBuilder.set() needs at least one column')
  }
  const where = whereClause(condition)
  const sql = `UPDATE ${quoteIdentifier(table.name)} SET ${keys.map((k) => `${quoteIdentifier(k)} = ?`).join(', ')}${where.sql}`
  return { sql, params: [...keys.map((k) => patch[k] as SqlValue), ...where.params] }
}

export function deleteStatement(table: TableDef, condition?: Condition): Statement {
  const where = whereClause(condition)
  return { sql: `DELETE FROM ${quoteIdentifier(table.name)}${where.sql}`, params: where.params }
}

export function assertCount(value: number, what: string): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${what} must be a non-negative integer, got ${value}`)
  }
  return value
}

/**
 * Opaque keyset cursor: base64url of `{"v":<last key value>,"t":<typeof value>}`. The type tag binds the cursor to the column type it was minted for.
 *
 * F-21 (security): cursors are UNSIGNED and merely type-tagged —
 * any client can forge one for any value of the right type.
 * Treat `after`/`nextCursor` values as untrusted input: apply
 * server-side authorization/scoping to the underlying query, and
 * never rely on a cursor to enforce a pagination boundary or to
 * keep keys secret. A forged cursor is bound as a parameter (not
 * injectable) but can skip/probe ranges within whatever the
 * caller's own authorization already allows.
 */
function cursorSignature(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest().toString('base64url')
}

export function encodeCursor(value: SqlValue, secret?: string): string {
  if (value === null || value === undefined) {
    throw new Error('Invalid pagination cursor: NULL keys are not paginable')
  }
  // bigint keys (int8 beyond 2^53) travel as decimal strings tagged
  // 'bigint' so they never alias a genuine string cursor (F-6).
  let payload: string
  if (typeof value === 'bigint') {
    payload = Buffer.from(JSON.stringify({ v: String(value), t: 'bigint' }), 'utf8').toString(
      'base64url',
    )
  } else {
    if (typeof value !== 'string' && !(typeof value === 'number' && Number.isFinite(value))) {
      throw new Error('Invalid pagination cursor: unsupported cursor key type')
    }
    payload = Buffer.from(JSON.stringify({ v: value, t: typeof value }), 'utf8').toString(
      'base64url',
    )
  }
  // F-26: opt-in signing hook — with a secret, cursors are
  // HMAC-tagged (`<payload>.<sig>`) and forged ones are rejected
  // by decodeCursor; without one the legacy unsigned format is
  // kept for backward compatibility (see security note above).
  if (secret === '') {
    throw new Error('Invalid pagination cursor: cursorSecret must not be empty')
  }
  return secret ? `${payload}.${cursorSignature(payload, secret)}` : payload
}

export function decodeCursor(
  cursor: string,
  expected?: 'string' | 'number',
  secret?: string,
): SqlValue {
  // F-26: when a secret is configured, require and verify the
  // HMAC tag in constant time; unsigned/forged cursors reject.
  if (secret === '') {
    throw new Error('Invalid pagination cursor: cursorSecret must not be empty')
  }
  if (secret) {
    const dot = typeof cursor === 'string' ? cursor.lastIndexOf('.') : -1
    if (dot <= 0) throw new Error('Invalid pagination cursor')
    const payload = cursor.slice(0, dot)
    const provided = Buffer.from(cursor.slice(dot + 1), 'base64url')
    const wanted = Buffer.from(cursorSignature(payload, secret), 'base64url')
    if (
      provided.length !== wanted.length ||
      !timingSafeEqual(provided, wanted) ||
      provided.toString('base64url') !== cursor.slice(dot + 1)
    ) {
      throw new Error('Invalid pagination cursor')
    }
    cursor = payload
  }
  // Canonical base64url only (F-11): no padding, length % 4 != 1,
  // and re-encoding the decoded bytes must reproduce the input
  // exactly, so truncated/padded variants cannot alias a cursor.
  if (typeof cursor !== 'string' || !/^[A-Za-z0-9_-]+$/.test(cursor) || cursor.length % 4 === 1) {
    throw new Error('Invalid pagination cursor')
  }
  const cursorBytes = Buffer.from(cursor, 'base64url')
  if (cursorBytes.toString('base64url') !== cursor) {
    throw new Error('Invalid pagination cursor')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(cursorBytes.toString('utf8'))
  } catch {
    throw new Error('Invalid pagination cursor')
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed) || !('v' in parsed)) {
    throw new Error('Invalid pagination cursor')
  }
  if (Object.keys(parsed).some((k) => k !== 'v' && k !== 't')) {
    throw new Error('Invalid pagination cursor')
  }
  const v = (parsed as { v: unknown }).v
  if (typeof v !== 'string' && !(typeof v === 'number' && Number.isFinite(v))) {
    throw new Error('Invalid pagination cursor')
  }
  const tagged = (parsed as { t?: unknown }).t
  if (tagged === 'bigint') {
    // int8 cursor beyond 2^53 (F-6): decimal string tagged bigint,
    // accepted only for number columns, restored as a real bigint.
    if (typeof v !== 'string' || !/^-?(0|[1-9]\d*)$/.test(v)) {
      throw new Error('Invalid pagination cursor')
    }
    if (expected !== undefined && expected !== 'number') {
      throw new Error('Invalid pagination cursor')
    }
    return BigInt(v)
  }
  if (tagged !== undefined && tagged !== typeof v) {
    throw new Error('Invalid pagination cursor')
  }
  if (expected !== undefined && typeof v !== expected) {
    // F-21: no untagged numeric-string coercion. Cursors minted by
    // encodeCursor are tagged, and driver numeric strings are coerced
    // at encode time (cursorValueForEncode, over server row values).
    // An untagged '42' here is hand-forged or pre-tagging legacy input:
    // accepting it would let a string-column cursor ('42', possibly
    // minted for text) drive a number column on an unauthenticated,
    // unsigned cursor. Reject on any type mismatch.
    throw new Error('Invalid pagination cursor')
  }
  return v as SqlValue
}

/** Coerce an integer/decimal driver string to number (or bigint beyond 2^53); undefined when not numeric. Handles leading zeros/'42.0'. */
function coerceNumericString(v: string): SqlValue | undefined {
  if (/^-?\d+$/.test(v)) {
    const bi = BigInt(v)
    return bi >= BigInt(Number.MIN_SAFE_INTEGER) && bi <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(bi)
      : bi
  }
  if (/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(v)) {
    const n = Number(v)
    return Number.isFinite(n) ? n : undefined
  }
  return undefined
}

/** Normalize a fetched key for `encodeCursor`: integer strings/bigints become number when exactly representable, otherwise a real bigint tagged 'bigint' so decodeCursor(..., 'number') round-trips int8 keys beyond 2^53 (F-6). */
export function cursorValueForEncode(value: unknown, expected?: 'string' | 'number'): SqlValue {
  const v = typeof value === 'bigint' ? String(value) : value
  if (expected === 'number' && typeof v === 'string') {
    const coerced = coerceNumericString(v)
    if (coerced !== undefined) return coerced
  }
  if (typeof value === 'bigint' && expected !== 'string') {
    return value
  }
  return v as SqlValue
}

/** Runtime key type for a column ref, from the table's declared column type. */
export function cursorExpectedType(
  table: TableDef,
  key: ColumnRef<unknown>,
): 'string' | 'number' | undefined {
  const sqlType = (table.columns as Record<string, { sqlType?: string }>)[key.name]?.sqlType
  if (sqlType === 'text') return 'string'
  if (sqlType === 'integer' || sqlType === 'real') return 'number'
  return undefined
}

export interface Page<T> {
  rows: Array<T>
  /**
   * Pass back as `after` for the next page; null when exhausted.
   * F-21: unsigned/forgable — see `encodeCursor`; authorize the
   * query server-side and treat any client-supplied cursor as
   * untrusted input, never as a trust boundary.
   */
  nextCursor: string | null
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
    const runAll = (): RunResult => {
      let changes = 0
      let lastInsertRowid = 0
      for (const row of this.#rows) {
        const result = this.#insertOne(row)
        changes += result.changes
        lastInsertRowid = result.lastInsertRowid
      }
      return { changes, lastInsertRowid }
    }
    return this.#db.transaction(runAll)
  }

  /** Insert and return the stored rows (RETURNING). */
  returning(): Array<RowOf<T>> {
    const runAll = (): Array<RowOf<T>> => {
      const inserted: Array<RowOf<T>> = []
      for (const row of this.#rows) {
        const statement = insertStatement(this.#table, row as Record<string, SqlValue>, true)
        const stored = this.#db.get<RowOf<T>>(statement.sql, [...statement.params])
        if (stored) {
          inserted.push(stored)
        }
      }
      return inserted
    }
    return this.#db.transaction(runAll)
  }

  #insertOne(row: InsertOf<T>): RunResult {
    const statement = insertStatement(this.#table, row as Record<string, SqlValue>)
    return this.#db.run(statement.sql, [...statement.params])
  }
}

/** One joined result row: base table row + joined table row (null on a left-join miss). */
export type JoinedRow<A extends TableDef, B extends TableDef> = { [K in A['name']]: RowOf<A> } & {
  [K in B['name']]: RowOf<B> | null
}

export class JoinedSelectBuilder<A extends TableDef, B extends TableDef> {
  readonly #db: Database
  readonly #base: A
  readonly #joins: Array<JoinSpec>
  #condition: Condition | undefined
  #order: SelectOrder | undefined
  #limit: number | undefined
  #offset: number | undefined

  constructor(
    db: Database,
    base: A,
    joins: Array<JoinSpec>,
    condition?: Condition,
    order?: SelectOrder,
    limit?: number,
    offset?: number,
  ) {
    this.#db = db
    this.#base = base
    // Copy: join() pushes into this array, and the caller (e.g.
    // SelectBuilder.innerJoin/leftJoin or a direct constructor
    // caller reusing one array) must not see those mutations.
    this.#joins = joins.map((join) => ({
      table: join.table,
      kind: join.kind,
      on: cloneCondition(join.on),
    }))
    // Fail at construction, not when all()/count() first runs the
    // assembled query (F-8): rows are keyed by table name, so a
    // self-join can never be unjoined.
    assertUniqueTableNames([base, ...this.#joins.map((join) => join.table)])
    this.#condition = condition === undefined ? undefined : cloneCondition(condition)
    this.#order = order === undefined ? undefined : sortOrder(order.column, order.direction)
    this.#limit = limit
    this.#offset = offset
  }

  where(condition: Condition): this {
    this.#condition = this.#condition === undefined ? condition : and(this.#condition, condition)
    return this
  }

  orderBy<V>(ref: ColumnRef<V>, direction: SortDirection = 'asc'): this {
    this.#order = sortOrder(ref, direction)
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

  /**
   * Add a further join. Runtime supports any number; the static
   * row type keeps the first join's shape (extra tables appear
   * in the row at runtime under their table name).
   */
  join(table: TableDef, on: Condition, kind: 'inner' | 'left' = 'inner'): this {
    assertUniqueTableNames([...this.#tables(), table])
    this.#joins.push({ table, kind, on: cloneCondition(on) })
    return this
  }

  #tables(): Array<TableDef> {
    return [this.#base, ...this.#joins.map((j) => j.table)]
  }

  #spec(): SelectSpec {
    return {
      condition: this.#condition,
      order: this.#order,
      limit: this.#limit,
      offset: this.#offset,
      joins: this.#joins,
    }
  }

  all(): Array<JoinedRow<A, B>> {
    const statement = selectStatement(this.#base, this.#spec())
    const tables = this.#tables()
    return this.#db
      .all(statement.sql, [...statement.params])
      .map((flat) => unjoinRow(tables, flat, this.#joins) as JoinedRow<A, B>)
  }

  get(): JoinedRow<A, B> | undefined {
    // Non-mutating (F-11): a reused builder keeps its configured limit.
    const statement = selectStatement(this.#base, { ...this.#spec(), limit: 1 })
    const tables = this.#tables()
    return this.#db
      .all(statement.sql, [...statement.params])
      .map((flat) => unjoinRow(tables, flat, this.#joins) as JoinedRow<A, B>)[0]
  }

  count(): number {
    const statement = countStatement(this.#base, this.#spec())
    return Number(this.#db.get<{ n: number }>(statement.sql, [...statement.params])?.n ?? 0)
  }
}

export class SelectBuilder<T extends TableDef> {
  readonly #db: Database
  readonly #table: T
  #condition: Condition | undefined
  #order: SelectOrder | undefined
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

  orderBy<V>(ref: ColumnRef<V>, direction: SortDirection = 'asc'): this {
    this.#order = sortOrder(ref, direction)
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

  innerJoin<B extends TableDef>(table: B, on: Condition): JoinedSelectBuilder<T, B> {
    return new JoinedSelectBuilder(
      this.#db,
      this.#table,
      [{ table, kind: 'inner', on }],
      this.#condition,
      this.#order,
      this.#limit,
      this.#offset,
    )
  }

  leftJoin<B extends TableDef>(table: B, on: Condition): JoinedSelectBuilder<T, B> {
    return new JoinedSelectBuilder(
      this.#db,
      this.#table,
      [{ table, kind: 'left', on }],
      this.#condition,
      this.#order,
      this.#limit,
      this.#offset,
    )
  }

  #spec(): SelectSpec {
    return {
      condition: this.#condition,
      order: this.#order,
      limit: this.#limit,
      offset: this.#offset,
    }
  }

  all(): Array<RowOf<T>> {
    const statement = selectStatement(this.#table, this.#spec())
    return this.#db.all<RowOf<T>>(statement.sql, [...statement.params])
  }

  get(): RowOf<T> | undefined {
    // Non-mutating (F-11): a reused builder keeps its configured limit.
    const statement = selectStatement(this.#table, { ...this.#spec(), limit: 1 })
    return this.#db.all<RowOf<T>>(statement.sql, [...statement.params])[0]
  }

  count(): number {
    const statement = countStatement(this.#table, this.#spec())
    return Number(this.#db.get<{ n: number }>(statement.sql, [...statement.params])?.n ?? 0)
  }

  exists(): boolean {
    return this.count() > 0
  }

  /**
   * Keyset (cursor) pagination over a unique, monotonically
   * comparable column — stable under concurrent inserts where
   * OFFSET drifts. Fetches `limit + 1` rows to know whether a
   * next page exists. The key column should be unique (a
   * primary key or unique column); rows with NULL keys are not
   * paginable and are excluded.
   */
  paginate<K extends string | number>(
    key: ColumnRef<K>,
    options: {
      limit: number
      after?: string
      direction?: 'asc' | 'desc'
      /** F-26: HMAC-sign/verify cursors so clients cannot forge boundaries. */
      cursorSecret?: string
    },
  ): Page<RowOf<T>> {
    if (options.cursorSecret === '') {
      throw new Error('Invalid pagination cursor: cursorSecret must not be empty')
    }
    const limit = assertCount(options.limit, 'limit')
    if (limit === 0) {
      throw new Error('paginate() limit must be a positive integer, got 0')
    }
    const direction = assertSortDirection(options.direction ?? 'asc')
    assertPaginableKey(this.#table, key)
    let condition = isNotNull(key)
    if (options.after !== undefined) {
      const expected = cursorExpectedType(this.#table, key)
      if (expected === undefined) {
        throw new Error('Invalid pagination cursor: unsupported cursor column type')
      }
      const last = decodeCursor(options.after, expected, options.cursorSecret) as K
      condition = and(condition, direction === 'asc' ? gt(key, last) : lt(key, last))
    }
    if (this.#condition !== undefined) {
      condition = and(this.#condition, condition)
    }
    const statement = selectStatement(this.#table, {
      condition,
      order: sortOrder(key, direction),
      limit: limit + 1,
    })
    const fetched = this.#db.all<RowOf<T>>(statement.sql, [...statement.params])
    const rows = fetched.slice(0, limit)
    const lastRow = rows[rows.length - 1] as Record<string, unknown> | undefined
    const nextCursor =
      fetched.length > limit && lastRow
        ? encodeCursor(
            cursorValueForEncode(lastRow[key.name], cursorExpectedType(this.#table, key)),
            options.cursorSecret,
          )
        : null
    return { rows, nextCursor }
  }
}

export class UpdateBuilder<T extends TableDef> {
  readonly #db: Database
  readonly #table: T
  #patch: Partial<RowOf<T>> = {}
  #condition: Condition | undefined
  #all = false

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

  /** Opt in to updating every row: without `where()` or `all()`, `run()` refuses. */
  all(): this {
    this.#all = true
    return this
  }

  run(): RunResult {
    if (this.#condition === undefined && !this.#all) {
      throw new Error(
        'UpdateBuilder.run() needs a where() condition; call all() to update every row',
      )
    }
    const statement = updateStatement(
      this.#table,
      this.#patch as Record<string, SqlValue>,
      this.#condition,
    )
    return this.#db.run(statement.sql, [...statement.params])
  }
}

export class DeleteBuilder<T extends TableDef> {
  readonly #db: Database
  readonly #table: T
  #condition: Condition | undefined
  #all = false

  constructor(db: Database, table: T) {
    this.#db = db
    this.#table = table
  }

  where(condition: Condition): this {
    this.#condition = this.#condition === undefined ? condition : and(this.#condition, condition)
    return this
  }

  /** Opt in to deleting every row: without `where()` or `all()`, `run()` refuses. */
  all(): this {
    this.#all = true
    return this
  }

  run(): RunResult {
    if (this.#condition === undefined && !this.#all) {
      throw new Error(
        'DeleteBuilder.run() needs a where() condition; call all() to delete every row',
      )
    }
    const statement = deleteStatement(this.#table, this.#condition)
    return this.#db.run(statement.sql, [...statement.params])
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
