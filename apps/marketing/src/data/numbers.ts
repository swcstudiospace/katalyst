/**
 * Measured numbers — the ONLY performance figures the marketing
 * copy may cite (SPE-47638 claims sweep). Every value names its
 * instrument: the bench record in `.planning/research/` that
 * produced it. A figure that is not in this module does not ship
 * in the copy; `tests/numbers.test.ts` pins these values against
 * the bench records so a typo here fails CI instead of becoming
 * a public claim.
 *
 * Basis, stated wherever the numbers appear: benches ran on the
 * programme VPS (AMD EPYC 9354P, 8 vCPU), medians of repeated
 * runs; browser evidence in this repo is SwiftShader software
 * rendering — no real-GPU figure is claimed anywhere on this site.
 */

/** ENGINE-BENCH (SPE-46329), Node bench, steps = 4, per-call ms. */
export const ENGINE_BENCH = {
  particles: 100_000,
  steps: 4,
  fallbackMs: 20.74,
  native4Ms: 4.88,
  wasmKernelMs: 7.77,
  source: '.planning/research/ENGINE-BENCH.md',
} as const

/** CUBE-FIELD-BENCH (SPE-47634), shipped scene record, steps = 4. */
export const CUBE_FIELD = {
  /** The default page's shipped design point. */
  defaultPage: { cubes: 16_000, steps: 4, fallbackMs: 3.31, wasmKernelMs: 1.11 },
  /** The bench's low-power tier — this site's hero count. */
  marketingTier: { cubes: 4_000, steps: 4, fallbackMs: 0.79, wasmKernelMs: 0.28 },
  supportedMax: 32_000,
  source: '.planning/research/CUBE-FIELD-BENCH.md',
} as const

/** Cross-backend parity: the pool contract suite's test count. */
export const PARITY_CONTRACT_TESTS = 58

/** Valibot vs Zod, from the validator spike (SPE-47621). */
export const VALIDATOR_BUNDLE = {
  valibotGzipBytes: 1_560,
  zodGzipBytes: 23_471,
  source: '.planning/research/VALIDATOR-SPIKE.md',
} as const
