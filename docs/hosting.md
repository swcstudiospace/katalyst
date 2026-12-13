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

## Cross-origin isolation (browser)

`SharedArrayBuffer` transport requires a cross-origin-isolated page. Serve
these two headers on the app document:

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Without them the worker backend still works — it silently falls back to
transferables (a copy per call). Only enable `sharedArrayBuffer: true` when
you control the headers; the default (`false`) is correct for most apps, and
mandatory on hosts where you cannot set response headers.

## Server runtimes: Node and Deno only

The native backend is a napi binary: it loads under Node 18+ and under Deno's
Node-compat layer (Deno is the repo's runtime of record for tooling and the
example app). Other serverless/edge runtimes without napi support get the
fallback only — which is correct but single-threaded, so size `queueCapacity`
and expectations accordingly.

## Static hosting recipe

Deploy the static build output. An app builds to its own `dist`
(`pnpm --filter @swcstudio/example build`); ship that directory as the
static output. This documentation follows the same pattern on our own
infrastructure: the `docs/` tree in the repo builds with HonKit (the
open-source GitBook toolchain) and is self-hosted on the project VPS —
see `infra/gitbook/` in the repo for the deployment. Browser visitors get
the worker + fallback backends; no server component is needed and no
`.node` binary ships to the browser. Confirm from the client:

```ts
import { getPool } from '@swcstudio/multithreading'

const outcome = await getPool('default').runDetailed('map.square', new Float64Array([1, 2, 3]))
console.log(outcome.backend) // 'worker' or 'fallback' — never 'native' in the browser
```

## Choosing at runtime

When one bundle serves multiple environments, keep `backend: 'auto'` and let
the export conditions plus per-call routing decide. Reach for a concrete
backend only to pin behaviour: `'native'` for server batch jobs that must
never run single-threaded, `'fallback'` for deterministic tests. A pinned
backend that cannot run in its environment throws at creation — fail fast,
not silently slow.

## The marketing site on Vercel

`apps/marketing` — this framework's own marketing website, built
with Katalyst — deploys to Vercel from its verified build output:
the project serves the app's `dist` as static output
(`buildCommand: null`, `outputDirectory: dist` in its
`vercel.json`), with SPA rewrites for its client routes, the
cross-origin-isolation and `application/wasm` headers above, and
one serverless function (`api/subscribe.ts`, the launch-list
endpoint, validated through `@swcstudio/validation`). The browser
pool path stays transferables-only, so no SharedArrayBuffer
assumption is made. The deployment is verified against the live
URL with the browser-proof harness's marketing suite
(`LIVE_URL` mode in `tools/browser-proof`).

Post-deploy step for the endpoint: enable a Vercel WAF
rate-limit rule for `/api/subscribe` on the project (the
endpoint's own checks bound method, content type, body size and
origin; sustained-rate abuse control belongs to the platform
layer, and this rule is where it lives).
