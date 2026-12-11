import { describe, expect, it } from '@rstest/core'
import { createDb, type Database, eq, gt, migrate, migrationStatus, rollback } from '../src/index'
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
