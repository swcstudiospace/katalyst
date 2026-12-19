/**
 * The default export-condition entry (SPE-46116).
 *
 * Environments that match neither `node` nor `browser` get the
 * contract plus the main-thread fallback: `createPool` returns an
 * auto pool whose only backend is the fallback. Asking this entry
 * for the native or worker backend throws, pointing at the entry
 * that provides it — capability honesty over silent substitution.
 */

import { AutoPool } from './auto'
import { KatalystError } from './errors'
import { FallbackPool } from './fallback'
import { registerPoolFactory } from './pools'
import type { Pool, PoolOptions } from './types'

export { AutoPool } from './auto'
export * from './errors'
export { FallbackPool, runFallbackKernel } from './fallback'
export * from './kernels'
export * from './pools'
export * from './routing'
export * from './types'

export function createPool(options?: PoolOptions): Pool {
  if (options?.backend === 'fallback') {
    return new FallbackPool(options)
  }
  if (options?.backend === 'native') {
    throw new KatalystError(
      'Kernel',
      "the native backend is server-only: import '@swcstudio/multithreading' under the 'node' export condition",
    )
  }
  if (options?.backend === 'worker') {
    throw new KatalystError(
      'Kernel',
      "the worker backend ships in the 'browser' export condition of '@swcstudio/multithreading'",
    )
  }
  return new AutoPool(null, new FallbackPool(options))
}

registerPoolFactory(createPool)
