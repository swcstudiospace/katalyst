# Phase 5 — Multithreading TS surface + useKatalyst hooks: SUMMARY

Status: **COMPLETE** on branch `phase-5-ts-surface` (Linear SPE-46115),
branched from `phase-4-rust-core` tip `cdcf4e7`. Not merged — no
GitHub remote exists yet (the GitHub-home decision is still Ove's).
Commits: `18ee419` (SPE-46116), `3724042` (SPE-46117), `e67fad8`
(SPE-46118), `7ca2769` (SPE-46119), `e857a0c` (SPE-46120).

## What shipped

`@swcstudio/multithreading` gained its full TypeScript surface over
the Phase 4 Rust core, and `@swcstudio/react` gained the hooks.

- **Isomorphic interface (SPE-46116)** — one `Pool` contract
  (`run` / `runDetailed` / `stats` / `close`), a kernel registry
  mirror of the 12 Rust kernels with client-side validation, a
  typed error taxonomy mirroring the Rust prefixes (`QueueFull`,
  `Closed`, `UnknownKernel`, `InvalidParams`, `InvalidInput`,
  `TypeMismatch`, `Cancelled`, `Panicked`), and export conditions
  (`.` → node / browser / default, plus `./worker-entry`).
- **Auto-routing (SPE-46116)** — thresholds cite
  `.planning/research/MULTITHREADING-BENCH.md`, nothing invented:
  `sort.asc` routes to the pool at ≥ 1,000,000 elements (bench:
  pool end-to-end 26.2 ms vs sequential 32.4 ms at 1M; at 100k the
  pool loses, 3.53–4.71 ms vs 2.70 ms — the crossover band is
  100k–1M and 1M is the conservative end); light streaming kernels
  (map/reduce/filter) have **no** pool crossover ≤ 1M in the bench
  (map.square 1M: 255 µs sequential vs 1.09–1.59 ms pool), so they
  stay on the fallback unless above 1M **and** the caller opts in
  with `preferPool: true`. Explicit `options.backend` always wins.
- **Native backend (SPE-46117)** — `NativePool` over the Phase 4
  napi `KatalystPool`; QueueFull surfaces as the typed error, never
  silently retried; pool rejections propagate through the auto
  composite (no silent fallback retry). AbortSignal: pre-dispatch
  aborts reject before submit; mid-flight aborts reject the caller
  and discard the late result (the binding has no per-job cancel
  handle — documented on the class).
- **Fallback backend (SPE-46117)** — pure-TS kernels matching the
  Rust semantics exactly: i32 reduces accumulate in BigInt (the
  i64 contract), i32 `map.scale` computes in f64 then truncates /
  saturates / NaN→0, i32 square wraps via `Math.imul`, f64 sort is
  total-order (NaN last, −0 before +0), f64 min/max ignore NaN
  unless both are NaN, inputs never mutated. Serial bounded FIFO
  (default capacity 256) with chunk-boundary cancellation and
  progress.
- **Browser backend (SPE-46118)** — new `crates/wasm` crate
  (wasm-bindgen **=0.2.125**, pinned to the CLI) over
  `crates/kernels`; `build:wasm` = cargo (wasm32-unknown-unknown)
  - wasm-bindgen CLI `--target web`; artifact
    `katalyst_wasm_bg.wasm` **605,541 bytes (592K)**, git-ignored and
    rebuilt by the script. Root fix found by the Node smoke test:
    rayon on wasm32 panics in its global registry unless the binding
    installs a single-thread current-thread global pool
    (`ensure_sequential_rayon`). The worker side is a `WorkerPoolCore`
    (bounded queue, QueueFull, queued-job cancel, running-job
    cancel-with-late-result-discard, measured stats) + a versioned
    wire protocol with transferable-ArrayBuffer codecs by default;
    SharedArrayBuffer is used only when the caller opts in **and**
    `crossOriginIsolated` is true.
- **Hooks (SPE-46119)** — in `@swcstudio/react` under the
  `./multithreading` subpath (the multithreading package stays
  React-free). `useKatalyst`: discriminated status union +
  progress + `run()`; aborts on unmount/deps change; guarded
  setState; opt-in Suspense mode over a shared content-keyed
  throw-promise cache (suspense runs are shared and deliberately
  not aborted on unmount — documented). `useKatalystQuery`:
  `useSuspenseQuery` bridge; queryKey
  `['katalyst', kernelId, version, params, payloadKey]` with
  `payloadKey` defaulting to the documented FNV-1a content key
  (`payloadCacheKey`, overrides available). The pool is an
  app-wide refcounted singleton with a 250 ms close grace that
  absorbs remounts.
- **Contract tests + demo (SPE-46120)** — one shared suite against
  all backends (below), and an `/multithreading` page in
  `apps/example` running a 1M sort + a 100003-element map through
  `useKatalyst`, showing status, backend, duration and progress.

## Verification depth per backend (stated plainly)

- **Native: full depth, in Node.** The real napi pool is exercised
  end-to-end by the backend tests (17) and the contract suite (38,
  shared) — results, error parity, QueueFull, cancellation,
  panic survival.
- **Fallback: full depth, in Node.** Same suites, same assertions.
- **Browser: kernel layer + protocol depth, in Node — NOT
  real-browser proof.** The WASM build is executed for real in
  Node (all 12 kernels, BigInt i64 sums, total-order sort,
  chunk progress, typed errors, `debug.panic` trapping as a
  `WebAssembly.RuntimeError` with the instance surviving), and the
  full worker stack (queue, dispatch, cancel, backpressure) is
  tested through `WorkerPoolCore` + the real protocol handler over
  fake endpoints. **No real browser, real `Worker` transport, or
  real SharedArrayBuffer execution exists in this environment** —
  none is claimed. The example bundle does contain the browser
  entry + WASM glue, and the demo page test runs the hooks in
  jsdom (where the resolved backend is the fallback).

## Verification receipts (branch tip, all exit 0)

- `cargo test --workspace` — 28 passed (kernels 14 + pool 4 +
  native/wasm suites 10), exit 0; `cargo clippy --workspace
  --all-targets -- -D warnings` exit 0; `cargo fmt --check` exit 0.
- `turbo build lint typecheck test --force` — **27/27 tasks**,
  exit 0. Rstest totals: multithreading **74** (interface 11 +
  backends 17 + protocol 8 + contract 38), react **9** (hooks),
  example **6** (incl. the demo page test), core 3, ai 2,
  start-rsbuild 1; start-spike suite skipped by design (Phase 3).
  Phase 4 napi smoke suite: 15/15 (renamed `test/pool.test.cjs`
  when the package became `"type": "module"`; the napi loader is
  now generated as `index.cjs`).
- Root `biome check` exit 0. Vite package presence **0**
  (lockfile + store).
- `apps/example`: production build exit 0; `deno task build`
  exit 0. **Bundle check**: the browser bundle contains the WASM
  glue and **zero** native references — `KatalystPool`,
  `katalyst-native`, `index.cjs`, `createRequire` all 0 files
  (`.node` string matches are TanStack Router route-node
  properties, inspected by hand).
- Demo evidence: the page test renders both sections to success
  with `backend: fallback · duration: 547.7 ms · result checksum:
  474.000` observed in jsdom (1M sort on the fallback); in a real
  browser the same page routes the sort to the worker pool per
  the routing table.

## Deviations and root fixes (all recorded in docs/DECISIONS.md)

- **React 18.2, not 19**: the repo pins React 18.2.0 everywhere;
  the hooks use the 18/19-common throw-promise Suspense contract,
  no React-19-only APIs.
- **apps/example pinned to React 18.2.0 exactly**: its `^` range
  had drifted to 18.3.1, splitting the workspace into two React
  instances (null dispatcher for cross-package hooks) — found by
  the demo test, fixed at the root.
- **`@swcstudio/react` builds with pluginReact**: its dist
  previously emitted bare `React.createElement` with no import;
  it now uses the automatic JSX runtime — found by the demo test.
- **WASM tooling**: cargo + wasm-bindgen CLI (pinned pair) over
  wasm-pack; artifact git-ignored, built by script.
- **Native AbortSignal** is reject-and-discard mid-flight (no
  cancel handle in the Phase 4 binding) — documented, not hidden.
