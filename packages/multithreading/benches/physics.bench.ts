/**
 * Node bench for `physics.integrate` (SPE-46329, the ENGINE-BENCH
 * gate): end-to-end timings through the real JS backends —
 * - `fallback`: FallbackPool (main-thread TS kernels)
 * - `native-4` / `native-8`: NativePool at 4 / 8 threads
 * - `wasm-kernel`: the WASM kernel layer called directly through
 *   the generated glue — the worker backend's compute layer.
 *   (Real Worker transport is not measurable in Node; the
 *   protocol adds structured-clone copies on top of this.)
 *
 * Methodology: deterministic input (the same LCG field as the
 * Criterion bench), 2 warmup runs, then timed runs until ~300 ms
 * of samples per configuration; the reported figure is the
 * median per-call time. Kernels never mutate their input, so the
 * same state buffer serves every run.
 *
 * Run after `pnpm build`:  node --experimental-strip-types benches/physics.bench.ts
 */

import { readFileSync } from 'node:fs'
import { FallbackPool, NativePool } from '../dist/node.js'
import initWasm, { run_kernel } from '../wasm/katalyst_wasm.js'

const SIZES: number[] = [10_000, 50_000, 100_000, 250_000, 500_000, 1_000_000]
const PARAMS: number[] = [1 / 60, 4, 9.8, 0.05, 5, 0, 0, 0, -10, 10, 0.7]
const PARAMS_1STEP: number[] = [1 / 60, 1, 9.8, 0.05, 5, 0, 0, 0, -10, 10, 0.7]

function makeParticles(particles: number): Float64Array {
  let state = 0x2545f4914f6cdd1dn
  const out = new Float64Array(particles * 6)
  for (let i = 0; i < out.length; i++) {
    state = (state * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn
    out[i] = (Number(state >> 11n) / 2 ** 53) * 20 - 10
  }
  return out
}

async function medianMs(run: () => Promise<unknown>): Promise<number> {
  await run()
  await run()
  const samples: number[] = []
  const start = performance.now()
  while (performance.now() - start < 300 || samples.length < 3) {
    const t0 = performance.now()
    await run()
    samples.push(performance.now() - t0)
  }
  samples.sort((a, b) => a - b)
  return samples[Math.floor(samples.length / 2)]
}

function fmt(ms: number): string {
  return ms >= 100 ? ms.toFixed(1) : ms >= 1 ? ms.toFixed(2) : ms.toFixed(3)
}

await initWasm(readFileSync(new URL('../wasm/katalyst_wasm_bg.wasm', import.meta.url)))

const fallback = new FallbackPool()
const native4 = new NativePool({ threads: 4 })
const native8 = new NativePool({ threads: 8 })

type BenchRun = (state: Float64Array, params: number[]) => Promise<unknown>
const backends: Array<[string, BenchRun]> = [
  ['fallback', async (state, params) => fallback.run('physics.integrate', state, { params })],
  ['native-4', async (state, params) => native4.run('physics.integrate', state, { params })],
  ['native-8', async (state, params) => native8.run('physics.integrate', state, { params })],
  [
    'wasm-kernel',
    async (state, params) => run_kernel('physics.integrate', 1, state, params, undefined),
  ],
]

console.log('## steps=4 (per-call ms, median)')
console.log('| particles | fallback | native-4 | native-8 | wasm-kernel |')
console.log('| --- | --- | --- | --- | --- |')
for (const n of SIZES) {
  const state = makeParticles(n)
  const cells: string[] = []
  for (const [, run] of backends) {
    cells.push(fmt(await medianMs(() => run(state, PARAMS))))
  }
  console.log(`| ${n.toLocaleString('en-US')} | ${cells.join(' | ')} |`)
}

console.log('')
console.log('## steps=1 (per-call ms, median)')
console.log('| particles | fallback | native-4 | native-8 | wasm-kernel |')
console.log('| --- | --- | --- | --- | --- |')
for (const n of [100_000, 1_000_000]) {
  const state = makeParticles(n)
  const cells: string[] = []
  for (const [, run] of backends) {
    cells.push(fmt(await medianMs(() => run(state, PARAMS_1STEP))))
  }
  console.log(`| ${n.toLocaleString('en-US')} | ${cells.join(' | ')} |`)
}

await fallback.close()
await native4.close()
await native8.close()
