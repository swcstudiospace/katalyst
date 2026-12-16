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
  'HAVING',
  'WINDOW',
  'OVER',
  'PARTITION',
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
  // Unterminated: consume to EOF for placeholder translation (the
  // server will reject it); countDollarParams separately fails
  // closed on unterminated openers so exec() cannot mask a `$n`.
  return end === -1 ? sql.length : end + tag.length
}

export function toPostgresPlaceholders(sql: string): string {
  let index = 0
  let out = ''
  let i = 0
  // Explicit operator context (F-6): a bare `?` is the JSONB existence
  // operator only when the preceding significant token is a value
  // (identifier/literal/`)`/`]`/prior placeholder) that is not a clause
  // keyword, and it is not itself the operand of a JSONB operator. A
  // `?` after `=`/`(`/`,`/an operator is a positional placeholder even
  // if a quoted literal follows it.
  let prevValue = false
  let prevJsonOperator = false
  let prevWasPlaceholder = false
  while (i < sql.length) {
    const ch = sql[i] as string
    const next = sql[i + 1] ?? ''
    if (ch === '-' && next === '-') {
      const stop = skipLineCommentEnd(sql, i)
      out += sql.slice(i, stop)
      i = stop
      continue
    }
    if (ch === '/' && next === '*') {
      const j = skipBlockCommentEnd(sql, i)
      out += sql.slice(i, j)
      i = j
      continue
    }
    if (ch === "'" || ch === '"') {
      const j = skipQuotedEnd(sql, i)
      out += sql.slice(i, j)
      i = j
      prevValue = true
      prevJsonOperator = false
      prevWasPlaceholder = false
      continue
    }
    if (ch === '$') {
      const stop = skipDollarQuotedEnd(sql, i)
      if (stop !== -1) {
        out += sql.slice(i, stop)
        i = stop
        prevValue = true
        prevJsonOperator = false
        prevWasPlaceholder = false
        continue
      }
    }
    if (ch === '?') {
      // Explicit JSONB-operator escape (F-9): `??` always emits a
      // literal `?` operator, never a placeholder, regardless of
      // surrounding context. Bare `?` after a value is reserved
      // for the JSONB existence operator (e.g. `col ? key` means
      // jsonb_exists); write positional binds as `col = ?`.
      if (next === '?') {
        out += '?'
        i += 2
        prevValue = true
        prevJsonOperator = true
        prevWasPlaceholder = false
        continue
      }
      let p = i - 1
      while (p >= 0 && /\s/.test(sql[p] as string)) {
        p -= 1
      }
      let wordStart = p
      while (wordStart >= 0 && /[A-Za-z0-9_]/.test(sql[wordStart] as string)) {
        wordStart -= 1
      }
      const prevWord = sql.slice(wordStart + 1, p + 1).toUpperCase()
      const hasValueBefore = prevValue && !CLAUSE_KEYWORDS.has(prevWord)
      let operandAt = i + 1
      while (operandAt < sql.length && /\s/.test(sql[operandAt] as string)) {
        operandAt += 1
      }
      const operand = sql[operandAt] ?? ''
      // A following clause keyword (LIMIT ? OFFSET ?, ? LIMIT ?)
      // is not a JSONB operand (F-5).
      const operandWord =
        /^[A-Za-z_][A-Za-z0-9_]*/.exec(sql.slice(operandAt))?.[0]?.toUpperCase() ?? ''
      const operandIsKeyword = CLAUSE_KEYWORDS.has(operandWord)
      // A quoted literal, an unquoted identifier, a following
      // placeholder/'(', or an operator suffix proves the JSONB
      // operator: `data ? key` is valid Postgres JSONB-existence
      // with a column operand and must pass through unchanged
      // (rewriting it to `data $1 key` would be invalid SQL). A
      // bare `?` in operand position (after `=`/`,`/`(`/a clause
      // keyword) never reaches this branch as a value-`?`, so
      // bind parameters are still never silently consumed; the
      // `??` escape remains available for ambiguous contexts.
      const hasOperand =
        !operandIsKeyword &&
        (operand === "'" ||
          operand === '"' ||
          operand === '?' ||
          operand === '(' ||
          /[A-Za-z_]/.test(operand) ||
          (operand === '$' && skipDollarQuotedEnd(sql, operandAt) !== -1))
      const hasOpSuffix = operand === '|' || operand === '&' || operand === '@'
      if (
        !prevWasPlaceholder &&
        !prevJsonOperator &&
        hasValueBefore &&
        (next === '|' || next === '&' || next === '@' || hasOpSuffix || hasOperand)
      ) {
        out += ch
        i += 1
        prevValue = true
        prevJsonOperator = true
        prevWasPlaceholder = false
        continue
      }
      // Placeholder immediately followed by a JSONB suffix (`?|`, `?&`, `?@`):
      // the `?` is a bind placeholder and the suffix completes the operator
      // after it, e.g. `? ?| ?` -> `$1 $2 ?| $3` (F-2).
      if (next === '|' || next === '&' || next === '@') {
        out += `$${++index} ?${next}`
        i += 2
        prevValue = true
        prevJsonOperator = true
        prevWasPlaceholder = false
        continue
      }
      out += `$${++index}`
      i += 1
      prevValue = true
      prevJsonOperator = false
      prevWasPlaceholder = true
      continue
    }
    if (ch === '@') {
      // `@?` / `@>` / `<@` jsonpath/containment operators: the `?`
      // in `@?` is operator text, never a placeholder (F-5).
      if (next === '?') {
        out += '@?'
        i += 2
        prevValue = true
        prevJsonOperator = true
        prevWasPlaceholder = false
        continue
      }
      const prev = out[out.length - 1] ?? ''
      // `@` is a PG operator (`@>`, `<@`, `@@`, `@?`, `?@`) when it
      // follows a value or another operator char, or precedes one;
      // it is a named `@param` only in operand position (after a
      // clause keyword, `=`/`,`/`(`/operator expecting a value).
      let pw = out.length - 1
      while (pw >= 0 && /\s/.test(out[pw] as string)) pw -= 1
      let ws = pw
      while (ws >= 0 && /[A-Za-z0-9_]/.test(out[ws] as string)) ws -= 1
      const prevWordAt = out.slice(ws + 1, pw + 1).toUpperCase()
      const inOperandPosition =
        pw < 0 || CLAUSE_KEYWORDS.has(prevWordAt) || '(,=<>!+-*/%'.includes(out[pw] as string)
      const isOperator = !inOperandPosition || '><|&?@#'.includes(next) || '<@|&'.includes(prev)
      if (!isOperator && /[A-Za-z_]/.test(next)) {
        throw new Error(
          'Postgres adapter takes positional (?) parameters only; named @param placeholders are a SQLite idiom',
        )
      }
      out += ch
      i += 1
      prevValue = false
      prevJsonOperator = false
      continue
    }
    out += ch
    i += 1
    if (!/\s/.test(ch)) {
      prevWasPlaceholder = false
      prevValue = /[A-Za-z0-9_")\]]/.test(ch)
      if (!(prevJsonOperator && '|&@'.includes(ch))) {
        prevJsonOperator = false
      }
    }
  }
  return out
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
      const opener = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$$/.exec(sql.slice(i))
      const prevCh = i > 0 ? (sql[i - 1] as string) : ''
      if (
        opener &&
        !/[A-Za-z0-9_$]/.test(prevCh) &&
        sql.indexOf(opener[0], i + opener[0].length) === -1
      ) {
        return count + 1
      }
      const stop = skipDollarQuotedEnd(sql, i)
      if (stop !== -1) {
        i = stop
        continue
      }
      const digits = /^\$\d+/.exec(sql.slice(i))
      if (digits) {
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
      const stop = skipDollarQuotedEnd(sql, i)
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
    const translated = toPostgresPlaceholders(sql)
    const generated = countDollarParams(translated)
    const supplied = countDollarParams(sql)
    if (generated > 0 || supplied > 0) {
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
          const name = savepointName(++this.#savepointSeq)
          const frame = makeFrame(ctx.depth + 1, ctx)
          try {
            await this.#client.query(`SAVEPOINT ${name}`)
          } catch (error) {
            // Deactivate/finish the never-started frame so no stale
            // live frame can wedge sibling waiters on childTail;
            // the slot release in finally still runs.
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
              await this.#client.query(`RELEASE ${name}`)
            } else {
              let rollbackToOk = true
              try {
                await this.#client.query(`ROLLBACK TO ${name}`)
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
                  await this.#client.query(`RELEASE ${name}`)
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
          // Wait for the running top-level tx while holding this
          // slot (F-18): re-enqueuing at the tail starves/livelocks
          // under a leaked-context caller hammering transaction().
          await this.#runningTop.done
          const afterCtx = this.#als.getStore()
          if (afterCtx !== undefined && this.#isLive(afterCtx)) {
            continue
          }
          this.#assertUsable()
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
      let result: RunResult = { changes: 0, lastInsertRowid: 0 }
      for (const row of this.#rows) {
        const statement = insertStatement(this.#table, row as Record<string, SqlValue>)
        result = await this.#db.run(statement.sql, statement.params)
      }
      return result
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

  /** Keyset pagination; rows with NULL keys are excluded on every page (F-11). */
  async paginate<K extends string | number>(
    key: ColumnRef<K>,
    options: { limit: number; after?: string; direction?: 'asc' | 'desc' },
  ): Promise<Page<RowOf<T>>> {
    const limit = assertCount(options.limit, 'limit')
    const direction = assertSortDirection(options.direction ?? 'asc')
    assertPaginableKey(this.#table, key)
    let condition: Condition = isNotNull(key)
    if (options.after !== undefined) {
      const expected = cursorExpectedType(this.#table, key)
      if (expected === undefined) {
        throw new Error('Invalid pagination cursor: unsupported cursor column type')
      }
      const last = decodeCursor(options.after, expected) as K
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
