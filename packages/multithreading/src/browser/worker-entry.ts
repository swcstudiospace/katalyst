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
// reads a bare `window` global while starting up (it reads
// `window.EMPShareGlobalVal` and assigns
// `window.EMP_SHARE_RUNTIME`). Module workers expose `self`, not
// `window`, so the injected startup threw "window is not
// defined" in every worker (SPE-46318, first real-browser run).
// This entry module evaluates before the injected deferred
// startup hooks, so install the stand-in first. It is
// deliberately a bare object, NOT the worker's global scope:
// aliasing `window` to globalThis would hand every
// `typeof window` feature check in bundled code a full
// window-like global (postMessage, addEventListener, fetch all
// present) and invite DOM-environment branches inside a worker;
// the empty object satisfies the share runtime's two accesses
// and exposes none of that surface.
const globalScope = globalThis as unknown as { window?: object }
if (typeof globalScope.window === 'undefined') {
  globalScope.window = {}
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
