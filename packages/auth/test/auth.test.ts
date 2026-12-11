import { describe, expect, it } from '@rstest/core'
import {
  AuthService,
  createInMemoryAuthService,
  InMemoryCredentialStore,
  InMemorySessionStore,
} from '../src/index'
import { describeAuthContract } from './contract'

describeAuthContract('in-memory adapters', () => createInMemoryAuthService())

describe('in-memory adapter specifics', () => {
  it('rejects expired sessions and deletes them (injected clock)', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z')
    const sessions = new InMemorySessionStore()
    const auth = new AuthService({
      credentials: new InMemoryCredentialStore(),
      sessions,
      sessionTtlMs: 60_000,
      now: () => now,
    })
    await auth.signUp({ email: 'margaret@example.com', password: 'hamilton-1969' })
    const { session } = await auth.signIn({
      email: 'margaret@example.com',
      password: 'hamilton-1969',
    })
    expect(await auth.authenticate(session.token)).not.toBeNull()

    now = new Date(now.getTime() + 61_000)
    expect(await auth.authenticate(session.token)).toBeNull()
    const [sessionId] = session.token.split('.') as [string]
    expect(await sessions.findSession(sessionId)).toBeNull()
  })

  it('stores only hashes: neither the password nor the session secret is at rest', async () => {
    const credentials = new InMemoryCredentialStore()
    const sessions = new InMemorySessionStore()
    const auth = new AuthService({ credentials, sessions })
    const password = 'plaintext-must-not-appear'
    await auth.signUp({ email: 'katherine@example.com', password })
    const { session } = await auth.signIn({ email: 'katherine@example.com', password })

    const user = await credentials.findUserByEmail('katherine@example.com')
    expect(user?.passwordHash).toMatch(/^scrypt\$16384\$8\$1\$/)
    expect(user?.passwordHash).not.toContain(password)

    const [sessionId, secret] = session.token.split('.') as [string, string]
    const record = await sessions.findSession(sessionId)
    expect(record?.tokenHash).toMatch(/^[0-9a-f]{64}$/)
    expect(record?.tokenHash).not.toBe(secret)
    expect(JSON.stringify(record)).not.toContain(secret)
  })

  it('emits lifecycle events through the hook', async () => {
    const events: Array<string> = []
    const auth = createInMemoryAuthService({ onEvent: (event) => events.push(event.type) })
    await auth.signUp({ email: 'radia@example.com', password: 'perlman-1973' })
    const { session } = await auth.signIn({ email: 'radia@example.com', password: 'perlman-1973' })
    await auth.signOut(session.token)
    expect(events).toEqual(['sign-up', 'sign-in', 'sign-out'])
  })
})
