import { randomBytes } from 'node:crypto'
import {
  createCsrfProtection,
  createRateLimiter,
  rateLimitHeaders,
  readCookie,
} from '@swcstudio/auth'
import { createObservability } from '@swcstudio/observability'
import { readSessionToken } from './auth'

const { logger } = createObservability()

/* ------------------------------------------------------------------ */
/* Request security (v0.5.0), server-only: CSRF + rate limiting from  */
/* `@swcstudio/auth`. Kept out of middleware.ts so the client bundle  */
/* never statically reaches node:crypto; middleware loads it lazily   */
/* inside `.server()` handlers.                                       */
/*                                                                    */
/* CSRF posture: the challenge binds to the session cookie. A         */
/* state-changing request that carries `katalyst_session` must echo   */
/* the signed double-submit token (issued into the `katalyst-csrf`    */
/* cookie on safe responses); requests with no session cookie — the   */
/* sign-in route itself, bearer/API clients — are not challenged,     */
/* because there is no ambient cookie authority to ride.              */
/*                                                                    */
/* Rate limiting applies to `/api/*` only, keyed by session id when   */
/* present, else the first `x-forwarded-for` hop, else a shared       */
/* anonymous bucket. Secrets/limits come from the env contract        */
/* (CSRF_SECRET, RATE_LIMIT_PER_MINUTE in ../env.ts); an unset         */
/* CSRF secret means a per-boot random one (development posture,      */
/* logged loudly) so the template runs unconfigured without ever      */
/* shipping a baked-in secret.                                        */
/* ------------------------------------------------------------------ */

const csrfSecret = process.env.CSRF_SECRET ?? randomBytes(32).toString('base64url')
if (process.env.CSRF_SECRET === undefined) {
  logger.warn(
    'CSRF_SECRET not set — using a per-boot random CSRF secret (set CSRF_SECRET in production)',
  )
}
export const csrf = createCsrfProtection({ secret: csrfSecret })

const perMinute = Number(process.env.RATE_LIMIT_PER_MINUTE ?? '120')
export const apiRateLimiter = createRateLimiter({
  limit: Number.isInteger(perMinute) && perMinute > 0 ? perMinute : 120,
  windowMs: 60_000,
})

/** CSRF session key: the session id half of the opaque session token. */
export function csrfSessionKey(request: Request): string | null {
  const token = readSessionToken(request)
  if (token === null) {
    return null
  }
  const dot = token.indexOf('.')
  return dot > 0 ? token.slice(0, dot) : token
}

/** True when the request must present a CSRF token (mutating + session cookie). */
export function csrfChallengeApplies(request: Request): boolean {
  return csrfSessionKey(request) !== null
}

export function csrfRequestAllowed(request: Request): boolean {
  const sessionKey = csrfSessionKey(request)
  if (sessionKey === null) {
    return true
  }
  return csrf.check({
    method: request.method,
    cookieToken: readCookie(request.headers.get('cookie'), csrf.cookieName),
    headerToken: request.headers.get(csrf.headerName) ?? undefined,
    sessionKey,
  })
}

/** Trusted proxy hops from the right of X-Forwarded-For (0 = header untrusted). */
function trustedProxyHops(): number {
  const parsed = Number(process.env.TRUSTED_PROXY_HOPS ?? '0')
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 0
}

/**
 * Rate-limit identity: session first, else the client hop left of
 * the trusted proxies. X-Forwarded-For is client-controlled unless a
 * trusted proxy overwrites/appends it, so it is ignored unless
 * TRUSTED_PROXY_HOPS is set; the leftmost entry is never trusted.
 */
export function rateLimitKey(request: Request): string {
  const session = csrfSessionKey(request)
  if (session !== null) {
    return `session:${session}`
  }
  const hops = trustedProxyHops()
  if (hops === 0) {
    return 'anonymous'
  }
  const forwarded = request.headers.get('x-forwarded-for')
  const parts = forwarded?.split(',').map((part) => part.trim()).filter(Boolean) ?? []
  const client = parts[parts.length - 1 - hops]
  return client ? `ip:${client}` : 'anonymous'
}

export { rateLimitHeaders, readCookie }
