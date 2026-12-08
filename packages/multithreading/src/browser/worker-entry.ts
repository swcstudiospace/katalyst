/**
 * The module-worker entry (SPE-46118). Bundled to
 * `dist/worker-entry.js`; `WorkerPool` spawns it via
 * `new Worker(new URL('./worker-entry.js', import.meta.url))`.
 *
 * It wires the shared protocol handler to the WASM kernels: each
 * `run` message executes one kernel inside this worker. The
 * handler's AbortController covers jobs cancelled before they
 * start; a job already inside the (blocking) WASM call cannot be
 * interrupted mid-kernel, so its result is discarded in favour of
 * the `Cancelled` reply — the handler implements that.
 */

import { CancelledError } from '../errors'
import type { WorkerRequest, WorkerResponse } from './protocol'
import { createWorkerHandler } from './protocol'
import { runWasmKernel } from './wasm-kernels'

// The app build's federation setup (@empjs/share) injects its
// runtime into every entry, workers included, and that runtime
// reads a bare `window` global while starting up. Module workers
// expose `self`, not `window`, so the injected startup threw
// "window is not defined" in every worker (SPE-46318, first
// real-browser run). This entry module evaluates before the
// injected deferred startup hooks, so alias `window` to the
// worker's own global scope first.
const globalScope = globalThis as unknown as { window?: unknown }
if (typeof globalScope.window === 'undefined') {
  globalScope.window = globalThis
}

interface WorkerGlobal {
  postMessage: (message: WorkerResponse, options?: { transfer: Transferable[] }) => void
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null
}

const scope = globalThis as unknown as WorkerGlobal

const handler = createWorkerHandler({
  runKernel: async ({ kernelId, version, params, payload, signal, onProgress }) => {
    if (signal.aborted) {
      throw new CancelledError()
    }
    const result = await runWasmKernel(kernelId, version, payload, params, onProgress)
    if (signal.aborted) {
      throw new CancelledError()
    }
    return result
  },
  post: (message, transfer) => {
    scope.postMessage(message, { transfer: transfer ?? [] })
  },
})

scope.onmessage = (event) => {
  void handler(event.data)
}
