import { describe, expect, it } from '@rstest/core'
import {
  csrfMiddleware,
  rateLimitApplies,
  rateLimitMiddleware,
  requestContextMiddleware,
  securityHeadersMiddleware,
  shouldMintCsrfCookies,
} from '../src/middleware'
import {
  applySecurityHeaders,
  contentSecurityPolicy,
  createCspNonce,
} from '../src/security-headers'
import { requestMiddleware } from '../src/start'

// Middleware behaviour tests (finding 24). The limiter tests run
// against a module instance loaded with RATE_LIMIT_PER_MINUTE=3, so
// the env must be set before the dynamic import of ../src/security
// (middleware.ts itself loads security lazily, so the static imports
// above are safe). getAuthService memoises on first call, so the demo
// credentials must exist before any test runs.
process.env.RATE_LIMIT_PER_MINUTE = '3'
process.env.DEMO_AUTH_EMAIL = 'middleware@example.com'
process.env.DEMO_AUTH_PASSWORD = 'middleware-' + 'password'

function request(init: { method?: string; cookie?: string; url?: string } = {}): Request {
  return new Request(init.url ?? 'http://localhost/api/me', {
    method: init.method ?? 'GET',
    headers: { ...(init.cookie ? { cookie: init.cookie } : {}) },
  })
}

describe('middleware ordering (finding 24)', () => {
  it('composes context → security headers → rate limit → CSRF, outermost first', () => {
    expect(requestMiddleware).toHaveLength(4)
    expect(requestMiddleware[0]).toBe(requestContextMiddleware)
    expect(requestMiddleware[1]).toBe(securityHeadersMiddleware)
    expect(requestMiddleware[2]).toBe(rateLimitMiddleware)
    expect(requestMiddleware[3]).toBe(csrfMiddleware)
  })
})

describe('CSRF minting rules (finding 24)', () => {
  it('mints only on successful safe-method responses for non-Bearer callers', () => {
    expect(shouldMintCsrfCookies({ method: 'GET', status: 200, isBearer: false })).toBe(true)
    expect(shouldMintCsrfCookies({ method: 'HEAD', status: 204, isBearer: false })).toBe(true)
    expect(shouldMintCsrfCookies({ method: 'OPTIONS', status: 200, isBearer: false })).toBe(true)
    expect(shouldMintCsrfCookies({ method: 'POST', status: 200, isBearer: false })).toBe(false)
    expect(shouldMintCsrfCookies({ method: 'GET', status: 302, isBearer: false })).toBe(false)
    expect(shouldMintCsrfCookies({ method: 'GET', status: 403, isBearer: false })).toBe(false)
    expect(shouldMintCsrfCookies({ method: 'GET', status: 200, isBearer: true })).toBe(false)
  })
})

describe('rate limit scope (finding 23)', () => {
  it('covers exact /api and /api/*', () => {
    expect(rateLimitApplies(request({ url: 'http://localhost/api' }))).toBe(true)
    expect(rateLimitApplies(request({ url: 'http://localhost/api/me' }))).toBe(true)
  })

  it('covers server-function POSTs but not safe server-function calls', () => {
    expect(
      rateLimitApplies(request({ method: 'POST', url: 'http://localhost/_serverFn/abc123' })),
    ).toBe(true)
    expect(
      rateLimitApplies(request({ method: 'GET', url: 'http://localhost/_serverFn/abc123' })),
    ).toBe(false)
  })

  it('does not cover ordinary pages', () => {
    expect(rateLimitApplies(request({ method: 'POST', url: 'http://localhost/person' }))).toBe(
      false,
    )
    expect(rateLimitApplies(request({ url: 'http://localhost/apiculture' }))).toBe(false)
  })
})

describe('security response headers (finding 19)', () => {
  it('sets CSP, nosniff, frame and referrer headers; HSTS only when secure', () => {
    const plain = new Headers()
    applySecurityHeaders(plain, request({ url: 'http://localhost/' }))
    expect(plain.get('content-security-policy')).toContain("default-src 'self'")
    expect(plain.get('x-content-type-options')).toBe('nosniff')
    expect(plain.get('x-frame-options')).toBe('DENY')
    expect(plain.get('referrer-policy')).toBe('strict-origin-when-cross-origin')
    expect(plain.get('strict-transport-security')).toBeNull()

    const secure = new Headers()
    applySecurityHeaders(secure, request({ url: 'https://localhost/' }))
    expect(secure.get('strict-transport-security')).toContain('max-age=31536000')
  })

  it('admits exactly the request nonce in script-src', () => {
    const nonce = createCspNonce()
    expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/)
    expect(createCspNonce()).not.toBe(nonce)

    const headers = new Headers()
    applySecurityHeaders(headers, request({ url: 'http://localhost/' }), nonce)
    expect(headers.get('content-security-policy')).toContain(`script-src 'self' 'nonce-${nonce}'`)
    expect(contentSecurityPolicy()).toContain("script-src 'self';")
  })
})

describe('rate limiter behaviour (findings 22, 24)', () => {
  it('denies the per-key caller past RATE_LIMIT_PER_MINUTE (the 429 path)', async () => {
    const { checkApiRateLimit } = await import('../src/security')
    // Anonymous key: limit is 3 in this module instance.
    expect((await checkApiRateLimit(request())).allowed).toBe(true)
    expect((await checkApiRateLimit(request())).allowed).toBe(true)
    expect((await checkApiRateLimit(request())).allowed).toBe(true)
    expect((await checkApiRateLimit(request())).allowed).toBe(false)
  })

  it('checks the single global ceiling first, before per-key buckets', async () => {
    const { checkApiRateLimit, mintAnonymousVisitor } = await import('../src/security')
    // The shared 'anonymous' bucket is spent by the test above; hammer it
    // past the ceiling (30 in this module instance).
    for (let i = 0; i < 40; i++) {
      expect((await checkApiRateLimit(request())).allowed).toBe(false)
    }
    const visitor = mintAnonymousVisitor()
    const result = await checkApiRateLimit(request({ cookie: `katalyst-anon=${visitor.id}` }))
    // The aggregate is exhausted, so even a fresh visitor is denied
    // at the global check — before any per-key entry is created.
    expect(result.allowed).toBe(false)
  })

  it('gives sessions no second global budget: one shared ceiling for all callers', async () => {
    const { checkApiRateLimit, mintAnonymousVisitor } = await import('../src/security')
    const { getAuthService } = await import('../src/auth')
    const allowedAsVisitor = async () => {
      const visitor = mintAnonymousVisitor()
      return (await checkApiRateLimit(request({ cookie: `katalyst-anon=${visitor.id}` }))).allowed
    }
    // Distinct visitors, each under its own budget, exhaust the ceiling.
    let denied = false
    for (let i = 0; i < 40 && !denied; i++) {
      denied = !(await allowedAsVisitor())
    }
    expect(denied).toBe(true)

    const auth = await getAuthService()
    if (auth === null) {
      throw new Error('demo auth service not configured')
    }
    // Signed-in callers share the exhausted anonymous ceiling:
    // minting sessions grants no second aggregate budget.
    let allowed = 0
    for (let i = 0; i < 11; i++) {
      const { session } = await auth.signIn({
        email: 'middleware@example.com',
        password: 'middleware-' + 'password',
      })
      for (let j = 0; j < 3; j++) {
        const result = await checkApiRateLimit(
          request({ cookie: `katalyst_session=${session.token}` }),
        )
        allowed += result.allowed ? 1 : 0
      }
    }
    expect(allowed).toBe(0)
    // Sign-ins hash passwords; on a loaded host this exceeds the default
    // 5s test timeout.
  }, 30_000)
})
