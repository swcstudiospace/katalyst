import { describe, expect, it } from '@rstest/core'
import {
  createAsyncDb,
  createPostgresDatabase,
  decodeCursor,
  eq,
  insertStatement,
  onEq,
  type PostgresClient,
  toPostgresPlaceholders,
  updateStatement,
} from '../src/index'
import { encodeCursor, unjoinRow } from '../src/query'
import { notes, users } from './fixtures'

/**
 * Postgres adapter proof against a scripted `pg`-shaped double:
 * the adapter's contract at this seam is exact SQL text,
 * parameter order, placeholder translation and transaction
 * sequencing — the same evidence class as the email SMTP
 * protocol double. Live-server execution is a host proof.
 */
interface Call {
  text: string
  params: Array<unknown> | undefined
}

function scriptedClient(
  responses: Array<{ rows: Array<Record<string, unknown>>; rowCount: number | null }>,
): {
  client: PostgresClient
  calls: Array<Call>
} {
  const calls: Array<Call> = []
  const queue = [...responses]
  const client: PostgresClient = {
    query: (text, params) => {
      calls.push({ text, params })
      return Promise.resolve(queue.shift() ?? { rows: [], rowCount: 0 })
    },
  }
  return { client, calls }
}

describe('postgres placeholders', () => {
  it('translates bare ? to $n in order; ?? is a literal ?; quoted/commented/dollar-quoted text is untouched', () => {
    expect(toPostgresPlaceholders('SELECT * FROM t WHERE a = ? AND b = ?')).toBe(
      'SELECT * FROM t WHERE a = $1 AND b = $2',
    )
    expect(toPostgresPlaceholders('SELECT * FROM t WHERE data ?? ?')).toBe(
      'SELECT * FROM t WHERE data ? $1',
    )
    expect(toPostgresPlaceholders('SELECT * FROM t WHERE data ??| ?')).toBe(
      'SELECT * FROM t WHERE data ?| $1',
    )
    expect(toPostgresPlaceholders('SELECT \'?\', "a?b", $q$?$q$, ? -- ?\n, ? /* ? */')).toBe(
      'SELECT \'?\', "a?b", $q$?$q$, $1 -- ?\n, $2 /* ? */',
    )
    expect(toPostgresPlaceholders('SELECT * FROM t WHERE a @> ? AND b <@ ?')).toBe(
      'SELECT * FROM t WHERE a @> $1 AND b <@ $2',
    )
    // F-20: natural JSONB operators after a value stay literal;
    // only their operand binds.
    expect(toPostgresPlaceholders("SELECT * FROM t WHERE data ?? 'k'")).toBe(
      "SELECT * FROM t WHERE data ? 'k'",
    )
    expect(toPostgresPlaceholders('SELECT * FROM t WHERE data ??| ?')).toBe(
      'SELECT * FROM t WHERE data ?| $1',
    )
    expect(toPostgresPlaceholders('SELECT * FROM t WHERE data ??& ?')).toBe(
      'SELECT * FROM t WHERE data ?& $1',
    )
    // F-25: '@?' operator + adjacent bind, then spaced bind.
    expect(toPostgresPlaceholders('SELECT * FROM t WHERE data @?? ?')).toBe(
      'SELECT * FROM t WHERE data @?$1 $2',
    )
    // F-15: spaced '@?' operator — its '?' stays literal; only the
    // operand binds (no numbering shift), literal operand untouched.
    expect(toPostgresPlaceholders('SELECT * FROM t WHERE data @? ?')).toBe(
      'SELECT * FROM t WHERE data @? $1',
    )
    expect(toPostgresPlaceholders("SELECT * FROM t WHERE data @? '$.a'")).toBe(
      "SELECT * FROM t WHERE data @? '$.a'",
    )
    expect(toPostgresPlaceholders('SELECT * FROM t WHERE a = ? AND data @? ?')).toBe(
      'SELECT * FROM t WHERE a = $1 AND data @? $2',
    )
    // F-20: '#?' is likewise a literal jsonpath-exists operator.
    expect(toPostgresPlaceholders('SELECT * FROM t WHERE data #? ?')).toBe(
      'SELECT * FROM t WHERE data #? $1',
    )
    expect(toPostgresPlaceholders("SELECT * FROM t WHERE data #? '{a}'")).toBe(
      "SELECT * FROM t WHERE data #? '{a}'",
    )
    expect(toPostgresPlaceholders('SELECT * FROM t WHERE data #?? ?')).toBe(
      'SELECT * FROM t WHERE data #?$1 $2',
    )
    expect(toPostgresPlaceholders('SELECT * FROM t WHERE a = ? ??| ?')).toBe(
      'SELECT * FROM t WHERE a = $1 ?| $2',
    )
  })

  it('translates ? positions to $n in order', () => {
    // F-8: bare ? after a value is the JSONB existence operator;
    // the following ? binds its key operand.
    expect(toPostgresPlaceholders('SELECT ?')).toBe('SELECT $1')
    expect(toPostgresPlaceholders('SELECT (?, ?)')).toBe('SELECT ($1, $2)')
    expect(toPostgresPlaceholders("SELECT * FROM t WHERE data ?? 'k'")).toBe(
      "SELECT * FROM t WHERE data ? 'k'",
    )
    expect(toPostgresPlaceholders('SELECT * FROM t WHERE data ??| ?')).toBe(
      'SELECT * FROM t WHERE data ?| $1',
    )
    expect(toPostgresPlaceholders('SELECT * FROM t WHERE data ??& ?')).toBe(
      'SELECT * FROM t WHERE data ?& $1',
    )
    expect(toPostgresPlaceholders('SELECT * FROM t WHERE data @?? ?')).toBe(
      'SELECT * FROM t WHERE data @?$1 $2',
    )
    expect(toPostgresPlaceholders('SELECT * FROM t WHERE a = ? ??| ?')).toBe(
      'SELECT * FROM t WHERE a = $1 ?| $2',
    )
    expect(toPostgresPlaceholders('SELECT * FROM t WHERE a @> ? AND b <@ ?')).toBe(
      'SELECT * FROM t WHERE a @> $1 AND b <@ $2',
    )
  })

  it('binds ? after BY/DISTINCT instead of treating it as JSONB (F-16)', () => {
    expect(toPostgresPlaceholders('SELECT * FROM t ORDER BY ?')).toBe('SELECT * FROM t ORDER BY $1')
    expect(toPostgresPlaceholders('SELECT * FROM t GROUP BY ?')).toBe('SELECT * FROM t GROUP BY $1')
    expect(toPostgresPlaceholders('SELECT DISTINCT ? FROM t')).toBe('SELECT DISTINCT $1 FROM t')
  })

  it('binds ? after TO/ZONE/INTERVAL/ESCAPE/PRECEDING/FOLLOWING instead of treating it as JSONB (F-15)', () => {
    expect(toPostgresPlaceholders('SELECT * FROM t WHERE x SIMILAR TO ?')).toBe(
      'SELECT * FROM t WHERE x SIMILAR TO $1',
    )
    expect(toPostgresPlaceholders('SELECT * FROM t WHERE ts AT TIME ZONE ? > ?')).toBe(
      'SELECT * FROM t WHERE ts AT TIME ZONE $1 > $2',
    )
    expect(toPostgresPlaceholders('SELECT * FROM t WHERE created < now() - INTERVAL ?')).toBe(
      'SELECT * FROM t WHERE created < now() - INTERVAL $1',
    )
    expect(toPostgresPlaceholders('SELECT * FROM t WHERE x LIKE ? ESCAPE ?')).toBe(
      'SELECT * FROM t WHERE x LIKE $1 ESCAPE $2',
    )
    expect(toPostgresPlaceholders('SELECT * FROM t WHERE x ILIKE ?')).toBe(
      'SELECT * FROM t WHERE x ILIKE $1',
    )
    expect(toPostgresPlaceholders('SELECT * FROM t WHERE x COLLATE ?')).toBe(
      'SELECT * FROM t WHERE x COLLATE $1',
    )
    expect(toPostgresPlaceholders('SELECT sum(x) OVER (ORDER BY ts ROWS ? PRECEDING) FROM t')).toBe(
      'SELECT sum(x) OVER (ORDER BY ts ROWS $1 PRECEDING) FROM t',
    )
    expect(
      toPostgresPlaceholders('SELECT sum(x) OVER (ORDER BY ts RANGE ? FOLLOWING) FROM t'),
    ).toBe('SELECT sum(x) OVER (ORDER BY ts RANGE $1 FOLLOWING) FROM t')
    expect(
      toPostgresPlaceholders('SELECT sum(x) OVER (ORDER BY ts GROUPS ? PRECEDING) FROM t'),
    ).toBe('SELECT sum(x) OVER (ORDER BY ts GROUPS $1 PRECEDING) FROM t')
    // F-36: binds after BOTH/LEADING/TRAILING (TRIM) and PLACING (OVERLAY).
    expect(toPostgresPlaceholders('SELECT TRIM(BOTH ? FROM x)')).toBe(
      'SELECT TRIM(BOTH $1 FROM x)',
    )
    expect(toPostgresPlaceholders('SELECT TRIM(LEADING ? FROM x)')).toBe(
      'SELECT TRIM(LEADING $1 FROM x)',
    )
    expect(toPostgresPlaceholders('SELECT TRIM(TRAILING ? FROM x)')).toBe(
      'SELECT TRIM(TRAILING $1 FROM x)',
    )
    expect(toPostgresPlaceholders('SELECT OVERLAY(x PLACING ? FROM y)')).toBe(
      'SELECT OVERLAY(x PLACING $1 FROM y)',
    )
  })

  it('rejects named @param placeholders', () => {
    expect(() => toPostgresPlaceholders('SELECT * FROM t WHERE a = @a')).toThrow('positional')
  })
})

describe('postgres adapter', () => {
  it('runs typed queries with translated SQL and ordered params', async () => {
    const { client, calls } = scriptedClient([
      { rows: [{ id: 1, email: 'a@b.c', name: 'A', age: null, createdAt: 0 }], rowCount: 1 },
      { rows: [{ n: '3' }], rowCount: 1 },
    ])
    const typed = createAsyncDb(createPostgresDatabase(client))
    const row = await typed.select(users).where(eq(users.c.email, 'a@b.c')).get()
    expect(row?.name).toBe('A')
    expect(calls[0]?.text).toContain('"users"."email" = $1')
    expect(calls[0]?.text).toContain('LIMIT 1')
    expect(calls[0]?.params).toEqual(['a@b.c'])
    expect(await typed.select(users).count()).toBe(3)
    expect(calls[1]?.text).toContain('COUNT(*)')
  })

  it('sequences transactions with savepoints and rolls back on throw', async () => {
    const { client, calls } = scriptedClient(
      Array.from({ length: 12 }, () => ({ rows: [], rowCount: 0 })),
    )
    const db = createPostgresDatabase(client)
    await db
      .transaction(async () => {
        await db
          .transaction(async () => {
            await db.run('INSERT INTO t VALUES (?)', [1])
          })
          .catch(() => undefined)
        throw new Error('boom')
      })
      .catch((error: unknown) => error)
    const texts = calls.map((call) => call.text)
    expect(texts[0]).toBe('BEGIN')
    expect(texts).toContain('SAVEPOINT katalyst_tx_1')
    expect(texts).toContain('RELEASE katalyst_tx_1')
    expect(texts[texts.length - 1]).toBe('ROLLBACK')
    expect(calls.find((call) => call.text.includes('INSERT'))?.text).toBe(
      'INSERT INTO t VALUES ($1)',
    )
  })

  it('insert ... returning maps the stored row', async () => {
    const { client, calls } = scriptedClient([
      { rows: [], rowCount: 0 },
      { rows: [{ id: 7, email: 'x@y.z', name: 'X', age: null, createdAt: 0 }], rowCount: 1 },
      { rows: [], rowCount: 0 },
    ])
    const typed = createAsyncDb(createPostgresDatabase(client))
    const [stored] = await typed.insert(users).values({ email: 'x@y.z', name: 'X' }).returning()
    expect(stored?.id).toBe(7)
    // Atomic batch (F-3): wrapped in a transaction like the sync builder.
    expect(calls[0]?.text).toBe('BEGIN')
    expect(calls[1]?.text).toContain('RETURNING *')
    expect(calls[1]?.params).toEqual(['x@y.z', 'X'])
    expect(calls[2]?.text).toBe('COMMIT')
  })

  it('close() is terminal even without onClose (F-4)', async () => {
    const { client } = scriptedClient([])
    const db = createPostgresDatabase(client)
    await db.close()
    await expect(db.run('SELECT 1')).rejects.toThrow('closed')
    await expect(db.get('SELECT 1')).rejects.toThrow('closed')
    await expect(db.all('SELECT 1')).rejects.toThrow('closed')
    await expect(db.exec('SELECT 1')).rejects.toThrow('closed')
    await expect(db.transaction(async () => undefined)).rejects.toThrow('closed')
    await expect(db.close()).resolves.toBeUndefined()
  })
})

describe('review regressions (Round 1)', () => {
  it('placeholder translation skips literals, comments and jsonb/containment operators', () => {
    expect(toPostgresPlaceholders('SELECT \'?\', ?, "a?b" -- ?\n, ? /* ? */')).toBe(
      'SELECT \'?\', $1, "a?b" -- ?\n, $2 /* ? */',
    )
    expect(toPostgresPlaceholders('SELECT $q$?$q$, ?')).toBe('SELECT $q$?$q$, $1')
    expect(toPostgresPlaceholders('SELECT * FROM t WHERE a @> ? AND b <@ ?')).toBe(
      'SELECT * FROM t WHERE a @> $1 AND b <@ $2',
    )
    expect(toPostgresPlaceholders("SELECT * FROM t WHERE data ?? 'k'")).toBe(
      "SELECT * FROM t WHERE data ? 'k'",
    )
    expect(toPostgresPlaceholders('SELECT * FROM t WHERE data ??| ?')).toBe(
      'SELECT * FROM t WHERE data ?| $1',
    )
  })

  it('gives concurrent sibling nested transactions distinct savepoints', async () => {
    const { client, calls } = scriptedClient(
      Array.from({ length: 12 }, () => ({ rows: [], rowCount: 0 })),
    )
    const db = createPostgresDatabase(client)
    await db.transaction(async () => {
      await Promise.all([
        db.transaction(async () => undefined),
        db.transaction(async () => undefined),
      ])
    })
    const savepoints = calls.map((c) => c.text).filter((t) => t.startsWith('SAVEPOINT'))
    expect(savepoints).toHaveLength(2)
    expect(new Set(savepoints).size).toBe(2)
    for (const name of savepoints) {
      expect(name).toMatch(/^SAVEPOINT katalyst_tx_\d+$/)
    }
  })

  it('serializes concurrent sibling nested transactions so savepoints cannot destroy each other', async () => {
    const { client, calls } = scriptedClient(
      Array.from({ length: 12 }, () => ({ rows: [], rowCount: 0 })),
    )
    const db = createPostgresDatabase(client)
    await db.transaction(async () => {
      await Promise.all([
        db.transaction(async () => {
          await db.run('INSERT INTO t VALUES (?)', [1])
        }),
        db.transaction(async () => {
          await db.run('INSERT INTO t VALUES (?)', [2])
        }),
      ])
    })
    expect(calls.map((c) => c.text)).toEqual([
      'BEGIN',
      'SAVEPOINT katalyst_tx_1',
      'INSERT INTO t VALUES ($1)',
      'RELEASE katalyst_tx_1',
      'SAVEPOINT katalyst_tx_2',
      'INSERT INTO t VALUES ($1)',
      'RELEASE katalyst_tx_2',
      'COMMIT',
    ])
    expect(calls.filter((c) => c.text.includes('INSERT')).map((c) => c.params)).toEqual([[1], [2]])
  })

  it('starts a fresh transaction for async work that outlives its transaction', async () => {
    const { client, calls } = scriptedClient(
      Array.from({ length: 12 }, () => ({ rows: [], rowCount: 0 })),
    )
    const db = createPostgresDatabase(client)
    let openGate: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      openGate = resolve
    })
    let leaked!: Promise<void>
    await db.transaction(async () => {
      leaked = (async () => {
        await gate
        await db.transaction(async () => {
          await db.run('INSERT INTO t VALUES (?)', [9])
          throw new Error('leaked boom')
        })
      })()
      leaked.catch(() => undefined)
    })
    openGate()
    await expect(leaked).rejects.toThrow('leaked boom')
    expect(calls.map((c) => c.text)).toEqual([
      'BEGIN',
      'COMMIT',
      'BEGIN',
      'INSERT INTO t VALUES ($1)',
      'ROLLBACK',
    ])
  })

  it('serializes concurrent top-level transactions on one client', async () => {
    const { client, calls } = scriptedClient(
      Array.from({ length: 8 }, () => ({ rows: [], rowCount: 0 })),
    )
    const db = createPostgresDatabase(client)
    await Promise.all([
      db.transaction(async () => {
        await db.run('INSERT INTO t VALUES (?)', [1])
      }),
      db.transaction(async () => {
        await db.run('INSERT INTO t VALUES (?)', [2])
      }),
    ])
    expect(calls.map((c) => c.text)).toEqual([
      'BEGIN',
      'INSERT INTO t VALUES ($1)',
      'COMMIT',
      'BEGIN',
      'INSERT INTO t VALUES ($1)',
      'COMMIT',
    ])
  })

  it('rejects empty cursorSecret at paginate entry before fetching (F-17)', async () => {
    const { client, calls } = scriptedClient([])
    const typed = createAsyncDb(createPostgresDatabase(client))
    await expect(
      typed.select(users).paginate(users.c.id, { limit: 1, cursorSecret: '' }),
    ).rejects.toThrow('cursorSecret must not be empty')
    expect(calls).toEqual([])
  })

  it('validates async paginate limits before fetching', async () => {
    const { client } = scriptedClient([])
    const typed = createAsyncDb(createPostgresDatabase(client))
    await expect(typed.select(users).paginate(users.c.id, { limit: -1 })).rejects.toThrow(
      'limit must be a non-negative integer',
    )
    await expect(typed.select(users).paginate(users.c.id, { limit: 1.5 })).rejects.toThrow(
      'limit must be a non-negative integer',
    )
    await expect(typed.select(users).paginate(users.c.id, { limit: Number.NaN })).rejects.toThrow(
      'limit must be a non-negative integer',
    )
  })

  it('rejects forged cursors with non-scalar values', () => {
    for (const v of [{ x: 1 }, [1], true, null] as Array<unknown>) {
      const forged = Buffer.from(JSON.stringify({ v }), 'utf8').toString('base64url')
      expect(() => decodeCursor(forged)).toThrow('Invalid pagination cursor')
    }
  })

  it('validates sort direction and rejects raw order strings (F-1/F-3)', async () => {
    const { client } = scriptedClient([{ rows: [], rowCount: 0 }])
    const typed = createAsyncDb(createPostgresDatabase(client))
    expect(() => typed.select(users).orderBy(users.c.id, 'asc; DROP TABLE users' as never)).toThrow(
      'Invalid sort direction',
    )
    await expect(
      typed.select(users).paginate(users.c.id, { limit: 1, direction: 'DESC; x' as never }),
    ).rejects.toThrow('Invalid sort direction')
    const { selectStatement } = await import('../src/query')
    expect(() => selectStatement(users, { order: '"users"."id" ASC' as never })).toThrow(
      'structured',
    )
  })

  it('exec rejects bound placeholders and hidden $n; ignores quoted/commented text (F-6/F-7)', async () => {
    // Clause-keyword contexts are placeholders, not JSONB (F-5).
    const { client, calls } = scriptedClient([])
    const db = createPostgresDatabase(client)
    await expect(db.exec('SELECT ?')).rejects.toThrow('exec() takes no parameters')
    expect(calls).toHaveLength(0)
    await expect(db.exec('SELECT $1')).rejects.toThrow('exec() takes no parameters')
    expect(calls).toHaveLength(0)
    await expect(db.exec('SELECT * FROM t WHERE a = ? ??| ?')).rejects.toThrow(
      'exec() takes no parameters',
    )
    await expect(db.exec("SELECT data ?? 'k'")).resolves.toBeUndefined()
    // Nested comment + E-string: $1 inside them is not a parameter (F-6).
    await expect(db.exec('/* outer /* inner $1 */ still $1 */ SELECT 1')).resolves.toBeUndefined()
    await expect(db.exec('/* outer /* inner */ still */ SELECT $1')).rejects.toThrow(
      'exec() takes no parameters',
    )
    await expect(db.exec(String.raw`SELECT E'\$1'`)).resolves.toBeUndefined()
    // Unterminated dollar-quote opener with body text fails closed
    // even when a $1 is hidden in the body (F-6); a terminated body
    // is still allowed.
    await expect(db.exec('SELECT $$ $1')).rejects.toThrow('exec() takes no parameters')
    await expect(db.exec('SELECT $q$ body $1')).rejects.toThrow('exec() takes no parameters')
    await expect(db.exec('SELECT $$ $1 $$')).resolves.toBeUndefined()
    // F-19: unterminated dollar-quote fails with exec's documented
    // guard error, not the raw dollar-quote error.
    await expect(db.exec('SELECT $$x')).rejects.toThrow('exec() takes no parameters')
    // F-18: $n inside an identifier is not a bound parameter.
    await expect(db.exec('SELECT a$1 FROM t')).resolves.toBeUndefined()
    await expect(db.exec('SELECT a_$1 FROM t')).resolves.toBeUndefined()
  })

  it('exec rejects multi-statement SQL, allows trailing ; and ; in literals/bodies (F-8)', async () => {
    const { client, calls } = scriptedClient(
      Array.from({ length: 5 }, () => ({ rows: [], rowCount: 0 })),
    )
    const db = createPostgresDatabase(client)
    await expect(db.exec('SELECT 1; SELECT 2')).rejects.toThrow('single statement')
    await expect(db.exec('SELECT 1; DROP TABLE t')).rejects.toThrow('single statement')
    expect(calls).toHaveLength(0)
    await expect(db.exec('SELECT 1;')).resolves.toBeUndefined()
    await expect(db.exec("SELECT ';'")).resolves.toBeUndefined()
    await expect(db.exec('SELECT $$a;b$$')).resolves.toBeUndefined()
    // A real parameter outside any quote is rejected (exec binds nothing).
    await expect(db.exec('SELECT $1')).rejects.toThrow('exec() takes no parameters')
    expect(calls).toHaveLength(3)
  })

  it('keeps ? after a string literal as JSONB operator, rejects null cursors and duplicate join tables', () => {
    expect(toPostgresPlaceholders("SELECT * FROM t WHERE data ?? 'k'")).toBe(
      "SELECT * FROM t WHERE data ? 'k'",
    )
    expect(toPostgresPlaceholders("SELECT 'x' ?? ?")).toBe("SELECT 'x' ? $1")
    expect(toPostgresPlaceholders("SELECT * FROM t WHERE 'k' ?? 'x', ?")).toBe(
      "SELECT * FROM t WHERE 'k' ? 'x', $1",
    )
    expect(() => encodeCursor(null)).toThrow('NULL')
    expect(() => unjoinRow([users, users], {}, [])).toThrow('Duplicate table name')
    expect(() => unjoinRow([users, notes, notes], {}, [])).toThrow('Duplicate table name')
  })

  it('accepts structural Condition literals, rejects malformed ones and wrong-type cursors (F-9/F-11/F-12)', () => {
    const { selectStatement, condition } = require('../src/query') as typeof import('../src/query')
    // F-21: shape-valid structural {sql,params} literals are NOT
    // trusted; only helper-minted conditions are accepted.
    expect(() =>
      selectStatement(users, { condition: { sql: '1=1', params: [] } as never }),
    ).toThrow('not trusted')
    expect(selectStatement(users, { condition: condition('1=1') }).sql).toContain('WHERE 1=1')
    expect(() => selectStatement(users, { condition: { sql: 1, params: [] } as never })).toThrow(
      'not trusted',
    )
    const wrongType = Buffer.from(JSON.stringify({ v: 'abc' }), 'utf8').toString('base64url')
    const typed = createAsyncDb(createPostgresDatabase(scriptedClient([]).client))
    return expect(
      typed.select(users).paginate(users.c.id, { limit: 1, after: wrongType }),
    ).rejects.toThrow('Invalid pagination cursor')
  })

  it('rejects ambiguous bare ? after a value (F-19); untagged numeric-string cursors no longer coerce (F-21)', () => {
    // F-19: a bare `?` after an operand cannot be told apart from a
    // bind after an unlisted keyword — fail closed; `??` is the
    // unambiguous JSONB existence operator.
    // F-20: natural Postgres spelling with a literal operand translates.
    expect(toPostgresPlaceholders("SELECT * FROM t WHERE data ? 'k'")).toBe(
      "SELECT * FROM t WHERE data ? 'k'",
    )
    expect(() => toPostgresPlaceholders('SELECT * FROM t WHERE data ? ?')).toThrow(/Ambiguous/)
    expect(toPostgresPlaceholders("SELECT * FROM t WHERE data ?? 'k'")).toBe(
      "SELECT * FROM t WHERE data ? 'k'",
    )
    const numeric = Buffer.from(JSON.stringify({ v: '42', t: 'string' }), 'utf8').toString(
      'base64url',
    )
    // Tagged string cursor must not replay against a number column (F-20).
    expect(() => decodeCursor(numeric, 'number')).toThrow('Invalid pagination cursor')
    // F-21: untagged numeric strings ('42', '0042') are forged/legacy
    // input on an unsigned cursor — no coercion for number columns.
    const untagged = Buffer.from(JSON.stringify({ v: '42' }), 'utf8').toString('base64url')
    expect(() => decodeCursor(untagged, 'number')).toThrow('Invalid pagination cursor')
    const paddedNum = Buffer.from(JSON.stringify({ v: '0042' }), 'utf8').toString('base64url')
    expect(() => decodeCursor(paddedNum, 'number')).toThrow('Invalid pagination cursor')
  })

  it('translates binds after unlisted keywords instead of rejecting them (F-40)', () => {
    expect(toPostgresPlaceholders('SELECT SUBSTRING(x FROM ? FOR ?)')).toBe(
      'SELECT SUBSTRING(x FROM $1 FOR $2)',
    )
    expect(toPostgresPlaceholders('SELECT XMLPARSE(DOCUMENT ?)')).toBe(
      'SELECT XMLPARSE(DOCUMENT $1)',
    )
    expect(toPostgresPlaceholders('SELECT XMLPARSE(CONTENT ?)')).toBe(
      'SELECT XMLPARSE(CONTENT $1)',
    )
    expect(toPostgresPlaceholders('SELECT POSITION(? IN ?)')).toBe('SELECT POSITION($1 IN $2)')
    expect(toPostgresPlaceholders('SELECT OVERLAY(x PLACING ? FROM ?)')).toBe(
      'SELECT OVERLAY(x PLACING $1 FROM $2)',
    )
  })

  it('paginate() requires a PRIMARY KEY or UNIQUE key (F-20)', async () => {
    const typed = createAsyncDb(createPostgresDatabase(scriptedClient([]).client))
    await expect(typed.select(users).paginate(users.c.name, { limit: 1 })).rejects.toThrow(
      /PRIMARY KEY or UNIQUE/,
    )
    await expect(typed.select(users).paginate(users.c.createdAt, { limit: 1 })).rejects.toThrow(
      /PRIMARY KEY or UNIQUE/,
    )
  })

  it('paginate() rejects a nullable UNIQUE key instead of silently excluding NULL rows (F-22)', async () => {
    const { column: col, defineTable } = await import('../src/index')
    const t = defineTable('t_nullable_unique', {
      id: col.integer().primaryKey(),
      code: col.text().unique(),
    })
    const typed = createAsyncDb(createPostgresDatabase(scriptedClient([]).client))
    await expect(typed.select(t).paginate(t.c.code, { limit: 1 })).rejects.toThrow(
      /NOT NULL UNIQUE/,
    )
  })

  it('does not mistake $ inside an identifier for a dollar quote (F-9)', () => {
    // An unterminated $tag$ after an identifier char is not a
    // dollar-quote opener: it must not swallow the later bind ?.
    expect(toPostgresPlaceholders('SELECT a$tag$b FROM t WHERE x = ?')).toBe(
      'SELECT a$tag$b FROM t WHERE x = $1',
    )
    expect(toPostgresPlaceholders('SELECT a$$b FROM t WHERE x = ?')).toBe(
      'SELECT a$$b FROM t WHERE x = $1',
    )
    expect(toPostgresPlaceholders('SELECT a$b, ?')).toBe('SELECT a$b, $1')
  })

  it('copies joins in JoinedSelectBuilder (F-2)', async () => {
    const { createDb, createSqliteDatabase, onEq: oe } = await import('../src/index')
    const { JoinedSelectBuilder } = await import('../src/query')
    const raw = createSqliteDatabase(':memory:')
    raw.exec(users.createSql())
    raw.exec(notes.createSql())
    const typed = createDb(raw)
    const joins = [{ table: notes, kind: 'inner' as const, on: oe(notes.c.userId, users.c.id) }]
    const joined = new JoinedSelectBuilder(raw, users, joins)
    // Duplicate/self joins fail at builder construction, not at all() (F-8).
    expect(() => joined.join(notes, oe(notes.c.userId, users.c.id))).toThrow('Duplicate table name')
    expect(() => joined.join(users, oe(notes.c.userId, users.c.id))).toThrow('Duplicate table name')
    expect(joins).toHaveLength(1)
    expect(typed.select(users).all()).toEqual([])
    raw.close()
  })

  it('cleanup failure does not mask primary and breaks the session (F-10)', async () => {
    const calls: Array<string> = []
    const client: PostgresClient = {
      query: (text) => {
        calls.push(text)
        if (text.startsWith('ROLLBACK TO')) return Promise.reject(new Error('cleanup boom'))
        return Promise.resolve({ rows: [], rowCount: 0 })
      },
    }
    const db = createPostgresDatabase(client)
    await expect(
      db.transaction(async () => {
        await db.transaction(async () => {
          throw new Error('primary boom')
        })
      }),
    ).rejects.toThrow('primary boom')
    await expect(db.transaction(async () => undefined)).rejects.toThrow('broken')
    expect(calls.filter((t) => t === 'BEGIN')).toHaveLength(1)
  })

  it('nested success aborts at boundary when session broke inside (F-4); bare ? ambiguity documented (F-8)', async () => {
    const calls: Array<string> = []
    const client: PostgresClient = {
      query: (text) => {
        calls.push(text)
        if (text.startsWith('ROLLBACK TO')) return Promise.reject(new Error('cleanup boom'))
        return Promise.resolve({ rows: [], rowCount: 0 })
      },
    }
    const db = createPostgresDatabase(client)
    // Inner cleanup fails (broken) but outer fn swallows it and
    // returns normally: nested boundary must throw broken, not
    // return success to the outer transaction.
    await expect(
      db.transaction(async () => {
        await db
          .transaction(async () => {
            throw new Error('inner primary')
          })
          .catch(() => undefined)
        return 'outer-ok'
      }),
    ).rejects.toThrow('broken')
  })

  it('insertStatement returns DEFAULT VALUES rows and validates columns', () => {
    expect(insertStatement(users, {}, true).sql).toContain('DEFAULT VALUES RETURNING *')
    // Unknown columns are rejected before any SQL is built.
    expect(() => insertStatement(users, { 'x"y': 1 })).toThrow('Unknown column')
    expect(() => insertStatement(users, { naem: 'x' })).toThrow('Unknown column')
    // An explicit undefined is a present key stored as NULL.
    expect(insertStatement(users, { email: 'a@b.c', name: 'A', age: undefined }).sql).toContain(
      '"age"',
    )
    expect(insertStatement(users, { email: 'a@b.c', name: 'A', age: undefined }).params).toContain(
      null,
    )
    expect(updateStatement(users, { age: undefined, name: 'B' }).params).toEqual([null, 'B'])
    expect(typeof encodeCursor(10n)).toBe('string')
    expect(() => encodeCursor(new Uint8Array(1) as never)).toThrow('Invalid pagination cursor')
    expect(
      unjoinRow([users], {
        users__id: null,
        users__email: null,
        users__name: null,
        users__age: null,
        users__createdAt: null,
      }),
    ).toEqual({ users: null })
    // Bare-key rows are caller bugs, not all-NULL rows (F-13).
    expect(() => unjoinRow([users], { id: 1, email: 'a@b.c' })).toThrow('aliased keys')
    expect(() => updateStatement(users, { nope: 1 })).toThrow('Unknown column')
  })

  it('rejects Pool-shaped clients and forged null cursors (F-11/F-16)', () => {
    const pool = { query: () => Promise.resolve({ rows: [], rowCount: 0 }), totalCount: 1 }
    expect(() => createPostgresDatabase(pool as never)).toThrow('dedicated single-session')
    const forgedNull = Buffer.from(JSON.stringify({ v: null }), 'utf8').toString('base64url')
    expect(() => decodeCursor(forgedNull)).toThrow('Invalid pagination cursor')
  })

  it('unjoinRow with join specs keeps all-NULL inner/base rows', async () => {
    const flat = {
      users__id: 1,
      users__email: 'a@b.c',
      users__name: 'A',
      users__age: null,
      users__createdAt: 0,
      notes__id: null,
      notes__userId: null,
      notes__body: null,
    }
    const joined = unjoinRow([users, notes], flat, [
      { table: notes, kind: 'inner', on: onEq(notes.c.userId, users.c.id) },
    ])
    expect(joined.notes).toEqual({ id: null, userId: null, body: null })

    const { client } = scriptedClient([{ rows: [flat], rowCount: 1 }])
    const typed = createAsyncDb(createPostgresDatabase(client))
    const [row] = await typed
      .select(users)
      .joinAll(notes, onEq(notes.c.userId, users.c.id), 'inner')
    expect(row?.notes).toEqual({ id: null, userId: null, body: null })
  })

  it('failing scripted client: mid-transaction error rolls back; null rowCount reads as 0 (F-24)', async () => {
    const calls: Array<string> = []
    const failing: PostgresClient = {
      query: (text) => {
        calls.push(text)
        if (text.includes('INSERT')) return Promise.reject(new Error('insert boom'))
        return Promise.resolve({ rows: [], rowCount: null })
      },
    }
    const db = createPostgresDatabase(failing)
    await expect(
      db.transaction(async () => {
        await db.run('INSERT INTO t VALUES (?)', [1])
      }),
    ).rejects.toThrow('insert boom')
    expect(calls).toEqual(['BEGIN', 'INSERT INTO t VALUES ($1)', 'ROLLBACK'])
    const { client } = scriptedClient([{ rows: [], rowCount: null }])
    expect((await createPostgresDatabase(client).run('UPDATE t SET a = 1')).changes).toBe(0)
    // Padded cursors are non-canonical (F-11).
    const padded = `${Buffer.from(JSON.stringify({ v: 1, t: 'number' }), 'utf8').toString('base64url')}==`
    expect(() => decodeCursor(padded)).toThrow('Invalid pagination cursor')
  })
})
