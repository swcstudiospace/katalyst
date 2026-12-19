import { createRouter } from '@tanstack/react-router'
import { createIsomorphicFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { routeTree } from './routeTree.gen'
import { getRequestNonce } from './security-headers'

// Server: the nonce the security middleware minted for this request, so
// Start's inline hydration scripts satisfy the CSP. Client: the router
// reads it back from the `csp-nonce` meta tag itself. `getRequest()` throws
// outside a Start request context (e.g. a bare `getRouter()` in a test or
// build tool); there is no request to protect there, so no nonce.
const ssrNonce = createIsomorphicFn()
  .server(() => {
    try {
      return getRequestNonce(getRequest())
    } catch {
      return undefined
    }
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
