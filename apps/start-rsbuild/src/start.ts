import { createStart } from '@tanstack/react-start'
import {
  csrfMiddleware,
  rateLimitMiddleware,
  requestContextMiddleware,
  securityHeadersMiddleware,
} from './middleware'

// The app's Start instance. The bundler plugin normally aliases
// "#tanstack-start-entry" to this file; the spike's Rstest config
// reproduces that alias with test doubles (tests/doubles/).
// Template wiring (SPE-47622): request middleware composes here —
// requestContextMiddleware wraps every request the server handles.
// Security middleware (v0.5.0): rate limiting runs before CSRF so
// abusive callers are shed before any token work; both sit inside
// the context middleware so denied requests are still logged with
// a request id. Security headers sit inside the context middleware
// but outside rate-limit/CSRF so denied (403/429) responses carry
// them too. Exported as a named array so tests can pin the ordering
// (finding 24).
export const requestMiddleware = [
  requestContextMiddleware,
  securityHeadersMiddleware,
  rateLimitMiddleware,
  csrfMiddleware,
]

export const startInstance = createStart(() => ({
  requestMiddleware,
}))
