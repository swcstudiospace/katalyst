import { describe, expect, it } from '@rstest/core'
import {
  CsrfError,
  createCsrfProtection,
  createRateLimiter,
  rateLimitHeaders,
  readCookie,
} from '../src/index'

/**
 * Request-security primitives (v0.5.0): signed double-submit
 * CSRF tokens and the fixed-window rate limiter the server
 * template composes as middleware.
 */

describe('csrf protection', () => {
  const protection = createCsrfProtection({ secret: 'test-secret-0123456789' })

  it('issues tokens that verify only for their session key', () => {
    const token = protection.issue('session-a')
    expect(protection.verify(token, 'session-a')).toBe(true)
    expect(protection.verify(token, 'session-b')).toBe(false)
    expect(protection.verify(`${token}x`, 'session-a')).toBe(false)
    expect(protection.verify('garbage', 'session-a')).toBe(false)
  })

  it('passes safe methods and demands a matching pair on mutations', () => {
    const token = protection.issue('s1')
    expect(protection.check({ method: 'GET', sessionKey: 's1' })).toBe(true)
    expect(
      protection.check({
        method: 'POST',
        cookieToken: token,
        headerToken: token,
        sessionKey: 's1',
      }),
    ).toBe(true)
    expect(protection.check({ method: 'POST', cookieToken: token, sessionKey: 's1' })).toBe(false)
    expect(
      protection.check({
        method: 'POST',
        cookieToken: token,
        headerToken: protection.issue('s1'),
        sessionKey: 's1',
      }),
    ).toBe(false)
    expect(() => protection.assert({ method: 'DELETE', sessionKey: 's1' })).toThrow(CsrfError)
  })

  it('expires tokens by the injected clock and parses cookie headers', () => {
    let now = new Date('2026-12-14T00:00:00Z')
    const timed = createCsrfProtection({
      secret: 'timed-test-secret-01',
      ttlMs: 1000,
      now: () => now,
    })
    const token = timed.issue('k')
    expect(timed.verify(token, 'k')).toBe(true)
    // Non-canonical expiry/signature forms the issuer never emits.
    const [noncePart = '', , sigPart = ''] = token.split('.')
    expect(timed.verify(`${noncePart}.1e9.${sigPart}`, 'k')).toBe(false)
    expect(timed.verify(`${noncePart}.9999999999999.${sigPart}!!`, 'k')).toBe(false)
    now = new Date(now.getTime() + 1001)
    expect(timed.verify(token, 'k')).toBe(false)
    expect(readCookie('a=1; katalyst-csrf=tok%20en; b=2', 'katalyst-csrf')).toBe('tok en')
    expect(readCookie(undefined, 'katalyst-csrf')).toBeUndefined()
    expect(readCookie('katalyst-csrf=%E0%A4%A', 'katalyst-csrf')).toBeUndefined()
  })

  it('rejects weak secrets at construction', () => {
    expect(() => createCsrfProtection({ secret: '' })).toThrow(
      expect.objectContaining({ code: 'csrf_secret_required' }),
    )
    expect(() => createCsrfProtection({ secret: 'short' })).toThrow(
      expect.objectContaining({ code: 'csrf_secret_required' }),
    )
  })

  it('rejects canonical-form tampering through the HMAC check', () => {
    const token = protection.issue('session-a')
    const [nonce = '', expiry = '', signature = ''] = token.split('.')
    // Flip one expiry digit, keeping the canonical decimal form the
    // format checks accept: only the HMAC comparison can catch this.
    const flippedExpiry = `${expiry.slice(0, -1)}${expiry.endsWith('0') ? '1' : '0'}`
    expect(protection.verify(`${nonce}.${flippedExpiry}.${signature}`, 'session-a')).toBe(false)
    // Flip one nonce character, keeping the base64url alphabet.
    const flippedNonce = `${nonce.startsWith('A') ? 'B' : 'A'}${nonce.slice(1)}`
    expect(protection.verify(`${flippedNonce}.${expiry}.${signature}`, 'session-a')).toBe(false)
  })
})

describe('rate limiter', () => {
  it('allows up to the limit per window, then denies with retry metadata', async () => {
    let now = new Date('2026-12-14T00:00:00Z')
    const limiter = createRateLimiter({ limit: 2, windowMs: 10_000, now: () => now })
    expect(await limiter.check('ip:1')).toMatchObject({ allowed: true, remaining: 1 })
    expect(await limiter.check('ip:1')).toMatchObject({ allowed: true, remaining: 0 })
    const denied = await limiter.check('ip:1')
    expect(denied.allowed).toBe(false)
    expect(denied.retryAfterMs).toBeGreaterThan(0)
    expect(rateLimitHeaders(denied)).toMatchObject({
      'ratelimit-limit': '2',
      'ratelimit-remaining': '0',
      'retry-after': '10',
    })
    expect((await limiter.check('ip:2')).allowed).toBe(true)
    now = new Date(now.getTime() + 10_000)
    expect((await limiter.check('ip:1')).allowed).toBe(true)
  })

  it('counts concurrent checks atomically', async () => {
    const limiter = createRateLimiter({ limit: 2, windowMs: 10_000 })
    const results = await Promise.all(Array.from({ length: 5 }, () => limiter.check('same')))
    expect(results.filter((r) => r.allowed)).toHaveLength(2)
  })

  it('evicts expired rotated keys instead of growing without bound', async () => {
    let now = new Date('2026-12-14T00:00:00Z')
    const limiter = createRateLimiter({ limit: 1, windowMs: 1000, now: () => now })
    for (let i = 0; i < 600; i += 1) {
      await limiter.check(`rotated-${i}`)
    }
    now = new Date(now.getTime() + 2000)
    // Expired entries are swept on later writes; rechecked keys start fresh.
    for (let i = 0; i < 600; i += 1) {
      expect((await limiter.check(`rotated-${i}`)).allowed).toBe(true)
    }
  })

  it('keeps counting correctly with more than 1024 live keys', async () => {
    const limiter = createRateLimiter({ limit: 2, windowMs: 60_000 })
    for (let i = 0; i < 1500; i += 1) {
      await limiter.check(`live-${i}`)
    }
    expect((await limiter.check('live-0')).allowed).toBe(true)
    expect((await limiter.check('live-0')).allowed).toBe(false)
    expect((await limiter.check('live-1499')).allowed).toBe(true)
  })

  it('bounds distinct tracked keys by evicting the least-recently-used at capacity', async () => {
    let now = new Date('2026-12-14T00:00:00Z')
    const limiter = createRateLimiter({ limit: 1, windowMs: 1000, now: () => now })
    for (let i = 0; i < 10_000; i += 1) {
      expect((await limiter.check(`cap-${i}`)).allowed).toBe(true)
    }
    // Store full of live keys: a brand-new key is served by evicting
    // the oldest (LRU) entry rather than failing closed, so rotating
    // callers cannot deny service to legitimate new keys.
    expect((await limiter.check('cap-overflow')).allowed).toBe(true)
    // cap-0 was the LRU entry: evicted, so it starts a fresh window.
    expect((await limiter.check('cap-0')).allowed).toBe(true)
    // After the window passes, capacity frees and new keys count normally.
    now = new Date(now.getTime() + 2000)
    expect((await limiter.check('cap-overflow')).allowed).toBe(true)
  })

  it('fails closed for new keys at capacity when failClosedOnFull is set', async () => {
    let now = new Date('2026-12-14T00:00:00Z')
    const limiter = createRateLimiter({
      limit: 1,
      windowMs: 1000,
      now: () => now,
      maxTrackedKeys: 2,
      failClosedOnFull: true,
    })
    expect((await limiter.check('a')).allowed).toBe(true)
    expect((await limiter.check('b')).allowed).toBe(true)
    // New key at capacity is denied instead of evicting/resetting a live counter.
    expect((await limiter.check('c')).allowed).toBe(false)
    now = new Date(now.getTime() + 2000)
    expect((await limiter.check('c')).allowed).toBe(true)
  })

  it('assert throws with the denial result attached', async () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 1000 })
    await limiter.assert('k')
    await expect(limiter.assert('k')).rejects.toMatchObject({ code: 'rate_limited' })
  })

  it('fails closed when the store throws', async () => {
    const limiter = createRateLimiter({
      limit: 5,
      windowMs: 60_000,
      store: {
        get: () => Promise.resolve(undefined),
        set: () => Promise.resolve(),
        increment: () => Promise.reject(new Error('store down')),
      },
    })
    const result = await limiter.check('ip:9')
    expect(result.allowed).toBe(false)
    expect(result.remaining).toBe(0)
  })
})
