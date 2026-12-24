import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import {
  createCsrfProtection,
  createRateLimiter,
  rateLimitHeaders,
  readCookie,
} from '@swcstudio/auth'
import { createObservability } from '@swcstudio/observability'
import { loadServerEnvSync } from '../env'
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
/* Rate limiting applies to `/api`, `/api/*` and server-function     */
/* POSTs, keyed by the session id only after the token authenticates  */
/* against the session store (a forged or spoofed cookie prefix never */
/* earns its own bucket), else the entry at parts.length -            */
/* TRUSTED_PROXY_HOPS recorded by the outermost trusted proxy when    */
/* TRUSTED_PROXY_HOPS >= 1 (the header is ignored entirely at 0),     */
/* else the per-visitor anonymous key, else the shared anonymous      */
/* bucket. Every request first counts against the ONE aggregate       */
/* ceiling shared by sessions and anonymous callers alike — a single  */
/* budget, never one per class an attacker could collect both of —    */
/* and only then against its per-key bucket, so requests the          */
/* aggregate already denies never insert a new per-key entry into     */
/* the fail-closed session store.                                     */
/* Secrets/limits come from the env contract                          */
/* (CSRF_SECRET, RATE_LIMIT_PER_MINUTE in ../env.ts); an unset        */
/* CSRF secret means a per-boot random one (development posture,       */
/* logged loudly) so the template runs unconfigured without ever      */
/* shipping a baked-in secret. In production the env contract         */
/* requires CSRF_SECRET and module load fails without it.             */
/* ------------------------------------------------------------------ */

// Env values come from the validated contract in ../env.ts, never
// raw process.env reads with silent coercions (finding 17). This
// module evaluates at import time, before loadServerEnv() runs in
// server.ts, so it uses the synchronous loader over the same schema.
// The loader also enforces the production CSRF assertion (finding
// 18): NODE_ENV=production without CSRF_SECRET throws EnvConfigError
// here, at module load — fail closed, never a silent random fallback.
const bootEnv = loadServerEnvSync()
const csrfSecret = bootEnv.CSRF_SECRET ?? randomBytes(32).toString('base64url')
if (bootEnv.CSRF_SECRET === undefined) {
  logger.warn(
    'CSRF_SECRET not set — using a per-boot random CSRF secret (set CSRF_SECRET in production)',
  )
}
export const csrf = createCsrfProtection({ secret: csrfSecret })

// The schema guarantees a positive-integer string, so Number() here
// cannot coerce garbage into a silent default.
const perMinute = Number(bootEnv.RATE_LIMIT_PER_MINUTE)
/** Per-session budget. */
export const sessionRateLimiter = createRateLimiter({
  limit: perMinute,
  windowMs: 60_000,
  // Fail closed at capacity rather than letting key rotation evict
  // (and reset) live session counters.
  failClosedOnFull: true,
})

/**
 * Per-IP / per-visitor budget. A separate store that evicts when
 * full: anonymous keys are cheap to rotate and must never fill the
 * store the session counters live in.
 */
export const anonymousRateLimiter = createRateLimiter({
  limit: perMinute,
  windowMs: 60_000,
})

/**
 * The single aggregate ceiling for ALL callers, sessions and
 * anonymous alike: rotating visitor cookies or minting sessions
 * cannot multiply past it. Sized above the per-key limit so
 * ordinary distinct visitors do not share fate at the per-key
 * threshold. Checked BEFORE the per-key limiters (see
 * checkApiRateLimit), so a request it denies — e.g. one carrying a
 * freshly minted session key — never inserts a new entry into the
 * per-key stores, whose session store fails closed when full.
 */
export const globalRateLimiter = createRateLimiter({
  limit: perMinute * 10,
  windowMs: 60_000,
})

/** @deprecated alias of the one shared `globalRateLimiter`. */
export const anonymousGlobalRateLimiter = globalRateLimiter
/** @deprecated alias of the one shared `globalRateLimiter`. */
export const sessionGlobalRateLimiter = globalRateLimiter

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
  const rawId = match[1]
  const signature = match[2]
  if (rawId === undefined || signature === undefined) {
    return null
  }
  const expected = Buffer.from(signVisitorId(rawId), 'utf8')
  const provided = Buffer.from(signature, 'utf8')
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
    return null
  }
  return `anon:${rawId}`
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
  // cookie prefix must never be used here — for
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
    try {
      // readSessionToken throws on malformed percent-escapes in the
      // cookie (decodeURIComponent), so it lives inside the try: a
      // hostile or corrupt cookie resolves to null, never a rejection
      // (finding 20). Failures are logged, not swallowed silently.
      const token = readSessionToken(request)
      if (token === null) {
        return null
      }
      const auth = await getAuthService()
      if (auth === null) {
        return null
      }
      const resolved = await auth.authenticate(token)
      return resolved === null ? null : resolved.session.id
    } catch (error) {
      logger.warn('authenticated session lookup failed; treating request as anonymous', {
        error: error instanceof Error ? error.message : String(error),
      })
      return null
    }
  })()
  authenticatedSessionCache.set(request, pending)
  return pending
}

/** Trusted proxy hops from the right of X-Forwarded-For (0 = header untrusted). */
function trustedProxyHops(): number {
  try {
    // Re-validated per call through the env contract, so a runtime
    // env change is honoured and a malformed value fails closed to
    // 0 (header untrusted) instead of being silently coerced.
    return Number(loadServerEnvSync().TRUSTED_PROXY_HOPS)
  } catch {
    return 0
  }
}

/**
 * Rate-limit identity: session first, else the entry at
 * `parts.length - hops` recorded by the outermost trusted proxy.
 * Each appending trusted proxy adds one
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
 * Layered `/api/*` check: the single aggregate ceiling first, then
 * the caller's own budget. Checking the per-key limiter first would
 * insert/count a fresh per-key entry (e.g. a rotate-minted session
 * key) on every request the aggregate then denies, churning the
 * fail-closed session store until it fills and denies legitimate
 * new sessions; the global-first order bounds fresh per-key
 * entries to requests the aggregate admits.
 */
export async function checkApiRateLimit(request: Request) {
  const key = await rateLimitKey(request)
  const isSession = key.startsWith('session:')
  const global = await globalRateLimiter.check('global')
  if (!global.allowed) {
    return global
  }
  return (isSession ? sessionRateLimiter : anonymousRateLimiter).check(key)
}

export { rateLimitHeaders, readCookie }
