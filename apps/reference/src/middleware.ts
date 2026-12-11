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
