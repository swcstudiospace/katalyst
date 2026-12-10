/**
 * The native backend (SPE-46117): adapts the Phase 4 napi binding
 * (`KatalystPool`, the generated loader at the package root) to the
 * isomorphic `Pool` contract. Server-only — this module is reachable
 * solely through the `node` export condition.
 *
 * Cancellation, honestly: the Phase 4 binding exposes no per-job
 * cancel handle (its `submit` is an AsyncTask; the Rust `JobHandle`
 * never crosses). So an `AbortSignal` here means:
 * - aborted before dispatch → the job is never submitted and the
 *   call rejects `CancelledError`;
 * - aborted mid-flight → the caller's promise rejects
 *   `CancelledError` immediately and the job's eventual result is
 *   discarded; the Rust job itself runs to completion (the pool's
 *   cooperative cancellation remains reachable via `close(false)`
 *   and for queued work the observable contract — a `CancelledError`
 *   rejection — is identical to the other backends).
 * QueueFull surfaces as `QueueFullError`, propagated from the
 * binding's typed rejection — never silently retried.
 */

import { loadNativeBinding, type NativePoolBinding } from './binding'
import { CancelledError, fromNativeError } from './errors'
import { assertPayloadType, lookupKernel, paramsFor } from './kernels'
import type {
  KernelPayload,
  KernelResult,
  Pool,
  PoolOptions,
  PoolStats,
  RunOptions,
  RunOutcome,
} from './types'

export type { NativeBindingModule } from './binding'

function withAbort<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) {
    return promise
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new CancelledError())
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (err: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(err)
      },
    )
  })
}

/** A `Pool` over one Phase 4 `KatalystPool` handle. */
export class NativePool implements Pool {
  readonly kind = 'native' as const

  #pool: NativePoolBinding

  constructor(options?: PoolOptions) {
    const { KatalystPool } = loadNativeBinding()
    this.#pool = new KatalystPool({
      threads: options?.threads,
      queueCapacity: options?.queueCapacity,
    })
  }

  async run(kernelId: string, payload: KernelPayload, options?: RunOptions): Promise<KernelResult> {
    return (await this.runDetailed(kernelId, payload, options)).result
  }

  async runDetailed(
    kernelId: string,
    payload: KernelPayload,
    options?: RunOptions,
  ): Promise<RunOutcome> {
    const info = lookupKernel(kernelId, options?.version ?? 1)
    assertPayloadType(info, payload)
    const params = paramsFor(info, options?.params)
    const signal = options?.signal
    if (signal?.aborted) {
      throw new CancelledError()
    }
    let submitted: Promise<unknown>
    try {
      submitted = this.#pool.submit(kernelId, payload, {
        version: info.version,
        params,
        onProgress: options?.onProgress,
      })
    } catch (err) {
      throw fromNativeError(err)
    }
    const mapped = submitted.catch((err: unknown) => {
      throw fromNativeError(err)
    })
    const result = (await withAbort(mapped, signal)) as KernelResult
    return { result, backend: 'native' }
  }

  stats(): PoolStats {
    return this.#pool.stats()
  }

  async close(drain = false): Promise<void> {
    this.#pool.close(drain)
  }
}
