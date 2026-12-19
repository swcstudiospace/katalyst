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
 */

import { AsyncLocalStorage } from 'node:async_hooks'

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

// The nonce for the request being handled, scoped to the async context of
// the security middleware's `next()`, so the router factory (which runs
// inside it) reads the nonce the middleware advertises without relying on
// Start passing the same Request object through. Outside a request there
// is no store and no nonce.
const requestNonce = new AsyncLocalStorage<string>()

export function runWithRequestNonce<T>(nonce: string, fn: () => T): T {
  return requestNonce.run(nonce, fn)
}

export function getRequestNonce(): string | undefined {
  return requestNonce.getStore()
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
