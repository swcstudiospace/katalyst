import { describe, expect, it } from '@rstest/core'
import {
  createDb,
  type Database,
  eq,
  gt,
  inList,
  migrate,
  migrationStatus,
  onEq,
  rollback,
} from '../src/index'
import { fixtureMigrations, notes, users } from './fixtures'

/**
 * The database contract suite (SPE-47626): every `Database`
 * adapter must pass these exact tests — raw statements, the typed
 * layer, transactions and the migration runner. The embedded
 * SQLite adapter runs them here (memory + file); a hosted adapter
 * runs the same suite against itself.
 */
export function describeDatabaseContract(name: string, makeDb: () => Database): void {
  describe(`database contract: ${name}`, () => {
    it('runs parameterised statements: positional and named', () => {
      const db = makeDb()
      db.exec('CREATE TABLE kv (k TEXT PRIMARY KEY, v INTEGER NOT NULL)')
      expect(db.run('INSERT INTO kv (k, v) VALUES (?, ?)', ['a', 1]).changes).toBe(1)
      db.run('INSERT INTO kv (k, v) VALUES (@k, @v)', { '@k': 'b', '@v': 2 })
      expect(db.get('SELECT v FROM kv WHERE k = ?', ['a'])).toEqual({ v: 1 })
      expect(db.all('SELECT k FROM kv ORDER BY k')).toEqual([{ k: 'a' }, { k: 'b' }])
      expect(db.get('SELECT v FROM kv WHERE k = ?', ['missing'])).toBeUndefined()
      db.close()
    })

    it('commits transactions and rolls back on throw (incl. nesting)', () => {
      const db = makeDb()
      db.exec('CREATE TABLE t (n INTEGER)')
      db.transaction(() => {
        db.run('INSERT INTO t VALUES (1)')
        expect(() => {
          db.transaction(() => {
            db.run('INSERT INTO t VALUES (2)')
            throw new Error('inner failure')
          })
        }).toThrow('inner failure')
        db.run('INSERT INTO t VALUES (3)')
      })
      expect(db.all('SELECT n FROM t ORDER BY n')).toEqual([{ n: 1 }, { n: 3 }])
      expect(() => {
        db.transaction(() => {
          db.run('INSERT INTO t VALUES (4)')
          throw new Error('outer failure')
        })
      }).toThrow('outer failure')
      expect(db.all('SELECT n FROM t ORDER BY n')).toEqual([{ n: 1 }, { n: 3 }])
      db.close()
    })

    it('drives the typed layer end to end', () => {
      const db = makeDb()
      const typed = createDb(db)
      db.exec(users.createSql())
      db.exec(notes.createSql())

      const [ada] = typed
        .insert(users)
        .values({ email: 'ada@example.com', name: 'Ada', age: 36 })
        .returning()
      expect(ada?.id).toBe(1)
      expect(ada?.createdAt).toBe(0)
      typed
        .insert(users)
        .valuesMany([
          { email: 'grace@example.com', name: 'Grace', age: 45 },
          { email: 'alan@example.com', name: 'Alan' },
        ])
        .run()

      expect(typed.select(users).where(eq(users.c.email, 'grace@example.com')).get()?.name).toBe(
        'Grace',
      )
      expect(typed.select(users).where(gt(users.c.age, 40)).all()).toHaveLength(1)
      expect(
        typed
          .select(users)
          .orderBy(users.c.name, 'asc')
          .all()
          .map((row) => row.name),
      ).toEqual(['Ada', 'Alan', 'Grace'])

      const updated = typed
        .update(users)
        .set({ age: 37 })
        .where(eq(users.c.email, 'ada@example.com'))
        .run()
      expect(updated.changes).toBe(1)
      expect(typed.select(users).where(eq(users.c.email, 'ada@example.com')).get()?.age).toBe(37)

      typed.insert(notes).values({ userId: 1, body: 'first' }).run()
      expect(typed.select(notes).where(eq(notes.c.userId, 1)).all()).toHaveLength(1)
      expect(typed.delete(notes).where(eq(notes.c.userId, 1)).run().changes).toBe(1)
      expect(typed.select(notes).all()).toHaveLength(0)
      db.close()
    })

    it('refuses unscoped writes and leaves undefined patch keys alone (DB-02, DB-03)', () => {
      const db = makeDb()
      const typed = createDb(db)
      db.exec(users.createSql())
      typed
        .insert(users)
        .valuesMany([
          { email: 'ada@example.com', name: 'Ada', age: 36 },
          { email: 'grace@example.com', name: 'Grace', age: 45 },
        ])
        .run()

      // A missing tenant/id predicate must not rewrite or empty the table.
      expect(() => typed.update(users).set({ name: 'X' }).run()).toThrow(/where\(\)/)
      expect(() => typed.delete(users).run()).toThrow(/where\(\)/)
      expect(typed.select(users).all()).toHaveLength(2)

      // A partial patch skips undefined; only an explicit null clears a column.
      typed
        .update(users)
        .set({ name: 'Ada L.', age: undefined })
        .where(eq(users.c.email, 'ada@example.com'))
        .run()
      expect(typed.select(users).where(eq(users.c.email, 'ada@example.com')).get()).toMatchObject({
        name: 'Ada L.',
        age: 36,
      })
      typed.update(users).set({ age: null }).where(eq(users.c.email, 'ada@example.com')).run()
      expect(typed.select(users).where(eq(users.c.email, 'ada@example.com')).get()?.age).toBeNull()

      // Touching every row is possible, but only on purpose.
      expect(typed.update(users).set({ name: 'All' }).all().run().changes).toBe(2)
      expect(typed.delete(users).all().run().changes).toBe(2)
      expect(typed.select(users).all()).toHaveLength(0)
      db.close()
    })

    it('offset works without a limit on every dialect (DB-04)', () => {
      const db = makeDb()
      const typed = createDb(db)
      db.exec(users.createSql())
      typed
        .insert(users)
        .valuesMany([
          { email: 'a@example.com', name: 'A' },
          { email: 'b@example.com', name: 'B' },
          { email: 'c@example.com', name: 'C' },
        ])
        .run()
      expect(
        typed
          .select(users)
          .orderBy(users.c.name, 'asc')
          .offset(1)
          .all()
          .map((row) => row.name),
      ).toEqual(['B', 'C'])
      db.close()
    })

    it('counts, tests existence, and filters by list membership', () => {
      const db = makeDb()
      const typed = createDb(db)
      db.exec(users.createSql())
      typed
        .insert(users)
        .valuesMany([
          { email: 'a@example.com', name: 'A' },
          { email: 'b@example.com', name: 'B' },
          { email: 'c@example.com', name: 'C' },
        ])
        .run()
      expect(typed.select(users).count()).toBe(3)
      expect(typed.select(users).where(eq(users.c.name, 'B')).exists()).toBe(true)
      expect(typed.select(users).where(eq(users.c.name, 'ZZZ')).exists()).toBe(false)
      expect(
        typed
          .select(users)
          .where(inList(users.c.name, ['A', 'C']))
          .orderBy(users.c.name)
          .all()
          .map((row) => row.name),
      ).toEqual(['A', 'C'])
      expect(typed.select(users).where(inList(users.c.name, [])).all()).toEqual([])
      db.close()
    })

    it('joins tables and maps left-join misses to null', () => {
      const db = makeDb()
      const typed = createDb(db)
      db.exec(users.createSql())
      db.exec(notes.createSql())
      typed
        .insert(users)
        .valuesMany([
          { email: 'a@example.com', name: 'A' },
          { email: 'b@example.com', name: 'B' },
        ])
        .run()
      typed.insert(notes).values({ userId: 1, body: 'hello' }).run()

      const inner = typed
        .select(users)
        .innerJoin(notes, onEq(notes.c.userId, users.c.id))
        .orderBy(users.c.id)
        .all()
      expect(inner).toHaveLength(1)
      expect(inner[0]?.users.name).toBe('A')
      expect(inner[0]?.notes?.body).toBe('hello')

      const left = typed
        .select(users)
        .leftJoin(notes, onEq(notes.c.userId, users.c.id))
        .orderBy(users.c.id)
        .all()
      expect(left).toHaveLength(2)
      expect(left[0]?.notes?.body).toBe('hello')
      expect(left[1]?.users.name).toBe('B')
      expect(left[1]?.notes).toBeNull()
      expect(typed.select(users).leftJoin(notes, onEq(notes.c.userId, users.c.id)).count()).toBe(2)
      const ordered = typed
        .select(users)
        .orderBy(users.c.name, 'desc')
        .limit(1)
        .leftJoin(notes, onEq(notes.c.userId, users.c.id))
        .all()
      expect(ordered).toHaveLength(1)
      expect(ordered[0]?.users.name).toBe('B')
      expect(ordered[0]?.notes).toBeNull()
      const offset = typed
        .select(users)
        .orderBy(users.c.name, 'asc')
        .offset(1)
        .limit(1)
        .leftJoin(notes, onEq(notes.c.userId, users.c.id))
        .all()
      expect(offset).toHaveLength(1)
      expect(offset[0]?.users.name).toBe('B')
      db.close()
    })

    it('paginates by keyset cursor without drift or repeats', () => {
      const db = makeDb()
      const typed = createDb(db)
      db.exec(users.createSql())
      for (let n = 1; n <= 7; n += 1) {
        typed
          .insert(users)
          .values({ email: `u${n}@example.com`, name: `U${n}` })
          .run()
      }
      const seen: Array<number> = []
      let cursor: string | undefined
      for (let page = 0; page < 10; page += 1) {
        const result = typed
          .select(users)
          .paginate(users.c.id, { limit: 3, ...(cursor ? { after: cursor } : {}) })
        seen.push(...result.rows.map((row) => row.id))
        if (result.nextCursor === null) {
          break
        }
        cursor = result.nextCursor
      }
      expect(seen).toEqual([1, 2, 3, 4, 5, 6, 7])
      const desc = typed.select(users).paginate(users.c.id, { limit: 2, direction: 'desc' })
      expect(desc.rows.map((row) => row.id)).toEqual([7, 6])
      expect(desc.nextCursor).not.toBeNull()
      expect(() =>
        typed.select(users).paginate(users.c.id, { limit: 2, after: 'not-a-cursor' }),
      ).toThrow('Invalid pagination cursor')
      db.close()
    })

    it('valuesMany run() sums changes; crafted qualified is rebuilt/rejected (F-16/F-19)', () => {
      const db = makeDb()
      const typed = createDb(db)
      db.exec(users.createSql())
      const result = typed
        .insert(users)
        .valuesMany([
          { email: 'a@example.com', name: 'A' },
          { email: 'b@example.com', name: 'B' },
        ])
        .run()
      expect(result.changes).toBe(2)
      const crafted = {
        table: 'users',
        name: 'id',
        qualified: '"users"."id" = ? OR 1=1 --',
      } as unknown as typeof users.c.id
      expect(eq(crafted, 1).sql).toBe('"users"."id" = ?')
      expect(onEq(crafted, users.c.id).sql).toBe('"users"."id" = "users"."id"')
      const onlyQualified = {
        qualified: '"users"."id" = ? OR 1=1 --',
      } as unknown as typeof users.c.id
      expect(() => eq(onlyQualified, 1)).toThrow('Invalid column reference')
      expect(() => inList(onlyQualified, [1])).toThrow('Invalid column reference')
      db.close()
    })

    it('migrates from empty, idempotently, and rolls back step by step', () => {
      const db = makeDb()
      expect(migrate(db, fixtureMigrations).applied).toEqual(['0001', '0002', '0003'])
      expect(migrate(db, fixtureMigrations).applied).toEqual([])
      expect(migrationStatus(db, fixtureMigrations)).toEqual([
        { id: '0001', name: 'create-users', applied: true, checksumOk: true },
        { id: '0002', name: 'create-notes', applied: true, checksumOk: true },
        { id: '0003', name: 'users-bio', applied: true, checksumOk: true },
      ])
      const typed = createDb(db)
      typed.insert(users).values({ email: 'a@b.c', name: 'A' }).run()

      expect(rollback(db, fixtureMigrations, 1).rolledBack).toEqual(['0003'])
      const columns = db.all<{ name: string }>('PRAGMA table_info("users")').map((row) => row.name)
      expect(columns).not.toContain('bio')
      expect(rollback(db, fixtureMigrations, 2).rolledBack).toEqual(['0002', '0001'])
      const tables = db.all<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('users', 'notes')",
      )
      expect(tables).toEqual([])
      db.close()
    })
  })
}
