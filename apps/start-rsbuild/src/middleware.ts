import { createObservability } from '@swcstudio/observability'
import { createMiddleware } from '@tanstack/react-start'

const { logger } = createObservability()

/**
 * The template's request middleware (composition point): every
 * request — page, server function, API route — gets a request id
 * and a response-time header, and one structured log line through
 * the framework observability surface. Apps compose their own
 * middleware by adding entries to `requestMiddleware` in
 * src/start.ts; order is outermost-first.
 */
export const requestContextMiddleware = createMiddleware({ type: 'request' }).server(
  async ({ next, request }) => {
    const requestId = crypto.randomUUID()
    const startedAt = performance.now()
    const result = await next()
    const durationMs = Math.round(performance.now() - startedAt)
    result.response.headers.set('x-request-id', requestId)
    result.response.headers.set('x-response-time', `${durationMs}ms`)
    logger.info('request', {
      requestId,
      method: request.method,
      path: new URL(request.url).pathname,
      status: result.response.status,
      durationMs,
    })
    return result
  },
)

// Security middleware (v0.5.0): policy lives in ./security, loaded lazily so
// server-only imports never enter the client bundle.
export const csrfMiddleware = createMiddleware({ type: 'request' }).server(
  async ({ next, request }) => {
    const {
      ANONYMOUS_VISITOR_COOKIE,
      csrf,
      csrfRequestAllowed,
      csrfSessionKeyForMint,
      readCookie,
    } = await import('./security')
    if (!(await csrfRequestAllowed(request))) {
      return Response.json({ error: 'csrf_failed' }, { status: 403 })
    }
    const result = await next()
    // Mint/rotate only on successful (2xx) safe responses, not just
    // GET: a client whose first (or only) requests are HEAD/OPTIONS
    // must still receive its visitor + CSRF cookie pair. Error and
    // redirect responses (including denied/rate-limited /api/*
    // handlers) must not leak minting side effects, Bearer clients
    // (already CSRF-exempt) get no cookies, and a cookie the handler
    // already set is never duplicated.
    const method = request.method.toUpperCase()
    const isBearer = /^Bearer\s+\S+/i.test(request.headers.get('authorization') ?? '')
    const alreadySet = new Set(
      (
        (
          result.response.headers as Headers & { getSetCookie?: () => Array<string> }
        ).getSetCookie?.() ?? []
      ).map((cookie) => cookie.split('=', 1)[0]!.trim()),
    )
    if (
      (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') &&
      result.response.status >= 200 &&
      result.response.status < 300 &&
      !isBearer
    ) {
      const { sessionKey, visitorCookieId } = await csrfSessionKeyForMint(request)
      const secure =
        new URL(request.url).protocol === 'https:' || process.env.NODE_ENV === 'production'
      const flags = `Path=/; SameSite=Lax${secure ? '; Secure' : ''}`
      if (visitorCookieId !== undefined && !alreadySet.has(ANONYMOUS_VISITOR_COOKIE)) {
        result.response.headers.append(
          'set-cookie',
          `${ANONYMOUS_VISITOR_COOKIE}=${encodeURIComponent(visitorCookieId)}; ${flags}; HttpOnly`,
        )
      }
      const existing = readCookie(request.headers.get('cookie'), csrf.cookieName)
      if (
        !alreadySet.has(csrf.cookieName) &&
        (existing === undefined || !csrf.verify(existing, sessionKey))
      ) {
        result.response.headers.append(
          'set-cookie',
          `${csrf.cookieName}=${encodeURIComponent(csrf.issue(sessionKey))}; ${flags}`,
        )
      }
    }
    return result
  },
)

export const rateLimitMiddleware = createMiddleware({ type: 'request' }).server(
  async ({ next, request }) => {
    const { checkApiRateLimit, rateLimitHeaders } = await import('./security')
    const path = new URL(request.url).pathname
    if (!path.startsWith('/api/')) {
      return next()
    }
    const result = await checkApiRateLimit(request)
    if (!result.allowed) {
      return Response.json(
        { error: 'rate_limited' },
        { status: 429, headers: rateLimitHeaders(result) },
      )
    }
    const handled = await next()
    for (const [name, value] of Object.entries(rateLimitHeaders(result))) {
      handled.response.headers.set(name, value)
    }
    return handled
  },
)
