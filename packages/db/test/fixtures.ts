import { column, type Database, defineTable, type Migration } from '../src/index'

/**
 * Shared fixtures for the db suites (rstest contract + Deno leg):
 * one typed table and a three-step migration history over it.
 * Deliberately free of test-runner imports so the Deno contract can
 * consume the same fixtures.
 */
export const users = defineTable('users', {
  id: column.integer().primaryKey().autoIncrement(),
  email: column.text().notNull().unique(),
  name: column.text().notNull(),
  age: column.integer(),
  createdAt: column.integer().notNull().defaultTo(0),
})

export const notes = defineTable('notes', {
  id: column.integer().primaryKey().autoIncrement(),
  userId: column.integer().notNull(),
  body: column.text().notNull(),
})

export const fixtureMigrations: Array<Migration> = [
  {
    id: '0001',
    name: 'create-users',
    up: (db: Database) => db.exec(users.createSql()),
    down: (db: Database) => db.exec('DROP TABLE IF EXISTS "users"'),
  },
  {
    id: '0002',
    name: 'create-notes',
    up: (db: Database) => db.exec(notes.createSql()),
    down: (db: Database) => db.exec('DROP TABLE IF EXISTS "notes"'),
  },
  {
    id: '0003',
    name: 'users-bio',
    up: (db: Database) => db.exec('ALTER TABLE "users" ADD COLUMN "bio" TEXT'),
    down: (db: Database) => db.exec('ALTER TABLE "users" DROP COLUMN "bio"'),
  },
]
