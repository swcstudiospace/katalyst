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

/**
 * HUD notes live in two independent slots (F-21). The standing
 * slot carries explanations that stay true while they apply (the
 * low-power step-down, Web Workers unavailable, a failed start);
 * the failure slot carries the transient beat-failure message. A
 * recovered beat clears ONLY the failure slot — clearing the whole
 * note on recovery permanently erased still-true standing notes.
 */
export interface HudNotes {
  standing: string | null
  failure: string | null
}

/** Both slots empty. */
export function emptyHudNotes(): HudNotes {
  return { standing: null, failure: null }
}

/** Set (or clear, with null) the standing explanation. */
export function standingNote(notes: HudNotes, text: string | null): HudNotes {
  return { ...notes, standing: text }
}

/** Record a beat failure in its own slot. */
export function failureNote(notes: HudNotes, text: string): HudNotes {
  return { ...notes, failure: text }
}

/** A recovered beat: clear the failure slot, keep the standing note. */
export function recoveredNotes(notes: HudNotes): HudNotes {
  return { ...notes, failure: null }
}

/** The note to display: the failure while one is live, else the standing note. */
export function visibleNote(notes: HudNotes): string | null {
  return notes.failure ?? notes.standing
}

/**
 * Whether the stage controls can do anything (F-24). In degraded
 * states — still loading, no WebGL, failed start, reduced motion —
 * no beat loop ever runs, so Impulse / Backend / Pause clicks
 * would queue work or flip labels with no effect and no feedback.
 * The controls render disabled there instead of dead-but-enabled.
 */
export function controlsLive(
  status: 'loading' | 'ready' | 'no-webgl' | 'failed',
  reducedMotion: boolean,
): boolean {
  return status === 'ready' && !reducedMotion
}
