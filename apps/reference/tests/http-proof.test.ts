import { type ChildProcess, spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from '@rstest/core'

/**
 * The reference app's boot proof (SPE-47633): spawn the production
 * host (server.ts) against the built output with a scratch env,
 * then exercise every composed capability over real HTTP — the
 * auth flow, the protected notes API + SSR page, the job → email
 * side effect in the capture outbox, the cache-backed count,
 * storage round-trip, and both i18n locales.
 */
const appDir = join(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = 3419
const BASE = `http://localhost:${PORT}`
const EMAIL = 'demo@reference.katalyst.dev'
const PASSWORD = 'correct-horse-battery-staple'

let server: ChildProcess | undefined
let scratch: string | undefined

async function waitForHealth(): Promise<void> {
  for (let attempt = 0; attempt < 75; attempt += 1) {
    try {
      const response = await fetch(`${BASE}/api/health`)
      if (response.ok) {
        return
      }
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 400))
  }
  throw new Error('reference app did not become healthy in 30s')
}

afterAll(() => {
  server?.kill('SIGTERM')
  if (scratch) {
    rmSync(scratch, { recursive: true, force: true })
  }
})

describe('reference app over HTTP', () => {
  it('composes every Phase 2 capability in one running app', async () => {
    scratch = mkdtempSync(join(tmpdir(), 'katalyst-reference-'))
    server = spawn('node', ['--experimental-strip-types', 'server.ts'], {
      cwd: appDir,
      env: {
        ...process.env,
        PORT: String(PORT),
        DEMO_AUTH_EMAIL: EMAIL,
        DEMO_AUTH_PASSWORD: PASSWORD,
        REF_EXPOSE_OUTBOX: '1',
        REF_DB_PATH: join(scratch, 'reference.db'),
        REF_UPLOAD_DIR: join(scratch, 'uploads'),
      },
      stdio: 'pipe',
    })
    await waitForHealth()

    // Unauthenticated shapes: API 401, SSR page carries no notes.
    const anonNotes = await fetch(`${BASE}/api/notes`)
    expect(anonNotes.status).toBe(401)
    const anonPage = await (await fetch(`${BASE}/notes`)).text()
    expect(anonPage).toContain('Sign in')

    // Wrong password → one coarse 401; right password → cookie.
    const wrong = await fetch(`${BASE}/api/sign-in`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: EMAIL, password: 'wrong-password' }),
    })
    expect(wrong.status).toBe(401)
    const signedIn = await fetch(`${BASE}/api/sign-in`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
    })
    expect(signedIn.status).toBe(200)
    const cookie = signedIn.headers.get('set-cookie') ?? ''
    expect(cookie).toContain('katalyst_session=')
    const session = cookie.split(';')[0] as string

    // Create a note → 201; the job's email lands in the outbox.
    const created = await fetch(`${BASE}/api/notes`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: session },
      body: JSON.stringify({ body: 'first reference note' }),
    })
    expect(created.status).toBe(201)

    const list = (await (
      await fetch(`${BASE}/api/notes`, { headers: { cookie: session } })
    ).json()) as { count: number; notes: Array<{ body: string; author: string }> }
    expect(list.count).toBe(1)
    expect(list.notes[0]?.body).toBe('first reference note')
    expect(list.notes[0]?.author).toBe(EMAIL)

    // The capture outbox leaks recipients and bodies: anonymous reads are refused.
    expect((await fetch(`${BASE}/api/outbox`)).status).toBe(401)

    const outbox = (await (
      await fetch(`${BASE}/api/outbox`, { headers: { cookie: session } })
    ).json()) as {
      messages: Array<{ to: Array<string>; subject: string; text?: string }>
    }
    expect(outbox.messages).toHaveLength(1)
    expect(outbox.messages[0]?.to).toEqual([EMAIL])
    expect(outbox.messages[0]?.subject).toBe('Your note was saved')
    expect(outbox.messages[0]?.text).toContain('first reference note')

    // The protected page SSRs the note for the session holder…
    const page = await (await fetch(`${BASE}/notes`, { headers: { cookie: session } })).text()
    expect(page).toContain('first reference note')
    // …and never for an anonymous reader.
    const anonPageAfter = await (await fetch(`${BASE}/notes`)).text()
    expect(anonPageAfter).not.toContain('first reference note')

    // Storage round-trip.
    const form = new FormData()
    form.set('file', new File(['reference upload'], 'ref.txt', { type: 'text/plain' }))
    expect((await fetch(`${BASE}/api/upload`, { method: 'POST', body: form })).status).toBe(401)
    const uploaded = await fetch(`${BASE}/api/upload`, {
      method: 'POST',
      headers: { cookie: session },
      body: form,
    })
    expect(uploaded.status).toBe(201)
    const { key } = (await uploaded.json()) as { key: string }
    const downloadUrl = `${BASE}/api/upload?key=${encodeURIComponent(key)}`
    expect((await fetch(downloadUrl)).status).toBe(401)
    const downloaded = await fetch(downloadUrl, { headers: { cookie: session } })
    expect(downloaded.headers.get('content-disposition')).toBe('attachment')
    expect(downloaded.headers.get('content-type')).toBe('application/octet-stream')
    expect(downloaded.headers.get('x-content-type-options')).toBe('nosniff')
    expect(await downloaded.text()).toBe('reference upload')

    // i18n: both locales, negotiation, plurals.
    const de = (await (
      await fetch(`${BASE}/api/greeting?locale=de-AT&name=Ada&count=2`)
    ).json()) as { locale: string; greeting: string; notes: string }
    expect(de.locale).toBe('de')
    expect(de.greeting).toBe('Hallo Ada')
    expect(de.notes).toBe('2 Notizen')
    const en = (await (await fetch(`${BASE}/api/greeting?locale=en&name=Ada&count=1`)).json()) as {
      greeting: string
      notes: string
    }
    expect(en.greeting).toBe('Hello Ada')
    expect(en.notes).toBe('1 note')

    // Sign-out revokes: the same cookie stops working.
    await fetch(`${BASE}/api/sign-out`, { method: 'POST', headers: { cookie: session } })
    const afterSignOut = await fetch(`${BASE}/api/notes`, { headers: { cookie: session } })
    expect(afterSignOut.status).toBe(401)
  }, 120_000)
})
