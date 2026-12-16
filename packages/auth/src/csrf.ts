import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { AuthError } from './errors'

/**
 * CSRF protection (v0.5.0): signed double-submit tokens. The
 * server issues a token bound to the caller's session key, the
 * client keeps it in a cookie, and state-changing requests must
 * echo it in a header. A cross-site form can ride the cookie
 * but cannot read it, so it cannot produce the header.
 *
 * Tokens are stateless — `<nonce>.<expiry>.<hmac>` where the
 * HMAC-SHA256 covers `<sessionKey>.<nonce>.<expiry>` under the
 * app secret — so verification needs no store and a token
 * minted for one session is worthless to another. Safe methods
 * (GET/HEAD/OPTIONS) are never challenged.
 */

export class CsrfError extends AuthError {
  constructor(message: string) {
    super('csrf_failed', message)
    this.name = 'CsrfError'
  }
}

export interface CsrfProtectionOptions {
  /** App secret for the HMAC. Required whenever protection is created. */
  secret: string
  /** Token lifetime. Default: 24 hours. */
  ttlMs?: number
  now?: () => Date
}

export interface CsrfProtection {
  readonly cookieName: string
  readonly headerName: string
  /** Mint a token for a session key (session id, or 'anonymous'). */
  issue(sessionKey: string): string
  /** Constant-time verification of a token against its session key. */
  verify(token: string, sessionKey: string): boolean
  /**
   * The request guard: true when the request may proceed.
   * Safe methods always pass; others need matching cookie and
   * header tokens that verify against the session key.
   */
  check(input: {
    method: string
    cookieToken?: string | undefined
    headerToken?: string | undefined
    sessionKey: string
  }): boolean
  /** Guard form of `check`: throws `CsrfError` when it would return false. */
  assert(input: {
    method: string
    cookieToken?: string | undefined
    headerToken?: string | undefined
    sessionKey: string
  }): void
}

const SAFE_METHODS: Record<string, true> = { GET: true, HEAD: true, OPTIONS: true }
const COOKIE_NAME = 'katalyst-csrf'
const HEADER_NAME = 'x-katalyst-csrf'

class Protection implements CsrfProtection {
  readonly cookieName = COOKIE_NAME
  readonly headerName = HEADER_NAME
  readonly #secret: string
  readonly #ttlMs: number
  readonly #now: () => Date

  constructor(options: CsrfProtectionOptions) {
    if (options.secret === '') {
      throw new AuthError('csrf_secret_required', 'CSRF protection needs a non-empty secret')
    }
    // The secret keys every token's HMAC, and an attacker can obtain
    // validly-signed tokens for a session key they control - a short
    // secret is then brute-forceable offline from that known plaintext,
    // after which tokens can be forged for any session.
    if (options.secret.length < 16) {
      throw new AuthError(
        'csrf_secret_required',
        'CSRF secret must be at least 16 characters (use 32+ random bytes in production)',
      )
    }
    this.#secret = options.secret
    this.#ttlMs = options.ttlMs ?? 24 * 60 * 60 * 1000
    this.#now = options.now ?? (() => new Date())
  }

  #signature(sessionKey: string, nonce: string, expiry: number): string {
    return createHmac('sha256', this.#secret)
      .update(`${sessionKey}.${nonce}.${expiry}`)
      .digest('base64url')
  }

  issue(sessionKey: string): string {
    const nonce = randomBytes(16).toString('base64url')
    const expiry = this.#now().getTime() + this.#ttlMs
    return `${nonce}.${expiry}.${this.#signature(sessionKey, nonce, expiry)}`
  }

  verify(token: string, sessionKey: string): boolean {
    const parts = token.split('.')
    if (parts.length !== 3) {
      return false
    }
    const [nonce = '', expiryRaw = '', signature = ''] = parts
    // Canonical decimal expiry only: Number() would also parse
    // '1e9', hex and whitespace forms the issuer never emits.
    if (nonce === '' || !/^\d+$/.test(expiryRaw) || !/^[-_A-Za-z0-9]+$/.test(signature)) {
      return false
    }
    const expiry = Number(expiryRaw)
    if (!Number.isInteger(expiry) || expiry <= this.#now().getTime()) {
      return false
    }
    const expected = Buffer.from(this.#signature(sessionKey, nonce, expiry), 'utf8')
    const provided = Buffer.from(signature, 'utf8')
    return expected.length === provided.length && timingSafeEqual(expected, provided)
  }

  check(input: {
    method: string
    cookieToken?: string | undefined
    headerToken?: string | undefined
    sessionKey: string
  }): boolean {
    if (SAFE_METHODS[input.method.toUpperCase()] === true) {
      return true
    }
    const { cookieToken, headerToken, sessionKey } = input
    if (!cookieToken || !headerToken) {
      return false
    }
    const cookie = Buffer.from(cookieToken, 'utf8')
    const header = Buffer.from(headerToken, 'utf8')
    if (cookie.length !== header.length || !timingSafeEqual(cookie, header)) {
      return false
    }
    return this.verify(cookieToken, sessionKey)
  }

  assert(input: {
    method: string
    cookieToken?: string | undefined
    headerToken?: string | undefined
    sessionKey: string
  }): void {
    if (!this.check(input)) {
      throw new CsrfError('CSRF validation failed')
    }
  }
}

export function createCsrfProtection(options: CsrfProtectionOptions): CsrfProtection {
  return new Protection(options)
}

/** Read one cookie value from a `Cookie` header; undefined when absent. */
export function readCookie(
  cookieHeader: string | null | undefined,
  name: string,
): string | undefined {
  if (!cookieHeader) {
    return undefined
  }
  for (const part of cookieHeader.split(';')) {
    const [rawName = '', ...rest] = part.split('=')
    if (rawName.trim() === name) {
      try {
        return decodeURIComponent(rest.join('=').trim())
      } catch {
        return undefined
      }
    }
  }
  return undefined
}
