/**
 * The browser worker pool (SPE-46118).
 *
 * `WorkerPoolCore` is the endpoint-agnostic pool: a bounded FIFO
 * queue in front of N worker endpoints, with the Rust pool's
 * contract — `QueueFullError` backpressure (never a silent drop),
 * cooperative cancellation (queued jobs are removed before they
 * run; running jobs get a `cancel` message and the caller's
 * promise rejects immediately, with the late result discarded),
 * measured-only stats. It is unit-tested in Node against fake
 * endpoints running the real protocol handler.
 *
 * `WorkerPool` is the production shell: it lazily spawns real
 * `Worker`s (module workers built from `./worker-entry.js`) on
 * first use, so merely importing or constructing a pool in an
 * SSR/test context spawns nothing.
 */

import { CancelledError, ClosedError, errorFromCode, QueueFullError, WorkerError } from '../errors'
import { assertPayloadType, lookupKernel, paramsFor } from '../kernels'
import type {
  KernelInfo,
  KernelPayload,
  KernelResult,
  Pool,
  PoolOptions,
  PoolStats,
  RunOptions,
  RunOutcome,
} from '../types'
import {
  payloadToTransport,
  type WorkerRequest,
  type WorkerResponse,
  wireToResult,
} from './protocol'

export interface WorkerEndpoint {
  postMessage: (message: WorkerRequest, transfer?: Transferable[]) => void
  setMessageHandler: (handler: (message: WorkerResponse) => void) => void
  /** Optional: report a transport/worker failure so jobs reject instead of hanging. */
  setErrorHandler?: (handler: (error: unknown) => void) => void
  terminate: () => void
}

interface CoreJob {
  id: number
  info: KernelInfo
  payload: KernelPayload
  params: number[]
  options?: RunOptions
  resolve: (outcome: RunOutcome) => void
  reject: (err: unknown) => void
  settled: boolean
  endpoint?: WorkerEndpoint
  abortListener?: () => void
}

export interface WorkerPoolCoreOptions {
  queueCapacity?: number
  /** Transport payloads via SharedArrayBuffer instead of transfer. */
  useSab?: boolean
}

export class WorkerPoolCore implements Pool {
  readonly kind = 'worker' as const

  #endpoints: WorkerEndpoint[]
  #idle: WorkerEndpoint[]
  #busy = new Map<WorkerEndpoint, CoreJob>()
  #queue: CoreJob[] = []
  #capacity: number
  #useSab: boolean
  #closed = false
  /** True only while `close(true)` drains; abort-closing never dispatches. */
  #draining = false
  /** True once endpoints are being terminated; no dispatch afterwards. */
  #terminated = false
  #nextId = 1
  #submitted = 0
  #completed = 0
  #failed = 0
  #cancelled = 0

  constructor(endpoints: WorkerEndpoint[], options?: WorkerPoolCoreOptions) {
    this.#endpoints = [...endpoints]
    this.#idle = [...endpoints]
    this.#capacity = options?.queueCapacity ?? 256
    this.#useSab = options?.useSab ?? false
    for (const endpoint of endpoints) {
      endpoint.setMessageHandler((message) => this.#onMessage(endpoint, message))
      endpoint.setErrorHandler?.((error) => this.#onEndpointError(endpoint, error))
    }
  }

  run(kernelId: string, payload: KernelPayload, options?: RunOptions): Promise<KernelResult> {
    return this.runDetailed(kernelId, payload, options).then((o) => o.result)
  }

  runDetailed(kernelId: string, payload: KernelPayload, options?: RunOptions): Promise<RunOutcome> {
    let info: KernelInfo
    let params: number[]
    try {
      if (this.#closed) {
        throw new ClosedError()
      }
      info = lookupKernel(kernelId, options?.version ?? 1)
      assertPayloadType(info, payload)
      params = paramsFor(info, options?.params)
      if (options?.signal?.aborted) {
        throw new CancelledError()
      }
      if (this.#endpoints.length === 0) {
        // Nothing would ever take the job off the queue.
        throw new WorkerError('worker endpoint failed: no workers left')
      }
      if (this.#queue.length >= this.#capacity) {
        throw new QueueFullError()
      }
    } catch (err) {
      return Promise.reject(err)
    }
    this.#submitted++
    return new Promise<RunOutcome>((resolve, reject) => {
      const job: CoreJob = {
        id: this.#nextId++,
        info,
        payload,
        params,
        options,
        resolve,
        reject,
        settled: false,
      }
      const signal = options?.signal
      if (signal) {
        const onAbort = () => this.#cancel(job)
        job.abortListener = onAbort
        signal.addEventListener('abort', onAbort, { once: true })
      }
      this.#queue.push(job)
      this.#dispatch()
    })
  }

  #settle(job: CoreJob, action: () => void): void {
    if (job.settled) {
      return
    }
    job.settled = true
    if (job.options?.signal && job.abortListener) {
      job.options.signal.removeEventListener('abort', job.abortListener)
    }
    action()
  }

  #cancel(job: CoreJob): void {
    const queueIndex = this.#queue.indexOf(job)
    if (queueIndex >= 0) {
      this.#queue.splice(queueIndex, 1)
      this.#cancelled++
      this.#settle(job, () => job.reject(new CancelledError()))
      return
    }
    if (job.endpoint && !job.settled) {
      // Running: tell the worker, reject the caller now, and let
      // the endpoint free itself when the job's late reply lands
      // (the settle guard drops it).
      job.endpoint.postMessage({ type: 'cancel', jobId: job.id })
      this.#cancelled++
      this.#settle(job, () => job.reject(new CancelledError()))
    }
  }

  #dispatch(): void {
    // Runs while drain-closing (`close(true)` waits for the queue to
    // empty) but never while abort-closing: queued jobs are cancelled
    // by `close(false)`, not handed to a terminating endpoint.
    if (this.#terminated) {
      return
    }
    if (this.#queue.length > 0 && this.#endpoints.length === 0) {
      // Last endpoint gone while jobs were queued: reject them rather
      // than leave promises unsettled (also unblocks close(true)).
      // Each job gets its OWN error, and an already-aborted signal
      // takes precedence (CancelledError) over the endpoint failure.
      const queued = this.#queue.splice(0)
      for (const pending of queued) {
        const aborted = pending.options?.signal?.aborted === true
        this.#settle(pending, () => {
          if (aborted) {
            this.#cancelled++
            pending.reject(new CancelledError())
          } else {
            this.#failed++
            pending.reject(new WorkerError('worker endpoint failed: no workers left'))
          }
        })
      }
      return
    }
    if (this.#closed && !this.#draining) {
      return
    }
    while (this.#idle.length > 0 && this.#queue.length > 0) {
      const endpoint = this.#idle[0] as WorkerEndpoint
      const job = this.#queue[0] as CoreJob
      let transport: ReturnType<typeof payloadToTransport>
      try {
        // Build the wire payload BEFORE mutating queue/busy state so
        // a payloadToTransport throw cannot orphan the job (SOTA-V06 M-03).
        transport = payloadToTransport(job.payload, this.#useSab)
      } catch (err) {
        this.#queue.shift()
        this.#settle(job, () => {
          this.#failed++
          job.reject(err)
        })
        continue
      }
      this.#idle.shift()
      this.#queue.shift()
      job.endpoint = endpoint
      this.#busy.set(endpoint, job)
      try {
        endpoint.postMessage(
          {
            type: 'run',
            jobId: job.id,
            kernelId: job.info.id,
            version: job.info.version,
            params: job.params,
            payload: transport.transport,
          },
          transport.transfer,
        )
      } catch (err) {
        if (this.#busy.get(endpoint) === job) {
          this.#busy.delete(endpoint)
          this.#idle.push(endpoint)
        }
        this.#settle(job, () => {
          this.#failed++
          job.reject(err)
        })
      }
    }
  }

  #onEndpointError(endpoint: WorkerEndpoint, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error)
    const job = this.#busy.get(endpoint)
    if (job) {
      this.#busy.delete(endpoint)
      // Per-job error instance (never one shared Error across
      // rejections); an aborted signal wins as CancelledError.
      const aborted = job.options?.signal?.aborted === true
      this.#settle(job, () => {
        if (aborted) {
          this.#cancelled++
          job.reject(new CancelledError())
        } else {
          this.#failed++
          job.reject(new WorkerError(`worker endpoint failed: ${message}`))
        }
      })
    }
    this.#idle = this.#idle.filter((candidate) => candidate !== endpoint)
    this.#endpoints = this.#endpoints.filter((candidate) => candidate !== endpoint)
    endpoint.terminate()
    if (this.#endpoints.length === 0) {
      // No workers left: fail every queued job instead of hanging,
      // each with its own error (CancelledError if already aborted).
      const queued = this.#queue.splice(0)
      for (const pending of queued) {
        const aborted = pending.options?.signal?.aborted === true
        this.#settle(pending, () => {
          if (aborted) {
            this.#cancelled++
            pending.reject(new CancelledError())
          } else {
            this.#failed++
            pending.reject(new WorkerError(`worker endpoint failed: ${message}`))
          }
        })
      }
    } else {
      this.#dispatch()
    }
  }

  #onMessage(endpoint: WorkerEndpoint, message: WorkerResponse): void {
    if (message.type === 'progress') {
      const job = this.#busy.get(endpoint)
      if (job && !job.settled && job.id === message.jobId) {
        job.options?.onProgress?.(message.fraction)
      }
      return
    }
    const job = this.#busy.get(endpoint)
    if (!job || job.id !== message.jobId) {
      return
    }
    this.#busy.delete(endpoint)
    if (!this.#terminated && this.#endpoints.includes(endpoint)) {
      this.#idle.push(endpoint)
    }
    if (message.type === 'result') {
      const result = wireToResult(message.result)
      this.#settle(job, () => {
        this.#completed++
        job.resolve({ result, backend: 'worker' })
      })
    } else {
      const err = errorFromCode(message.code, message.message)
      this.#settle(job, () => {
        if (err instanceof CancelledError) {
          this.#cancelled++
        } else {
          this.#failed++
        }
        job.reject(err)
      })
    }
    this.#dispatch()
  }

  stats(): PoolStats {
    return {
      threads: this.#endpoints.length,
      queueDepth: this.#queue.length,
      active: this.#busy.size,
      submitted: this.#submitted,
      completed: this.#completed,
      failed: this.#failed,
      cancelled: this.#cancelled,
    }
  }

  async close(drain = false): Promise<void> {
    if (this.#closed) {
      return
    }
    this.#closed = true
    this.#draining = drain
    if (!drain) {
      const queued = this.#queue.splice(0)
      for (const job of queued) {
        this.#cancelled++
        this.#settle(job, () => job.reject(new CancelledError()))
      }
      for (const job of this.#busy.values()) {
        this.#cancelled++
        this.#settle(job, () => job.reject(new CancelledError()))
      }
      this.#busy.clear()
    } else {
      while (this.#queue.length > 0 || this.#busy.size > 0) {
        // No endpoints left: nothing can ever settle the remaining
        // jobs (e.g. a lost/malformed reply); stop waiting and let
        // the termination sweep below reject them instead of hanging.
        if (this.#endpoints.length === 0) {
          break
        }
        await new Promise((resolve) => setTimeout(resolve, 1))
      }
    }
    // Drain finished (or abort-cancelled): stop dispatching before
    // terminating so a late completion callback cannot hand queued
    // work to a terminating endpoint.
    this.#draining = false
    this.#terminated = true
    // Reject anything still outstanding (busy jobs whose reply was
    // lost, queued leftovers) rather than clearing #busy silently
    // and leaving their promises pending forever.
    for (const job of [...this.#busy.values(), ...this.#queue.splice(0)]) {
      const aborted = job.options?.signal?.aborted === true
      this.#settle(job, () => {
        if (aborted) {
          this.#cancelled++
          job.reject(new CancelledError())
        } else {
          this.#failed++
          job.reject(new WorkerError('worker terminated before the job settled'))
        }
      })
    }
    for (const endpoint of this.#endpoints) {
      endpoint.postMessage({ type: 'close' })
      endpoint.terminate()
    }
    this.#idle = []
    this.#busy.clear()
  }
}

/** A `WorkerEndpoint` over a real module Worker. */
class RealWorkerEndpoint implements WorkerEndpoint {
  #worker: Worker
  #errorHandler: ((error: unknown) => void) | null = null

  constructor() {
    this.#worker = new Worker(new URL('./worker-entry.js', import.meta.url), {
      type: 'module',
    })
    // A 404/CSP-blocked worker script or a crashed worker must reject
    // the in-flight job instead of leaving Suspense hanging (SOTA-V06 M-03).
    this.#worker.onerror = (event) => {
      this.#errorHandler?.(new Error(event.message || 'worker failed to load'))
    }
    this.#worker.onmessageerror = () => {
      this.#errorHandler?.(new Error('worker message could not be deserialised'))
    }
  }

  postMessage = (message: WorkerRequest, transfer?: Transferable[]): void => {
    this.#worker.postMessage(message, { transfer: transfer ?? [] })
  }

  setMessageHandler = (handler: (message: WorkerResponse) => void): void => {
    this.#worker.onmessage = (event: MessageEvent<WorkerResponse>) => handler(event.data)
  }

  setErrorHandler = (handler: (error: unknown) => void): void => {
    this.#errorHandler = handler
  }

  terminate = (): void => {
    this.#worker.terminate()
  }
}

/**
 * The production worker pool. Workers spawn lazily on the first
 * pool-routed call; `stats()` before that reports zero threads.
 */
export class WorkerPool implements Pool {
  readonly kind = 'worker' as const

  #options?: PoolOptions
  #core: WorkerPoolCore | null = null
  #closed = false

  constructor(options?: PoolOptions) {
    this.#options = options
  }

  #ensureCore(): WorkerPoolCore {
    if (this.#closed) {
      throw new ClosedError()
    }
    if (!this.#core) {
      const hardware =
        typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number'
          ? navigator.hardwareConcurrency
          : 4
      const count = Math.max(1, Math.min(this.#options?.workerCount ?? hardware, 8))
      const endpoints = Array.from({ length: count }, () => new RealWorkerEndpoint())
      const useSab =
        this.#options?.sharedArrayBuffer === true &&
        typeof SharedArrayBuffer !== 'undefined' &&
        (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated === true
      this.#core = new WorkerPoolCore(endpoints, {
        queueCapacity: this.#options?.queueCapacity,
        useSab,
      })
    }
    return this.#core
  }

  async run(kernelId: string, payload: KernelPayload, options?: RunOptions): Promise<KernelResult> {
    return this.#ensureCore().run(kernelId, payload, options)
  }

  async runDetailed(
    kernelId: string,
    payload: KernelPayload,
    options?: RunOptions,
  ): Promise<RunOutcome> {
    return this.#ensureCore().runDetailed(kernelId, payload, options)
  }

  stats(): PoolStats {
    if (!this.#core) {
      return {
        threads: 0,
        queueDepth: 0,
        active: 0,
        submitted: 0,
        completed: 0,
        failed: 0,
        cancelled: 0,
      }
    }
    return this.#core.stats()
  }

  async close(drain = false): Promise<void> {
    this.#closed = true
    if (this.#core) {
      await this.#core.close(drain)
      this.#core = null
    }
  }
}
