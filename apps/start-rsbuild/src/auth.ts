import {
  AuthService,
  EmailTakenError,
  InMemoryCredentialStore,
  InMemorySessionStore,
} from '@swcstudio/auth'

/**
 * The template's auth wiring (SPE-47625): an `AuthService` from
 * `@swcstudio/auth` over the embedded in-memory adapters, exposed
 * to the /api/sign-in and /api/me routes.
 *
 * The demo user is seeded from the host environment —
 * `DEMO_AUTH_EMAIL` / `DEMO_AUTH_PASSWORD` — and only when both are
 * set. A template must not ship baked-in credentials: with the
 * variables unset, `getAuthService` resolves null and the auth
 * routes answer 503 until the operator configures them. A real app
 * replaces the in-memory stores with its database-backed adapters
 * behind the same interfaces.
 */
export const SESSION_COOKIE = 'katalyst_session'

let servicePromise: Promise<AuthService | null> | undefined

export function getAuthService(): Promise<AuthService | null> {
  servicePromise ??= (async () => {
    const email = process.env.DEMO_AUTH_EMAIL
    const password = process.env.DEMO_AUTH_PASSWORD
    if (!email || !password) {
      return null
    }
    const auth = new AuthService({
      credentials: new InMemoryCredentialStore(),
      sessions: new InMemorySessionStore(),
    })
    try {
      await auth.signUp({ email, password })
    } catch (error) {
      if (!(error instanceof EmailTakenError)) {
        throw error
      }
    }
    return auth
  })()
  return servicePromise
}

/** Read the session bearer token from the request's Cookie header. */
export function readSessionToken(request: Request): string | null {
  const header = request.headers.get('cookie')
  if (!header) {
    return null
  }
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) {
      continue
    }
    if (part.slice(0, eq).trim() === SESSION_COOKIE) {
      const value = part.slice(eq + 1).trim()
      return value === '' ? null : decodeURIComponent(value)
    }
  }
  return null
}

export function sessionCookieHeader(token: string, expiresAt: Date): string {
  const maxAge = Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000))
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}`
}

export function clearedSessionCookieHeader(): string {
  return `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`
}
