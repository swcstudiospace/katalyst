/**
 * Server-only per-request CSP nonce store. Kept out of
 * ./security-headers so node:async_hooks never enters the client
 * bundle; the security middleware loads this module lazily, and it
 * registers the store under REQUEST_NONCE_STORE so the isomorphic
 * `getRequestNonce()` (read by router.tsx's server branch) can reach it.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { REQUEST_NONCE_STORE, requestNonceRegistry } from './security-headers'

const requestNonce = new AsyncLocalStorage<string>()
requestNonceRegistry[REQUEST_NONCE_STORE] = requestNonce

export function runWithRequestNonce<T>(nonce: string, fn: () => T): T {
  return requestNonce.run(nonce, fn)
}
