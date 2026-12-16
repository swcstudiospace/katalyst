import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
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
/* double-submit token, bound to the authenticated session id when   */
/* one is carried and otherwise to a per-visitor anonymous key (a    */
/* random visitor cookie minted on safe responses, never a key       */
/* shared across anonymous callers), so the sign-in route itself is  */
/* protected against login CSRF. The only exemptions are explicit:   */
/* safe methods, a non-ambient Bearer Authorization header, and      */
/* paths listed in CSRF_EXEMPT_PATHS. Missing `katalyst_session`     */
/* alone never exempts a request.                                    */
/*                                                                    */
/* Rate limiting applies to `/api/*` only, keyed by the session id   */
/* only after the token authenticates against the session store     */
/* (a forged or spoofed cookie prefix never earns its own bucket),   */
/* else the leftmost entry recorded by the trusted proxies when      */
/* TRUSTED_PROXY_HOPS >= 1 (the header is ignored entirely at 0),    */
/* else the per-visitor anonymous key, else the shared anonymous     */
/* bucket — which is additionally capped by a global anonymous       */
/* limiter so rotating cookies/headers cannot mint unlimited         */
/* attempts. Secrets/limits come from the env contract               */
/* (CSRF_SECRET, RATE_LIMIT_PER_MINUTE in ../env.ts); an unset         */
/* CSRF secret means a per-boot random one (development posture,      */
/* logged loudly) so the template runs unconfigured without ever      */
/* shipping a baked-in secret.                                        */
/* ------------------------------------------------------------------ */

const csrfSecret = process.env.CSRF_SECRET || randomBytes(32).toString('base64url')
if (!process.env.CSRF_SECRET) {
  logger.warn(
    'CSRF_SECRET not set — using a per-boot random CSRF secret (set CSRF_SECRET in production)',
  )
}
export const csrf = createCsrfProtection({ secret: csrfSecret })

const perMinuteRaw = Number(process.env.RATE_LIMIT_PER_MINUTE ?? '120')
const perMinute = Number.isInteger(perMinuteRaw) && perMinuteRaw > 0 ? perMinuteRaw : 120
export const apiRateLimiter = createRateLimiter({
  limit: perMinute,
  windowMs: 60_000,
  // Session keys live here: fail closed at capacity rather than letting
  // key rotation evict (and reset) live session counters.
  failClosedOnFull: true,
})

/**
 * Ceiling for callers with no trustworthy identity (no session and
 * no trusted client IP): rotating visitor cookies still lands here,
 * so anonymous attempts stay bounded in aggregate. Sized above the
 * per-key limit so ordinary distinct visitors do not share fate at
 * the per-key threshold.
 */
export const anonymousGlobalRateLimiter = createRateLimiter({
  limit: perMinute * 10,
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
  return (
    request.method.toUpperCase() !== 'GET' &&
    request.method.toUpperCase() !== 'HEAD' &&
    request.method.toUpperCase() !== 'OPTIONS' &&
    !isCsrfExempt(request)
  )
}

/** Explicit per-route CSRF exemptions. Empty by default: add a path here only as a deliberate decision. */
export const CSRF_EXEMPT_PATHS: ReadonlySet<string> = new Set<string>()

/** Cookie carrying the per-visitor anonymous id (random, server-minted on safe responses). */
export const ANONYMOUS_VISITOR_COOKIE = 'katalyst-anon'
// Signed visitor ids only (`<raw>.<hmac>`): an unsigned/self-chosen
// id is never trusted as a CSRF or rate-limit identity, so a caller
// (or a subdomain tossing cookies) cannot fixate another visitor's
// anonymous key or mint unlimited fresh limiter buckets offline.
const VISITOR_ID = /^([A-Za-z0-9_-]{32})\.([A-Za-z0-9_-]{43})$/

function signVisitorId(raw: string): string {
  return createHmac('sha256', csrfSecret).update(`visitor:${raw}`).digest('base64url')
}

/** Per-visitor anonymous key (`anon:<raw>`) from a correctly signed visitor cookie, or null. */
export function anonymousVisitorKey(request: Request): string | null {
  const id = readCookie(request.headers.get('cookie'), ANONYMOUS_VISITOR_COOKIE)
  const match = id === undefined ? null : VISITOR_ID.exec(id)
  if (match === null) {
    return null
  }
  const expected = Buffer.from(signVisitorId(match[1]!), 'utf8')
  const provided = Buffer.from(match[2]!, 'utf8')
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
    return null
  }
  return `anon:${match[1]}`
}

/** Mint a fresh per-visitor anonymous identity; `id` is the signed cookie value. */
export function mintAnonymousVisitor(): { id: string; key: string } {
  const raw = randomBytes(24).toString('base64url')
  return { id: `${raw}.${signVisitorId(raw)}`, key: `anon:${raw}` }
}

/**
 * CSRF minting key for a safe response: the authenticated session
 * id, else the visitor key, else a freshly minted visitor (whose
 * cookie id the caller sets alongside the CSRF cookie). Never a
 * key shared across anonymous callers.
 */
export async function csrfSessionKeyForMint(
  request: Request,
): Promise<{ sessionKey: string; visitorCookieId?: string }> {
  const session = await authenticatedSessionKey(request)
  if (session !== null) {
    return { sessionKey: session }
  }
  const visitor = anonymousVisitorKey(request)
  if (visitor !== null) {
    return { sessionKey: visitor }
  }
  const minted = mintAnonymousVisitor()
  return { sessionKey: minted.key, visitorCookieId: minted.id }
}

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
  // the authenticated session id, else this visitor's anonymous
  // key. A session-less caller with no visitor cookie has no key
  // any minted token can verify against — it must fetch one (and
  // its visitor cookie) on a safe request first. The unverified
  // cookie prefix (csrfSessionKey) must never be used here — for
  // an expired/forged cookie it diverges from the issued key and
  // the client could never recover.
  const sessionKey = (await authenticatedSessionKey(request)) ?? anonymousVisitorKey(request)
  if (sessionKey === null) {
    return false
  }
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
const authenticatedSessionCache = new WeakMap<Request, Promise<string | null>>()

export function authenticatedSessionKey(request: Request): Promise<string | null> {
  // Memoised per request: rate limiting, CSRF checking and CSRF
  // minting all key off the same authentication within one request,
  // so the session store is consulted once, not two or three times.
  const cached = authenticatedSessionCache.get(request)
  if (cached !== undefined) {
    return cached
  }
  const pending = (async (): Promise<string | null> => {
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
  })()
  authenticatedSessionCache.set(request, pending)
  return pending
}

/** Trusted proxy hops from the right of X-Forwarded-For (0 = header untrusted). */
function trustedProxyHops(): number {
  const parsed = Number(process.env.TRUSTED_PROXY_HOPS ?? '0')
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 0
}

/**
 * Rate-limit identity: session first, else the leftmost entry the
 * trusted proxies recorded. Each appending trusted proxy adds one
 * trustworthy entry (the peer it saw) at the right, so with `hops`
 * trusted proxies the client is at `parts.length - hops` — entries
 * left of it are client-supplied spoofing. X-Forwarded-For is ignored
 * entirely unless TRUSTED_PROXY_HOPS is set.
 */
export async function rateLimitKey(request: Request): Promise<string> {
  const session = await authenticatedSessionKey(request)
  if (session !== null) {
    return `session:${session}`
  }
  const hops = trustedProxyHops()
  if (hops > 0) {
    const forwarded = request.headers.get('x-forwarded-for')
    const parts =
      forwarded
        ?.split(',')
        .map((part) => part.trim())
        .filter(Boolean) ?? []
    const client = parts[parts.length - hops]
    if (client) {
      return `ip:${client}`
    }
  }
  // No trustworthy IP (header ignored at hops=0, or too short to
  // reach past the trusted proxies): distinguish visitors by their
  // minted visitor cookie rather than one shared bucket. Callers
  // with neither still share 'anonymous' — see the global ceiling
  // in checkApiRateLimit.
  return anonymousVisitorKey(request) ?? 'anonymous'
}

/**
 * Layered `/api/*` check: a global ceiling covering EVERY key
 * (sessions included) plus the per-key limiter. Sessions are not
 * exempt: a caller who minted many sessions must not convert one
 * anonymous-global budget into unbounded per-session budgets, and
 * rotating session keys must not churn the shared per-key store
 * past the aggregate. Global-first means a globally-denied request
 * does not also consume per-key budget.
 */
export async function checkApiRateLimit(request: Request) {
  const key = await rateLimitKey(request)
  const global = await anonymousGlobalRateLimiter.check('anonymous-global')
  if (!global.allowed) {
    return global
  }
  return apiRateLimiter.check(key)
}

export { rateLimitHeaders, readCookie }
