import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { AuthService, InMemoryCredentialStore, InMemorySessionStore } from '@swcstudio/auth'
import { type Cache, createMemoryCache } from '@swcstudio/cache'
import {
  column,
  createDb,
  createSqliteDatabase,
  defineTable,
  migrate,
  type TypedDb,
} from '@swcstudio/db'
import {
  type CaptureTransport,
  createCaptureTransport,
  createMailer,
  defineTemplate,
  type Mailer,
} from '@swcstudio/email'
import { createSqliteJobQueue, type JobQueue } from '@swcstudio/jobs'
import { createDiskStorage, type StorageAdapter } from '@swcstudio/storage'
import { v } from '@swcstudio/validation'

/**
 * The reference app's composition root (SPE-47633): every Phase 2
 * capability wired the way an app consumes it — auth over the
 * in-memory embedded stores, a SQLite file via @swcstudio/db with
 * its migration applied at boot, disk storage, the capture mailer,
 * a SQLite-backed job queue whose handler sends the notification
 * email, and a memory cache. Configuration is env-only; the demo
 * user exists only when DEMO_AUTH_EMAIL/DEMO_AUTH_PASSWORD are set.
 */
export const notesTable = defineTable('notes', {
  id: column.integer().primaryKey().autoIncrement(),
  author: column.text().notNull(),
  body: column.text().notNull(),
  createdAt: column.integer().notNull().defaultTo(0),
})

export const noteCreatedTemplate = defineTemplate({
  name: 'note-created',
  schema: v.object({
    to: v.pipe(v.string(), v.email()),
    body: v.pipe(v.string(), v.minLength(1)),
  }),
  subject: () => 'Your note was saved',
  text: (data) => `Saved note: ${data.body}`,
})

export interface Services {
  auth: AuthService
  db: TypedDb
  storage: StorageAdapter
  mailer: Mailer
  outbox: CaptureTransport
  jobs: JobQueue
  cache: Cache
  demoSeeded: boolean
}

export const SESSION_COOKIE = 'katalyst_session'

export function sessionTokenFromRequest(request: Request): string | undefined {
  const cookie = request.headers.get('cookie')
  if (!cookie) {
    return undefined
  }
  for (const part of cookie.split(';')) {
    const [name, ...rest] = part.trim().split('=')
    if (name === SESSION_COOKIE) {
      try {
        return decodeURIComponent(rest.join('='))
      } catch {
        // A malformed percent-escape is a bad cookie, not a server error.
        return undefined
      }
    }
  }
  return undefined
}

/**
 * Whether cookies set for `request` carry `Secure`: on https, or in production
 * (where the host is expected to terminate TLS).
 */
export function cookieIsSecure(request?: Request): boolean {
  return (
    (request !== undefined && new URL(request.url).protocol === 'https:') ||
    process.env.NODE_ENV === 'production'
  )
}

export function sessionCookieHeader(
  token: string,
  expiresAt: Date,
  secure = cookieIsSecure(),
): string {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Expires=${expiresAt.toUTCString()}${secure ? '; Secure' : ''}`
}

export function clearedSessionCookieHeader(secure = cookieIsSecure()): string {
  return `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`
}

/** The authenticated user for a request, or null — the one auth check every protected surface uses. */
export async function currentUser(request: Request) {
  const services = await getServices()
  const token = sessionTokenFromRequest(request)
  if (!token) {
    return null
  }
  const resolved = await services.auth.authenticate(token)
  return resolved?.user ?? null
}

let servicesPromise: Promise<Services> | undefined

export function getServices(): Promise<Services> {
  servicesPromise ??= build()
  return servicesPromise
}

async function build(): Promise<Services> {
  const dbPath = process.env.REF_DB_PATH ?? join(process.cwd(), '.data', 'reference.db')
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true })
  }
  const raw = createSqliteDatabase(dbPath)
  migrate(raw, [
    {
      id: '0001',
      name: 'create-notes',
      up: (db) => db.exec(notesTable.createSql()),
      down: (db) => db.exec('DROP TABLE IF EXISTS "notes"'),
    },
  ])
  const db = createDb(raw)

  const uploadDir = process.env.REF_UPLOAD_DIR ?? join(process.cwd(), '.uploads')
  mkdirSync(uploadDir, { recursive: true })
  const storage = createDiskStorage({ root: uploadDir })

  const outbox = createCaptureTransport()
  const mailer = createMailer({ transport: outbox, from: 'no-reply@reference.katalyst.dev' })

  // Queued notifications survive a restart.
  const jobs = createSqliteJobQueue(
    dbPath === ':memory:' ? dbPath : join(dirname(dbPath), 'reference-jobs.db'),
  )
  jobs.register('note-created', async (data: { to: string; body: string }) => {
    await mailer.sendTemplate(noteCreatedTemplate, data, { to: data.to })
  })
  jobs.start()

  const auth = new AuthService({
    credentials: new InMemoryCredentialStore(),
    sessions: new InMemorySessionStore(),
  })
  const demoEmail = process.env.DEMO_AUTH_EMAIL
  const demoPassword = process.env.DEMO_AUTH_PASSWORD
  let demoSeeded = false
  if (demoEmail && demoPassword) {
    await auth.signUp({ email: demoEmail, password: demoPassword })
    demoSeeded = true
  }

  return {
    auth,
    db,
    storage,
    mailer,
    outbox,
    jobs,
    cache: createMemoryCache(),
    demoSeeded,
  }
}
