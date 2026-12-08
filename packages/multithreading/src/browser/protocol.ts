/**
 * The Web Worker wire protocol (SPE-46118), split from the pool so
 * the whole protocol — queueing, dispatch, cancellation, progress,
 * backpressure — is unit-testable in Node with a fake endpoint,
 * no real browser or Worker required.
 *
 * Two halves live here:
 * - the message types + payload/result (de)serialisation, and
 * - `createWorkerHandler`, the worker-side message handler. The
 *   real worker entry wires it to the WASM kernels; tests wire it
 *   to the fallback kernels. Both sides therefore speak exactly
 *   the same protocol.
 *
 * Payload transport: by default the payload's buffer is
 * *transferred* (zero-copy handoff, the caller's array detaches —
 * the pool copies before sending when it must, see worker-pool).
 * With the SAB opt-in the payload travels as a `SharedArrayBuffer`
 * view instead; kernels still copy out of it into WASM memory, so
 * SAB removes the postMessage copy, not the kernel boundary copy.
 */

import { CancelledError, KatalystError } from '../errors'
import { dtypeOf } from '../kernels'
import type { DTypeName, KernelPayload, KernelResult } from '../types'

export type PayloadTransport =
  | { kind: 'transfer'; dtype: DTypeName; data: ArrayBuffer }
  | { kind: 'sab'; dtype: DTypeName; buffer: SharedArrayBuffer; length: number }

export type WorkerRequest =
  | {
      type: 'run'
      jobId: number
      kernelId: string
      version: number
      params: number[]
      payload: PayloadTransport
    }
  | { type: 'cancel'; jobId: number }
  | { type: 'close' }

export type WorkerResultData =
  | { kind: 'array'; dtype: DTypeName; data: ArrayBuffer }
  | { kind: 'scalar'; value: number | bigint }

export type WorkerResponse =
  | { type: 'result'; jobId: number; result: WorkerResultData }
  | { type: 'error'; jobId: number; code: string; message: string }
  | { type: 'progress'; jobId: number; fraction: number }

/** Serialise a payload for posting; returns the message fragment + transfer list. */
export function payloadToTransport(
  payload: KernelPayload,
  useSab: boolean,
): { transport: PayloadTransport; transfer: Transferable[] } {
  const dtype = dtypeOf(payload)
  if (useSab) {
    const buffer = new SharedArrayBuffer(payload.byteLength)
    const view = dtype === 'f64' ? new Float64Array(buffer) : new Int32Array(buffer)
    view.set(payload)
    return { transport: { kind: 'sab', dtype, buffer, length: payload.length }, transfer: [] }
  }
  // Copy into a fresh, exactly-sized ArrayBuffer and transfer it:
  // the caller's array is never detached.
  const copy = payload.slice()
  return {
    transport: { kind: 'transfer', dtype, data: copy.buffer as ArrayBuffer },
    transfer: [copy.buffer as ArrayBuffer],
  }
}

/** Rebuild the typed array on the receiving side. */
export function transportToPayload(transport: PayloadTransport): KernelPayload {
  if (transport.kind === 'sab') {
    return transport.dtype === 'f64'
      ? new Float64Array(transport.buffer, 0, transport.length)
      : new Int32Array(transport.buffer, 0, transport.length)
  }
  return transport.dtype === 'f64'
    ? new Float64Array(transport.data)
    : new Int32Array(transport.data)
}

/** Serialise a kernel result for the reply; array results transfer their buffer. */
export function resultToWire(result: KernelResult): {
  data: WorkerResultData
  transfer: Transferable[]
} {
  if (result instanceof Float64Array || result instanceof Int32Array) {
    // Results are freshly produced by the kernel; detach is safe
    // unless the buffer is shared/larger than the view — copy in
    // that case so the worker keeps no stake in the reply.
    const exact = result.byteOffset === 0 && result.buffer.byteLength === result.byteLength
    const buffer = (exact ? result.buffer : result.slice().buffer) as ArrayBuffer
    return {
      data: { kind: 'array', dtype: dtypeOf(result), data: buffer },
      transfer: [buffer],
    }
  }
  return { data: { kind: 'scalar', value: result }, transfer: [] }
}

/** Rebuild a kernel result on the pool side. */
export function wireToResult(data: WorkerResultData): KernelResult {
  if (data.kind === 'scalar') {
    return data.value
  }
  return data.dtype === 'f64' ? new Float64Array(data.data) : new Int32Array(data.data)
}

/** One job as the worker-side executor sees it. */
export interface KernelExecutorJob {
  kernelId: string
  version: number
  params: number[]
  payload: KernelPayload
  /** Cooperative cancellation for this job (chunk-boundary checks). */
  signal: AbortSignal
  onProgress: (fraction: number) => void
}

export type KernelExecutor = (job: KernelExecutorJob) => Promise<KernelResult>

export interface WorkerHandlerDeps {
  runKernel: KernelExecutor
  post: (message: WorkerResponse, transfer?: Transferable[]) => void
}

/**
 * The worker-side message handler. Cancellation semantics: a
 * `cancel` for a queued-in-worker job prevents execution; for a
 * running job it aborts the job's signal — executors whose kernels
 * check the signal at chunk boundaries (the fallback) stop early,
 * while a blocking executor (WASM) finishes and its result is
 * discarded in favour of the `Cancelled` reply.
 */
export function createWorkerHandler(
  deps: WorkerHandlerDeps,
): (message: WorkerRequest) => Promise<void> {
  const controllers = new Map<number, AbortController>()
  const cancelledBeforeStart = new Set<number>()

  const postError = (jobId: number, err: unknown) => {
    if (err instanceof KatalystError) {
      deps.post({ type: 'error', jobId, code: err.code, message: err.message })
    } else {
      deps.post({
        type: 'error',
        jobId,
        code: 'Kernel',
        message: err instanceof Error ? err.message : String(err),
      })
    }
  }

  return async (message: WorkerRequest): Promise<void> => {
    if (message.type === 'close') {
      return
    }
    if (message.type === 'cancel') {
      const controller = controllers.get(message.jobId)
      if (controller) {
        controller.abort()
      } else {
        cancelledBeforeStart.add(message.jobId)
      }
      return
    }
    const { jobId } = message
    if (cancelledBeforeStart.delete(jobId)) {
      postError(jobId, new CancelledError())
      return
    }
    const controller = new AbortController()
    controllers.set(jobId, controller)
    try {
      const result = await deps.runKernel({
        kernelId: message.kernelId,
        version: message.version,
        params: message.params,
        payload: transportToPayload(message.payload),
        signal: controller.signal,
        onProgress: (fraction) => deps.post({ type: 'progress', jobId, fraction }),
      })
      if (controller.signal.aborted) {
        postError(jobId, new CancelledError())
        return
      }
      const wire = resultToWire(result)
      deps.post({ type: 'result', jobId, result: wire.data }, wire.transfer)
    } catch (err) {
      if (controller.signal.aborted && !(err instanceof CancelledError)) {
        postError(jobId, new CancelledError())
      } else {
        postError(jobId, err)
      }
    } finally {
      controllers.delete(jobId)
    }
  }
}
