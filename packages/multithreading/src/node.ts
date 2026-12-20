/**
 * The `node` export-condition entry (SPE-46117).
 *
 * `createPool` with the default `backend: 'auto'` capability-
 * detects: if the napi artifact loads, calls route between the
 * native pool and the fallback per the benchmark table; if it does
 * not (an unbuilt checkout, an unsupported platform), the pool is
 * the fallback alone — detection failure degrades the backend,
 * never the API. Asking explicitly for `backend: 'native'` surfaces
 * the load failure instead of degrading.
 */

import { AutoPool } from './auto'
import { BackendUnavailableError, KatalystError } from './errors'
import { FallbackPool } from './fallback'
import { NativePool } from './native'
import { registerPoolFactory } from './pools'
import type { Pool, PoolOptions } from './types'

export { AutoPool } from './auto'
export * from './errors'
export { FallbackPool, runFallbackKernel } from './fallback'
export * from './kernels'
export { NativePool } from './native'
export * from './pools'
export * from './routing'
export * from './types'

export function createPool(options?: PoolOptions): Pool {
  switch (options?.backend) {
    case 'fallback':
      return new FallbackPool(options)
    case 'native':
      return new NativePool(options)
    case 'worker':
      throw new KatalystError(
        'Kernel',
        "the worker backend ships in the 'browser' export condition of '@swcstudio/multithreading'",
      )
    default: {
      let native: NativePool | null = null
      try {
        native = new NativePool(options)
      } catch (error) {
        // Only an unloadable binding degrades to the fallback. Anything else
        // (e.g. options the native pool rejects) is a real error the caller must see.
        if (!(error instanceof BackendUnavailableError)) {
          throw error
        }
        native = null
      }
      return new AutoPool(native, new FallbackPool(options))
    }
  }
}

registerPoolFactory(createPool)
