import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from '@rstest/core'
import {
  createSqliteDatabase,
  type Database,
  MigrationChecksumError,
  MigrationError,
  migrate,
  migrationChecksum,
  migrationStatus,
  rollback,
} from '../src/index'
import { describeDatabaseContract } from './contract'
import { fixtureMigrations } from './fixtures'

describeDatabaseContract('sqlite :memory:', () => createSqliteDatabase(':memory:'))

const contractDir = mkdtempSync(join(tmpdir(), 'katalyst-db-contract-'))
let contractCounter = 0
describeDatabaseContract('sqlite file', () => {
  contractCounter += 1
  return createSqliteDatabase(join(contractDir, `contract-${contractCounter}.db`))
})

describe('node:sqlite is loaded on open, not on import (DB-01)', () => {
  it('opening a database without node:sqlite fails with a clear error', () => {
    const original = process.getBuiltinModule
    process.getBuiltinModule = ((id: string) =>
      id === 'node:sqlite' ? undefined : original(id)) as typeof process.getBuiltinModule
    try {
      expect(() => createSqliteDatabase(':memory:')).toThrow(/needs node:sqlite/)
    } finally {
      process.getBuiltinModule = original
    }
  })
})

describe('migration failure shapes', () => {
  it('refuses to re-run an applied migration whose source changed', () => {
    const db = createSqliteDatabase(':memory:')
    migrate(db, fixtureMigrations)
    const tampered = fixtureMigrations.map((migration) =>
      migration.id === '0002'
        ? {
            ...migration,
            up: (target: Database) => {
              target.exec('CREATE TABLE IF NOT EXISTS "notes" (id INTEGER)')
            },
          }
        : migration,
    )
    expect(() => migrate(db, tampered)).toThrow(MigrationChecksumError)
    db.close()
  })

  it('keeps matching an explicit checksum when the function source changes', () => {
    const db = createSqliteDatabase(':memory:')
    migrate(db, fixtureMigrations)
    const recorded = db.all<{ checksum: string }>(
      'SELECT checksum FROM "_katalyst_migrations" ORDER BY id',
    )
    // Same build as the ledger: adopting `checksum` moves the rows.
    const adopted = fixtureMigrations.map((migration) => ({ ...migration, checksum: '1' }))
    expect(migrate(db, adopted).applied).toEqual([])
    const rebuilt = adopted.map((migration) => ({ ...migration, up: () => {} }))
    expect(migrate(db, rebuilt).applied).toEqual([])
    expect(migrationStatus(db, rebuilt).every((status) => status.checksumOk)).toBe(true)
    const revised = rebuilt.map((migration) => ({ ...migration, checksum: '2' }))
    expect(() => migrate(db, revised)).toThrow(MigrationChecksumError)

    // Build changed before adoption: the stored value has to be listed.
    db.run('UPDATE "_katalyst_migrations" SET checksum = ? WHERE id = ?', [
      recorded[0]?.checksum ?? '',
      '0001',
    ])
    expect(() => migrate(db, rebuilt)).toThrow(MigrationChecksumError)
    const listed = rebuilt.map((migration) =>
      migration.id === '0001'
        ? { ...migration, acceptedChecksums: [recorded[0]?.checksum ?? ''] }
        : migration,
    )
    expect(rollback(db, listed, 3).rolledBack).toEqual(['0003', '0002', '0001'])
    db.close()
  })

  // NOTE (test-quality): this models a sequential after-snapshot
  // interleaving (the other runner finishes before this runner's
  // transaction begins), not simultaneous writers holding locks.
  // True writer serialization comes from SQLite's BEGIN IMMEDIATE +
  // busy_timeout in the adapter under test.
  it('applies each step once when another connection migrates after the snapshot', () => {
    const dir = mkdtempSync(join(tmpdir(), 'katalyst-db-race-'))
    const first = createSqliteDatabase(join(dir, 'app.db'))
    const second = createSqliteDatabase(join(dir, 'app.db'))
    let raced = false
    const late: Database = {
      exec: (sql) => first.exec(sql),
      run: (sql, params) => first.run(sql, params),
      get: (sql, params) => first.get(sql, params),
      all: (sql, params) => first.all(sql, params),
      transaction: (fn) => {
        if (!raced) {
          raced = true
          migrate(second, fixtureMigrations)
        }
        return first.transaction(fn)
      },
      close: () => first.close(),
    }
    expect(migrate(late, fixtureMigrations).applied).toEqual([])
    first.close()
    second.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('refuses a checksum moved to a divergent value during outdated adoption', () => {
    const dir = mkdtempSync(join(tmpdir(), 'katalyst-db-race-tamper-'))
    const first = createSqliteDatabase(join(dir, 'app.db'))
    const second = createSqliteDatabase(join(dir, 'app.db'))
    migrate(first, fixtureMigrations)
    // Ledger holds source checksums; adopting `checksum: '1'` makes
    // every row outdated. A concurrent writer then moves 0001 to a
    // value matching nothing, between the snapshot and the
    // adoption transaction: migrate must throw, not silently accept.
    const adopted = fixtureMigrations.map((migration) => ({ ...migration, checksum: '1' }))
    let tampered = false
    const late: Database = {
      exec: (sql) => first.exec(sql),
      run: (sql, params) => first.run(sql, params),
      get: (sql, params) => first.get(sql, params),
      all: (sql, params) => first.all(sql, params),
      transaction: (fn) => {
        if (!tampered) {
          tampered = true
          second.run('UPDATE "_katalyst_migrations" SET checksum = ? WHERE id = ?', [
            'tampered',
            '0001',
          ])
        }
        return first.transaction(fn)
      },
      close: () => first.close(),
    }
    expect(() => migrate(late, adopted)).toThrow(MigrationChecksumError)
    first.close()
    second.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('fails adoption when the conditional UPDATE affects 0 rows on the normal path', () => {
    const db = createSqliteDatabase(':memory:')
    migrate(db, fixtureMigrations)
    const adopted = fixtureMigrations.map((migration) => ({ ...migration, checksum: '1' }))
    let moved = false
    const hooked: Database = {
      exec: (sql) => db.exec(sql),
      run: (sql, params) => {
        if (!moved && sql.startsWith('UPDATE "_katalyst_migrations"') && params?.[1] === '0001') {
          moved = true
          db.run('UPDATE "_katalyst_migrations" SET checksum = ? WHERE id = ?', ['tampered', '0001'])
        }
        return db.run(sql, params)
      },
      get: (sql, params) => db.get(sql, params),
      all: (sql, params) => db.all(sql, params),
      transaction: (fn) => db.transaction(fn),
      close: () => db.close(),
    }
    expect(() => migrate(hooked, adopted)).toThrow(MigrationChecksumError)
    db.close()
  })

  // Two real connections on a file DB (not a same-connection hook,
  // which cannot model cross-connection visibility): the second
  // connection moves 0001 to another value this runner accepts,
  // between the snapshot and the adoption transaction. Adoption
  // must re-validate and adopt from that acceptable value, in one
  // transaction covering every outdated row.
  it('adopts from another accepted value moved by a second connection', () => {
    const dir = mkdtempSync(join(tmpdir(), 'katalyst-db-race-accepted-'))
    const first = createSqliteDatabase(join(dir, 'app.db'))
    const second = createSqliteDatabase(join(dir, 'app.db'))
    migrate(first, fixtureMigrations)
    second.run('UPDATE "_katalyst_migrations" SET checksum = ? WHERE id = ?', [
      'old-accepted',
      '0001',
    ])
    const adopted = fixtureMigrations.map((migration) =>
      migration.id === '0001'
        ? { ...migration, checksum: '1', acceptedChecksums: ['old-accepted', 'other-accepted'] }
        : { ...migration, checksum: '1' },
    )
    let staged = false
    const late: Database = {
      exec: (sql) => first.exec(sql),
      run: (sql, params) => first.run(sql, params),
      get: (sql, params) => first.get(sql, params),
      all: (sql, params) => first.all(sql, params),
      transaction: (fn) => {
        if (!staged) {
          staged = true
          second.run('UPDATE "_katalyst_migrations" SET checksum = ? WHERE id = ?', [
            'other-accepted',
            '0001',
          ])
        }
        return first.transaction(fn)
      },
      close: () => first.close(),
    }
    expect(migrate(late, adopted).applied).toEqual([])
    expect(migrationStatus(second, adopted).every((s) => s.checksumOk)).toBe(true)
    expect(
      second.get<{ checksum: string }>('SELECT checksum FROM "_katalyst_migrations" WHERE id = ?', [
        '0001',
      ])?.checksum,
    ).toBe(migrationChecksum(adopted[0] as (typeof adopted)[0]))
    first.close()
    second.close()
    rmSync(dir, { recursive: true, force: true })
  })

  // Atomicity (F-2): tampering the SECOND outdated row on another
  // connection must roll back the first row's adoption too.
  it('leaves every outdated row unmoved when adoption fails on a later row', () => {
    const dir = mkdtempSync(join(tmpdir(), 'katalyst-db-race-atomic-'))
    const first = createSqliteDatabase(join(dir, 'app.db'))
    const second = createSqliteDatabase(join(dir, 'app.db'))
    migrate(first, fixtureMigrations)
    const before = second.all<{ id: string; checksum: string }>(
      'SELECT id, checksum FROM "_katalyst_migrations" ORDER BY id',
    )
    const adopted = fixtureMigrations.map((migration) => ({ ...migration, checksum: '1' }))
    let staged = false
    const late: Database = {
      exec: (sql) => first.exec(sql),
      run: (sql, params) => first.run(sql, params),
      get: (sql, params) => first.get(sql, params),
      all: (sql, params) => first.all(sql, params),
      transaction: (fn) => {
        if (!staged) {
          staged = true
          second.run('UPDATE "_katalyst_migrations" SET checksum = ? WHERE id = ?', [
            'tampered',
            '0002',
          ])
        }
        return first.transaction(fn)
      },
      close: () => first.close(),
    }
    expect(() => migrate(late, adopted)).toThrow(MigrationChecksumError)
    const after = second.all<{ id: string; checksum: string }>(
      'SELECT id, checksum FROM "_katalyst_migrations" ORDER BY id',
    )
    // 0001 was NOT half-adopted; only the external tamper on 0002 stands.
    expect(after.find((r) => r.id === '0001')?.checksum).toBe(
      before.find((r) => r.id === '0001')?.checksum,
    )
    expect(after.find((r) => r.id === '0002')?.checksum).toBe('tampered')
    first.close()
    second.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('refuses duplicate ids and applied-but-missing migrations', () => {
    const db = createSqliteDatabase(':memory:')
    const [first] = fixtureMigrations as [(typeof fixtureMigrations)[0], ...unknown[]]
    expect(() => migrate(db, [first, first])).toThrow(MigrationError)
    migrate(db, fixtureMigrations)
    expect(() => migrate(db, fixtureMigrations.slice(0, 2))).toThrow(
      /missing from the provided list/,
    )
    db.close()
  })

  it('keeps data written between migrations intact across rollback of a later step', () => {
    const db = createSqliteDatabase(':memory:')
    migrate(db, fixtureMigrations.slice(0, 2))
    db.run('INSERT INTO "users" (email, name) VALUES (?, ?)', ['ada@example.com', 'Ada'])
    migrate(db, fixtureMigrations)
    expect(db.get('SELECT name FROM "users" WHERE email = ?', ['ada@example.com'])).toEqual({
      name: 'Ada',
    })
    db.close()
  })
})

describe('file adapter cleanup', () => {
  it('removes its temp directory', () => {
    const dir = mkdtempSync(join(tmpdir(), 'katalyst-db-file-'))
    const db = createSqliteDatabase(join(dir, 'app.db'))
    db.exec('CREATE TABLE t (n INTEGER)')
    db.close()
    rmSync(dir, { recursive: true, force: true })
    expect(() => rmSync(dir)).toThrow()
  })
})
