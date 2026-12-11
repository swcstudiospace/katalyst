import {
  column,
  createDb,
  createSqliteDatabase,
  defineTable,
  eq,
  type Migration,
  migrate,
  rollback,
} from '../dist/index.js'

/**
 * Deno leg of the db contract (SPE-47626): the shipped artifact
 * (dist, exactly what consumers import) driven under Deno against
 * the same fixture shapes as the rstest suite — `node:sqlite` is
 * built into both runtimes of record, which is the evidence the
 * adapter choice rests on (docs/DECISIONS.md). Run via the
 * package's `test` script after `rslib build`; exit 0 is the
 * receipt.
 */
let failures = 0
function check(name: string, ok: boolean): void {
  console.log(`${ok ? 'PASS' : 'FAIL'} deno db: ${name}`)
  if (!ok) {
    failures += 1
  }
}

const users = defineTable('users', {
  id: column.integer().primaryKey().autoIncrement(),
  email: column.text().notNull().unique(),
  name: column.text().notNull(),
  age: column.integer(),
})
const migrations: Array<Migration> = [
  {
    id: '0001',
    name: 'create-users',
    up: (db) => db.exec(users.createSql()),
    down: (db) => db.exec('DROP TABLE IF EXISTS "users"'),
  },
  {
    id: '0002',
    name: 'users-bio',
    up: (db) => db.exec('ALTER TABLE "users" ADD COLUMN "bio" TEXT'),
    down: (db) => db.exec('ALTER TABLE "users" DROP COLUMN "bio"'),
  },
]

const db = createSqliteDatabase(':memory:')
const applied = migrate(db, migrations)
check('migrations apply from empty', JSON.stringify(applied.applied) === '["0001","0002"]')
check('re-run is idempotent', migrate(db, migrations).applied.length === 0)

const typed = createDb(db)
typed.insert(users).values({ email: 'ada@example.com', name: 'Ada', age: 36 }).run()
const row = typed.select(users).where(eq(users.c.email, 'ada@example.com')).get()
check('typed insert + select round-trips', row?.name === 'Ada' && row?.age === 36)

const rolled = rollback(db, migrations, 1)
check('rollback unwinds the last step', JSON.stringify(rolled.rolledBack) === '["0002"]')
db.close()

if (failures > 0) {
  throw new Error(`${failures} Deno db case(s) failed`)
}
console.log('deno db: all cases agree')
