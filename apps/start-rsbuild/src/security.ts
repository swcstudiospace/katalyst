import { randomBytes } from 'node:crypto'
import {
  createCsrfProtection,
  createRateLimiter,
  rateLimitHeaders,
  readCookie,
} from '@swcstudio/auth'
import { createObservability } from '@swcstudio/observability'
import { getAuthService, readSessionToken } from './auth'

const { logger } = createObservability()

/* ------------------------------------------------------------------ */
/* Request security (v0.5.0), server-only: CSRF + rate limiting from  */
/* `@swcstudio/auth`. Kept out of middleware.ts so the client bundle  */
/* never statically reaches node:crypto; middleware loads it lazily   */
/* inside `.server()` handlers.                                       */
/*                                                                    */
/* CSRF posture: every state-changing request must echo the signed   */
/* double-submit token, bound to the presented session id when one   */
/* is carried and to the shared anonymous key otherwise (so the       */
/* sign-in route itself is protected against login CSRF). The only   */
/* exemptions are explicit: safe methods, a non-ambient Bearer       */
/* Authorization header, and paths listed in CSRF_EXEMPT_PATHS.       */
/* Missing `katalyst_session` alone never exempts a request.         */
/*                                                                    */
/* Rate limiting applies to `/api/*` only, keyed by the session id   */
/* only after the token authenticates against the session store     */
/* (a forged or spoofed cookie prefix never earns its own bucket),   */
/* else the trusted `x-forwarded-for` hop, else a shared anonymous   */
/* bucket. Secrets/limits come from the env contract                 */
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

/** True when the request must present a CSRF token (any mutating request not explicitly exempt). */
export function csrfChallengeApplies(request: Request): boolean {
  return request.method.toUpperCase() !== 'GET' && request.method.toUpperCase() !== 'HEAD' && request.method.toUpperCase() !== 'OPTIONS' && !isCsrfExempt(request)
}

/** Explicit per-route CSRF exemptions. Empty by default: add a path here only as a deliberate decision. */
export const CSRF_EXEMPT_PATHS: ReadonlySet<string> = new Set<string>()

/** Session key for requests carrying no session cookie: the shared anonymous key tokens are issued under on safe responses. */
export const ANONYMOUS_SESSION_KEY = 'anonymous'

function isCsrfExempt(request: Request): boolean {
  // A Bearer token is not ambient authority (a cross-site form cannot
  // set the Authorization header), so bearer clients are explicitly
  // exempt. Basic auth and other cookies ARE ambient and are not.
  const authorization = request.headers.get('authorization')
  if (authorization !== null && /^Bearer\s+\S+/i.test(authorization)) {
    return true
  }
  let pathname: string
  try {
    pathname = new URL(request.url).pathname
  } catch {
    return false
  }
  return CSRF_EXEMPT_PATHS.has(pathname)
}

export async function csrfRequestAllowed(request: Request): Promise<boolean> {
  if (isCsrfExempt(request)) {
    return true
  }
  const method = request.method.toUpperCase()
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true
  }
  // Bind verification to the same key the middleware mints for:
  // the authenticated session id, else the anonymous key. The
  // unverified cookie prefix (csrfSessionKey) must never be used
  // here — for an expired/forged cookie it diverges from the
  // issued key and the client could never recover.
  const sessionKey = (await authenticatedSessionKey(request)) ?? ANONYMOUS_SESSION_KEY
  return csrf.check({
    method: request.method,
    cookieToken: readCookie(request.headers.get('cookie'), csrf.cookieName),
    headerToken: request.headers.get(csrf.headerName) ?? undefined,
    sessionKey,
  })
}

/**
 * The session id only when the presented token authenticates against
 * the session store; null for missing, forged, spoofed or expired
 * tokens. This is the sole source of session-keyed rate-limit buckets.
 */
export async function authenticatedSessionKey(request: Request): Promise<string | null> {
  const token = readSessionToken(request)
  if (token === null) {
    return null
  }
  try {
    const auth = await getAuthService()
    if (auth === null) {
      return null
    }
    const resolved = await auth.authenticate(token)
    return resolved === null ? null : resolved.session.id
  } catch {
    return null
  }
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
export async function rateLimitKey(request: Request): Promise<string> {
  const session = await authenticatedSessionKey(request)
  if (session !== null) {
    return `session:${session}`
  }
  const hops = trustedProxyHops()
  const forwarded = request.headers.get('x-forwarded-for')
  const parts = forwarded?.split(',').map((part) => part.trim()).filter(Boolean) ?? []
  const client = parts[parts.length - 1 - hops]
  return client ? `ip:${client}` : 'anonymous'
}

export { rateLimitHeaders, readCookie }
