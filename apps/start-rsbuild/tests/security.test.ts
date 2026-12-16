import { describe, expect, it } from '@rstest/core'
import { getAuthService } from '../src/auth'
import { ANONYMOUS_SESSION_KEY, csrf, csrfRequestAllowed, csrfSessionKey, rateLimitKey } from '../src/security'

function request(
  init: { method?: string; cookie?: string; headers?: Record<string, string>; url?: string } = {},
): Request {
  return new Request(init.url ?? 'http://localhost/api/me', {
    method: init.method ?? 'GET',
    headers: {
      ...(init.cookie ? { cookie: init.cookie } : {}),
      ...(init.headers ?? {}),
    },
  })
}

const SESSION = 'katalyst_session=session-123.secret-value'

describe('csrf session binding', () => {
  it('derives the session key from the session id half of the token', () => {
    expect(csrfSessionKey(request({ cookie: SESSION }))).toBe('session-123')
    expect(csrfSessionKey(request())).toBeNull()
  })

  it('challenges session-cookie mutations without a matching token pair', () => {
    const token = csrf.issue('session-123')
    expect(csrfRequestAllowed(request({ method: 'GET', cookie: SESSION }))).toBe(true)
    expect(csrfRequestAllowed(request({ method: 'POST', cookie: SESSION }))).toBe(false)
    expect(
      csrfRequestAllowed(
        request({
          method: 'POST',
          cookie: `${SESSION}; ${csrf.cookieName}=${encodeURIComponent(token)}`,
          headers: { [csrf.headerName]: token },
        }),
      ),
    ).toBe(true)
  })

  it('does not exempt mutations merely for lacking a session cookie', () => {
    // No session cookie and no CSRF pair: challenged (login CSRF on sign-in).
    expect(csrfRequestAllowed(request({ method: 'POST' }))).toBe(false)
    expect(
      csrfRequestAllowed(request({ method: 'POST', cookie: 'other_cookie=ambient-value' })),
    ).toBe(false)
    expect(
      csrfRequestAllowed(
        request({ method: 'POST', headers: { authorization: 'Basic dXNlcjpwYXNz' } }),
      ),
    ).toBe(false)
    // Anonymous double-submit pair bound to the anonymous key passes, incl. sign-in.
    const anon = csrf.issue(ANONYMOUS_SESSION_KEY)
    expect(
      csrfRequestAllowed(
        request({
          method: 'POST',
          url: 'http://localhost/api/sign-in',
          cookie: `${csrf.cookieName}=${encodeURIComponent(anon)}`,
          headers: { [csrf.headerName]: anon },
        }),
      ),
    ).toBe(true)
    // Explicit exemption only: a non-ambient Bearer header.
    expect(
      csrfRequestAllowed(request({ method: 'POST', headers: { authorization: 'Bearer token-1' } })),
    ).toBe(true)
  })

  it('does not 500 on a malformed percent-escape in the csrf cookie', () => {
    expect(
      csrfRequestAllowed(
        request({ method: 'POST', cookie: `${SESSION}; ${csrf.cookieName}=%E0%A4%A` }),
      ),
    ).toBe(false)
  })
})

describe('rate limit identity', () => {
  it('keys by authenticated session only; forged/spoofed prefixes fall back', async () => {
    process.env.DEMO_AUTH_EMAIL = 'rate-limit@example.com'
    process.env.DEMO_AUTH_PASSWORD = 'correct-horse-battery'
    const auth = await getAuthService()
    expect(auth).not.toBeNull()
    const signedIn = await auth!.signIn({
      email: 'rate-limit@example.com',
      password: 'correct-horse-battery',
    })
    const realCookie = `katalyst_session=${signedIn.session.token}`
    const sessionId = signedIn.session.token.split('.')[0]
    expect(await rateLimitKey(request({ cookie: realCookie }))).toBe(`session:${sessionId}`)
    // Forged token: fresh prefix must not earn a fresh bucket.
    expect(await rateLimitKey(request({ cookie: 'katalyst_session=random-forged.x' }))).toBe(
      'anonymous',
    )
    // Spoofed victim session id with a wrong secret must not burn the victim bucket.
    expect(
      await rateLimitKey(request({ cookie: `katalyst_session=${sessionId}.wrong-secret` })),
    ).toBe('anonymous')
    // Untrusted by default: a client-supplied XFF must not key the bucket.
    expect(
      await rateLimitKey(request({ headers: { 'x-forwarded-for': '203.0.113.7, 10.0.0.1' } })),
    ).toBe('anonymous')
    expect(await rateLimitKey(request())).toBe('anonymous')
    const previous = process.env.TRUSTED_PROXY_HOPS
    process.env.TRUSTED_PROXY_HOPS = '1'
    try {
      expect(
        await rateLimitKey(request({ headers: { 'x-forwarded-for': '192.0.2.1, 10.0.0.1' } })),
      ).toBe('ip:192.0.2.1')
    } finally {
      if (previous === undefined) delete process.env.TRUSTED_PROXY_HOPS
      else process.env.TRUSTED_PROXY_HOPS = previous
    }
  })
})
