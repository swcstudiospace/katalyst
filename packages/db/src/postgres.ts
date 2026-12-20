import { AsyncLocalStorage } from 'node:async_hooks'
import type { RunResult, SqlValue } from './index'
import {
  and,
  assertCount,
  assertPaginableKey,
  assertSortDirection,
  type Condition,
  countStatement,
  cursorExpectedType,
  cursorValueForEncode,
  decodeCursor,
  deleteStatement,
  encodeCursor,
  gt,
  insertStatement,
  isNotNull,
  lt,
  type Page,
  type SelectOrder,
  type SortDirection,
  selectStatement,
  sortOrder,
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
const CLAUSE_KEYWORDS = new Set([
  'SELECT',
  'WHERE',
  'AND',
  'OR',
  'NOT',
  'WHEN',
  'THEN',
  'ELSE',
  'FROM',
  'VALUES',
  'SET',
  'INTO',
  'UPDATE',
  'DELETE',
  'INSERT',
  'RETURNING',
  'AS',
  'ON',
  'JOIN',
  'LEFT',
  'RIGHT',
  'INNER',
  'OUTER',
  'CROSS',
  'UNION',
  'EXCEPT',
  'INTERSECT',
  'CASE',
  'BETWEEN',
  'IS',
  'LIKE',
  'ILIKE',
  'COLLATE',
  'IN',
  'EXISTS',
  'ALL',
  'ANY',
  'LIMIT',
  'OFFSET',
  'FETCH',
  'FIRST',
  'NEXT',
  'ROW',
  'ROWS',
  'ONLY',
  'FOR',
  'ORDER',
  'GROUP',
  'BY',
  'DISTINCT',
  'HAVING',
  'WINDOW',
  'OVER',
  'PARTITION',
  // F-15: keywords that can directly precede a bind (`x SIMILAR TO ?`,
  // `ts AT TIME ZONE ?`, `INTERVAL ?`, `LIKE ? ESCAPE ?`, window-frame
  // offsets `ROWS ? PRECEDING` / `RANGE ? FOLLOWING`); without them a
  // following `?` reads as the JSONB existence operator and stays unbound.
  'TO',
  'ZONE',
  'INTERVAL',
  'ESCAPE',
  'PRECEDING',
  'FOLLOWING',
  'RANGE',
  'GROUPS',
  // F-36: keywords that directly precede a bind in TRIM/OVERLAY
  // (`TRIM(BOTH ? FROM x)`, `OVERLAY(x PLACING ? FROM y)`).
  'BOTH',
  'LEADING',
  'TRAILING',
  'PLACING',
  // F-40: further standard bind-preceding keywords (POSITION(? IN ?)
  // is parenthesized, but USING/AT/DEFAULT/END forms are not);
  // `isBindAfterOperand` below also covers unlisted keywords followed
  // by `)`/`,`/`;`/EOF or a clause keyword.
  'POSITION',
  'USING',
  'AT',
  'DEFAULT',
  'END',
])

/**
 * Shared SQL lexing (F-6): one scanner for literals, quoted
 * identifiers, comments and dollar-quoted bodies, used by both
 * `toPostgresPlaceholders` and exec's unbound-`$n` guard so the
 * two cannot drift apart on E-strings or nested comments.
 */
function skipLineCommentEnd(sql: string, i: number): number {
  const end = sql.indexOf('\n', i)
  return end === -1 ? sql.length : end
}

function skipBlockCommentEnd(sql: string, i: number): number {
  let depth = 0
  let j = i
  while (j < sql.length) {
    if (sql[j] === '/' && sql[j + 1] === '*') {
      depth += 1
      j += 2
    } else if (sql[j] === '*' && sql[j + 1] === '/') {
      depth -= 1
      j += 2
      if (depth === 0) break
    } else {
      j += 1
    }
  }
  return j
}

function skipQuotedEnd(sql: string, i: number): number {
  const quote = sql[i] as string
  const eString =
    quote === "'" &&
    i > 0 &&
    (sql[i - 1] === 'E' || sql[i - 1] === 'e') &&
    !/[A-Za-z0-9_]/.test(sql[i - 2] ?? ' ')
  let j = i + 1
  while (j < sql.length) {
    if (eString && sql[j] === '\\') {
      j += 2
      continue
    }
    if (sql[j] === quote) {
      if (sql[j + 1] === quote) {
        j += 2
        continue
      }
      return j + 1
    }
    j += 1
  }
  return sql.length
}

/** End of a `$tag$...$tag$` body at `i`, or -1 if none opens there. */
function skipDollarQuotedEnd(sql: string, i: number): number {
  const prev = i > 0 ? (sql[i - 1] as string) : ''
  if (/[A-Za-z0-9_$]/.test(prev)) return -1
  const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i))
  if (!m) return -1
  const tag = m[0] as string
  const end = sql.indexOf(tag, i + tag.length)
  // Unterminated dollar-quotes fail closed everywhere (F-15):
  // swallowing to EOF would hide ';'/'?' in the body from the
  // multi-statement and placeholder guards.
  if (end === -1) throw new Error('Unterminated dollar-quoted string')
  return end + tag.length
}

export function toPostgresPlaceholders(sql: string): string {
  // One rule, no operator-context guessing: a bare `?` outside
  // literals/comments/quoted identifiers/dollar-quotes is a bind
  // placeholder, and `??` emits a literal `?` (the JDBC escape) for
  // the JSONB existence operators (`data ?? 'key'`, `data ??| array`).
  let index = 0
  let out = ''
  let i = 0
  while (i < sql.length) {
    const ch = sql[i] as string
    const next = sql[i + 1] ?? ''
    let stop = -1
    if (ch === '-' && next === '-') {
      stop = skipLineCommentEnd(sql, i)
    } else if (ch === '/' && next === '*') {
      stop = skipBlockCommentEnd(sql, i)
    } else if (ch === "'" || ch === '"') {
      stop = skipQuotedEnd(sql, i)
    } else if (ch === '$') {
      stop = skipDollarQuotedEnd(sql, i)
    }
    if (stop !== -1) {
      out += sql.slice(i, stop)
      i = stop
      continue
    }
    if (ch === '?') {
      // F-25/F-15: '@?' is the jsonpath-exists operator — its '?'
      // is literal whether the operand is an adjacent bind ('@??'),
      // a spaced bind ('@? ?'), or a literal ("@? '$.a'"); the
      // following '?' then binds normally. Excludes '@@'/'<@',
      // whose following '?' is a bind operand.
      const trimmedOut = out.trimEnd()
      // F-28: '#?' is a single operator token — require '#' immediately
      // adjacent to this '?' (no intervening space), excluding '##';
      // a spaced bare '#' (`arr # ?`) is a bind operand, and '#>'/'#>>'
      // already fail the adjacency test because out ends with '>'.
      if (
        (out.endsWith('#') && !out.endsWith('##')) ||
        (trimmedOut.endsWith('@') && !trimmedOut.endsWith('@@') && !trimmedOut.endsWith('<@'))
      ) {
        out += '?'
        i += 1
      } else if (next === '?') {
        // JDBC-style escape: `??` is a literal `?` (JSONB operator).
        out += '?'
        i += 2
      } else if (isJsonbOperatorPosition(out) && isBindAfterOperand(sql, i)) {
        // F-40: after an unlisted keyword, a `?` followed by `)`/`,`/`;`/
        // EOF (where a JSONB operator would lack its right operand) or
        // by a clause keyword (`... ? FOR ?`, `... ? FROM ...`) can only
        // be a bind in valid SQL — translate it instead of throwing.
        out += `$${++index}`
        i += 1
      } else if (isJsonbOperatorPosition(out) && !isBareJsonbOperator(sql, i)) {
        // F-19/F-20: a bare `?` after an operand followed by a
        // bind-shaped token (`?`/`$n`) is ambiguous — it may be the
        // operator or a bind after an unlisted keyword. Fail closed;
        // `??` is the unambiguous escape. Followed by a
        // literal/identifier/operator, it is the JSONB existence
        // operator in its natural Postgres spelling (`data ? 'k'`).
        throw new Error(
          "Ambiguous '?' after a value: use '??' for the JSONB existence operator; a bare '?' there cannot be told apart from a bind placeholder",
        )
      } else if (isJsonbOperatorPosition(out)) {
        out += '?'
        i += 1
      } else {
        out += `$${++index}`
        i += 1
      }
      continue
    }
    if (ch === '@' && /[A-Za-z_]/.test(next) && isOperandPosition(out)) {
      throw new Error(
        'Postgres adapter takes positional (?) parameters only; named @param placeholders are a SQLite idiom',
      )
    }
    out += ch
    i += 1
  }
  return out
}

/** F-40: a bare `?` at `i` after an operand is a bind (after an unlisted keyword) when the next non-space token is `)`/`,`/`;`/EOF — a JSONB operator there would lack a right operand — or a clause keyword that continues the surrounding construct (`FOR`/`FROM`/`IN`/...). */
function isBindAfterOperand(sql: string, i: number): boolean {
  let j = i + 1
  while (j < sql.length && /\s/.test(sql[j] as string)) j += 1
  if (j >= sql.length) return true
  const next = sql[j] as string
  if (next === ')' || next === ',' || next === ';') return true
  const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(sql.slice(j))?.[0]
  return word !== undefined && CLAUSE_KEYWORDS.has(word.toUpperCase())
}

/** F-20: a bare `?` at `i` (after an operand) is the JSONB existence operator when the next non-space token is a literal/identifier/operator, not a bind-shaped token (`?`, `$n`, or end of input) — so natural Postgres `data ? 'k'` / `data ?| [...]` translate, while `data ? ?` stays ambiguous. */
function isBareJsonbOperator(sql: string, i: number): boolean {
  let j = i + 1
  while (j < sql.length && /\s/.test(sql[j] as string)) j += 1
  if (j >= sql.length) return false
  const next = sql[j] as string
  if (next === '?') return false
  if (next === '$' && /\d/.test(sql[j + 1] ?? '')) return false
  if (next === ')' || next === ',' || next === ';') return false
  return true
}

/** F-17: true when emitted SQL ends with an operand (identifier, literal, `)`, `]`), so a bare `?` is the JSONB operator. After operators/clause keywords a value is expected, so `?` is a bind. */
function isJsonbOperatorPosition(emitted: string): boolean {
  let pw = emitted.length - 1
  while (pw >= 0 && /\s/.test(emitted[pw] as string)) pw -= 1
  if (pw < 0) return false
  const c = emitted[pw] as string
  if (c === '"' || c === "'" || c === ')' || c === ']') return true
  if (/[A-Za-z0-9_]/.test(c)) {
    let ws = pw
    while (ws >= 0 && /[A-Za-z0-9_]/.test(emitted[ws] as string)) ws -= 1
    // A trailing numbered placeholder is a bind, not an operand: a bare
    // question mark after it is the next bind (the F-25 jsonpath case),
    // never the JSONB operator, so F-19 ambiguity cannot arise.
    if (emitted.charCodeAt(ws) === 36 && /^\d+$/.test(emitted.slice(ws + 1, pw + 1))) return false
    return !CLAUSE_KEYWORDS.has(emitted.slice(ws + 1, pw + 1).toUpperCase())
  }
  return false
}

/** True when the next token would be a value (after `=`, `(`, `,`, a clause keyword, or at the start), so `@name` is a SQLite named parameter rather than an operator. */
function isOperandPosition(emitted: string): boolean {
  let pw = emitted.length - 1
  while (pw >= 0 && /\s/.test(emitted[pw] as string)) pw -= 1
  if (pw < 0) return true
  let ws = pw
  while (ws >= 0 && /[A-Za-z0-9_]/.test(emitted[ws] as string)) ws -= 1
  const word = emitted.slice(ws + 1, pw + 1).toUpperCase()
  // `@@` (text-search match) expects an operand; a single `@`
  // before `?` is the `@?` JSON-path operator (handled by the
  // caller as operator position).
  const trimmed = emitted.slice(0, pw + 1)
  if (trimmed.endsWith('@@') || trimmed.endsWith('<@')) return true
  return CLAUSE_KEYWORDS.has(word) || '(,=<>!+-*/%|&[:~^?'.includes(emitted[pw] as string)
}

/**
 * Count `$n` outside literals/comments/dollar-quotes using the
 * same shared scanner as `toPostgresPlaceholders` (F-6), so
 * exec's guard fails closed on any unbound `$n` in code position
 * and cannot be masked by `$1` inside a literal/comment/body.
 */
function countDollarParams(sql: string): number {
  let count = 0
  let i = 0
  while (i < sql.length) {
    const ch = sql[i] as string
    const next = sql[i + 1] ?? ''
    if (ch === '-' && next === '-') {
      i = skipLineCommentEnd(sql, i)
      continue
    }
    if (ch === '/' && next === '*') {
      i = skipBlockCommentEnd(sql, i)
      continue
    }
    if (ch === "'" || ch === '"') {
      i = skipQuotedEnd(sql, i)
      continue
    }
    if (ch === '$') {
      // Fail closed on an unterminated dollar-quote opener: it
      // counts as an unbound parameter so a trailing `$n` hidden
      // in its body cannot slip past exec()'s guard.
      const opener = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i))
      const prevCh = i > 0 ? (sql[i - 1] as string) : ''
      if (
        opener &&
        !/[A-Za-z0-9_$]/.test(prevCh) &&
        sql.indexOf(opener[0], i + opener[0].length) === -1
      ) {
        // F-9: count it and keep scanning after the opener instead
        // of short-circuiting, so subsequent $n are not masked.
        count += 1
        i += opener[0].length
        continue
      }
      let stop = -1
      try {
        stop = skipDollarQuotedEnd(sql, i)
      } catch {
        // F-19: conservative — an unterminated opener counts as an
        // unbound parameter instead of throwing out of the guard.
        count += 1
        i += opener?.[0].length ?? 1
        continue
      }
      if (stop !== -1) {
        i = stop
        continue
      }
      const digits = /^\$\d+/.exec(sql.slice(i))
      // Same previous-character guard as skipDollarQuotedEnd (F-18): $n inside an identifier (a$1) is not a bound parameter.
      if (digits && !/[A-Za-z0-9_$]/.test(prevCh)) {
        count += 1
        i += digits[0].length
        continue
      }
    }
    i += 1
  }
  return count
}

/**
 * Whether `sql` holds more than one top-level statement, using
 * the same shared scanner (literals, quoted identifiers,
 * comments, dollar-quoted bodies) so a `;` inside any of those
 * is not a separator (F-8). A trailing `;` (and empty `;;`
 * tails) with no following statement is single-statement.
 */
function hasMultipleStatements(sql: string): boolean {
  let afterSeparator = false
  let i = 0
  while (i < sql.length) {
    const ch = sql[i] as string
    const next = sql[i + 1] ?? ''
    if (ch === '-' && next === '-') {
      i = skipLineCommentEnd(sql, i)
      continue
    }
    if (ch === '/' && next === '*') {
      i = skipBlockCommentEnd(sql, i)
      continue
    }
    if (ch === "'" || ch === '"') {
      i = skipQuotedEnd(sql, i)
      continue
    }
    if (ch === '$') {
      let stop = -1
      try {
        stop = skipDollarQuotedEnd(sql, i)
      } catch {
        // F-19: conservative fail-closed — treat unterminated
        // dollar-quotes as multiple statements instead of leaking
        // the dollar-quote error out of exec()'s guard.
        return true
      }
      if (stop !== -1) {
        i = stop
        continue
      }
    }
    if (ch === ';') {
      afterSeparator = true
      i += 1
      continue
    }
    if (afterSeparator && !/\s/.test(ch)) {
      return true
    }
    i += 1
  }
  return false
}

/**
 * Savepoint identifier for a nested transaction. The numeric id is
 * validated as a safe non-negative integer before it is composed
 * into SQL text, so the interpolated identifier can only ever be
 * `katalyst_tx_<digits>` — never caller-controlled SQL. (Opengrep
 * template-interpolation finding on the SAVEPOINT/RELEASE/
 * ROLLBACK TO call sites is a false positive: identifiers cannot
 * be bind parameters, and only this whitelisted shape is composed.)
 */
function savepointName(id: number): string {
  if (!Number.isSafeInteger(id) || id < 0) {
    throw new Error(`Invalid savepoint id: ${id}`)
  }
  const name = `katalyst_tx_${id}`
  // Whitelist assert for scanners: only this exact shape is ever
  // interpolated (SAVEPOINT cannot take a bind parameter).
  if (!/^katalyst_tx_\d+$/.test(name)) {
    throw new Error(`Invalid savepoint id: ${id}`)
  }
  return name
}

/**
 * Savepoint statements (F-41): the ONLY place savepoint SQL text is
 * composed. Each helper re-validates the exact `katalyst_tx_<digits>`
 * whitelist shape before interpolating (identifiers cannot be bind
 * parameters), so no call site builds SQL by template interpolation
 * and any future tainted name fails closed here.
 */
function assertSavepointName(name: string): string {
  if (!/^katalyst_tx_\d+$/.test(name)) {
    throw new Error(`Invalid savepoint name: ${name}`)
  }
  return name
}
function savepointStatement(name: string): string {
  return `SAVEPOINT ${assertSavepointName(name)}`
}
function releaseSavepointStatement(name: string): string {
  return `RELEASE ${assertSavepointName(name)}`
}
function rollbackToSavepointStatement(name: string): string {
  return `ROLLBACK TO ${assertSavepointName(name)}`
}

interface TxFrame {
  depth: number
  active: boolean
  parent: TxFrame | undefined
  childTail: Promise<void>
  done: Promise<void>
  finish: () => void
}

function makeFrame(depth: number, parent: TxFrame | undefined): TxFrame {
  let finish: () => void = () => undefined
  const done = new Promise<void>((resolve) => {
    finish = resolve
  })
  return { depth, active: true, parent, childTail: Promise.resolve(), done, finish }
}

class PostgresDatabase implements AsyncDatabase {
  readonly #client: PostgresClient
  readonly #onClose: (() => Promise<void>) | undefined
  readonly #als = new AsyncLocalStorage<TxFrame>()
  #txTail: Promise<void> = Promise.resolve()
  // The frame of the top-level transaction currently running on
  // the client (F-7). Nested frames never mutate this; liveness
  // is ALS frame + active flag + root == #runningTop.
  #runningTop: TxFrame | undefined
  #savepointSeq = 0
  #broken: Error | undefined
  #closed = false

  #assertUsable(): void {
    if (this.#closed) {
      throw new Error('Postgres session is closed')
    }
    if (this.#broken !== undefined) {
      throw this.#broken
    }
  }

  #markBroken(error: unknown): Error {
    if (this.#broken === undefined) {
      const root = error instanceof Error ? error : new Error(String(error))
      this.#broken = new Error(
        `Postgres session is broken after a failed transaction cleanup: ${root.message}`,
        { cause: root },
      )
    }
    return this.#broken
  }

  constructor(client: PostgresClient, onClose?: () => Promise<void>) {
    this.#client = client
    this.#onClose = onClose
  }

  async #query(sql: string, params: ReadonlyArray<SqlValue> = []) {
    this.#assertUsable()
    return this.#client.query(toPostgresPlaceholders(sql), [...params])
  }

  /**
   * No bind parameters, single statement only: goes through the
   * same placeholder translation as run/get/all, and a translated
   * `?`/`$n` (which would need a bind parameter exec cannot
   * supply) is rejected here instead of being sent to the server
   * unbound. Multi-statement strings are rejected (F-8) rather
   * than passed through the simple-query protocol.
   *
   * This guard is NOT injection protection: it only rejects
   * unbound placeholders and extra statements, and cannot make
   * string-interpolated text safe. Never interpolate values (or
   * any tainted text) here — exec() is for trusted literal SQL
   * only; use run()/get()/all() with bind parameters for values.
   */
  async exec(sql: string): Promise<void> {
    this.#assertUsable()
    // Guard supplied `$n` before translation: countDollarParams
    // fail-closes on an unterminated dollar-quote opener (counts
    // it), whereas toPostgresPlaceholders would throw
    // 'Unterminated dollar-quoted string' and mask this error.
    if (countDollarParams(sql) > 0) {
      throw new Error('exec() takes no parameters; use run()/get()/all() for ? placeholders')
    }
    // F-24: an unterminated dollar-quote must surface exec()'s
    // documented guard error, not mask it with the translator's
    // 'Unterminated dollar-quoted string' error.
    let translated: string
    try {
      translated = toPostgresPlaceholders(sql)
    } catch (error) {
      if (error instanceof Error && error.message === 'Unterminated dollar-quoted string') {
        throw new Error('exec() takes no parameters; use run()/get()/all() for ? placeholders')
      }
      throw error
    }
    if (countDollarParams(translated) > 0) {
      throw new Error('exec() takes no parameters; use run()/get()/all() for ? placeholders')
    }
    if (hasMultipleStatements(translated)) {
      throw new Error(
        'exec() takes a single statement; use run()/get()/all() or separate exec() calls for multiple statements',
      )
    }
    await this.#client.query(translated)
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

  /**
   * A frame is live only while it is active and is the executing
   * frame (or an ancestor of it) on this session. Async work that
   * outlives its transaction retains the dead frame in its
   * AsyncLocalStorage context, but the `active` flag (cleared when
   * the frame's fn settles) and the executing-frame check keep it
   * from issuing a SAVEPOINT with no (or a victim) transaction:
   * such calls queue as fresh top-level transactions instead.
   */
  #isLive(frame: TxFrame): boolean {
    if (!frame.active) {
      return false
    }
    let root: TxFrame = frame
    while (root.parent !== undefined) {
      root = root.parent
    }
    return root === this.#runningTop
  }

  #enqueue(tail: Promise<void>): {
    prior: Promise<void>
    current: Promise<void>
    release: () => void
  } {
    let release: () => void = () => undefined
    const current = new Promise<void>((resolve) => {
      release = resolve
    })
    return { prior: tail, current, release }
  }

  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    this.#assertUsable()
    for (;;) {
      const ctx = this.#als.getStore()
      if (ctx !== undefined && this.#isLive(ctx)) {
        // Serialize sibling nested transactions on the parent
        // frame: RELEASE / ROLLBACK TO a savepoint destroys every
        // savepoint created after it, so concurrent nested branches
        // on this single session must run one at a time despite
        // having distinct savepoint names.
        const slot = this.#enqueue(ctx.childTail)
        ctx.childTail = slot.current
        try {
          await slot.prior
          if (!this.#isLive(ctx)) {
            continue
          }
          this.#assertUsable()
          const savepointId = ++this.#savepointSeq
          const name = savepointName(savepointId)
          const frame = makeFrame(ctx.depth + 1, ctx)
          try {
            await this.#client.query(savepointStatement(name))
          } catch (error) {
            // Never-created savepoint. F-22: ids are monotonic and never
            // reused — rewinding #savepointSeq could hand a live frame's
            // captured id to a later savepoint; a gap is harmless.
            frame.active = false
            frame.finish()
            throw error
          }
          let result: T | undefined
          let primary: unknown
          let hasPrimary = false
          try {
            result = await this.#als.run(frame, fn)
          } catch (error) {
            hasPrimary = true
            primary = error
          }
          frame.active = false
          let cleanup: unknown
          let hasCleanup = false
          try {
            if (!hasPrimary) {
              await this.#client.query(releaseSavepointStatement(name))
            } else {
              let rollbackToOk = true
              try {
                await this.#client.query(rollbackToSavepointStatement(name))
              } catch (e) {
                rollbackToOk = false
                hasCleanup = true
                cleanup = e
              }
              // RELEASE only after a successful ROLLBACK TO: releasing
              // after a failed rollback masks the primary error and
              // leaves transaction state unknown (session is marked
              // broken below and the primary error is rethrown).
              if (rollbackToOk) {
                try {
                  await this.#client.query(releaseSavepointStatement(name))
                } catch (e) {
                  if (!hasCleanup) {
                    hasCleanup = true
                    cleanup = e
                  }
                }
              }
            }
          } catch (e) {
            hasCleanup = true
            cleanup = e
          } finally {
            frame.finish()
          }
          if (hasCleanup) {
            this.#markBroken(cleanup)
            if (hasPrimary) {
              throw primary
            }
            // Surface the RELEASE/rollback failure itself, not the
            // session-broken wrapper, preserving diagnostic context.
            throw cleanup
          }
          if (hasPrimary) {
            throw primary
          }
          // Broken during fn but swallowed by it (F-4): abort at
          // the nested boundary instead of letting the outer fn
          // continue and fail opaquely on its next query.
          if (this.#broken !== undefined) {
            throw this.#broken
          }
          return result as T
        } finally {
          slot.release()
        }
      }
      // Serialize top-level transactions on this single session
      // client; AsyncLocalStorage scopes the live frame per call
      // chain. Anything without a live frame — including work
      // spawned inside a since-finished transaction — starts a
      // fresh transaction here rather than joining a dead or
      // unrelated one.
      const slot = this.#enqueue(this.#txTail)
      this.#txTail = slot.current
      try {
        await slot.prior
        this.#assertUsable()
        const nowCtx = this.#als.getStore()
        if (nowCtx !== undefined && this.#isLive(nowCtx)) {
          continue
        }
        if (this.#runningTop !== undefined) {
          // F-24: never await the running top while holding the
          // #txTail slot — a spawned branch awaited by that top
          // would self-deadlock every queued transaction behind
          // the held slot. Release (via finally) and re-enqueue.
          const running = this.#runningTop
          slot.release()
          await running.done
          continue
        }
        try {
          await this.#client.query('BEGIN')
        } catch (error) {
          // BEGIN may have taken effect server-side despite the
          // client error (F-18): session state is unknown, break it
          // so no later BEGIN nests inside a leaked transaction.
          throw this.#markBroken(error)
        }
        const frame = makeFrame(1, undefined)
        this.#runningTop = frame
        let result: T | undefined
        let primary: unknown
        let hasPrimary = false
        try {
          result = await this.#als.run(frame, fn)
        } catch (error) {
          hasPrimary = true
          primary = error
        }
        frame.active = false
        let cleanup: unknown
        let hasCleanup = false
        try {
          if (!hasPrimary && this.#broken === undefined) {
            await this.#client.query('COMMIT')
          } else if (!hasPrimary) {
            // Session broke during fn (F-19): never COMMIT work the
            // client believes broken — roll back instead.
            await this.#client.query('ROLLBACK')
          } else {
            try {
              await this.#client.query('ROLLBACK')
            } catch (e) {
              hasCleanup = true
              cleanup = e
            }
          }
        } catch (e) {
          hasCleanup = true
          cleanup = e
        } finally {
          this.#runningTop = undefined
          frame.finish()
        }
        if (hasCleanup) {
          const broken = this.#markBroken(cleanup)
          if (hasPrimary) {
            throw primary
          }
          throw broken
        }
        if (hasPrimary) {
          throw primary
        }
        if (this.#broken !== undefined) {
          throw this.#broken
        }
        return result as T
      } finally {
        slot.release()
      }
    }
  }

  async close(): Promise<void> {
    // Terminal (F-4): mark closed first so close is not a no-op when
    // onClose is absent/no-op, and even if onClose throws. Idempotent.
    if (this.#closed) {
      return
    }
    this.#closed = true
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
  const poolLike = client as PostgresClient & { totalCount?: unknown; waitingCount?: unknown }
  if (typeof poolLike.totalCount === 'number' || typeof poolLike.waitingCount === 'number') {
    throw new Error(
      'createPostgresDatabase requires a dedicated single-session client, not a Pool: BEGIN/SAVEPOINT and statements must run on one connection',
    )
  }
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

  /** Replaces any previously set rows (mirrors the sync builder, F-11). */
  values(row: InsertOf<T>): this {
    this.#rows = [row]
    return this
  }

  valuesMany(rows: Array<InsertOf<T>>): this {
    this.#rows = [...rows]
    return this
  }

  async run(): Promise<RunResult> {
    const runAll = async (): Promise<RunResult> => {
      let changes = 0
      let lastInsertRowid = 0
      for (const row of this.#rows) {
        const statement = insertStatement(this.#table, row as Record<string, SqlValue>)
        const result = await this.#db.run(statement.sql, statement.params)
        changes += result.changes
        lastInsertRowid = result.lastInsertRowid
      }
      return { changes, lastInsertRowid }
    }
    // Atomic batch (F-3): mirror the sync InsertBuilder — wrap in a
    // transaction (nested calls join via savepoint) so a failure on
    // row N rolls back rows 1..N-1.
    return this.#db.transaction(runAll)
  }

  async returning(): Promise<Array<RowOf<T>>> {
    const runAll = async (): Promise<Array<RowOf<T>>> => {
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
    // Atomic batch (F-3): see run().
    return this.#db.transaction(runAll)
  }
}

export class AsyncSelectBuilder<T extends TableDef> {
  readonly #db: AsyncDatabase
  readonly #table: T
  #condition: Condition | undefined
  #order: SelectOrder | undefined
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
    // Non-mutating (F-11): reusing this builder after get() keeps its limit.
    const statement = selectStatement(this.#table, {
      condition: this.#condition,
      order: this.#order,
      limit: 1,
      offset: this.#offset,
    })
    return (await this.#db.all<RowOf<T>>(statement.sql, statement.params))[0]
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
    return flat.map(
      (row) => unjoinRow([this.#table, table], row, [{ table, kind, on }]) as Tables<T, B>,
    )
  }

  /** Keyset pagination; rows with NULL keys are excluded on every page (F-11), and nullable UNIQUE keys are rejected up front so no rows become unreachable (F-22). Cursors are unsigned — treat `after` as untrusted input and authorize server-side (F-21). */
  async paginate<K extends string | number>(
    key: ColumnRef<K>,
    options: {
      limit: number
      after?: string
      direction?: 'asc' | 'desc'
      /** F-26: HMAC-sign/verify cursors so clients cannot forge boundaries. */
      cursorSecret?: string
    },
  ): Promise<Page<RowOf<T>>> {
    if (options.cursorSecret === '') {
      throw new Error('Invalid pagination cursor: cursorSecret must not be empty')
    }
    const limit = assertCount(options.limit, 'limit')
    if (limit === 0) {
      throw new Error('paginate() limit must be a positive integer, got 0')
    }
    const direction = assertSortDirection(options.direction ?? 'asc')
    assertPaginableKey(this.#table, key)
    let condition: Condition = isNotNull(key)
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
    const fetched = await this.#db.all<RowOf<T>>(statement.sql, statement.params)
    const rows = fetched.slice(0, limit)
    const lastRow = rows[rows.length - 1] as Record<string, unknown> | undefined
    return {
      rows,
      nextCursor:
        fetched.length > limit && lastRow
          ? encodeCursor(
              cursorValueForEncode(lastRow[key.name], cursorExpectedType(this.#table, key)),
              options.cursorSecret,
            )
          : null,
    }
  }
}

export class AsyncUpdateBuilder<T extends TableDef> {
  readonly #db: AsyncDatabase
  readonly #table: T
  #patch: Partial<RowOf<T>> = {}
  #condition: Condition | undefined
  #all = false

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

  /** Opt in to updating every row: without `where()` or `all()`, `run()` refuses. */
  all(): this {
    this.#all = true
    return this
  }

  async run(): Promise<RunResult> {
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
    return this.#db.run(statement.sql, statement.params)
  }
}

export class AsyncDeleteBuilder<T extends TableDef> {
  readonly #db: AsyncDatabase
  readonly #table: T
  #condition: Condition | undefined
  #all = false

  constructor(db: AsyncDatabase, table: T) {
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

  async run(): Promise<RunResult> {
    if (this.#condition === undefined && !this.#all) {
      throw new Error(
        'DeleteBuilder.run() needs a where() condition; call all() to delete every row',
      )
    }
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
