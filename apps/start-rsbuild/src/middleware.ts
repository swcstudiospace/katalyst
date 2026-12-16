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
      ANONYMOUS_SESSION_KEY,
      authenticatedSessionKey,
      csrf,
      csrfRequestAllowed,
      readCookie,
    } = await import('./security')
    if (!(await csrfRequestAllowed(request))) {
      return Response.json({ error: 'csrf_failed' }, { status: 403 })
    }
    const result = await next()
    const sessionKey = (await authenticatedSessionKey(request)) ?? ANONYMOUS_SESSION_KEY
    if (request.method.toUpperCase() === 'GET') {
      const existing = readCookie(request.headers.get('cookie'), csrf.cookieName)
      if (existing === undefined || !csrf.verify(existing, sessionKey)) {
        const secure =
          new URL(request.url).protocol === 'https:' || process.env.NODE_ENV === 'production'
        result.response.headers.append(
          'set-cookie',
          `${csrf.cookieName}=${encodeURIComponent(csrf.issue(sessionKey))}; Path=/; SameSite=Lax${secure ? '; Secure' : ''}`,
        )
      }
    }
    return result
  },
)

export const rateLimitMiddleware = createMiddleware({ type: 'request' }).server(
  async ({ next, request }) => {
    const { apiRateLimiter, rateLimitHeaders, rateLimitKey } = await import('./security')
    const path = new URL(request.url).pathname
    if (!path.startsWith('/api/')) {
      return next()
    }
    const result = await apiRateLimiter.check(await rateLimitKey(request))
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
