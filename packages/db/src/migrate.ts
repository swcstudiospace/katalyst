import { createHash } from 'node:crypto'
import type { Database } from './index'

/**
 * Migrations (SPE-47626): ordered, checksummed, idempotent.
 *
 * A migration is code (`up`/`down` functions over the `Database`
 * interface), identified by a sortable `id`. Applied migrations
 * are recorded in `_katalyst_migrations` with a SHA-256 checksum
 * of the migration's explicit `checksum` revision, or of its
 * function source when it has none; re-running `migrate` verifies
 * every recorded checksum before applying anything new, so editing
 * an already-applied migration is a loud error, not silent drift.
 * Each migration applies inside its own transaction, which
 * re-reads the ledger so that concurrent runners apply a step only
 * once, and `rollback` unwinds the most recent applied steps in
 * reverse.
 */
export interface Migration {
  /** Sortable identifier, e.g. '0001'. Unique within the list. */
  id: string
  name: string
  up(db: Database): void
  down(db: Database): void
  /**
   * Stable revision of this migration, e.g. its SQL text or '1'.
   * Without it the checksum hashes the source of `up`/`down`, which
   * a bundler, minifier or compiler upgrade can change. A ledger row
   * still matching the source hash is moved to this revision by
   * `migrate`.
   */
  checksum?: string
  /**
   * Ledger checksums, recorded by earlier builds, to accept for this
   * migration when `checksum` is set and the source hash no longer
   * matches.
   */
  acceptedChecksums?: ReadonlyArray<string>
}

export class MigrationError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'MigrationError'
    this.code = code
  }
}

export class MigrationChecksumError extends MigrationError {
  readonly migrationId: string

  constructor(migrationId: string) {
    super(
      'migration_checksum_mismatch',
      `Migration ${migrationId} was already applied with a different checksum — an applied migration must never be edited; add a new one`,
    )
    this.name = 'MigrationChecksumError'
    this.migrationId = migrationId
  }
}

const LEDGER = '_katalyst_migrations'

interface LedgerRow extends Record<string, unknown> {
  id: string
  name: string
  checksum: string
  applied_at: string
}

function sourceChecksum(migration: Migration): string {
  return createHash('sha256')
    .update(migration.id)
    .update('\0')
    .update(migration.name)
    .update('\0')
    .update(migration.up.toString())
    .update('\0')
    .update(migration.down.toString())
    .digest('hex')
}

/** The checksum recorded when this migration is applied. */
export function migrationChecksum(migration: Migration): string {
  if (migration.checksum === undefined) {
    return sourceChecksum(migration)
  }
  return createHash('sha256')
    .update(migration.id)
    .update('\0')
    .update(migration.name)
    .update('\0')
    .update(migration.checksum)
    .digest('hex')
}

function matchesLedger(migration: Migration, recorded: string): boolean {
  if (recorded === migrationChecksum(migration)) {
    return true
  }
  return (
    migration.checksum !== undefined &&
    (recorded === sourceChecksum(migration) ||
      migration.acceptedChecksums?.includes(recorded) === true)
  )
}

/**
 * Re-read one ledger row, inside a transaction: another runner may have
 * changed it since the caller's snapshot. False when the row is gone.
 */
function isRecorded(db: Database, migration: Migration): boolean {
  const row = db.get<LedgerRow>(`SELECT checksum FROM "${LEDGER}" WHERE id = ?`, [migration.id])
  if (row === undefined) {
    return false
  }
  if (!matchesLedger(migration, row.checksum)) {
    throw new MigrationChecksumError(migration.id)
  }
  return true
}

function ensureLedger(db: Database): void {
  db.exec(
    `CREATE TABLE IF NOT EXISTS "${LEDGER}" (id TEXT PRIMARY KEY, name TEXT NOT NULL, checksum TEXT NOT NULL, applied_at TEXT NOT NULL)`,
  )
}

function appliedRows(db: Database): Array<LedgerRow> {
  ensureLedger(db)
  return db.all<LedgerRow>(`SELECT id, name, checksum, applied_at FROM "${LEDGER}" ORDER BY id`)
}

function indexMigrations(migrations: ReadonlyArray<Migration>): Map<string, Migration> {
  const byId = new Map<string, Migration>()
  for (const migration of migrations) {
    if (byId.has(migration.id)) {
      throw new MigrationError('migration_duplicate_id', `Duplicate migration id ${migration.id}`)
    }
    byId.set(migration.id, migration)
  }
  return byId
}

/**
 * Apply every pending migration in id order. Idempotent: a second
 * run applies nothing. Throws `MigrationChecksumError` if an
 * applied migration's source changed, and `MigrationError` if the
 * database records an applied migration the list no longer has.
 */
export function migrate(
  db: Database,
  migrations: ReadonlyArray<Migration>,
  options?: { now?: () => Date },
): { applied: Array<string> } {
  const byId = indexMigrations(migrations)
  const applied = appliedRows(db)
  const outdated: Array<Migration> = []
  for (const row of applied) {
    const migration = byId.get(row.id)
    if (migration === undefined) {
      throw new MigrationError(
        'migration_missing',
        `Migration ${row.id} (${row.name}) is applied in the database but missing from the provided list`,
      )
    }
    if (!matchesLedger(migration, row.checksum)) {
      throw new MigrationChecksumError(row.id)
    }
    if (migrationChecksum(migration) !== row.checksum) {
      outdated.push(migration)
    }
  }
  for (const migration of outdated) {
    db.transaction(() => {
      if (isRecorded(db, migration)) {
        db.run(`UPDATE "${LEDGER}" SET checksum = ? WHERE id = ?`, [
          migrationChecksum(migration),
          migration.id,
        ])
      }
    })
  }
  const appliedIds = new Set(applied.map((row) => row.id))
  const pending = migrations
    .filter((migration) => !appliedIds.has(migration.id))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const now = options?.now ?? (() => new Date())
  const appliedNow: Array<string> = []
  for (const migration of pending) {
    const ran = db.transaction(() => {
      if (isRecorded(db, migration)) {
        return false
      }
      migration.up(db)
      db.run(`INSERT INTO "${LEDGER}" (id, name, checksum, applied_at) VALUES (?, ?, ?, ?)`, [
        migration.id,
        migration.name,
        migrationChecksum(migration),
        now().toISOString(),
      ])
      return true
    })
    if (ran) {
      appliedNow.push(migration.id)
    }
  }
  return { applied: appliedNow }
}

/** Roll back the most recent `steps` applied migrations, newest first. */
export function rollback(
  db: Database,
  migrations: ReadonlyArray<Migration>,
  steps = 1,
): { rolledBack: Array<string> } {
  const byId = indexMigrations(migrations)
  const applied = appliedRows(db)
  const targets = applied.slice(-steps).reverse()
  const rolledBack: Array<string> = []
  for (const row of targets) {
    const migration = byId.get(row.id)
    if (migration === undefined) {
      throw new MigrationError(
        'migration_missing',
        `Migration ${row.id} (${row.name}) is applied in the database but missing from the provided list`,
      )
    }
    if (!matchesLedger(migration, row.checksum)) {
      throw new MigrationChecksumError(row.id)
    }
    const ran = db.transaction(() => {
      if (!isRecorded(db, migration)) {
        return false
      }
      migration.down(db)
      db.run(`DELETE FROM "${LEDGER}" WHERE id = ?`, [row.id])
      return true
    })
    if (ran) {
      rolledBack.push(row.id)
    }
  }
  return { rolledBack }
}

export interface MigrationStatus {
  id: string
  name: string
  applied: boolean
  checksumOk: boolean
}

export function migrationStatus(
  db: Database,
  migrations: ReadonlyArray<Migration>,
): Array<MigrationStatus> {
  const applied = new Map(appliedRows(db).map((row) => [row.id, row]))
  return migrations.map((migration) => {
    const row = applied.get(migration.id)
    return {
      id: migration.id,
      name: migration.name,
      applied: row !== undefined,
      checksumOk: row === undefined || matchesLedger(migration, row.checksum),
    }
  })
}
