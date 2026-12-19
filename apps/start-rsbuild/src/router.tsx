import { createRouter } from '@tanstack/react-router'
import { createIsomorphicFn } from '@tanstack/react-start'
import { routeTree } from './routeTree.gen'
import { getRequestNonce } from './security-headers'

// Server: the nonce the security middleware minted for this request, so
// Start's inline hydration scripts satisfy the CSP. Client: the router
// reads it back from the `csp-nonce` meta tag itself. Outside a request
// (e.g. a bare `getRouter()` in a test or build tool) there is no nonce.
// The nonce is read when the router is built, so `getRouter()` must stay a
// per-call factory (never memoized or built at module load): Start calls it
// per request inside securityHeadersMiddleware's `next()`, which is what
// scopes the nonce. tests/server.test.ts pins this end to end (every inline
// script carries the response's nonce, and the nonce differs per request).
const ssrNonce = createIsomorphicFn()
  .server(() => getRequestNonce())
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
