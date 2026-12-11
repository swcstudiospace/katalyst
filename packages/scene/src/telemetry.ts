/**
 * HUD telemetry formatting (SPE-47635).
 *
 * The HUD reports measured numbers only — the pool's own `stats()`,
 * the page's per-beat timings, drop counters. These helpers are the
 * single formatting source for those numbers, so the page, the
 * package tests and the browser proof all read the same strings.
 */

import type { PoolStats } from '@swcstudio/multithreading'
import { type FieldBackend, SHOWCASE_POOL_NAME } from './cubeField'

/** `12.3 ms` for a measured beat; an em dash before the first beat. */
export function formatStepMs(durationMs: number | null | undefined): string {
  if (durationMs === null || durationMs === undefined || durationMs <= 0) {
    return '—'
  }
  return `${durationMs.toFixed(1)} ms`
}

/** The honest backend label: the named pool, or the fallback named as one. */
export function backendLabel(backend: FieldBackend): string {
  return backend === 'pool' ? `pool (${SHOWCASE_POOL_NAME})` : 'main-thread fallback'
}

/** Pool counters as the HUD line, or the not-yet-measured placeholder. */
export function formatPoolStats(stats: PoolStats | null): string {
  if (stats === null) {
    return 'not yet measured'
  }
  return `submitted ${stats.submitted} · completed ${stats.completed} · failed ${stats.failed} · active ${stats.active} · depth ${stats.queueDepth}`
}

/** Worker/thread count behind the pool, or an em dash before stats exist. */
export function formatThreads(stats: PoolStats | null): string {
  if (stats === null) {
    return '—'
  }
  return String(stats.threads)
}
