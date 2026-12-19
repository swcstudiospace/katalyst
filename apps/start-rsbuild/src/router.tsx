import { createObservability } from '@swcstudio/observability'
import { createRouter } from '@tanstack/react-router'
import { createIsomorphicFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { routeTree } from './routeTree.gen'
import { getRequestNonce, REQUEST_NONCE_STORE, requestNonceRegistry } from './security-headers'

const { logger } = createObservability()

// Server: the nonce the security middleware minted for this request, so
// Start's inline hydration scripts satisfy the CSP. Client: the router
// reads it back from the `csp-nonce` meta tag itself. Outside a request
// (e.g. a bare `getRouter()` in a test or build tool) there is no nonce.
// The nonce is read when the router is built, so `getRouter()` must stay a
// per-call factory (never memoized or built at module load): Start calls it
// per request inside securityHeadersMiddleware's `next()`, which is what
// scopes the nonce. tests/server.test.ts pins this end to end (every inline
// script carries the response's nonce, and the nonce differs per request).
// A router built inside a request but holding no nonce was built outside
// securityHeadersMiddleware's `next()` (the middleware registers the nonce
// store on its first request): its inline scripts would lack the nonce the
// response CSP admits, silently blocking hydration. Report it. Outside a
// request (`getRequest()` throws) a missing nonce is expected and silent.
// getRequest() is referenced only inside the server branch, so the Start
// compiler strips it (and its server-only import) from the client bundle.
const ssrNonce = createIsomorphicFn()
  .server(() => {
    const nonce = getRequestNonce()
    if (nonce !== undefined || requestNonceRegistry[REQUEST_NONCE_STORE] === undefined) {
      return nonce
    }
    try {
      getRequest()
    } catch {
      return undefined
    }
    logger.warn('router built outside securityHeadersMiddleware; inline scripts carry no CSP nonce', {
      hint: 'call getRouter() inside the request so ssr.nonce matches the response CSP',
    })
    return undefined
  })
  .client(() => undefined)

export function getRouter() {
  const router = createRouter({
    routeTree,
    scrollRestoration: true,
    defaultPreload: 'intent',
    ssr: { nonce: ssrNonce() },
  })
  return router
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
