# Phase 4 — Multithreading Rust core: SUMMARY

Status: **COMPLETE** on branch `phase-4-rust-core` (Linear SPE-46109).
Commits: `1311afc` (SPE-46110), `ea000f2` (SPE-46111), `aa7fcff`
(SPE-46113), `10e468b` (SPE-46112), `5310611` (SPE-46114),
`b230f98` (SPE-46112 fix: monotonic progress + robust smoke tests).

## What shipped

`packages/multithreading` (`@swcstudio/multithreading`): a Rust
workspace with two crates.

- **`katalyst-kernels`** — pure Rust, no napi/JS types (so Phase 5
  can bind the same logic via wasm-bindgen for browser workers).
  Typed kernel registry keyed by `(id, version)` with a typed
  `UnknownKernel` error; 12 built-in kernels (`map.square`,
  `map.scale`, `map.clamp`, `reduce.sum`/`product`/`min`/`max`,
  `filter.gt`/`lt`/`eq`, `sort.asc`, plus `debug.panic` so the
  panic path is verifiable in production builds). Crate docs state
  the boundary plainly: arbitrary JS closures cannot run on Rust
  threads; kernels are pre-registered Rust functions and data is
  what crosses.
- **The pool** (`crates/kernels/src/pool.rs`) — a dedicated rayon
  ThreadPool fed by a bounded crossbeam-channel queue. A dispatcher
  thread gated by per-worker tokens keeps backlog visible in the
  queue; effective backlog = `queue_capacity` + 1 dispatcher-held
  job (accounted for in tests on both sides of the boundary).
  `try_send` → typed `QueueFull`, never a silent drop. Cooperative
  cancellation via parent/child `CancelToken`s (queued jobs complete
  as `Cancelled` without running; running jobs stop at chunk
  boundaries). `catch_unwind` at the job boundary → `Panicked`,
  pool survives. Shutdown drains or cancels and joins; no detached
  threads. Stats are atomic counters + the real channel length —
  measured only, nothing hardcoded.
- **`katalyst-native`** — napi-rs v3 bindings (napi 3.17.0,
  napi-derive 3.8.0, napi-build 2.7.0, @napi-rs/cli 3.12.0;
  rustc 1.98.1). One class, `KatalystPool`: constructor
  `{ threads?, queueCapacity? }`, `submit(kernelId, typedArray,
  { version?, params?, onProgress? }) -> Promise`, `stats()`,
  `close(drain?)`. Discipline: no `Env` is cached; payloads are
  copied into owned `Vec`s synchronously on the JS thread before
  the AsyncTask exists (one crossing per batch); progress crosses
  via a ThreadsafeFunction that is released when its job settles,
  on close, or on env teardown (env cleanup hook registered in the
  constructor shuts the pool down as a backstop). All job failures
  reject with typed message prefixes (`QueueFull:`, `Closed:`,
  `UnknownKernel:`, `InvalidParams:`, `Cancelled:`, `Panicked:`).
  i64 reduce results resolve as JS `BigInt` (no f64 rounding).

## Verification receipts

- `cargo test --workspace` exit 0 — 28 tests: 14 kernel unit, 10
  pool integration (QueueFull, cancel queued + running, panic
  survival, shutdown drain/cancel, measured stats, progress), 4
  batch correctness suites covering every op against a sequential
  reference at sizes 0, 1, 8191, 8192, 8193, 100003, 1000001.
- `cargo clippy --workspace --all-targets -- -D warnings` exit 0;
  `cargo fmt --all` applied.
- Node smoke tests (`node --test test/*.test.js`) 15/15, exit 0:
  construction + config stats, Float64Array/Int32Array round-trips,
  reduce scalars (number + BigInt), sort, filter, UnknownKernel /
  InvalidParams / Panicked rejections with pool survival, QueueFull
  under saturation, progress fractions in [0,1] ending at 1, batch
  edge cases (0, 1, 100003 elements vs sequential reference), real
  stats counting, idempotent close + `Closed` rejection.
- Criterion benchmarks (SPE-46114): full medians and the crossover
  analysis in `.planning/research/MULTITHREADING-BENCH.md`.
  Headlines: dispatch overhead ~5–15 µs/job; `sort.asc` at 1M
  elements 12.5 ms at the kernel level vs 32.4 ms sequential
  (~2.6×, genuinely parallel); light streaming kernels have **no**
  crossover ≤1M elements (a vectorised sequential loop wins) —
  Phase 5 routing guidance is recorded in the bench report.
- Repo-wide final verification: see STATE.md Phase 4 entry
  (turbo build/lint/typecheck/test, biome, Vite presence).

## Process notes

- The phase was initially blocked by the VPS root disk (98% full,
  cargo-freeze guard). Another session's cleanup freed the space
  (8.3 GiB → 98 GiB free) before this run started; the approved
  `/root/wt` cleanup was therefore unnecessary and nothing was
  deleted by this phase.
- Two pool-test failures in the inherited unverified code were
  test-design races, not pool bugs (a QueueFull bound that ignored
  dispatcher scheduling, and a cancel test that waited on the
  queued job before cancelling the running one). Fixed in the
  tests with the reasoning recorded in comments. One dead helper
  (`type_mismatch`, exercised only by its own test) was removed;
  the i32 min/max identity bug caught in the first attempt stayed
  fixed and is covered by regression tests.
- The JS QueueFull smoke test initially raced a transient
  queue-depth signal; it now asserts on the pool's documented
  backlog invariant (of three submits against a busy 1-thread pool
  with capacity 1, at least one rejects `QueueFull`, at least one
  is accepted, every rejection is `QueueFull`) — the exact split
  is a dispatcher-scheduling artifact, as the test comments record.
- Load exposed a real progress-contract bug: pool threads report
  chunk completions concurrently, so raw reports can arrive out of
  order at the JS callback (a 0.65 fraction landed after the final
  1.0). Fixed in the binding (`b230f98`): only strictly increasing
  fractions are forwarded, making the JS-visible sequence monotonic
  and ending at exactly 1.0. After the fix, the smoke suite passed
  5 consecutive runs under load.
- The generated napi loader (`index.js`/`index.d.ts`) is excluded
  from Biome via the package `.gitignore` — it is a build artifact
  regenerated on every build, like `dist/`.
