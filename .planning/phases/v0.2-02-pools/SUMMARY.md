# Phase 2 (v0.2) — Named Pools API + Engine kernels: Summary

Linear: SPE-46323 (phase), SPE-46324 / 46325 / 46326 / 46327 /
46329 (plans). Branch: `v0.2/phase-2-pools`. Status: **COMPLETE**
(2026-12-09), pending the PR merge gate (Muse Review 5/5 +
green CI).

## Outcome

The multithreading layer grew from a single anonymous pool into
the surface Phase 3's engine is built on: a **named-pool
registry** (`definePool` / `getPool` / `closePool` /
`closeAllPools` with define-once semantics and typed errors), a
React surface (**PoolsProvider** + **useNamedPool**) that manages
named pools with the singleton's refcount + grace discipline, and
a genuinely compute-dense **`physics.integrate`** kernel —
semi-implicit Euler over an interleaved particle state — running
bitwise-identically on the native, fallback and WASM backends.
The benchmark gate passed on measurement, not hope: pooled beats
the fallback at every measured size, and Phase 3's design point
is **N = 100,000 particles at steps = 4** (ENGINE-BENCH.md).

## Per-plan evidence

### SPE-46324 — Named-pool registry (commit `b430c5f`)

- `packages/multithreading/src/pools.ts`: `definePool(name,
  options?)` records a definition (redefinition throws
  `PoolAlreadyDefinedError`); `getPool(name)` instantiates lazily
  through the entry point's `createPool` (unknown name throws
  `PoolNotFoundError`); `closePool` / `closeAllPools` close
  explicitly and free names; `namedPoolStats()` reports measured
  per-pool stats only (`null` for defined-but-uninstantiated).
  Both error types join the `KatalystErrorCode` taxonomy.
- Environment-agnostic by construction: each export-condition
  entry (default / node / browser) registers its own `createPool`
  as the registry factory — also the test seam.
- 9 registry tests (lifecycle, error taxonomy, lazy factory
  pass-through of threads/queueCapacity/backend, stats honesty).

### SPE-46325 — React surface (commit `d71c13d`)

- `PoolsProvider` defines a set of named pools for a subtree and
  closes the ones it defined when the last provider using them
  unmounts. Definitions happen during render (child effects run
  before parent effects — an effect would define too late for a
  child's first `useNamedPool`); define-once + lazy instantiation
  makes that cheap and StrictMode-safe. Names defined elsewhere
  (ancestor provider, manual `definePool`) are borrowed, never
  closed. Refcounted across providers with the singleton's
  250 ms close grace — the Phase 5 (v0.1) pattern extended, not
  duplicated.
- `useNamedPool(name)` returns the registry pool; an unprovided
  name surfaces `PoolNotFoundError` to the nearest error
  boundary.
- 6 new tests (15 react total): provision + kernel run, instance
  identity, unknown-name boundary, unmount cleanup after grace,
  manual-definition immunity, dual-provider refcounting.

### SPE-46326 — physics.integrate kernel (commit `7a4d320`)

- Registered kernel `physics.integrate` v1, kind `physics`, in
  the Rust registry and the TS mirror (registry count 12 → 13;
  the anti-drift contract check covers it). Signature:
  interleaved **Float64Array stride 6** `[px,py,pz,vx,vy,vz]×N`
  in/out, f64 only, plus an 11-parameter record
  `[dt, steps, gravity, damping, attractor, centerX, centerY,
  centerZ, boundMin, boundMax, restitution]` carried by a new
  `KernelParams::Physics` variant; both bindings (napi + wasm)
  parse it by kernel id.
- Algorithm per substep (semi-implicit Euler): softened central
  attraction (Plummer softening 1e-4), gravity on −Y, **rational
  damping** `1/(1+damping·dt)` — chosen over `exp` so every
  backend computes identical bits — then cube-bounds bounce
  (mirror + restitution, clamped). Full validation taxonomy
  (dt > 0, steps integer 1..=10000, damping ≥ 0, restitution
  ∈ [0,1], boundMin < boundMax, stride multiple, f64-only) with
  identical messages in Rust and TS.
- Fallback TS backend mirrors the Rust operation order exactly;
  rayon-parallel particle chunks in Rust. TS surface:
  `PhysicsParams` type, `physicsParamsArray`, typed helper
  `physicsIntegrate(pool, state, params, options?)`,
  `paramCount` widened to `number`.
- 5 new Rust unit tests (free fall, bounce, exact step
  composition, validation taxonomy, empty state); package suite
  83/83 at this commit.

### SPE-46327 — Cross-backend contract tests (commit `80c31d0`)

- **Parity rule: bitwise equality** — stronger than the
  reduction kernels' NaN/−0-tolerant comparison, and it holds.
  Justification (recorded in the suite header): per-particle
  independence, fixed operation order, no reductions, only
  IEEE-exact ops (`sqrt` correctly rounded in Rust and JS;
  rational damping, never `exp`). Asserted via a Uint32-view
  comparison against an independent reference restated from the
  spec.
- Coverage on all four backend adapters (native / fallback /
  WASM kernel layer / WASM protocol): particle ladder
  0 / 1 / 8191 / 8192 / 8193 / 20000, hand-computed free-fall
  and bounce cases, steps composition (steps = 2 bitwise equals
  two steps = 1 calls), NaN propagation with bitwise-unaffected
  neighbours, input immutability, and the error taxonomy with
  identical typed codes. 20 new tests; contract file 58/58.

### SPE-46329 — Benchmark gate (commit `e01f3ff`)

- Instruments: Criterion `crates/kernels/benches/physics.rs`
  (sequential hand loop vs kernel-direct vs pool 4/8 threads)
  and `benches/physics.bench.mjs` (FallbackPool vs NativePool
  vs WASM kernel layer). A first concurrent run produced
  impossible orderings and was discarded; the recorded figures
  are the sequential idle-host re-run (the report says so).
- **Verdict: pooled beats fallback at every measured size.**
  Compute density ~14 ns per particle-step (~55× the
  map.square class). Design point **N = 100,000, steps = 4**:
  native-4 4.88 ms vs fallback 20.74 ms (**4.3×**); WASM kernel
  layer 7.77 ms (**2.7×**) — inside a 16.7 ms frame. Low-power
  tier 50,000 (WASM 3.37 ms). 1M particles is a
  memory-bandwidth wall (~51–62 ms on every backend); 4 threads
  beat 8 on this host.
- `.planning/research/ENGINE-BENCH.md` carries the full tables
  and the Phase 3 decision. Routing now pool-dispatches physics
  from 10,000 particles (`PHYSICS_POOL_MIN_ELEMENTS = 60_000`,
  citing the report) with a threshold test.

## Verification (pre-PR, this branch — all recorded 2026-12-09)

- `cargo test --workspace` exit 0; `cargo clippy --workspace
  --all-targets -- -D warnings` exit 0 (after an `as_chunks`
  fix in the physics kernel + bench — the one clippy finding
  of the phase); `cargo fmt --check` exit 0.
- Repo-wide `turbo run build / lint / typecheck / test --force`
  all exit 0; repo-wide `biome check .` exit 0.
- Vite presence: 0 package.json hits.
- `apps/example`: `deno task build` exit 0.
- create-katalyst scaffold proof (`test:scaffold`) exit 0.
- Phase 1 Playwright browser proof re-run exit 0 — the worker
  backend still executes in Chromium with the physics kernel in
  the registry (receipt in `tools/browser-proof/artifacts/`).
