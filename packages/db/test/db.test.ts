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
