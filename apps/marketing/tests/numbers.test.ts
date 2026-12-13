import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from '@rstest/core'
import {
  CUBE_FIELD,
  ENGINE_BENCH,
  PARITY_CONTRACT_TESTS,
  VALIDATOR_BUNDLE,
} from '../src/data/numbers'

/**
 * Measured-numbers guard (SPE-47638): the figures in
 * `src/data/numbers.ts` are the only performance numbers the
 * marketing copy may cite, and this suite reads them back out of
 * the records they cite — the ENGINE-BENCH and CUBE-FIELD-BENCH
 * tables, the inventory's validator figures, the v0.2 pools
 * summary's contract count. If a bench is re-run and a figure
 * legitimately changes, the record changes first and this test
 * then demands the data module follow; a silent edit to either
 * side fails. (F-4 on PR #32: the first version of this suite
 * duplicated the literals — it now parses the records.)
 */

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url))

function readRecord(path: string): string {
  return readFileSync(join(repoRoot, path), 'utf8')
}

/** The markdown between two headings (exclusive), or to EOF. */
function section(text: string, startMarker: string, endMarker?: string): string {
  const start = text.indexOf(startMarker)
  expect(start, `section start not found: ${startMarker}`).toBeGreaterThanOrEqual(0)
  const rest = text.slice(start + startMarker.length)
  if (endMarker === undefined) {
    return rest
  }
  const end = rest.indexOf(endMarker)
  expect(end, `section end not found: ${endMarker}`).toBeGreaterThanOrEqual(0)
  return rest.slice(0, end)
}

/** Numeric cells of the table row whose first cell is `label`. */
function tableRow(text: string, label: string): Array<number> {
  const line = text
    .split('\n')
    .find((candidate) => candidate.trimStart().startsWith('|') && candidate.includes(label))
  expect(line, `table row not found: ${label}`).toBeDefined()
  return (
    (line as string)
      .split('|')
      // Strip thousands separators and markdown emphasis (the bench
      // bolds its chosen design-point figures, e.g. **4.88**).
      .map((cell) => cell.trim().replaceAll(',', '').replaceAll('*', ''))
      .filter((cell) => cell !== '' && !Number.isNaN(Number(cell)))
      .map(Number)
  )
}

describe('measured numbers match their bench records', () => {
  it('ENGINE-BENCH design point (Node bench, steps = 4)', () => {
    const record = readRecord('.planning/research/ENGINE-BENCH.md')
    const nodeBench = section(record, '### Node bench (product backends)', '### Criterion')
    // Row: particles | fallback | native-4 | native-8 | wasm-kernel
    const [particles, fallback, native4, , wasm] = tableRow(nodeBench, '100,000')
    expect(particles).toBe(ENGINE_BENCH.particles)
    expect(fallback).toBe(ENGINE_BENCH.fallbackMs)
    expect(native4).toBe(ENGINE_BENCH.native4Ms)
    expect(wasm).toBe(ENGINE_BENCH.wasmKernelMs)
    expect(ENGINE_BENCH.steps).toBe(4)
  })

  it('CUBE-FIELD-BENCH shipped record (addendum table, steps = 4)', () => {
    const record = readRecord('.planning/research/CUBE-FIELD-BENCH.md')
    const shipped = section(record, '## Addendum')
    // Rows: cubes | fallback | native-4 | wasm-kernel
    const [, fallback16, , wasm16] = tableRow(shipped, '16,000')
    const [, fallback4, , wasm4] = tableRow(shipped, '4,000')
    expect(fallback16).toBe(CUBE_FIELD.defaultPage.fallbackMs)
    expect(wasm16).toBe(CUBE_FIELD.defaultPage.wasmKernelMs)
    expect(fallback4).toBe(CUBE_FIELD.marketingTier.fallbackMs)
    // The page rounds the 4,000-cube WASM figure to 2dp (0.276 → 0.28, marked ≈).
    expect(Math.abs((wasm4 as number) - CUBE_FIELD.marketingTier.wasmKernelMs)).toBeLessThan(0.005)
    expect(CUBE_FIELD.defaultPage.cubes).toBe(16_000)
    expect(CUBE_FIELD.marketingTier.cubes).toBe(4_000)
  })

  it('CUBE-FIELD-BENCH supported maximum matches the decision the record states', () => {
    const record = readRecord('.planning/research/CUBE-FIELD-BENCH.md')
    // The record measures up to 64,000 but its decision section
    // records a lower supported maximum ("32,000 is recorded as
    // the scene package's supported maximum parameter") — parse
    // the decision, not the largest measured row.
    const decision = record.match(
      /([\d,]+) is recorded as the\s+scene package['’]s supported maximum/,
    )
    expect(Number(decision?.[1].replaceAll(',', ''))).toBe(CUBE_FIELD.supportedMax)
  })

  it('validator bundle figures match the inventory record', () => {
    const inventory = readRecord('docs/FULL-STACK-INVENTORY.md')
    const valibot = inventory.match(/([\d,]+) B gzip/)
    const zod = inventory.match(/Zod's [\d,]+ \/ ([\d,]+)/)
    expect(Number(valibot?.[1].replaceAll(',', ''))).toBe(VALIDATOR_BUNDLE.valibotGzipBytes)
    expect(Number(zod?.[1].replaceAll(',', ''))).toBe(VALIDATOR_BUNDLE.zodGzipBytes)
  })

  it('parity count matches the v0.2 pools record', () => {
    const summary = readRecord('.planning/phases/v0.2-02-pools/SUMMARY.md')
    const contract = summary.match(/contract file (\d+)\/\d+/)
    expect(Number(contract?.[1])).toBe(PARITY_CONTRACT_TESTS)
  })

  it('the pooled figures actually beat the fallback figures', () => {
    expect(ENGINE_BENCH.native4Ms).toBeLessThan(ENGINE_BENCH.fallbackMs)
    expect(ENGINE_BENCH.wasmKernelMs).toBeLessThan(ENGINE_BENCH.fallbackMs)
    expect(CUBE_FIELD.marketingTier.wasmKernelMs).toBeLessThan(CUBE_FIELD.marketingTier.fallbackMs)
  })
})
