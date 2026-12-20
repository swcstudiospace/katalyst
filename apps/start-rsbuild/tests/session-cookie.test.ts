import { describe, expect, it } from '@rstest/core'
import {
  clearedSessionCookieHeader,
  cookieIsSecure,
  readSessionToken,
  sessionCookieHeader,
} from '../src/auth'

// SOTA v0.6 S5 (Secure cookie) and S7 (malformed cookie is not a 500).

const req = (url: string, cookie?: string) =>
  new Request(url, { headers: cookie ? { cookie } : {} })

describe('session cookie Secure attribute (S5)', () => {
  it('is Secure over https and in production, never over plain http in development', () => {
    const expiresAt = new Date(Date.now() + 60_000)
    const original = process.env.NODE_ENV
    try {
      process.env.NODE_ENV = 'development'
      expect(cookieIsSecure(req('http://localhost/'))).toBe(false)
      expect(cookieIsSecure(req('https://example.com/'))).toBe(true)
      expect(sessionCookieHeader('t', expiresAt, cookieIsSecure(req('https://x.dev/')))).toContain(
        '; Secure',
      )
      expect(sessionCookieHeader('t', expiresAt, false)).not.toContain('Secure')

      process.env.NODE_ENV = 'production'
      expect(cookieIsSecure(req('http://behind-a-proxy/'))).toBe(true)
      expect(sessionCookieHeader('t', expiresAt)).toContain('; Secure')
      expect(clearedSessionCookieHeader()).toContain('; Secure')
    } finally {
      process.env.NODE_ENV = original
    }
  })
})

describe('malformed session cookie (S7)', () => {
  it('reads as no session instead of throwing', () => {
    expect(readSessionToken(req('http://localhost/', 'katalyst_session=%E0%A4%A'))).toBeNull()
    expect(readSessionToken(req('http://localhost/', 'katalyst_session=abc%20def'))).toBe('abc def')
  })
})
