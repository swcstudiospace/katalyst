import { describe, expect, it } from '@rstest/core'
import {
  type AuthService,
  EmailTakenError,
  InvalidCredentialsError,
  WeakPasswordError,
} from '../src/index'

/**
 * The auth contract suite (SPE-47625): every credential/session
 * adapter pair behind an `AuthService` must pass these exact tests.
 * The embedded in-memory adapters run them here; a production
 * adapter (database users, shared session store) runs the same
 * suite against itself before it may call itself conforming.
 */
export function describeAuthContract(
  name: string,
  makeService: () => AuthService | Promise<AuthService>,
): void {
  describe(`auth contract: ${name}`, () => {
    it('signs up and signs in, and the issued token authenticates', async () => {
      const auth = await makeService()
      const { user } = await auth.signUp({ email: 'Ada@Example.com ', password: 'correct horse' })
      expect(user.email).toBe('ada@example.com')
      expect(user).not.toHaveProperty('passwordHash')

      const { user: signedIn, session } = await auth.signIn({
        email: 'ada@example.com',
        password: 'correct horse',
      })
      expect(signedIn.id).toBe(user.id)
      expect(session.token.split('.')).toHaveLength(2)
      expect(session.expiresAt.getTime()).toBeGreaterThan(Date.now())

      const resolved = await auth.authenticate(session.token)
      expect(resolved?.user.id).toBe(user.id)
      expect(resolved?.session.userId).toBe(user.id)
    })

    it('rejects a wrong password and an unknown email with the same error', async () => {
      const auth = await makeService()
      await auth.signUp({ email: 'grace@example.com', password: 'compiler-1944' })
      await expect(
        auth.signIn({ email: 'grace@example.com', password: 'wrong password' }),
      ).rejects.toBeInstanceOf(InvalidCredentialsError)
      await expect(
        auth.signIn({ email: 'nobody@example.com', password: 'compiler-1944' }),
      ).rejects.toBeInstanceOf(InvalidCredentialsError)
    })

    it('rejects duplicate sign-up and weak passwords', async () => {
      const auth = await makeService()
      await auth.signUp({ email: 'alan@example.com', password: 'enigma-1936' })
      await expect(
        auth.signUp({ email: 'ALAN@example.com', password: 'enigma-1936' }),
      ).rejects.toBeInstanceOf(EmailTakenError)
      await expect(
        auth.signUp({ email: 'other@example.com', password: 'short' }),
      ).rejects.toBeInstanceOf(WeakPasswordError)
    })

    it('rejects tampered and malformed tokens', async () => {
      const auth = await makeService()
      await auth.signUp({ email: 'edsger@example.com', password: 'dijkstra-1968' })
      const { session } = await auth.signIn({
        email: 'edsger@example.com',
        password: 'dijkstra-1968',
      })
      const [id, secret] = session.token.split('.') as [string, string]
      // Forged secret under a real session id.
      expect(await auth.authenticate(`${id}.${secret}x`)).toBeNull()
      expect(
        await auth.authenticate(`${id}.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`),
      ).toBeNull()
      // Real secret under a forged session id.
      expect(await auth.authenticate(`00000000-0000-0000-0000-000000000000.${secret}`)).toBeNull()
      // Malformed shapes.
      expect(await auth.authenticate('')).toBeNull()
      expect(await auth.authenticate('no-dot-here')).toBeNull()
      expect(await auth.authenticate('.secret')).toBeNull()
      expect(await auth.authenticate(`${id}.`)).toBeNull()
    })

    it('sign-out revokes exactly that session', async () => {
      const auth = await makeService()
      await auth.signUp({ email: 'barbara@example.com', password: 'liskov-1974' })
      const first = await auth.signIn({ email: 'barbara@example.com', password: 'liskov-1974' })
      const second = await auth.signIn({ email: 'barbara@example.com', password: 'liskov-1974' })
      await auth.signOut(first.session.token)
      expect(await auth.authenticate(first.session.token)).toBeNull()
      expect(await auth.authenticate(second.session.token)).not.toBeNull()
    })

    it('revokeAllSessions kills every session for the user', async () => {
      const auth = await makeService()
      const { user } = await auth.signUp({ email: 'don@example.com', password: 'knuth-1968' })
      const a = await auth.signIn({ email: 'don@example.com', password: 'knuth-1968' })
      const b = await auth.signIn({ email: 'don@example.com', password: 'knuth-1968' })
      const removed = await auth.revokeAllSessions(user.id)
      expect(removed).toBe(2)
      expect(await auth.authenticate(a.session.token)).toBeNull()
      expect(await auth.authenticate(b.session.token)).toBeNull()
    })
  })
}
