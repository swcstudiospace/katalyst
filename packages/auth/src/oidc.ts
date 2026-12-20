import { createPublicKey, verify as cryptoVerify, type JsonWebKeyInput } from 'node:crypto'
import { AuthError } from './errors'

/**
 * OpenID Connect ID-token verification (v0.5.0), dependency-free:
 * discovery (`/.well-known/openid-configuration`), JWKS fetching
 * with a kid-miss refresh (key rotation), RS256/ES256 signature
 * verification through `node:crypto`, and the standard claim
 * checks (iss/aud/exp/nbf/sub) with a bounded clock tolerance.
 *
 * Verification only — the authorization-code dance lives in the
 * client; a Katalyst server receives ID tokens (or exchanges a
 * code at the provider) and proves them here. Every failure is
 * an `AuthError` with a stable code; nothing about *which* check
 * failed is safe to echo to an unauthenticated caller, so log
 * the code server-side and answer 401.
 */

export class OidcError extends AuthError {
  constructor(code: string, message: string) {
    super(code, message)
    this.name = 'OidcError'
  }
}

export type OidcFetch = (
  url: string,
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

export interface OidcClaims {
  iss: string
  sub: string
  aud: string | Array<string>
  exp: number
  iat?: number
  nbf?: number
  azp?: string
  email?: string
  email_verified?: boolean
  name?: string
  [claim: string]: unknown
}

/** The identity shape application code consumes after verification. */
export interface OidcIdentity {
  /** Stable provider subject (`sub`) — pair with the issuer as the external id. */
  subject: string
  issuer: string
  email: string | undefined
  emailVerified: boolean
  name: string | undefined
  claims: OidcClaims
}

export interface OidcVerifierOptions {
  issuer: string
  audience: string
  /** Skip discovery and fetch keys from here. */
  jwksUri?: string
  fetch?: OidcFetch
  now?: () => Date
  /** Seconds of leeway on exp/nbf/iat. Default 60. */
  clockToleranceSec?: number
  /** JWKS cache lifetime. Default 10 minutes. */
  jwksCacheTtlMs?: number
  /** Timeout for discovery/JWKS fetches. Default 5000ms. */
  fetchTimeoutMs?: number
}

export interface OidcVerifier {
  /**
   * Verify an ID token. Pass `expectedNonce` when the authentication
   * request carried a nonce: the token's `nonce` claim must then match
   * it exactly, which binds the token to that one transaction and
   * defeats replay of a captured token.
   */
  verifyIdToken(token: string, options?: { expectedNonce?: string }): Promise<OidcIdentity>
}

interface Jwk extends Record<string, unknown> {
  kid?: string
  kty?: string
  alg?: string
  use?: string
}

/**
 * Key material is fetched from the issuer and its discovery document,
 * so both URLs must be https - a cleartext endpoint lets an on-path
 * attacker substitute the JWKS and forge ID tokens. http is allowed
 * only for localhost development issuers.
 */
function assertSecureFetchUrl(url: string, what: string): void {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new OidcError('oidc_insecure_url', `${what} is not a valid URL`)
  }
  const isLocalhost =
    parsed.hostname === 'localhost' ||
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === '[::1]'
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocalhost)) {
    throw new OidcError(
      'oidc_insecure_url',
      `${what} must use https (http is allowed only for localhost development issuers)`,
    )
  }
}

function normalizeIssuer(issuer: string): string {
  return issuer.replace(/\/+$/, '')
}

function decodeJsonSegment(segment: string, what: string): Record<string, unknown> {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) {
    throw new OidcError('oidc_malformed_token', `ID token ${what} is not base64url JSON`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'))
  } catch {
    throw new OidcError('oidc_malformed_token', `ID token ${what} is not base64url JSON`)
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new OidcError('oidc_malformed_token', `ID token ${what} is not a JSON object`)
  }
  return parsed as Record<string, unknown>
}

class Verifier implements OidcVerifier {
  readonly #issuer: string
  readonly #audience: string
  readonly #fetch: OidcFetch
  readonly #now: () => Date
  readonly #toleranceSec: number
  readonly #cacheTtlMs: number
  #jwksUri: string | undefined
  #keys: Map<string, Jwk> | undefined
  #keysFetchedAt = 0
  #keysInflight: Promise<Map<string, Jwk>> | undefined
  #lastKidMissRefreshAt = 0

  readonly #fetchTimeoutMs: number

  constructor(options: OidcVerifierOptions) {
    assertSecureFetchUrl(options.issuer, 'OIDC issuer')
    if (options.jwksUri !== undefined) {
      assertSecureFetchUrl(options.jwksUri, 'OIDC jwksUri')
    }
    this.#issuer = normalizeIssuer(options.issuer)
    this.#audience = options.audience
    this.#jwksUri = options.jwksUri
    this.#fetch =
      options.fetch ??
      ((async (url: string, init?: { signal?: AbortSignal }) =>
        // `redirect: 'error'`: the issuer and JWKS URLs were validated as https,
        // so a redirect to http or an internal host must fail, not be followed.
        (
          globalThis as unknown as {
            fetch: (
              u: string,
              i?: { signal?: AbortSignal; redirect?: 'error' },
            ) => ReturnType<OidcFetch>
          }
        ).fetch(url, { ...init, redirect: 'error' })) as OidcFetch)
    this.#fetchTimeoutMs =
      options.fetchTimeoutMs !== undefined && options.fetchTimeoutMs > 0
        ? options.fetchTimeoutMs
        : 5000
    this.#now = options.now ?? (() => new Date())
    this.#toleranceSec = options.clockToleranceSec ?? 60
    this.#cacheTtlMs = options.jwksCacheTtlMs ?? 10 * 60 * 1000
  }

  /** Fetch + JSON-parse with a hard timeout and a 1MB body-size bound. */
  async #fetchJson(url: string, errorCode: string): Promise<unknown> {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort()
        reject(new Error('fetch timed out'))
      }, this.#fetchTimeoutMs)
    })
    const MAX_BODY_BYTES = 1_000_000
    type ResponseLike = {
      ok: boolean
      status: number
      json(): Promise<unknown>
      text?: () => Promise<string>
      body?: {
        getReader(): {
          read(): Promise<{ done: boolean; value?: Uint8Array }>
          cancel(): Promise<void>
        }
      } | null
    }
    const operation = async (): Promise<unknown> => {
      const fetchWithSignal = this.#fetch as (
        u: string,
        init?: { signal: AbortSignal },
      ) => Promise<ResponseLike>
      const response = await fetchWithSignal(url, { signal: controller.signal })
      if (!response.ok) {
        throw new OidcError(errorCode, `OIDC fetch failed with HTTP ${response.status}`)
      }
      try {
        if (response.body && typeof response.body.getReader === 'function') {
          const reader = response.body.getReader()
          const chunks: Array<Uint8Array> = []
          let total = 0
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            if (value) {
              total += value.byteLength
              if (total > MAX_BODY_BYTES) {
                controller.abort()
                await reader.cancel().catch(() => undefined)
                throw new OidcError(errorCode, 'OIDC document exceeds the size bound')
              }
              chunks.push(value)
            }
          }
          const text = new TextDecoder().decode(Buffer.concat(chunks))
          return JSON.parse(text) as unknown
        }
        if (typeof response.text === 'function') {
          const text = await response.text()
          if (text.length > MAX_BODY_BYTES) {
            throw new OidcError(errorCode, 'OIDC document exceeds the size bound')
          }
          return JSON.parse(text) as unknown
        }
        const parsed: unknown = await response.json()
        if (JSON.stringify(parsed).length > MAX_BODY_BYTES) {
          throw new OidcError(errorCode, 'OIDC document exceeds the size bound')
        }
        return parsed
      } catch (error) {
        if (error instanceof OidcError) throw error
        throw new OidcError(errorCode, 'OIDC document is not valid JSON')
      }
    }
    try {
      return await Promise.race([operation(), timeout])
    } catch (error) {
      if (error instanceof OidcError) throw error
      throw new OidcError(errorCode, 'OIDC fetch failed or timed out')
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  async #discoverJwksUri(): Promise<string> {
    if (this.#jwksUri) {
      return this.#jwksUri
    }
    const parsed: unknown = await this.#fetchJson(
      `${this.#issuer}/.well-known/openid-configuration`,
      'oidc_discovery_failed',
    )
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new OidcError('oidc_discovery_failed', 'OIDC discovery document is not a JSON object')
    }
    const config = parsed as { issuer?: unknown; jwks_uri?: unknown }
    // Never trust a discovery document minted for another issuer:
    // its jwks_uri would point key fetching at the wrong authority.
    if (typeof config.issuer !== 'string' || normalizeIssuer(config.issuer) !== this.#issuer) {
      throw new OidcError(
        'oidc_discovery_failed',
        'OIDC discovery document issuer does not match the configured issuer',
      )
    }
    if (typeof config.jwks_uri !== 'string') {
      throw new OidcError('oidc_discovery_failed', 'OIDC discovery document has no jwks_uri')
    }
    assertSecureFetchUrl(config.jwks_uri, 'OIDC discovery jwks_uri')
    this.#jwksUri = config.jwks_uri
    return this.#jwksUri
  }

  async #loadKeys(force: boolean): Promise<Map<string, Jwk>> {
    const nowMs = this.#now().getTime()
    if (!force && this.#keys && nowMs - this.#keysFetchedAt < this.#cacheTtlMs) {
      return this.#keys
    }
    if (this.#keysInflight) {
      return this.#keysInflight
    }
    const inflight = (async (): Promise<Map<string, Jwk>> => {
      const uri = await this.#discoverJwksUri()
      const parsed: unknown = await this.#fetchJson(uri, 'oidc_jwks_failed')
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new OidcError('oidc_jwks_failed', 'JWKS document is not a JSON object')
      }
      const body = parsed as { keys?: unknown }
      if (!Array.isArray(body.keys)) {
        throw new OidcError('oidc_jwks_failed', 'JWKS document has no keys array')
      }
      const keys = new Map<string, Jwk>()
      const kidless: Array<Jwk> = []
      for (const entry of body.keys as Array<unknown>) {
        if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
          continue
        }
        const key = entry as Jwk
        if (key.use !== undefined && key.use !== 'sig') {
          continue
        }
        if (typeof key.kid === 'string') {
          keys.set(key.kid, key)
        } else {
          kidless.push(key)
        }
      }
      // Providers with a single signing key sometimes omit kid on
      // both the JWKS entry and the token header; accept that only
      // when exactly one kid-less key exists (never ambiguous).
      if (kidless.length === 1) {
        keys.set('', kidless[0] as Jwk)
      }
      this.#keys = keys
      this.#keysFetchedAt = this.#now().getTime()
      return keys
    })()
    this.#keysInflight = inflight
    try {
      return await inflight
    } finally {
      if (this.#keysInflight === inflight) {
        this.#keysInflight = undefined
      }
    }
  }

  async #keyFor(kid: string): Promise<Jwk> {
    let keys = await this.#loadKeys(false)
    let key = keys.get(kid)
    if (key === undefined) {
      // Unknown kid: provider may have rotated — refetch, but at most
      // once per 30s (coalesced in #loadKeys) so novel-kid spam cannot
      // force an upstream fetch per request.
      const nowMs = this.#now().getTime()
      if (nowMs - this.#lastKidMissRefreshAt >= 30_000) {
        this.#lastKidMissRefreshAt = nowMs
        keys = await this.#loadKeys(true)
        key = keys.get(kid)
      }
    }
    if (key === undefined) {
      if (kid === '') {
        throw new OidcError(
          'oidc_missing_kid',
          'ID token header has no kid and no single kid-less JWKS key exists',
        )
      }
      // The kid is attacker-controlled: never interpolate it into a
      // message callers may log (log forging / reflection).
      throw new OidcError('oidc_unknown_kid', 'No JWKS key matches the ID token kid')
    }
    return key
  }

  async verifyIdToken(token: string, options?: { expectedNonce?: string }): Promise<OidcIdentity> {
    // Bound the input before any decoding work: a compact JWS ID
    // token is a few KB at most; anything larger is not one.
    if (token.length > 16_384) {
      throw new OidcError('oidc_malformed_token', 'ID token exceeds the maximum size')
    }
    const parts = token.split('.')
    if (parts.length !== 3) {
      throw new OidcError('oidc_malformed_token', 'ID token is not a compact JWS')
    }
    const [encodedHeader = '', encodedClaims = '', signatureSegment = ''] = parts
    const header = decodeJsonSegment(encodedHeader, 'header')
    const claims = decodeJsonSegment(encodedClaims, 'claims') as OidcClaims
    // Only ID tokens are accepted here: a JWT minted for another
    // purpose (e.g. an at+jwt access token) must not pass as one.
    if (header.typ !== undefined && header.typ !== 'JWT') {
      throw new OidcError('oidc_malformed_token', 'ID token typ header is not "JWT"')
    }
    const alg = header.alg
    if (alg !== 'RS256' && alg !== 'ES256') {
      throw new OidcError('oidc_unsupported_alg', 'Unsupported ID token alg')
    }
    const kid = typeof header.kid === 'string' ? header.kid : ''
    const jwk = await this.#keyFor(kid)
    if (jwk.alg !== undefined && jwk.alg !== alg) {
      throw new OidcError('oidc_bad_key', 'JWKS key alg does not match the ID token alg')
    }
    let publicKey: ReturnType<typeof createPublicKey>
    try {
      // Import public components only: a JWKS entry carrying private
      // material (d, p, q, ...) must never reach createPublicKey.
      const publicJwk: Record<string, unknown> = {}
      for (const field of ['kty', 'kid', 'use', 'alg', 'n', 'e', 'x', 'y', 'crv']) {
        if (jwk[field] !== undefined) {
          publicJwk[field] = jwk[field]
        }
      }
      publicKey = createPublicKey({ key: publicJwk, format: 'jwk' } as JsonWebKeyInput)
    } catch {
      throw new OidcError('oidc_bad_key', 'JWKS key cannot be imported')
    }
    // Bind alg to the key type: node's verify() would otherwise accept an
    // RSA signature under an ES256 header (algorithm confusion).
    const keyType = publicKey.asymmetricKeyType
    const curve = publicKey.asymmetricKeyDetails?.namedCurve
    if (alg === 'RS256' ? keyType !== 'rsa' : keyType !== 'ec' || curve !== 'prime256v1') {
      throw new OidcError('oidc_bad_signature', 'ID token alg does not match the signing key type')
    }
    if (!/^[A-Za-z0-9_-]+$/.test(signatureSegment)) {
      throw new OidcError('oidc_bad_signature', 'ID token signature verification failed')
    }
    const signature = Buffer.from(signatureSegment, 'base64url')
    const signingInput = Buffer.from(`${encodedHeader}.${encodedClaims}`, 'utf8')
    let verified: boolean
    try {
      verified =
        alg === 'RS256'
          ? cryptoVerify('RSA-SHA256', signingInput, publicKey, signature)
          : cryptoVerify(
              'SHA256',
              signingInput,
              { key: publicKey, dsaEncoding: 'ieee-p1363' },
              signature,
            )
    } catch {
      throw new OidcError('oidc_bad_signature', 'ID token signature verification failed')
    }
    if (!verified) {
      throw new OidcError('oidc_bad_signature', 'ID token signature verification failed')
    }

    const nowSec = Math.floor(this.#now().getTime() / 1000)
    const tolerance = this.#toleranceSec
    if (typeof claims.iss !== 'string' || normalizeIssuer(claims.iss) !== this.#issuer) {
      throw new OidcError('oidc_bad_issuer', 'ID token issuer does not match')
    }
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
    if (!audiences.includes(this.#audience)) {
      throw new OidcError('oidc_bad_audience', 'ID token audience does not include this client')
    }
    if ((audiences.length > 1 || claims.azp !== undefined) && claims.azp !== this.#audience) {
      throw new OidcError('oidc_bad_azp', 'ID token azp does not match this client')
    }
    if (
      typeof claims.exp !== 'number' ||
      !Number.isFinite(claims.exp) ||
      nowSec > claims.exp + tolerance
    ) {
      throw new OidcError('oidc_expired', 'ID token is expired')
    }
    // A present-but-non-numeric nbf/iat is malformed, not absent:
    // silently skipping the check would let a correctly-signed
    // token with string claims bypass the time bounds entirely.
    if (
      claims.nbf !== undefined &&
      (typeof claims.nbf !== 'number' || !Number.isFinite(claims.nbf))
    ) {
      throw new OidcError('oidc_not_yet_valid', 'ID token is not yet valid')
    }
    if (typeof claims.nbf === 'number' && nowSec + tolerance < claims.nbf) {
      throw new OidcError('oidc_not_yet_valid', 'ID token is not yet valid')
    }
    // iat is a required ID-token claim (OIDC Core section 2): a token
    // without it carries no issuance-time anchor at all.
    if (claims.iat === undefined) {
      throw new OidcError('oidc_missing_iat', 'ID token has no iat claim')
    }
    if (typeof claims.iat !== 'number' || !Number.isFinite(claims.iat)) {
      throw new OidcError('oidc_issued_in_future', 'ID token iat is in the future')
    }
    if (typeof claims.iat === 'number' && nowSec + tolerance < claims.iat) {
      throw new OidcError('oidc_issued_in_future', 'ID token iat is in the future')
    }
    if (typeof claims.sub !== 'string' || claims.sub === '') {
      throw new OidcError('oidc_missing_sub', 'ID token has no subject')
    }
    if (options?.expectedNonce !== undefined && claims.nonce !== options.expectedNonce) {
      throw new OidcError('oidc_bad_nonce', 'ID token nonce does not match the expected nonce')
    }
    return {
      subject: claims.sub,
      issuer: claims.iss,
      email: typeof claims.email === 'string' ? claims.email : undefined,
      emailVerified: claims.email_verified === true,
      name: typeof claims.name === 'string' ? claims.name : undefined,
      claims,
    }
  }
}

export function createOidcVerifier(options: OidcVerifierOptions): OidcVerifier {
  return new Verifier(options)
}
