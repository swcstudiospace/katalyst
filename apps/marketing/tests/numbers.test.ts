import { describe, expect, it } from '@rstest/core'
import {
  CUBE_FIELD,
  ENGINE_BENCH,
  PARITY_CONTRACT_TESTS,
  VALIDATOR_BUNDLE,
} from '../src/data/numbers'

/**
 * Measured-numbers pin (SPE-47638): the figures in
 * `src/data/numbers.ts` are the only performance numbers the
 * marketing copy may cite, and they are pinned here against the
 * bench records they cite. If a bench is re-run and a figure
 * legitimately changes, this test and the data module change
 * together — a silent edit to a public claim cannot.
 */
describe('measured numbers match their bench records', () => {
  it('ENGINE-BENCH design point (steps = 4, Node bench)', () => {
    expect(ENGINE_BENCH.particles).toBe(100_000)
    expect(ENGINE_BENCH.steps).toBe(4)
    expect(ENGINE_BENCH.fallbackMs).toBe(20.74)
    expect(ENGINE_BENCH.native4Ms).toBe(4.88)
    expect(ENGINE_BENCH.wasmKernelMs).toBe(7.77)
  })

  it('CUBE-FIELD-BENCH shipped record (steps = 4)', () => {
    expect(CUBE_FIELD.defaultPage).toEqual({
      cubes: 16_000,
      steps: 4,
      fallbackMs: 3.31,
      wasmKernelMs: 1.11,
    })
    expect(CUBE_FIELD.marketingTier).toEqual({
      cubes: 4_000,
      steps: 4,
      fallbackMs: 0.79,
      wasmKernelMs: 0.28,
    })
    expect(CUBE_FIELD.supportedMax).toBe(32_000)
  })

  it('parity + validator figures', () => {
    expect(PARITY_CONTRACT_TESTS).toBe(58)
    expect(VALIDATOR_BUNDLE.valibotGzipBytes).toBe(1_560)
    expect(VALIDATOR_BUNDLE.zodGzipBytes).toBe(23_471)
  })

  it('the pooled figures actually beat the fallback figures', () => {
    expect(ENGINE_BENCH.native4Ms).toBeLessThan(ENGINE_BENCH.fallbackMs)
    expect(ENGINE_BENCH.wasmKernelMs).toBeLessThan(ENGINE_BENCH.fallbackMs)
    expect(CUBE_FIELD.marketingTier.wasmKernelMs).toBeLessThan(CUBE_FIELD.marketingTier.fallbackMs)
  })
})
