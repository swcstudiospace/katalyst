import { describe, expect, it } from '@rstest/core'
import { getAuthService } from '../src/auth'
import {
  authenticatedSessionKey,
  csrf,
  csrfRequestAllowed,
  mintAnonymousVisitor,
  rateLimitKey,
} from '../src/security'

// getAuthService memoises on first call, so the demo credentials must exist before any test runs.
process.env.DEMO_AUTH_EMAIL = 'rate-limit@example.com'
process.env.DEMO_AUTH_PASSWORD = 'correct-horse-battery'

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
const mintedVisitor = mintAnonymousVisitor()
const VISITOR_ID = mintedVisitor.id
const VISITOR = `katalyst-anon=${VISITOR_ID}`
const VISITOR_KEY = mintedVisitor.key

describe('csrf session binding', () => {
  it('challenges session-cookie mutations without a matching token pair', async () => {
    // SESSION is not an authenticated session, so the minting key
    // is this visitor's anonymous key — the key csrfMiddleware
    // issues tokens under on GET for this visitor.
    const token = csrf.issue(VISITOR_KEY)
    expect(await csrfRequestAllowed(request({ method: 'GET', cookie: SESSION }))).toBe(true)
    expect(await csrfRequestAllowed(request({ method: 'POST', cookie: SESSION }))).toBe(false)
    expect(
      await csrfRequestAllowed(
        request({
          method: 'POST',
          cookie: `${SESSION}; ${VISITOR}; ${csrf.cookieName}=${encodeURIComponent(token)}`,
          headers: { [csrf.headerName]: token },
        }),
      ),
    ).toBe(true)
    // A token bound to the unverified cookie prefix must not pass,
    // nor may a token bound to the shared 'anonymous' key.
    const forgedBound = csrf.issue('session-123')
    expect(
      await csrfRequestAllowed(
        request({
          method: 'POST',
          cookie: `${SESSION}; ${VISITOR}; ${csrf.cookieName}=${encodeURIComponent(forgedBound)}`,
          headers: { [csrf.headerName]: forgedBound },
        }),
      ),
    ).toBe(false)
    const sharedBound = csrf.issue('anonymous')
    expect(
      await csrfRequestAllowed(
        request({
          method: 'POST',
          cookie: `${SESSION}; ${VISITOR}; ${csrf.cookieName}=${encodeURIComponent(sharedBound)}`,
          headers: { [csrf.headerName]: sharedBound },
        }),
      ),
    ).toBe(false)
  })

  it('does not exempt mutations merely for lacking a session cookie', async () => {
    // No session cookie and no CSRF pair: challenged (login CSRF on sign-in).
    expect(await csrfRequestAllowed(request({ method: 'POST' }))).toBe(false)
    expect(
      await csrfRequestAllowed(request({ method: 'POST', cookie: 'other_cookie=ambient-value' })),
    ).toBe(false)
    expect(
      await csrfRequestAllowed(
        request({ method: 'POST', headers: { authorization: 'Basic dXNlcjpwYXNz' } }),
      ),
    ).toBe(false)
    // No visitor cookie: no anonymous key exists to verify against,
    // even with a pair bound to the old shared 'anonymous' key.
    const shared = csrf.issue('anonymous')
    expect(
      await csrfRequestAllowed(
        request({
          method: 'POST',
          url: 'http://localhost/api/sign-in',
          cookie: `${csrf.cookieName}=${encodeURIComponent(shared)}`,
          headers: { [csrf.headerName]: shared },
        }),
      ),
    ).toBe(false)
    // This visitor's own double-submit pair passes, incl. sign-in.
    const anon = csrf.issue(VISITOR_KEY)
    expect(
      await csrfRequestAllowed(
        request({
          method: 'POST',
          url: 'http://localhost/api/sign-in',
          cookie: `${VISITOR}; ${csrf.cookieName}=${encodeURIComponent(anon)}`,
          headers: { [csrf.headerName]: anon },
        }),
      ),
    ).toBe(true)
    // Explicit exemption only: a non-ambient Bearer header.
    expect(
      await csrfRequestAllowed(
        request({ method: 'POST', headers: { authorization: 'Bearer [REDACTED]' } }),
      ),
    ).toBe(true)
  })

  it('does not 500 on a malformed percent-escape in the csrf cookie', async () => {
    expect(
      await csrfRequestAllowed(
        request({ method: 'POST', cookie: `${SESSION}; ${csrf.cookieName}=%E0%A4%A` }),
      ),
    ).toBe(false)
  })
})

describe('authenticated session key robustness', () => {
  it('resolves null instead of rejecting on a malformed percent-escape session cookie', async () => {
    await expect(
      authenticatedSessionKey(request({ cookie: 'katalyst_session=%E0%A4%A' })),
    ).resolves.toBeNull()
  })
})

describe('rate limit identity', () => {
  it('keys by authenticated session only; forged/spoofed prefixes fall back', async () => {
    const auth = await getAuthService()
    if (auth === null) {
      throw new Error('demo auth service not configured')
    }
    const signedIn = await auth.signIn({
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
    // No trusted hops configured: X-Forwarded-For is ignored entirely
    // (it is client-controlled), so rotating it earns no fresh bucket.
    expect(
      await rateLimitKey(request({ headers: { 'x-forwarded-for': '203.0.113.7, 10.0.0.1' } })),
    ).toBe('anonymous')
    expect(await rateLimitKey(request({ headers: { 'x-forwarded-for': '198.51.100.9' } }))).toBe(
      'anonymous',
    )
    // Distinct visitors get distinct buckets via the visitor cookie.
    expect(await rateLimitKey(request({ cookie: VISITOR }))).toBe(VISITOR_KEY)
    // An unsigned/self-chosen visitor id is never trusted: it earns
    // no per-visitor bucket (and no CSRF key), only the global one.
    expect(await rateLimitKey(request({ cookie: 'katalyst-anon=visitor-1234567890abcdef' }))).toBe(
      'anonymous',
    )
    expect(await rateLimitKey(request())).toBe('anonymous')
    const previous = process.env.TRUSTED_PROXY_HOPS
    process.env.TRUSTED_PROXY_HOPS = '1'
    try {
      // One appending trusted proxy: the rightmost entry is the real
      // client it recorded; anything left of it is client-supplied
      // and rotating it must not mint a fresh bucket.
      expect(
        await rateLimitKey(request({ headers: { 'x-forwarded-for': '192.0.2.1, 10.0.0.1' } })),
      ).toBe('ip:10.0.0.1')
      expect(
        await rateLimitKey(request({ headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' } })),
      ).toBe('ip:10.0.0.1')
      expect(await rateLimitKey(request({ headers: { 'x-forwarded-for': '10.0.0.1' } }))).toBe(
        'ip:10.0.0.1',
      )
    } finally {
      if (previous === undefined) delete process.env.TRUSTED_PROXY_HOPS
      else process.env.TRUSTED_PROXY_HOPS = previous
    }
  })
})
