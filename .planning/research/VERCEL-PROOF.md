# Vercel hosting proof (static output) — SPE-46353, Phase 6 closeout

Locked HITL scope: build-output verification + documented deploy recipe. **No live
deploy was performed, no Vercel project was created.** Every number below was
measured on 2026-12-10 with the commands shown; nothing is inferred.

## 1. What was served

Pre-existing production builds (from the workspace `turbo build`, **not rebuilt**
for this proof):

- `apps/example/dist` — built by `emp build` (per `apps/example/package.json`).
- `apps/docs/dist` — built by `rspress build` (per `apps/docs/package.json`).

Both were served with the repo's own static-server pattern
(`tools/browser-proof/server.ts`: explicit `.wasm` → `application/wasm` mapping +
SPA fallback to `index.html` for extensionless routes), copied verbatim to an
erasable temp script with the dist root parameterized:

- `/tmp/vercel-proof-server.mjs` (repo files untouched)

Runtime: `node v24.18.0` (measured via `node --version`).

## 2. Commands run (with exit codes)

```sh
# Terminal A — example dist on :4173
PORT=4173 node /tmp/vercel-proof-server.mjs /root/src/repos/React-Framework/apps/example/dist/
# exit 0 (server started; log: "static server: http://127.0.0.1:4173/")

# Terminal B — docs dist on :4174
PORT=4174 node /tmp/vercel-proof-server.mjs /root/src/repos/React-Framework/apps/docs/dist/
# exit 0 (server started; log: "static server: http://127.0.0.1:4174/")

# [1] example / — curl exit 0
curl -sS -o /tmp/ex-index.html -w 'http=%{http_code} mime=%{content_type}\n' http://127.0.0.1:4173/
# [2a] example worker script — curl exit 0
curl -sS -o /tmp/ex-worker.js -w 'http=%{http_code} mime=%{content_type}\n' \
  http://127.0.0.1:4173/js/784.f8a09ddc.js
# [2b] example wasm asset — curl exit 0
curl -sS -o /tmp/ex-module.wasm -w 'http=%{http_code} mime=%{content_type}\n' \
  http://127.0.0.1:4173/assets/1d99ac811f.module.1d99ac81.wasm
# [3] docs / — curl exit 0
curl -sS -o /tmp/docs-index.html -w 'http=%{http_code} mime=%{content_type}\n' http://127.0.0.1:4174/
# [4] docs static asset — curl exit 0
curl -sS -o /tmp/docs-asset.js -w 'http=%{http_code} mime=%{content_type}\n' \
  http://127.0.0.1:4174/static/js/index.6396cdc3a2.js
# SPA fallback spot-check — curl exit 0
curl -sS -o /dev/null -w 'http=%{http_code} mime=%{content_type}\n' http://127.0.0.1:4173/multithreading
```

Asset selection (measured, not guessed): `js/784.f8a09ddc.js` is the chunk that
calls `new Worker(new URL(...769...))`; `769.2b780993.js` is the worker body that
references `assets/1d99ac811f.module.1d99ac81.wasm` (`e.exports=r.p+"assets/…
wasm"`). The wasm download was verified with `file`: `WebAssembly (wasm) binary
module version 0x1 (MVP)`.

## 3. Receipt table (all measured)

| #   | Request                                           | HTTP | Content-Type (measured)          | Body evidence (measured)                                                                   |
| --- | ------------------------------------------------- | ---- | -------------------------------- | ------------------------------------------------------------------------------------------ |
| 1   | example `/`                                       | 200  | `text/html; charset=utf-8`       | 828 B, `<title>Katalyst</title>`, contains `Katalyst` marker (grep count 1 on served file) |
| 2a  | example `/js/784.f8a09ddc.js` (worker bootstrap)  | 200  | `text/javascript; charset=utf-8` | 77,992 B                                                                                   |
| 2b  | example `/assets/1d99ac811f.module.1d99ac81.wasm` | 200  | `application/wasm`               | 630,922 B, `file` → WebAssembly binary module v0x1                                         |
| 3   | docs `/`                                          | 200  | `text/html; charset=utf-8`       | 21,583 B, `<title>Katalyst - Katalyst</title>`                                             |
| 4   | docs `/static/js/index.6396cdc3a2.js`             | 200  | `text/javascript; charset=utf-8` | 12,367 B                                                                                   |
| SPA | example `/multithreading` (client route)          | 200  | `text/html; charset=utf-8`       | served app shell (`index.html` fallback)                                                   |

All six curl invocations exited 0. Both servers were stopped afterwards
(`pkill -f vercel-proof-server.mjs`; post-kill curl fails to connect, exit 7,
as expected). No repo gates were run; the curl/status+MIME checks above are the
verification.

## 4. Vercel deploy recipe (documented, not executed)

Measured starting facts: the repo has **no `vercel.json`** (`ls` → No such file
or directory) and no framework adapter config; both apps produce plain static
`dist/` directories.

Per app, on Vercel:

- **Docs** (`apps/docs`): Build Command `rspress build` (or from the monorepo
  root, the existing `turbo run build` filtered to the docs app). Output
  Directory `apps/docs/dist`. Framework Preset: Other (static). No functions,
  no ISR — every route observed is a pre-rendered `.html` file
  (`index.html`, `getting-started.html`, `hooks.html`, `hosting.html`,
  `multithreading.html`, `pools.html`, `ecosystem.html`, `404.html`).
- **Example** (`apps/example`): Build Command `emp build`. Output Directory
  `apps/example/dist`. Framework Preset: Other (static). SPA fallback required:
  extensionless client routes (e.g. `/multithreading`) must rewrite to
  `/index.html` while real asset misses (paths with an extension) stay 404 —
  exactly the fallback implemented in `tools/browser-proof/server.ts`; on Vercel
  this is a `rewrites` rule (`{"source": "/(.*)", "destination": "/index.html"}`
  scoped to extensionless paths) or the equivalent `routes` config.
  The `.wasm` asset **must** be served as `application/wasm`; Vercel serves
  `.wasm` with that MIME by default, so no header override is needed — but the
  header must be spot-checked after the first deploy (this proof shows the
  correct value to compare against).

What runs where (scope statement for the recipe):

- Browser: WASM module + Web Worker (`784…` bootstrap → `769…` worker body →
  `1d99ac81…` wasm). Static hosting is sufficient; no server compute involved.
- Native only: Node and Deno (`apps/example/deno.json` exists for the Deno
  entry; Node via the package build). Neither runs on Vercel.
- No Edge claims: nothing in this proof exercises Vercel Edge Middleware,
  Edge Functions, or fluid compute, so the recipe claims none.

Suggested verification after a future real deploy (not done here): repeat rows
1–4 of the receipt table against the `*.vercel.app` URLs and compare status +
MIME byte-for-byte with the values above.
