# Multithreading benchmarks — Phase 4 (SPE-46114)

Measured with Criterion (medians) on the VPS, 2026-12-08.
Reproduce: `cargo bench -p katalyst-kernels` in
`packages/multithreading`.

## Machine

- CPU: AMD EPYC 9354P, 8 vCPU available to this box
- RAM: 32 GiB
- rustc 1.98.1, release profile with LTO (`packages/multithreading/Cargo.toml`)
- Shared VPS: adjacent-config medians vary visibly between runs
  (e.g. dispatch overhead 4.6–14.7 µs across thread counts). Treat
  every figure as a median with real variance, not a constant.

## Dispatch overhead (pool, 1-element `map.square` job)

| Pool threads | Median round trip |
| ------------ | ----------------- |
| 1            | 4.6 µs            |
| 2            | 14.7 µs           |
| 4            | 11.7 µs           |
| 8            | 13.8 µs           |

A pool dispatch costs roughly **5–15 µs** before any kernel work
(queue + dispatcher wake + result channel). Any job whose sequential
execution is cheaper than that should never be dispatched.

## Kernel throughput (direct call, 8-thread rayon install)

| Kernel       | 1k elements | 100k    | 1M      | Throughput @1M |
| ------------ | ----------- | ------- | ------- | -------------- |
| `map.square` | 14.6 µs     | 153 µs  | 1.15 ms | ~870 Melem/s   |
| `reduce.sum` | 16.8 µs     | 58.5 µs | 279 µs  | ~3.6 Gelem/s   |
| `filter.gt`  | 23.1 µs     | 387 µs  | 2.48 ms | ~400 Melem/s   |
| `sort.asc`   | 52.0 µs     | 1.15 ms | 12.5 ms | ~80 Melem/s    |

## Pool end-to-end (`map.square`, submit → result)

| Size | 1 thread | 2 threads | 4 threads | 8 threads | Sequential |
| ---- | -------- | --------- | --------- | --------- | ---------- |
| 1k   | 10.4 µs  | 7.7 µs    | 61.1 µs   | 24.8 µs   | 0.19 µs    |
| 10k  | 47.9 µs  | 51.3 µs   | 40.7 µs   | 54.5 µs   | 2.0 µs     |
| 100k | 137 µs   | 174 µs    | 263 µs    | 84.1 µs   | 19.4 µs    |
| 1M   | 1.25 ms  | 1.09 ms   | 1.23 ms   | 1.59 ms   | 255 µs     |

## Pool end-to-end (`sort.asc`, submit → result)

| Size | 1 thread | 8 threads | Sequential  |
| ---- | -------- | --------- | ----------- |
| 1k   | 71.4 µs  | 66.0 µs   | 11.7 µs     |
| 10k  | 285 µs   | 542 µs    | —           |
| 100k | 3.53 ms  | 4.71 ms   | 2.70 ms     |
| 1M   | 38.0 ms  | 26.2 ms   | 32.4 ms     |

## Crossover findings (the honest version)

- **`map.square`-class kernels (trivially vectorisable, streaming):
  no crossover exists at or below 1M elements.** A tight sequential
  loop beats pool dispatch at every measured size — at 1M it is
  ~4–6× faster than any pool configuration. Two structural reasons:
  LLVM auto-vectorises the sequential loop, and the operation is
  memory-bandwidth-bound, so extra threads buy nothing while the
  pool pays dispatch (~5–15 µs) plus an input copy. The crossover
  series (pool, 4 threads) confirms it from the other side: 13.1 µs
  at 100 elements vs 0.03 µs sequential.
- **`sort.asc`-class kernels (compute-bound): the parallel path is
  genuinely parallel, and the crossover is between 100k and 1M
  elements.** At the kernel level, 8 threads sort 1M elements in
  12.5 ms vs 32.4 ms sequential (~2.6×). End-to-end through the
  pool, 8 threads (26.2 ms) beat 1 thread (38.0 ms) by 1.45× and
  beat sequential (32.4 ms) — but only at 1M; at 100k and below,
  dispatch and coordination overheads make the pool the wrong
  choice, and at 10k an 8-thread pool is ~2× *slower* than 1 thread.
- **Thread scaling is not monotonic for light kernels.** More
  threads only help when per-element work is heavy enough to
  amortise coordination. This is a property of the workloads, not a
  defect in the pool: the same pool shows clean scaling on the
  compute-bound kernel at large sizes.

## Routing guidance for the Phase 5 JS layer

- Do not pool-dispatch light streaming kernels (`map.*`,
  `reduce.*`, `filter.*`) below ~1M elements; run them sequentially
  (main-thread backend) instead. Even at 1M the win is unproven for
  this class — prefer the pool there only when the caller's thread
  must stay unblocked (server request paths), not for raw speed.
- Pool-dispatch compute-bound kernels (`sort.asc` and future heavy
  kernels) from ~1M elements; between 100k and 1M it is a wash on
  this hardware.
- These thresholds are this machine's medians. The JS layer should
  treat the threshold as a tunable constant, not bake it into the
  API.
