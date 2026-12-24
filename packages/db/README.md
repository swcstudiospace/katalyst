# @swcstudio/db

Database access, a typed schema/query layer, and migrations for
Katalyst (SPE-47626).

## The adapter

`Database` is the whole adapter surface — `exec`, parameterised
`run`/`get`/`all`, `transaction`, `close`. The embedded adapter is
SQLite via **`node:sqlite`** (`createSqliteDatabase`, file path or
`:memory:`), chosen on evidence (recorded in `docs/DECISIONS.md`):
it is built into both runtimes of record (Node ≥ 22.5 and Deno),
needs no native build and no registry dependency, and behaves
identically in CI, the server template and the reference app. The
Deno leg of the contract (`deno/contract.ts`) runs in the package
test script as the standing proof. A hosted-database adapter
implements the same interface and must pass the same contract
suite (`test/contract.ts`).

```ts
import { createSqliteDatabase } from '@swcstudio/db'

const db = createSqliteDatabase(':memory:')
db.exec('CREATE TABLE kv (k TEXT PRIMARY KEY, v INTEGER)')
db.run('INSERT INTO kv VALUES (?, ?)', ['answer', 42])
db.get('SELECT v FROM kv WHERE k = ?', ['answer']) // { v: 42 }
```

## The typed layer

`defineTable` declares a schema once; it drives the CREATE TABLE
SQL, the row/insert types, and the column references the query
builder binds (values are always parameters, never interpolated):

```ts
import { column, createDb, defineTable, eq } from '@swcstudio/db'

const users = defineTable('users', {
  id: column.integer().primaryKey().autoIncrement(),
  email: column.text().notNull().unique(),
  name: column.text().notNull(),
})

const typed = createDb(db)
typed.insert(users).values({ email: 'ada@example.com', name: 'Ada' }).run()
typed.select(users).where(eq(users.c.email, 'ada@example.com')).get()
```

## Migrations

Migrations are code with sortable ids; applied steps are recorded
with a SHA-256 checksum. `migrate` applies pending steps in order,
each in a transaction, and refuses — loudly — to run against a
database whose applied migration was edited or is missing from the
list. Processes booting together apply each step once (with the
SQLite adapter, via `BEGIN IMMEDIATE`; other adapters must serialize
writers in `transaction` for the same guarantee). `rollback`
unwinds the newest steps (and fails with `migration_rollback_raced`
if a concurrent change superseded the requested steps). The SQLite
adapter waits up to 5s per statement/transaction for another
writer's lock (`busy_timeout`, override with
`createSqliteDatabase(path, { busyTimeoutMs })`); a multi-migration
run can therefore wait up to N × timeout — there is no whole-run
deadline. A longer-held lock fails as `MigrationError` with code
`migration_busy` — retry it; retries are safe because each step,
and the whole checksum adoption, is transactional.

Give each migration a `checksum` (its SQL text, or a revision you
bump). Without one the checksum hashes the source of `up`/`down`,
which a bundler, minifier or compiler upgrade can change. To adopt
it on an existing database, add `checksum` without changing the
build output: `migrate` moves matching ledger rows to the new value.
If the output has already changed, list the value stored in
`_katalyst_migrations` in `acceptedChecksums`. After rows have moved,
earlier builds without `checksum` report a mismatch. Remove an
entry from `acceptedChecksums` once its rows have moved: leaving it
listed would silently re-accept a ledger row later reverted to that
old value. (An empty-string checksum is never accepted.)

```ts
import { migrate, rollback } from '@swcstudio/db'

migrate(db, migrations) // { applied: ['0001', '0002'] }
migrate(db, migrations) // { applied: [] } — idempotent
rollback(db, migrations, 1) // { rolledBack: ['0002'] }
```
