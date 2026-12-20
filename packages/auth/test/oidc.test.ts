import { sign as cryptoSign, generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from '@rstest/core'
import { createOidcVerifier, type OidcFetch } from '../src/index'

/**
 * OIDC verifier (v0.5.0) against an in-process fake issuer: a
 * real RSA keypair, real JWK export, real RS256 signatures —
 * only the HTTP transport is doubled (discovery + JWKS).
 */

const ISSUER = 'https://issuer.example.test'
const AUDIENCE = 'katalyst-test-client'

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const publicJwk = publicKey.export({ format: 'jwk' }) as Record<string, unknown>
const JWKS = { keys: [{ ...publicJwk, kid: 'test-key-1', use: 'sig', alg: 'RS256' }] }

const fakeFetch: OidcFetch = (url) => {
  if (url === `${ISSUER}/.well-known/openid-configuration`) {
    return Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ issuer: ISSUER, jwks_uri: `${ISSUER}/jwks.json` }),
    })
  }
  if (url === `${ISSUER}/jwks.json`) {
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(JWKS) })
  }
  return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) })
}

function base64url(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
}

const NOW = new Date('2026-12-14T12:00:00Z')
const nowSec = Math.floor(NOW.getTime() / 1000)

function makeToken(claims: Record<string, unknown>, header: Record<string, unknown> = {}): string {
  const fullHeader = { alg: 'RS256', kid: 'test-key-1', typ: 'JWT', ...header }
  const signingInput = `${base64url(fullHeader)}.${base64url(claims)}`
  if (fullHeader.alg === 'none') {
    return `${signingInput}.`
  }
  const signature = cryptoSign('RSA-SHA256', Buffer.from(signingInput, 'utf8'), privateKey)
  return `${signingInput}.${signature.toString('base64url')}`
}

function validClaims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    iss: ISSUER,
    sub: 'subject-123',
    aud: AUDIENCE,
    exp: nowSec + 600,
    iat: nowSec - 10,
    email: 'ada@example.com',
    email_verified: true,
    name: 'Ada',
    ...overrides,
  }
}

function verifier() {
  return createOidcVerifier({
    issuer: ISSUER,
    audience: AUDIENCE,
    fetch: fakeFetch,
    now: () => NOW,
  })
}

describe('oidc verifier', () => {
  it('verifies a well-formed ID token and maps the identity', async () => {
    const identity = await verifier().verifyIdToken(makeToken(validClaims()))
    expect(identity.subject).toBe('subject-123')
    expect(identity.email).toBe('ada@example.com')
    expect(identity.emailVerified).toBe(true)
    expect(identity.name).toBe('Ada')
  })

  it('accepts a kid-less token against a single kid-less JWKS key and normalises issuer slashes', async () => {
    const kidlessFetch: OidcFetch = (url) => {
      if (url.endsWith('/jwks.json')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ keys: [{ ...publicJwk, use: 'sig', alg: 'RS256' }] }),
        })
      }
      return fakeFetch(url)
    }
    const v = createOidcVerifier({
      issuer: `${ISSUER}//`,
      audience: AUDIENCE,
      fetch: kidlessFetch,
      now: () => NOW,
    })
    const identity = await v.verifyIdToken(makeToken(validClaims(), { kid: undefined }))
    expect(identity.subject).toBe('subject-123')
  })

  it('rejects tampered signatures, expired tokens, and wrong iss/aud', async () => {
    const good = makeToken(validClaims())
    const tampered = `${good.slice(0, -4)}AAAA`
    await expect(verifier().verifyIdToken(tampered)).rejects.toMatchObject({
      code: 'oidc_bad_signature',
    })
    await expect(
      verifier().verifyIdToken(makeToken(validClaims({ exp: nowSec - 3600 }))),
    ).rejects.toMatchObject({ code: 'oidc_expired' })
    await expect(
      verifier().verifyIdToken(makeToken(validClaims({ iss: 'https://evil.example' }))),
    ).rejects.toMatchObject({ code: 'oidc_bad_issuer' })
    await expect(
      verifier().verifyIdToken(makeToken(validClaims({ aud: 'someone-else' }))),
    ).rejects.toMatchObject({ code: 'oidc_bad_audience' })
  })

  it('rejects non-numeric nbf/iat claims instead of skipping the time checks', async () => {
    await expect(
      verifier().verifyIdToken(makeToken(validClaims({ nbf: String(nowSec - 3600) }))),
    ).rejects.toMatchObject({ code: 'oidc_not_yet_valid' })
    await expect(
      verifier().verifyIdToken(makeToken(validClaims({ iat: String(nowSec - 3600) }))),
    ).rejects.toMatchObject({ code: 'oidc_issued_in_future' })
    await expect(
      verifier().verifyIdToken(makeToken(validClaims({ exp: String(nowSec + 600) }))),
    ).rejects.toMatchObject({ code: 'oidc_expired' })
  })

  it('rejects alg=none, unknown kid, and malformed tokens', async () => {
    await expect(
      verifier().verifyIdToken(makeToken(validClaims(), { alg: 'none' })),
    ).rejects.toMatchObject({ code: 'oidc_unsupported_alg' })
    await expect(
      verifier().verifyIdToken(makeToken(validClaims(), { kid: 'unknown-key' })),
    ).rejects.toMatchObject({ code: 'oidc_unknown_kid' })
    await expect(verifier().verifyIdToken('not-a-jwt')).rejects.toMatchObject({
      code: 'oidc_malformed_token',
    })
  })

  it('requires azp when aud has multiple values and rejects alg/key mismatch as a bad key', async () => {
    await expect(
      verifier().verifyIdToken(makeToken(validClaims({ aud: [AUDIENCE, 'other'] }))),
    ).rejects.toMatchObject({ code: 'oidc_bad_azp' })
    await expect(
      verifier().verifyIdToken(makeToken(validClaims({ aud: [AUDIENCE, 'other'], azp: AUDIENCE }))),
    ).resolves.toMatchObject({ subject: 'subject-123' })
    // The JWKS key declares alg RS256, so an ES256 header is rejected
    // by the alg/key-type binding as a bad key, before signature work.
    // (Genuine signature failures are pinned by the tampered-token test
    // above: they surface as oidc_bad_signature.)
    await expect(
      verifier().verifyIdToken(makeToken(validClaims(), { alg: 'ES256' })),
    ).rejects.toMatchObject({ code: 'oidc_bad_key' })
  })

  it('verifies a genuine ES256 token against an EC JWKS key and rejects HS256', async () => {
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    const ecJwk = ec.publicKey.export({ format: 'jwk' }) as Record<string, unknown>
    const ecFetch: OidcFetch = (url) => {
      if (url === `${ISSUER}/.well-known/openid-configuration`) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ issuer: ISSUER, jwks_uri: `${ISSUER}/jwks.json` }),
        })
      }
      if (url === `${ISSUER}/jwks.json`) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({ keys: [{ ...ecJwk, kid: 'test-key-ec', use: 'sig', alg: 'ES256' }] }),
        })
      }
      return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) })
    }
    const ecVerifier = createOidcVerifier({
      issuer: ISSUER,
      audience: AUDIENCE,
      fetch: ecFetch,
      now: () => NOW,
    })
    const header = { alg: 'ES256', kid: 'test-key-ec', typ: 'JWT' }
    const signingInput = `${base64url(header)}.${base64url(validClaims())}`
    const signature = cryptoSign('SHA256', Buffer.from(signingInput, 'utf8'), {
      key: ec.privateKey,
      dsaEncoding: 'ieee-p1363',
    })
    const identity = await ecVerifier.verifyIdToken(
      `${signingInput}.${signature.toString('base64url')}`,
    )
    expect(identity.subject).toBe('subject-123')
    // HS256 (public-key-as-HMAC-secret confusion) is not in the allowlist.
    await expect(
      verifier().verifyIdToken(makeToken(validClaims(), { alg: 'HS256' })),
    ).rejects.toMatchObject({ code: 'oidc_unsupported_alg' })
  })

  it('enforces the nonce when the caller supplies the expected value', async () => {
    const withNonce = makeToken(validClaims({ nonce: 'nonce-abc' }))
    await expect(
      verifier().verifyIdToken(withNonce, { expectedNonce: 'nonce-abc' }),
    ).resolves.toMatchObject({ subject: 'subject-123' })
    await expect(
      verifier().verifyIdToken(withNonce, { expectedNonce: 'nonce-other' }),
    ).rejects.toMatchObject({ code: 'oidc_bad_nonce' })
    // A token with no nonce claim cannot satisfy an expected nonce.
    await expect(
      verifier().verifyIdToken(makeToken(validClaims()), { expectedNonce: 'nonce-abc' }),
    ).rejects.toMatchObject({ code: 'oidc_bad_nonce' })
    // Without an expectation the claim is not required.
    await expect(verifier().verifyIdToken(makeToken(validClaims()))).resolves.toMatchObject({
      subject: 'subject-123',
    })
  })

  it('rejects non-JWT typ, a missing iat, oversized tokens, and cleartext issuers', async () => {
    await expect(
      verifier().verifyIdToken(makeToken(validClaims(), { typ: 'at+jwt' })),
    ).rejects.toMatchObject({ code: 'oidc_malformed_token' })
    const noIat = validClaims()
    delete noIat.iat
    await expect(verifier().verifyIdToken(makeToken(noIat))).rejects.toMatchObject({
      code: 'oidc_missing_iat',
    })
    await expect(verifier().verifyIdToken('a'.repeat(16_385))).rejects.toMatchObject({
      code: 'oidc_malformed_token',
    })
    expect(() =>
      createOidcVerifier({
        issuer: 'http://issuer.example.test',
        audience: AUDIENCE,
        fetch: fakeFetch,
      }),
    ).toThrow(expect.objectContaining({ code: 'oidc_insecure_url' }))
    // http stays available for localhost development issuers.
    expect(() =>
      createOidcVerifier({ issuer: 'http://localhost:8080', audience: AUDIENCE, fetch: fakeFetch }),
    ).not.toThrow()
  })

  it('does not refetch JWKS for every unknown kid', async () => {
    let jwksFetches = 0
    const countingFetch: OidcFetch = (url) => {
      if (url.endsWith('/jwks.json')) jwksFetches += 1
      return fakeFetch(url)
    }
    const v = createOidcVerifier({
      issuer: ISSUER,
      audience: AUDIENCE,
      fetch: countingFetch,
      now: () => NOW,
    })
    await expect(
      v.verifyIdToken(makeToken(validClaims(), { kid: 'nope-1' })),
    ).rejects.toMatchObject({ code: 'oidc_unknown_kid' })
    await expect(
      v.verifyIdToken(makeToken(validClaims(), { kid: 'nope-2' })),
    ).rejects.toMatchObject({ code: 'oidc_unknown_kid' })
    expect(jwksFetches).toBe(2) // initial load + one rate-limited kid-miss refresh
  })

  it('validates azp whenever present, even with a single audience', async () => {
    await expect(
      verifier().verifyIdToken(makeToken(validClaims({ azp: 'someone-else' }))),
    ).rejects.toMatchObject({ code: 'oidc_bad_azp' })
    await expect(
      verifier().verifyIdToken(makeToken(validClaims({ azp: AUDIENCE }))),
    ).resolves.toMatchObject({ subject: 'subject-123' })
  })

  it('wraps malformed discovery/JWKS payloads as OidcError, not TypeError', async () => {
    const nullDiscovery: OidcFetch = () =>
      Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(null) })
    await expect(
      createOidcVerifier({
        issuer: ISSUER,
        audience: AUDIENCE,
        fetch: nullDiscovery,
        now: () => NOW,
      }).verifyIdToken(makeToken(validClaims())),
    ).rejects.toMatchObject({ code: 'oidc_discovery_failed' })
    const nullJwks: OidcFetch = (url) => {
      if (url.endsWith('/jwks.json')) {
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(null) })
      }
      return fakeFetch(url)
    }
    await expect(
      createOidcVerifier({
        issuer: ISSUER,
        audience: AUDIENCE,
        fetch: nullJwks,
        now: () => NOW,
      }).verifyIdToken(makeToken(validClaims())),
    ).rejects.toMatchObject({ code: 'oidc_jwks_failed' })
    const nullKeyEntry: OidcFetch = (url) => {
      if (url.endsWith('/jwks.json')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ keys: [null, JWKS.keys[0] as unknown] }),
        })
      }
      return fakeFetch(url)
    }
    await expect(
      createOidcVerifier({
        issuer: ISSUER,
        audience: AUDIENCE,
        fetch: nullKeyEntry,
        now: () => NOW,
      }).verifyIdToken(makeToken(validClaims())),
    ).resolves.toMatchObject({ subject: 'subject-123' })
  })

  it('rejects discovery documents issued for another issuer', async () => {
    const evilIssuer: OidcFetch = (url) => {
      if (url === `${ISSUER}/.well-known/openid-configuration`) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              issuer: 'https://evil.example.test',
              jwks_uri: 'https://evil.example.test/jwks.json',
            }),
        })
      }
      return fakeFetch(url)
    }
    await expect(
      createOidcVerifier({
        issuer: ISSUER,
        audience: AUDIENCE,
        fetch: evilIssuer,
        now: () => NOW,
      }).verifyIdToken(makeToken(validClaims())),
    ).rejects.toMatchObject({ code: 'oidc_discovery_failed' })
  })

  it('times out a hanging discovery fetch and bounds document size', async () => {
    const hanging: OidcFetch = () => new Promise(() => undefined) as never
    await expect(
      createOidcVerifier({
        issuer: ISSUER,
        audience: AUDIENCE,
        fetch: hanging,
        fetchTimeoutMs: 10,
        now: () => NOW,
      }).verifyIdToken(makeToken(validClaims())),
    ).rejects.toMatchObject({ code: 'oidc_discovery_failed' })
    const oversize = {
      ok: true,
      status: 200,
      json: () => Promise.resolve({}),
      text: () => Promise.resolve('x'.repeat(1_000_001)),
    } as unknown as ReturnType<OidcFetch> extends Promise<infer T> ? T : never
    // A body that stalls after headers must also time out.
    const hangingBody = (() =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () => new Promise(() => undefined),
        text: () => new Promise(() => undefined),
      })) as unknown as OidcFetch
    await expect(
      createOidcVerifier({
        issuer: ISSUER,
        audience: AUDIENCE,
        fetch: hangingBody,
        fetchTimeoutMs: 10,
        now: () => NOW,
      }).verifyIdToken(makeToken(validClaims())),
    ).rejects.toMatchObject({ code: 'oidc_discovery_failed' })
    const oversizeFetch: OidcFetch = () => Promise.resolve(oversize)
    await expect(
      createOidcVerifier({
        issuer: ISSUER,
        audience: AUDIENCE,
        fetch: oversizeFetch,
        now: () => NOW,
      }).verifyIdToken(makeToken(validClaims())),
    ).rejects.toMatchObject({ code: 'oidc_discovery_failed' })
  })
})

describe('default fetch (AUTH-03)', () => {
  it('never follows redirects: issuer and JWKS URLs were validated as https', async () => {
    const seen: Array<unknown> = []
    const original = globalThis.fetch
    globalThis.fetch = ((url: string, init?: { redirect?: string }) => {
      seen.push(init?.redirect)
      return fakeFetch(String(url))
    }) as unknown as typeof fetch
    try {
      const noFetchOption = createOidcVerifier({
        issuer: ISSUER,
        audience: AUDIENCE,
        now: () => NOW,
      })
      await noFetchOption.verifyIdToken(makeToken(validClaims()))
    } finally {
      globalThis.fetch = original
    }
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every((redirect) => redirect === 'error')).toBe(true)
  })
})
