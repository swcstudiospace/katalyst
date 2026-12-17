/**
 * Security response headers (fix-forward finding 19), dependency-free
 * so both the request middleware and the static host (host.ts) can
 * apply the identical set. HSTS is only meaningful over HTTPS, so it
 * is sent on https requests or in production (where the host is
 * expected to terminate TLS); the rest apply unconditionally.
 */
export const CONTENT_SECURITY_POLICY =
  "default-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'"

export function applySecurityHeaders(headers: Headers, request: Request): void {
  headers.set('content-security-policy', CONTENT_SECURITY_POLICY)
  headers.set('x-content-type-options', 'nosniff')
  headers.set('x-frame-options', 'DENY')
  headers.set('referrer-policy', 'strict-origin-when-cross-origin')
  const secure = new URL(request.url).protocol === 'https:' || process.env.NODE_ENV === 'production'
  if (secure) {
    headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains')
  }
}
