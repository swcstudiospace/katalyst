/**
 * The `browser` export-condition entry (SPE-46118).
 *
 * `createPool` with the default `backend: 'auto'` capability-
 * detects: where `Worker` exists, calls route between the worker
 * pool (WASM kernels) and the fallback per the benchmark table;
 * where it does not (SSR, tests, very old browsers), the pool is
 * the fallback alone. Workers spawn lazily on the first
 * pool-routed call, so importing this entry never spawns one.
 */

import { AutoPool } from './auto'
import { WorkerPool } from './browser/worker-pool'
import { KatalystError } from './errors'
import { FallbackPool } from './fallback'
import { registerPoolFactory } from './pools'
import type { Pool, PoolOptions } from './types'

export { AutoPool } from './auto'
export type {
  KernelExecutor,
  KernelExecutorJob,
  PayloadTransport,
  WorkerRequest,
  WorkerResponse,
  WorkerResultData,
} from './browser/protocol'
export { createWorkerHandler } from './browser/protocol'
export type { WorkerEndpoint } from './browser/worker-pool'
export { WorkerPool, WorkerPoolCore } from './browser/worker-pool'
export * from './errors'
export { FallbackPool, runFallbackKernel } from './fallback'
export * from './kernels'
export * from './pools'
export * from './routing'
export * from './types'

export function createPool(options?: PoolOptions): Pool {
  switch (options?.backend) {
    case 'fallback':
      return new FallbackPool(options)
    case 'worker':
      if (typeof Worker === 'undefined') {
        throw new KatalystError(
          'Kernel',
          'the worker backend requires a Web Worker implementation in this environment',
        )
      }
      return new WorkerPool(options)
    case 'native':
      throw new KatalystError(
        'Kernel',
        "the native backend is server-only: import '@swcstudio/multithreading' under the 'node' export condition",
      )
    default: {
      const worker = typeof Worker !== 'undefined' ? new WorkerPool(options) : null
      return new AutoPool(worker, new FallbackPool(options))
    }
  }
}

registerPoolFactory(createPool)
