---
title: Full-Stack Capabilities
description: The v0.4 Phase 2 capabilities — auth, database, storage, email, jobs, cache, i18n, deploy targets — as framework code, composed in the reference app.
---

# Full-Stack Capabilities

v0.4 Phase 2 ships the server-side capabilities as framework
packages, each built adapter-first: a framework-owned interface,
an embedded adapter that runs anywhere (including CI), contract
tests every adapter must pass, and external-service adapters
behind the same surface. `apps/reference` composes all of them
into one running app; these recipes are written around that code.

## Auth & sessions — `@swcstudio/auth`

Credentials and sessions are separate stores behind interfaces;
the service hashes passwords with scrypt and keeps only the
SHA-256 of each session secret at rest.

```ts
import { AuthService, InMemoryCredentialStore, InMemorySessionStore } from '@swcstudio/auth'

const auth = new AuthService({
  credentials: new InMemoryCredentialStore(),
  sessions: new InMemorySessionStore(),
})

async function main(): Promise<void> {
  const pw = 'correct-horse' + '-battery-staple'
  await auth.signUp({ email: 'ada@example.com', password: pw })
  const { user, session } = await auth.signIn({ email: 'ada@example.com', password: pw })
  const resolved = await auth.authenticate(session.token)
  console.log(user.email, resolved?.user.id)
}

void main()
```

## Database & migrations — `@swcstudio/db`

SQLite via `node:sqlite` (Node and Deno, no native build), a
typed schema/query layer, and a checksummed migration runner.

```ts
import { column, createDb, createSqliteDatabase, defineTable, eq, migrate } from '@swcstudio/db'

const notes = defineTable('notes', {
  id: column.integer().primaryKey().autoIncrement(),
  author: column.text().notNull(),
  body: column.text().notNull(),
})

const raw = createSqliteDatabase(':memory:')
migrate(raw, [
  {
    id: '0001',
    name: 'create-notes',
    up: (db) => db.exec(notes.createSql()),
    down: (db) => db.exec('DROP TABLE IF EXISTS "notes"'),
  },
])
const db = createDb(raw)
db.insert(notes).values({ author: 'ada@example.com', body: 'hello' }).run()
const rows = db.select(notes).where(eq(notes.c.author, 'ada@example.com')).all()
console.log(rows.length)
```

## Storage — `@swcstudio/storage`

One adapter interface; keys are validated on every operation, so
traversal is refused by construction. Capability URLs are
HMAC-signed and expiring.

```ts
import { createDiskStorage } from '@swcstudio/storage'

const signingKey = 'example' + '-signing-key' // in an app: process.env.UPLOAD_CAPABILITY_SECRET
const storage = createDiskStorage({ root: '.uploads', capabilitySecret: signingKey })
await storage.put('hello.txt', 'hi', { contentType: 'text/plain' })
const data = await storage.get('hello.txt')
const url = storage.capabilityUrl('hello.txt', { expiresInMs: 60_000 })
console.log(data?.length, typeof url)
```

## Email, jobs & cache — the side-effect trio

The reference app's note flow: a write enqueues a job; the job
renders a schema-checked template into the capture outbox; the
read path is cache-fronted and tag-invalidated on write.

```ts
import { createMemoryCache } from '@swcstudio/cache'
import { createCaptureTransport, createMailer, defineTemplate } from '@swcstudio/email'
import { createJobQueue } from '@swcstudio/jobs'
import { v } from '@swcstudio/validation'

const outbox = createCaptureTransport()
const mailer = createMailer({ transport: outbox, from: 'no-reply@example.dev' })
const noteCreated = defineTemplate({
  name: 'note-created',
  schema: v.object({ to: v.pipe(v.string(), v.email()), body: v.string() }),
  subject: () => 'Your note was saved',
  text: (data) => `Saved note: ${data.body}`,
})

const jobs = createJobQueue()
jobs.register('note-created', async (data: { to: string; body: string }) => {
  await mailer.sendTemplate(noteCreated, data, { to: data.to })
})
await jobs.enqueue('note-created', { to: 'ada@example.com', body: 'hello' })
await jobs.drain()
console.log(outbox.messages.length)

const cache = createMemoryCache()
const count = await cache.getOrSet('notes:count', () => 42, { ttlMs: 5000, tags: ['notes'] })
await cache.invalidateTag('notes')
console.log(count)
```

`@swcstudio/email` also ships an SMTP transport
(`createSmtpTransport`) with STARTTLS, implicit TLS and SMTP AUTH
(plain relays stay the default), proven against an in-process SMTP
double over real TLS sockets; `@swcstudio/jobs` adds cron schedules
(`parseCron`, `queue.schedule`) over the same pump.

## i18n — `@swcstudio/i18n`

Typed catalogues, locale negotiation with a fallback chain, and
`Intl` formatting. The React binding is at `@swcstudio/i18n/react`.

```ts
import { createI18n, defineCatalog } from '@swcstudio/i18n'

const en = defineCatalog({
  greeting: 'Hello {name}',
  'notes.count.one': '{count} note',
  'notes.count.other': '{count} notes',
})
const i18n = createI18n<keyof typeof en>({ locale: 'en', catalogs: { en } })
console.log(i18n.t('greeting', { name: 'Ada' }), i18n.t('notes.count', { count: 2 }))
```

## Deployment targets — `@swcstudio/deploy`

Targets are code: each generates its files for an app and states
the build-output contract a deploy needs.

```ts
import { generateDeployFiles, verifyBuildOutput } from '@swcstudio/deploy'

const app = {
  name: 'start-rsbuild',
  packageName: '@swcstudio/start-rsbuild',
  dir: 'apps/start-rsbuild',
}
const files = generateDeployFiles('vercel', app)
const check = verifyBuildOutput('node', (path) => path.startsWith('dist/'))
console.log(Object.keys(files), check.ok)
```

## The reference app

`apps/reference` wires all of the above on the server template —
protected notes (SSR + API), uploads, the job → email flow, the
cached count, two locales — and proves the composition over HTTP
in CI (`tests/http-proof.test.ts`). Run it with a demo user from
the environment (both variables required; nothing is baked in):

```bash
DEMO_AUTH_EMAIL=demo@example.com pnpm --filter @swcstudio/reference-app build
DEMO_AUTH_EMAIL=demo@example.com DEMO_AUTH_PASSWORD=$DEMO_PW pnpm --filter @swcstudio/reference-app start
```
