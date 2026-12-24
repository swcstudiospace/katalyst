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
 * reverse. Apply-once across runners requires `transaction` to
 * serialize writers (the SQLite adapter uses `BEGIN IMMEDIATE`);
 * an adapter with deferred transactions can let two runners enter
 * `up()`, in which case the ledger primary-key backstop below
 * treats the colliding INSERT (after that transaction rolls back)
 * as already-applied.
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
  // An empty recorded value matches nothing: it must never be
  // accepted via an accidental `acceptedChecksums: ['']`.
  if (recorded === '') {
    return false
  }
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
 * Structured driver codes only — never free-text substrings, so a
 * user migration whose SQL or message merely mentions "busy",
 * "locked" or "duplicate key" is not misclassified. Covers
 * node:sqlite (`errcode`, incl. extended codes), Postgres
 * (SQLSTATE `code`) and MySQL (`errno`/`code`).
 */
function errorCodes(error: unknown): Array<string | number> {
  if (!(error instanceof Error)) {
    return []
  }
  const e = error as { code?: unknown; errcode?: unknown; errno?: unknown }
  const codes: Array<string | number> = []
  for (const value of [e.code, e.errcode, e.errno]) {
    if (typeof value === 'string' || typeof value === 'number') {
      codes.push(value)
    }
  }
  return codes
}

function isBusyError(error: unknown): boolean {
  for (const code of errorCodes(error)) {
    if (code === 'SQLITE_BUSY' || code === 'SQLITE_LOCKED' || code === '55P03') {
      return true
    }
    // SQLite primary result codes 5 (BUSY) / 6 (LOCKED), also the
    // low byte of extended codes (e.g. BUSY_SNAPSHOT).
    if (typeof code === 'number' && ((code & 0xff) === 5 || (code & 0xff) === 6)) {
      return true
    }
  }
  return false
}

function isUniqueViolation(error: unknown): boolean {
  for (const code of errorCodes(error)) {
    if (code === '23505' || code === 'ER_DUP_ENTRY' || code === 1062) {
      return true
    }
    // SQLite extended codes: 1555 (CONSTRAINT_PRIMARYKEY),
    // 2067 (CONSTRAINT_UNIQUE); bare 19 also covers FK/NOT NULL.
    if (code === 1555 || code === 2067) {
      return true
    }
  }
  return false
}

function busyMigrationError(error: unknown): MigrationError {
  const detail = error instanceof Error ? error.message : String(error)
  return new MigrationError(
    'migration_busy',
    `Database stayed locked by another writer past the busy timeout — retry the migration: ${detail}`,
  )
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
  const outdated: Array<[migration: Migration, recorded: string, checksum: string]> = []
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
    const checksum = migrationChecksum(migration)
    if (checksum !== row.checksum) {
      outdated.push([migration, row.checksum, checksum])
    }
  }
  if (outdated.length > 0) {
    // Adopt every outdated row in ONE transaction: a failure on any
    // row rolls the whole adoption back, so a failed migrate never
    // leaves the ledger half-adopted. Each row is conditional on the
    // value just read; a bounded retry re-reads and re-validates, so
    // a concurrent legitimate adoption (to this checksum, or to
    // another value this runner accepts) is adopted from, while a
    // move to a divergent value — or a concurrent adoption to a
    // different revision this runner does not accept — fails loudly
    // with nothing moved.
    try {
      db.transaction(() => {
        for (const [migration, , checksum] of outdated) {
          for (let attempt = 0; attempt < 3; attempt++) {
            const row = db.get<LedgerRow>(
              `SELECT checksum FROM "${LEDGER}" WHERE id = ?`,
              [migration.id],
            )
            if (row === undefined) {
              throw new MigrationError(
                'migration_ledger_missing',
                `Migration ${migration.id} ledger row disappeared during checksum adoption`,
              )
            }
            if (row.checksum === checksum) {
              break
            }
            if (!matchesLedger(migration, row.checksum)) {
              throw new MigrationChecksumError(migration.id)
            }
            const moved = db.run(
              `UPDATE "${LEDGER}" SET checksum = ? WHERE id = ? AND checksum = ?`,
              [checksum, migration.id, row.checksum],
            )
            if (moved.changes !== 0) {
              break
            }
            // Rewritten between SELECT and UPDATE: loop re-reads and
            // re-validates the value now present.
          }
          // Exhausting the bounded retry without landing on
          // `checksum` means the row kept moving under us.
          const settled = db.get<LedgerRow>(
            `SELECT checksum FROM "${LEDGER}" WHERE id = ?`,
            [migration.id],
          )
          if (settled?.checksum !== checksum) {
            if (settled === undefined) {
              throw new MigrationError(
                'migration_ledger_missing',
                `Migration ${migration.id} ledger row disappeared during checksum adoption`,
              )
            }
            // The retry loop above breaks only on success or on
            // `checksum`; reaching here with an acceptable value
            // means attempts ran out while it kept moving.
            throw new MigrationChecksumError(migration.id)
          }
        }
      })
    } catch (error) {
      if (isBusyError(error)) {
        throw busyMigrationError(error)
      }
      throw error
    }
  }
  const appliedIds = new Set(applied.map((row) => row.id))
  const pending = migrations
    .filter((migration) => !appliedIds.has(migration.id))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const now = options?.now ?? (() => new Date())
  const appliedNow: Array<string> = []
  for (const migration of pending) {
    let ran: boolean
    // Set only around the ledger INSERT: a unique violation from
    // `up()` (user tables) must never be swallowed as a concurrent
    // ledger-row collision.
    let insertingLedgerRow = false
    try {
      ran = db.transaction(() => {
        // Another runner may have applied it since the snapshot above.
        const row = db.get<LedgerRow>(`SELECT checksum FROM "${LEDGER}" WHERE id = ?`, [
          migration.id,
        ])
        if (row !== undefined) {
          if (!matchesLedger(migration, row.checksum)) {
            throw new MigrationChecksumError(migration.id)
          }
          return false
        }
        migration.up(db)
        insertingLedgerRow = true
        db.run(`INSERT INTO "${LEDGER}" (id, name, checksum, applied_at) VALUES (?, ?, ?, ?)`, [
          migration.id,
          migration.name,
          migrationChecksum(migration),
          now().toISOString(),
        ])
        return true
      })
    } catch (error) {
      if (isBusyError(error)) {
        throw busyMigrationError(error)
      }
      if (insertingLedgerRow && isUniqueViolation(error)) {
        // A concurrent runner committed this ledger row between our
        // SELECT and INSERT (possible when `transaction` does not
        // serialize writers upfront). Our transaction has rolled
        // back, so `up()` here did not take effect; if the row now
        // present validates, this is a clean already-applied no-op
        // instead of a raw primary-key driver error.
        const row = db.get<LedgerRow>(`SELECT checksum FROM "${LEDGER}" WHERE id = ?`, [
          migration.id,
        ])
        if (row !== undefined) {
          if (!matchesLedger(migration, row.checksum)) {
            throw new MigrationChecksumError(migration.id)
          }
          continue
        }
      }
      throw error
    }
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
    let ran: boolean
    try {
      ran = db.transaction(() => {
        // Another runner may have rolled it back (or rewritten its
      // checksum) since the snapshot above: re-read and re-validate
      // the row actually present, and only roll back while it is
      // still the newest applied row.
      const current = db.get<LedgerRow>(
        `SELECT checksum FROM "${LEDGER}" WHERE id = ?`,
        [row.id],
      )
      if (current === undefined) {
        return false
      }
      if (!matchesLedger(migration, current.checksum)) {
        throw new MigrationChecksumError(row.id)
      }
      const newest = db.get<LedgerRow>(
        `SELECT id FROM "${LEDGER}" ORDER BY id DESC LIMIT 1`,
      )
      if (newest?.id !== row.id) {
        // Superseded by a newer row since the snapshot (or a
        // concurrent rollback raced us): fail loudly instead of
        // silently rolling back fewer steps than requested.
        throw new MigrationError(
          'migration_rollback_raced',
          `Rollback of ${row.id} raced a concurrent change to the ledger — retry the rollback`,
        )
      }
      // Adopt a legacy/accepted checksum to the current one in this
      // transaction before deleting the row, so an accepted value is
      // never rolled back without an adoption audit (the UPDATE and
      // DELETE commit or roll back together).
      const currentChecksum = migrationChecksum(migration)
      if (current.checksum !== currentChecksum) {
        db.run(`UPDATE "${LEDGER}" SET checksum = ? WHERE id = ? AND checksum = ?`, [
          currentChecksum,
          row.id,
          current.checksum,
        ])
      }
      migration.down(db)
      db.run(`DELETE FROM "${LEDGER}" WHERE id = ?`, [row.id])
      return true
      })
    } catch (error) {
      if (isBusyError(error)) throw busyMigrationError(error)
      throw error
    }
    if (!ran) {
      throw new MigrationError(
        'migration_rollback_raced',
        `Rollback of ${row.id} raced a concurrent change to the ledger — retry the rollback`,
      )
    }
    rolledBack.push(row.id)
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
