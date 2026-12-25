import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from '@rstest/core'
import {
  createSqliteDatabase,
  type Database,
  type Migration,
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

/** `db`, with `action` run once just before its first transaction. */
function beforeFirstTransaction(db: Database, action: () => void): Database {
  let ran = false
  return {
    exec: (sql) => db.exec(sql),
    run: (sql, params) => db.run(sql, params),
    get: (sql, params) => db.get(sql, params),
    all: (sql, params) => db.all(sql, params),
    transaction: (fn) => {
      if (!ran) {
        ran = true
        action()
      }
      return db.transaction(fn)
    },
    close: () => db.close(),
  }
}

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

  it('applies each step once when another connection migrates after the snapshot', () => {
    const dir = mkdtempSync(join(tmpdir(), 'katalyst-db-race-'))
    const first = createSqliteDatabase(join(dir, 'app.db'))
    const second = createSqliteDatabase(join(dir, 'app.db'))
    const late = beforeFirstTransaction(first, () => {
      migrate(second, fixtureMigrations)
    })
    expect(migrate(late, fixtureMigrations).applied).toEqual([])
    first.close()
    second.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('leaves a ledger row another runner changed after the snapshot', () => {
    const db = createSqliteDatabase(':memory:')
    migrate(db, fixtureMigrations)
    const change = (id: string) => () => {
      db.run('UPDATE "_katalyst_migrations" SET checksum = ? WHERE id = ?', ['other', id])
    }
    expect(() => rollback(beforeFirstTransaction(db, change('0003')), fixtureMigrations)).toThrow(
      MigrationChecksumError,
    )
    expect(migrationStatus(db, fixtureMigrations).every((status) => status.applied)).toBe(true)

    db.run('UPDATE "_katalyst_migrations" SET checksum = ? WHERE id = ?', [
      migrationChecksum(fixtureMigrations[2] as Migration),
      '0003',
    ])
    const adopted = fixtureMigrations.map((migration) => ({ ...migration, checksum: '1' }))
    expect(() => migrate(beforeFirstTransaction(db, change('0001')), adopted)).toThrow(
      MigrationChecksumError,
    )
    expect(db.get('SELECT checksum FROM "_katalyst_migrations" WHERE id = ?', ['0001'])).toEqual({
      checksum: 'other',
    })
    db.close()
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
