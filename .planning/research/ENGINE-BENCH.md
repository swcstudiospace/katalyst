# ENGINE-BENCH — physics.integrate pool-worthiness gate (SPE-46329)

**The gate:** does the pooled backend beat the main-thread fallback for
`physics.integrate` at a particle count Phase 3's engine can honestly use —
and if so, at what N, with what margin? Measured 2026-12-09 on the VPS
(AMD EPYC 9354P, 8 vCPU), the same host as the Phase 4 measurements in
MULTITHREADING-BENCH.md. **Verdict: pooled wins at every measured size.
Phase 3's design point is N = 100,000 particles (steps = 4).**

## Method

Two instruments, both in the repo, both re-runnable:

- **Criterion** (`crates/kernels/benches/physics.rs`,
  `cargo bench --bench physics`): Rust-side truth — a hand-written
  single-thread integration loop (`sequential`), the registered kernel
  called directly (`kernel`, rayon-parallel inside the job), and the
  Rust pool end-to-end at 4 and 8 threads (`pool/threads-N`).
- **Node bench** (`packages/multithreading/benches/physics.bench.mjs`,
  `node benches/physics.bench.mjs` after `pnpm build`): the product
  backends end-to-end — `FallbackPool` (main-thread TS), `NativePool`
  at 4/8 threads, and the WASM kernel layer called directly through
  the generated glue (the browser worker backend's compute layer;
  real Worker transport adds structured-clone copies on top and is
  not measurable in Node).

Workload (the showcase's shape, not a best case): interleaved state
`[px,py,pz,vx,vy,vz]×N`, dt = 1/60, **steps = 4** substeps per call,
gravity 9.8, damping 0.05, attractor 5.0 at the origin, bounds ±10,
restitution 0.7. Deterministic LCG field, positions/velocities in
[−10, 10]. Medians throughout (Criterion medians of 20 samples;
Node medians of ≥3 runs over ~300 ms per configuration).

> Measurement note: a first pair of runs was taken with both
> instruments executing concurrently on the shared host and produced
> internally impossible orderings (steps=1 slower than steps=4 at
> 1M). Both were re-run sequentially on the idle host; only the
> re-run figures appear below. Even so, treat the kernel-direct
> series' 250k point as noisy (95% CI 14.7–22.5 ms); no conclusion
> below rests on it.

## Results — steps = 4, per-call milliseconds

### Node bench (product backends)

| particles | fallback | native-4 | native-8 | wasm-kernel |
| --------: | -------: | -------: | -------: | ----------: |
|    10,000 |     2.54 |     1.42 |     1.23 |        0.97 |
|    50,000 |     9.58 |     3.50 |     2.54 |        3.37 |
|   100,000 |    20.74 | **4.88** |     5.32 |        7.77 |
|   250,000 |    56.49 |    11.72 |    20.75 |       25.23 |
|   500,000 |    122.1 |    16.12 |    18.29 |       55.30 |
| 1,000,000 |    235.1 |    58.64 |    62.10 |       110.0 |

### Criterion (Rust side)

| particles | sequential (1 thread) | kernel (rayon direct) | pool-4 | pool-8 |
| --------: | --------------------: | --------------------: | -----: | -----: |
|    10,000 |                 0.551 |                 0.835 |  0.651 |  2.004 |
|    50,000 |                 2.793 |                 1.439 |  3.233 |  2.237 |
|   100,000 |                 5.631 |                 2.362 |  4.650 |  6.250 |
|   250,000 |                 13.87 |               18.07 † |  8.275 |  12.57 |
|   500,000 |                 27.56 |                 27.88 |  10.73 |  24.71 |
| 1,000,000 |                 55.94 |                 53.83 |  57.31 |  50.78 |

† wide confidence interval; see the measurement note.

### Density check — steps = 1 (Node bench)

| particles | fallback | native-4 | native-8 | wasm-kernel |
| --------: | -------: | -------: | -------: | ----------: |
|   100,000 |     6.51 |     2.78 |     3.17 |        2.83 |
| 1,000,000 |    81.76 |    47.54 |    50.55 |       64.69 |

## Reading

- **The workload is genuinely compute-dense.** The single-thread Rust
  loop costs ~14 ns per particle-step (55.9 ms for 1M×4 steps) —
  roughly 55× the per-element cost of the `map.square` class that
  Phase 4 proved pool-unworthy. This is the property the gate exists
  to verify, and it holds because of the softened-attraction
  `sqrt` + division per particle per substep.
- **Pooled beats fallback at every measured size**, steps = 4 and
  steps = 1 alike. At the design point (100k, steps = 4): native-4
  is **4.3×** the fallback (4.88 vs 20.74 ms); the WASM kernel layer
  is **2.7×** (7.77 ms). At 10k the margin is thinner but real
  (1.8× native, 2.6× WASM). There is no measured size where the
  fallback wins.
- **4 threads is the sweet spot on this host.** 8 threads rarely
  helps and hurts at small sizes (2.0 ms vs 0.65 ms at 10k in the
  pool series — dispatch fan-out). Phase 3 should default its
  engine pool to 4 threads.
- **1M particles is a memory-bandwidth wall, not a compute
  problem.** The state is 48 MB; one steps = 4 call touches
  ~0.5 GB (input clone + 4 read/write passes + boundary copies), and
  every backend lands at 51–62 ms — parallelism stops paying. This
  caps the honest ceiling well below 1M for frame workloads.
- **The JS fallback is ~4× slower than the Rust sequential loop**
  (235 vs 56 ms at 1M) — JIT vs LLVM — which is why the pool's
  margin over the fallback stays large even where Rust-side
  parallelism saturates against the memory system.

## Decision for Phase 3

- **Showcase particle count N = 100,000, steps = 4 per frame.**
  Worst measured backend (WASM kernel layer, the browser path)
  costs 7.77 ms per call — inside a 16.7 ms frame with rendering
  headroom, and the state round-trips off the main thread. Margin
  over the fallback at N: 4.3× (native-4), 2.7× (WASM).
- **Low-power tier: 50,000** (WASM 3.37 ms, native-8 2.54 ms) —
  the documented step-down if a device cannot hold the frame
  budget at 100k.
- **Not viable at 60 fps:** 250k on the WASM path (25.2 ms);
  250k is a native-only, 30 Hz-stepping option (11.7 ms). 500k+
  is a batch/offline regime on this host, not a frame regime.
- **Routing (now in `src/routing.ts`):** `physics.integrate`
  routes to the pool from **10,000 particles** (60,000 state
  elements) — the smallest size measured, where pooled already
  wins — and to the fallback below it, where a call costs
  ≤ 2.5 ms and dispatch is not worth paying. Constant:
  `PHYSICS_POOL_MIN_ELEMENTS = 60_000`, citing this report.
