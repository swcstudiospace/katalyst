/**
 * Security response headers (fix-forward finding 19), dependency-free
 * so both the request middleware and the static host (host.ts) can
 * apply the identical set. HSTS is only meaningful over HTTPS, so it
 * is sent on https requests or in production (where the host is
 * expected to terminate TLS); the rest apply unconditionally.
 *
 * Content-Security-Policy: TanStack Start streams inline hydration
 * scripts, which `default-src 'self'` alone blocks. The server mints a
 * fresh nonce per request, hands it to the router (`ssr.nonce`, see
 * router.tsx) so every inline script carries it, and allows exactly
 * that nonce in `script-src`.
 *
 * This module is isomorphic (router.tsx imports it into the client
 * bundle), so it must not import Node built-ins: the per-request nonce
 * store lives in ./request-nonce (server-only) and is reached here
 * through a global registry key.
 */

/** A fresh, unguessable CSP nonce (128 random bits, base64). */
export function createCspNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
}

/** The policy for one response; `nonce` admits that request's inline scripts. */
export function contentSecurityPolicy(nonce?: string): string {
  const scriptSrc = nonce === undefined ? "'self'" : `'self' 'nonce-${nonce}'`
  return `default-src 'self'; script-src ${scriptSrc}; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'`
}

// The nonce for the request being handled. ./request-nonce (server-only,
// loaded by the security middleware) registers an AsyncLocalStorage under
// this key and scopes the nonce to the middleware's `next()`, so the router
// factory (which runs inside it) reads the nonce the middleware advertises
// without this module importing node:async_hooks. Outside a request, or on
// the client, there is no store and no nonce.
export const REQUEST_NONCE_STORE = Symbol.for('@swcstudio/start-rsbuild/request-nonce')

// Alongside the store, ./request-nonce registers a probe under this key that
// reports whether a Start request is in flight (`getRequest()` succeeds), so
// router.tsx can tell a router built outside the middleware's `next()` from
// one built outside any request without itself importing the server-only
// '@tanstack/react-start/server'.
export const REQUEST_IN_FLIGHT = Symbol.for('@swcstudio/start-rsbuild/request-in-flight')

// globalThis is typed without these keys; intersecting with optional
// symbol properties keeps it assignable as-is, so the registry needs no cast.
// The store shape carries `run` so ./request-nonce can reuse an already
// registered store rather than overwrite it.
export const requestNonceRegistry: typeof globalThis & {
  [REQUEST_NONCE_STORE]?: {
    getStore(): string | undefined
    run<R>(store: string, fn: () => R): R
  }
  [REQUEST_IN_FLIGHT]?: () => boolean
} = globalThis

export function getRequestNonce(): string | undefined {
  return requestNonceRegistry[REQUEST_NONCE_STORE]?.getStore()
}

export function applySecurityHeaders(headers: Headers, request: Request, nonce?: string): void {
  headers.set('content-security-policy', contentSecurityPolicy(nonce))
  headers.set('x-content-type-options', 'nosniff')
  headers.set('x-frame-options', 'DENY')
  headers.set('referrer-policy', 'strict-origin-when-cross-origin')
  const secure = new URL(request.url).protocol === 'https:' || process.env.NODE_ENV === 'production'
  if (secure) {
    headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains')
  }
}
