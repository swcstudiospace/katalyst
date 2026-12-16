import { describe, expect, it } from '@rstest/core'
import {
  createAsyncDb,
  createPostgresDatabase,
  eq,
  type PostgresClient,
  toPostgresPlaceholders,
} from '../src/index'
import { users } from './fixtures'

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
  it('translates ? positions to $n in order', () => {
    expect(toPostgresPlaceholders('SELECT * FROM t WHERE a = ? AND b = ?')).toBe(
      'SELECT * FROM t WHERE a = $1 AND b = $2',
    )
    expect(toPostgresPlaceholders('SELECT 1')).toBe('SELECT 1')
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
      { rows: [{ id: 7, email: 'x@y.z', name: 'X', age: null, createdAt: 0 }], rowCount: 1 },
    ])
    const typed = createAsyncDb(createPostgresDatabase(client))
    const [stored] = await typed.insert(users).values({ email: 'x@y.z', name: 'X' }).returning()
    expect(stored?.id).toBe(7)
    expect(calls[0]?.text).toContain('RETURNING *')
    expect(calls[0]?.params).toEqual(['x@y.z', 'X'])
  })
})
