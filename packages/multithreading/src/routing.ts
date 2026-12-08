/**
 * Auto-routing between the pool backend and the main-thread
 * fallback (SPE-46116), driven by the Phase 4 measurements in
 * `.planning/research/MULTITHREADING-BENCH.md` (AMD EPYC 9354P,
 * 8 vCPU, Criterion medians, 2026-12-08). No threshold here is
 * invented — each cites the measured figure behind it, and the
 * bench report's own warning applies: these are one machine's
 * medians, so the constants are tunables, not API.
 *
 * Measured facts the table is built from:
 * - A pool dispatch costs ~5–15 µs before any kernel work
 *   (1-element `map.square` round trip, 1–8 threads).
 * - Light streaming kernels (`map.*`, `reduce.*`, `filter.*`) have
 *   **no crossover at or below 1M elements**: at 1M, sequential
 *   `map.square` takes 255 µs vs 1.09–1.59 ms end-to-end through
 *   the pool — the sequential loop is ~4–6× faster (LLVM
 *   auto-vectorisation + memory-bandwidth bound). The bench
 *   report's guidance: do not pool-dispatch this class below ~1M;
 *   even above 1M prefer the pool only when the caller's thread
 *   must stay unblocked, not for raw speed.
 * - `sort.asc` (compute-bound) genuinely parallelises: at 1M
 *   elements the 8-thread pool takes 26.2 ms end-to-end vs
 *   32.4 ms sequential (12.5 ms at the kernel level, ~2.6×). At
 *   100k the pool *loses* (3.53–4.71 ms vs 2.70 ms sequential) —
 *   the crossover sits between 100k and 1M.
 */

import type { KernelInfo, RunOptions } from './types'

export type Route = 'pool' | 'fallback'

/**
 * Pool-dispatch compute-bound kernels from this size: the measured
 * point where the pool first beats sequential (sort.asc at 1M:
 * 26.2 ms pool vs 32.4 ms sequential; at 100k the pool loses).
 */
export const SORT_POOL_MIN_ELEMENTS = 1_000_000

/**
 * Light streaming kernels route to the pool only *above* this size
 * and only when the caller opts in with `preferPool` — at 1M the
 * sequential loop still wins outright (255 µs vs ≥1.09 ms), so
 * there is no size at or below this bound where the pool is the
 * faster choice for this class.
 */
export const LIGHT_POOL_MIN_ELEMENTS = 1_000_000

/**
 * Pool-dispatch `physics.integrate` from this state size
 * (10,000 particles x 6 elements): the smallest size the
 * ENGINE-BENCH gate measured, where the pool already beats the
 * fallback 1.8x (native) / 2.6x (WASM kernel layer) at steps = 4
 * and 2.3x at steps = 1 (100k). See
 * `.planning/research/ENGINE-BENCH.md`.
 */
export const PHYSICS_POOL_MIN_ELEMENTS = 60_000

/**
 * Decide where one call executes in an auto pool. An explicit
 * `options.backend` always wins; `poolAvailable` is the caller's
 * knowledge that a pool backend exists in this environment (when
 * it doesn't, everything routes to the fallback).
 */
export function decideRoute(
  info: KernelInfo,
  size: number,
  options: RunOptions | undefined,
  poolAvailable: boolean,
): Route {
  if (options?.backend === 'pool') {
    return 'pool'
  }
  if (options?.backend === 'fallback') {
    return 'fallback'
  }
  if (!poolAvailable) {
    return 'fallback'
  }
  switch (info.kind) {
    case 'sort':
      return size >= SORT_POOL_MIN_ELEMENTS ? 'pool' : 'fallback'
    case 'debug':
      // The diagnostic kernel exists to verify the pool's
      // panic-to-error path; run it where that path lives.
      return 'pool'
    case 'physics':
      // Compute-dense per element (~14 ns per particle-step,
      // ~55x the map.square class): pooled beat the fallback at
      // every measured size from 10k particles up, steps 1 and 4
      // alike (ENGINE-BENCH.md, SPE-46329). Below the threshold a
      // call costs <= 2.5 ms on the fallback and dispatch is not
      // worth paying.
      return size >= PHYSICS_POOL_MIN_ELEMENTS ? 'pool' : 'fallback'
    default:
      // map / reduce / filter — light streaming class.
      return options?.preferPool === true && size > LIGHT_POOL_MIN_ELEMENTS ? 'pool' : 'fallback'
  }
}
