import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from '@rstest/core'
import { getAuthService } from '../src/auth'
import { Route } from '../src/routes/api/upload'
import { isOwnUploadKey, uploadKeyFor, uploadPrefixFor } from '../src/storage'

// The upload route's access rules. Env is read lazily (first auth/storage
// use), so setting it here, before any test runs, is early enough.
const uploadDir = mkdtempSync(join(tmpdir(), 'katalyst-upload-'))
const password = 'upload-route-' + 'password'
process.env.UPLOAD_DIR = uploadDir
process.env.DEMO_AUTH_EMAIL = 'owner@example.com'
process.env.DEMO_AUTH_PASSWORD = password

afterAll(() => {
  rmSync(uploadDir, { recursive: true, force: true })
})

type Handler = (context: { request: Request }) => Promise<Response>
const server = Route.options.server as unknown as { handlers: { GET: Handler; POST: Handler } }
const { GET, POST } = server.handlers

async function cookieFor(email: string): Promise<string> {
  const auth = await getAuthService()
  if (auth === null) {
    throw new Error('demo auth service not configured')
  }
  if (email !== 'owner@example.com') {
    await auth.signUp({ email, password })
  }
  const { session } = await auth.signIn({ email, password })
  return `katalyst_session=${session.token}`
}

function upload(name: string, cookie?: string): Promise<Response> {
  const form = new FormData()
  form.set('file', new File(['mine'], name, { type: 'text/plain' }))
  return POST({
    request: new Request('http://localhost/api/upload', {
      method: 'POST',
      body: form,
      headers: cookie ? { cookie } : {},
    }),
  })
}

function download(key: string, cookie?: string): Promise<Response> {
  return GET({
    request: new Request(`http://localhost/api/upload?key=${encodeURIComponent(key)}`, {
      headers: cookie ? { cookie } : {},
    }),
  })
}

describe('upload route access', () => {
  it('serves an upload only to its owner, as an attachment', async () => {
    expect((await upload('note.txt')).status).toBe(401)

    const owner = await cookieFor('owner@example.com')
    const stored = await upload('note.txt', owner)
    expect(stored.status).toBe(201)
    const { key } = (await stored.json()) as { key: string }

    const mine = await download(key, owner)
    expect(mine.headers.get('content-disposition')).toBe('attachment')
    // Never the attacker-chosen stored type, and never sniffable.
    expect(mine.headers.get('content-type')).toBe('application/octet-stream')
    expect(mine.headers.get('x-content-type-options')).toBe('nosniff')
    expect(await mine.text()).toBe('mine')

    expect((await download(key)).status).toBe(401)
    expect((await download(key, await cookieFor('other@example.com'))).status).toBe(404)
    // A traversal spelling of an own key is not the owner's key.
    const prefix = key.slice(0, key.lastIndexOf('/') + 1)
    expect((await download(`${prefix}../note.txt`, owner)).status).toBe(404)
    expect((await download(`${prefix}./note.txt`, owner)).status).toBe(404)
  }, 30_000)

  it('gives separator/dot-segment user ids no namespace', () => {
    for (const bad of ['', '.', '..', 'a/b', 'a\\b', '../evil']) {
      expect(uploadPrefixFor(bad)).toBeNull()
      expect(uploadKeyFor(bad, 'x.txt')).toBeNull()
      expect(isOwnUploadKey(bad, `users/${bad}/x.txt`)).toBe(false)
    }
    expect(uploadPrefixFor('user-1')).toBe('users/user-1/')
    expect(isOwnUploadKey('user-1', 'users/user-1/a/b.txt')).toBe(true)
    expect(isOwnUploadKey('user-1', 'users/user-1/../user-2/x.txt')).toBe(false)
    expect(isOwnUploadKey('user-1', 'users/user-1//x.txt')).toBe(false)
    expect(isOwnUploadKey('user-1', 'users/user-1x/x.txt')).toBe(false)
  })

  it('serialises the allowed content types as an array, not a Set ({})', async () => {
    const owner = await cookieFor('owner@example.com')
    const form = new FormData()
    form.set('file', new File(['mine'], 'x.html', { type: 'text/html' }))
    const res = await POST({
      request: new Request('http://localhost/api/upload', {
        method: 'POST',
        body: form,
        headers: { cookie: owner },
      }),
    })
    expect(res.status).toBe(415)
    const body = (await res.json()) as { allowed: unknown }
    expect(Array.isArray(body.allowed)).toBe(true)
    expect(body.allowed).toContain('text/plain')
  }, 30_000)

  it('refuses a filename the storage adapter reserves', async () => {
    const owner = await cookieFor('owner@example.com')
    expect((await upload('note.txt.kmeta.json', owner)).status).toBe(400)
  }, 30_000)
})
