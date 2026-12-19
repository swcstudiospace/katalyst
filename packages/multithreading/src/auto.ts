/**
 * The auto-routing pool (SPE-46116): a composite that holds the
 * environment's pool backend (native or worker, possibly absent)
 * plus the fallback, and routes each call per the Phase 4
 * benchmark table in `routing.ts`.
 *
 * Routing never hides failures: if the chosen pool backend rejects
 * (e.g. `QueueFullError`), the rejection propagates — the call is
 * NOT silently retried on the fallback, because the routing table
 * already kept pool-inappropriate work off the pool, and a full
 * queue is exactly the backpressure signal callers must see.
 */

import { BackendUnavailableError } from './errors'
import type { FallbackPool } from './fallback'
import { assertPayloadType, lookupKernel } from './kernels'
import { decideRoute } from './routing'
import type { KernelPayload, Pool, PoolStats, RunOptions, RunOutcome } from './types'

export class AutoPool implements Pool {
  readonly kind = 'auto' as const

  #poolBackend: Pool | null
  #fallback: FallbackPool

  constructor(poolBackend: Pool | null, fallback: FallbackPool) {
    this.#poolBackend = poolBackend
    this.#fallback = fallback
  }

  /** The pool backend this auto pool dispatches to, if the environment has one. */
  get poolBackend(): Pool | null {
    return this.#poolBackend
  }

  async run(kernelId: string, payload: KernelPayload, options?: RunOptions) {
    return (await this.runDetailed(kernelId, payload, options)).result
  }

  async runDetailed(
    kernelId: string,
    payload: KernelPayload,
    options?: RunOptions,
  ): Promise<RunOutcome> {
    const info = lookupKernel(kernelId, options?.version ?? 1)
    assertPayloadType(info, payload)
    // Explicit `backend: 'pool'` with no pool backend must reject,
    // never silently fall back (capability honesty, SOTA-V06 M-01).
    if (options?.backend === 'pool' && !this.#poolBackend) {
      throw new BackendUnavailableError(
        'explicit backend "pool" requested but no pool backend is available in this environment',
      )
    }
    const route = decideRoute(info, payload.length, options, this.#poolBackend !== null)
    if (route === 'pool' && this.#poolBackend) {
      return this.#poolBackend.runDetailed(kernelId, payload, options)
    }
    return this.#fallback.runDetailed(kernelId, payload, options)
  }

  stats(): PoolStats {
    const fb = this.#fallback.stats()
    if (!this.#poolBackend) {
      return fb
    }
    const pb = this.#poolBackend.stats()
    return {
      threads: pb.threads + fb.threads,
      queueDepth: pb.queueDepth + fb.queueDepth,
      active: pb.active + fb.active,
      submitted: pb.submitted + fb.submitted,
      completed: pb.completed + fb.completed,
      failed: pb.failed + fb.failed,
      cancelled: pb.cancelled + fb.cancelled,
    }
  }

  async close(drain = false): Promise<void> {
    await Promise.all([
      this.#poolBackend?.close(drain) ?? Promise.resolve(),
      this.#fallback.close(drain),
    ])
  }
}
