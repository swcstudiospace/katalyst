import { describe, expect, it } from '@rstest/core'
import { csrf, csrfRequestAllowed, csrfSessionKey, rateLimitKey } from '../src/security'

/**
 * Template request-security posture (v0.5.0): CSRF binds to the
 * session cookie (mutations without one are not challenged —
 * there is no ambient cookie authority to ride), and the rate
 * limiter keys by session, else forwarded IP, else anonymous.
 */

function request(
  init: { method?: string; cookie?: string; headers?: Record<string, string> } = {},
): Request {
  return new Request('http://localhost/api/me', {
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
    // No session cookie → no ambient authority → not challenged.
    expect(csrfRequestAllowed(request({ method: 'POST' }))).toBe(true)
  })
})

describe('rate limit identity', () => {
  it('prefers session, ignores untrusted X-Forwarded-For, then anonymous', () => {
    expect(rateLimitKey(request({ cookie: SESSION }))).toBe('session:session-123')
    // Untrusted by default: a client-supplied XFF must not key the bucket.
    expect(rateLimitKey(request({ headers: { 'x-forwarded-for': '203.0.113.7, 10.0.0.1' } }))).toBe(
      'anonymous',
    )
    expect(rateLimitKey(request())).toBe('anonymous')
    const previous = process.env.TRUSTED_PROXY_HOPS
    process.env.TRUSTED_PROXY_HOPS = '1'
    try {
      // One trusted proxy appended 10.0.0.1; the client hop is left of it.
      expect(rateLimitKey(request({ headers: { 'x-forwarded-for': '192.0.2.1, 10.0.0.1' } }))).toBe(
        'ip:192.0.2.1',
      )
    } finally {
      if (previous === undefined) delete process.env.TRUSTED_PROXY_HOPS
      else process.env.TRUSTED_PROXY_HOPS = previous
    }
  })

  it('does not 500 on a malformed percent-escape in the csrf cookie', () => {
    expect(
      csrfRequestAllowed(
        request({ method: 'POST', cookie: `${SESSION}; ${csrf.cookieName}=%E0%A4%A` }),
      ),
    ).toBe(false)
  })
})
