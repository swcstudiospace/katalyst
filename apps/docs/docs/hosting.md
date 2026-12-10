---

title: Hosting
description: Where each backend runs — static docs, browser WASM workers, and native server runtimes.
---

# Hosting

Each platform runs the backends it can support. `backend: 'auto'` picks the
best available one per call; a concrete `backend` builds exactly that backend
and fails where it cannot run.

| Environment             | native | worker (WASM + Worker) | fallback |
| ----------------------- | ------ | ---------------------- | -------- |
| Static docs (this site) | —      | —                      | —        |
| Browser app             | —      | ✅                     | ✅       |
| Node.js server (18+)    | ✅     | —                      | ✅       |
| Deno server             | ✅     | —                      | ✅       |

Notes:

- **Static docs** ship no kernels; they document the API only.
- **Browser backend** runs the same Rust kernels compiled to WASM inside a
  Web Worker pool (`workerCount` defaults to `hardwareConcurrency`, capped at
  8). `sharedArrayBuffer: true` transports payloads through a
  `SharedArrayBuffer` instead of copying — honoured only on
  cross-origin-isolated pages, otherwise the backend silently uses
  transferables.
- **Native backend** is server-only via the `node` export condition
  (napi/rayon; Node 18+). `threads` defaults to the CPU count and
  `queueCapacity` to 256.
- **Fallback** runs everywhere on the caller's thread in chunks, so
  cancellation and `onProgress` behave like the pooled backends.
- `Pool.runDetailed` reports which backend executed each call, and
  `pool.stats()` exposes the measured counters — use them to confirm a
  deployment routes the way you expect.
