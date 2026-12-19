/**
 * Server-only per-request CSP nonce store. Kept out of
 * ./security-headers so node:async_hooks never enters the client
 * bundle; the security middleware loads this module lazily, and it
 * registers the store under REQUEST_NONCE_STORE so the isomorphic
 * `getRequestNonce()` (read by router.tsx's server branch) can reach it,
 * plus a request-in-flight probe under REQUEST_IN_FLIGHT (this module, not
 * router.tsx, imports '@tanstack/react-start/server', keeping it out of the
 * client bundle).
 * Registration is first-wins: a second copy of this module (e.g. one per
 * bundle) reuses the existing store instead of replacing it, so every
 * copy's `runWithRequestNonce` scopes the one store the router reads.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { getRequest } from '@tanstack/react-start/server'
import { REQUEST_IN_FLIGHT, REQUEST_NONCE_STORE, requestNonceRegistry } from './security-headers'

const requestNonce = requestNonceRegistry[REQUEST_NONCE_STORE] ?? new AsyncLocalStorage<string>()
requestNonceRegistry[REQUEST_NONCE_STORE] = requestNonce

requestNonceRegistry[REQUEST_IN_FLIGHT] ??= () => {
  try {
    getRequest()
    return true
  } catch {
    return false
  }
}

export function runWithRequestNonce<T>(nonce: string, fn: () => T): T {
  return requestNonce.run(nonce, fn)
}
