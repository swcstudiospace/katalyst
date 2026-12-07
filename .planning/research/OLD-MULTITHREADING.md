# Research — Old Katalyst multithreading forensic

Source: github.com/swcstudiospace/katalyst (archived, read-only, 4 commits,
bulk-uploaded snapshot), `packages/multithreading` read file by file
2026-12-08. Verdict: **salvage the architecture, rewrite the core.**

## What it was

`@swcstudio/multithreading@1.0.0` — a napi-rs module described as an
"advanced multithreading system for React 19". The repo around it had 13
packages, Turbo **and** Nx side by side, `packageManager: deno@1.40.0`,
React 19, Biome 1.5, Rsbuild 1.0 — a broad prototype that never installed
cleanly end to end (broken workspace refs, e.g. `@katalyst/ai` depending
on a non-existent `@katalyst/multithreading`).

## Native surface (generated index.d.ts)

- napi-rs **v3** generation in the package: `napi 3.1` (features napi4,
  async, tokio_rt), `napi-derive 3.1`, `napi-build 2.2`,
  `@napi-rs/cli ^3.0.1`, 10 prebuild targets, stock 3-line `build.rs`.
  (The repo root workspace pinned napi 2.16 — two generations coexisted;
  the package was not a workspace member, so v3 governed it.)
- Crates: rayon 1.8, tokio 1.35 (full), crossbeam 0.8, flume 0.11,
  parking_lot 0.12, dashmap 5.5, wide 0.7 (SIMD), nalgebra, mimalloc,
  bumpalo, memmap2, serde — plus dead declarations (async-std **and**
  smol alongside tokio, evmap, arc-swap, ahash, bytemuck, lazy_static…).
- 24 exported classes and 38 free functions: rayon pools, crossbeam
  channels/queues/atomics, flume channels, tokio runtimes/channels,
  mutex/rwlock/semaphore/barrier, DashMap, SIMD types, memory pools.
- Hand-written wrapper: a singleton `ThreadController` with named
  pools/channels/runtimes and a destroy/shutdown lifecycle — the right
  ergonomics idea.
- Hooks lived in a separate `@katalyst/hooks` package: a flagship
  `useKatalyst()` unified hook plus `useMultithreading()` and friends.

## Fatal flaws (do not port)

1. **String-named operations only** — `pool.map(data, 'square')`,
   reduce ops `sum|product|max|min`. No JS callback can cross the
   boundary, so the API is a closed op registry. All data is
   i32/f64/String; there is no Buffer/typed-array zero-copy path.
2. **Fake surfaces** — benchmark "parallel" arms run identical sequential
   code; `getPerformanceMetrics` returns hardcoded zeros; the hook layer
   hardcodes worker counts (8 rayon / 4 tokio); the "stress test" runs
   on one thread, serially.
3. **Throwaway runtimes** — the exported tokio helpers ignore any
   configured runtime and spin up a fresh `Runtime::new()` per call;
   `TokioRuntime`/`TokioMpscChannel` are empty shells.
4. **Does not compile as committed** — `create_web_worker_script` calls
   `base64::encode` but `base64` is not in Cargo.toml; the committed
   `index.d.ts` is stale (missing exports present in lib.rs).
5. Non-atomic `fetch_add`/`fetch_sub` (load-then-store) in the
   crossbeam AtomicCell.

## Carry forward

- The napi-rs v3 skeleton and 10-target prebuild matrix (regenerate
  `index.js`/`index.d.ts`; never commit stale generated files).
- The rayon pattern: per-pool `ThreadPoolBuilder` (threads/name/stack/
  panic handler) in an `Arc`, `pool.install(par_iter…)` per batch.
- The flume channel design (bounded/unbounded MPMC, sync + async).
- The config object shapes (RayonConfig, TokioRuntimeConfig, wrapper
  ThreadPoolConfig/ChannelConfig) and the named-resource
  ThreadController concept.
- Hooks in a separate package depending on the native package — but
  rebuilt directly on the real native API with measured metrics.
- SIMD-via-`wide` + rayon `par_chunks` for numeric kernels, if/when
  numeric workloads are in scope.
