import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from '@rstest/core'
import { getAuthService } from '../src/auth'
import { Route } from '../src/routes/api/upload'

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
    expect(await mine.text()).toBe('mine')

    expect((await download(key)).status).toBe(401)
    expect((await download(key, await cookieFor('other@example.com'))).status).toBe(404)
  }, 30_000)

  it('refuses a filename the storage adapter reserves', async () => {
    const owner = await cookieFor('owner@example.com')
    expect((await upload('note.txt.kmeta.json', owner)).status).toBe(400)
  }, 30_000)
})
