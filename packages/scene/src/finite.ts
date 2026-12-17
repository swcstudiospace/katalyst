/**
 * Finite guards for the scene's public boundary (A-M1).
 *
 * One non-finite value crossing into the rig — a NaN scrub, a NaN
 * timestamp, a NaN pointer coordinate — used to poison the
 * accumulated clocks and leans permanently, because every later
 * frame derived its delta from the poisoned sample. The guards
 * here are the single scrub point: non-finite input resolves to a
 * caller-chosen fallback (0, or the last good value) and never
 * reaches the accumulators.
 */

/** `value` when finite, otherwise `fallback`. */
export function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback
}

/** Finite-guarded clamp: non-finite input resolves to `fallback` first. */
export function clampFinite(value: number, min: number, max: number, fallback: number): number {
  return Math.max(min, Math.min(max, finiteOr(value, fallback)))
}
