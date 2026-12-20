/**
 * The cross-backend contract suite (SPE-46120).
 *
 * ONE suite, executed against every backend, asserting identical
 * results and identical error behaviour:
 * - `native` — the Phase 4 napi pool (full depth, in Node).
 * - `fallback` — the pure-TS main-thread pool (full depth, in Node).
 * - `wasm` — the browser backend's kernel layer: the WASM build
 *   executed directly in Node via the generated glue.
 * - `wasm-protocol` — the full browser stack except real Worker
 *   transport: `WorkerPoolCore` + the real protocol handler + the
 *   WASM kernels, over an in-process fake endpoint.
 *
 * Verification depth, stated plainly: no real browser and no real
 * `Worker` message transport is exercised anywhere in this repo's
 * environment — the browser backend is verified to the depth of
 * its protocol and its kernel layer, both in Node. Everything else
 * (native, fallback) is verified end-to-end.
 *
 * Contract data is chosen so f64 results are exact under any
 * summation order (integer-valued data; products over a
 * power-of-two pattern), because the Rust kernels tree-reduce
 * chunk partials while the fallback combines them in order.
 *
 * `physics.integrate` (SPE-46327) is held to a STRONGER rule:
 * bitwise equality across backends and against the independent
 * reference below. The algorithm is per-particle independent
 * with a fixed operation order and no reductions, and every
 * operation is IEEE-exact (`sqrt` is correctly rounded in Rust
 * and JS engines alike; damping is the rational
 * `1 / (1 + damping * dt)`, never `exp`). So any bitwise drift
 * is a real divergence, and the suite asserts it with a
 * Uint32-view comparison — not the NaN/-0-tolerant
 * `expectResult` the reduction kernels use.
 */

import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from '@rstest/core'
import type { KernelExecutor, WorkerEndpoint, WorkerRequest, WorkerResponse } from '../src/browser'
import { createWorkerHandler, WorkerPoolCore } from '../src/browser'
import { initWasm, runWasmKernel, wasmKernelList } from '../src/browser/wasm-kernels'
import type { KernelPayload, KernelResult, PhysicsParams, Pool, PoolStats } from '../src/index'
import {
  CancelledError,
  KatalystError,
  KERNELS,
  PanickedError,
  physicsParamsArray,
  QueueFullError,
  UnknownKernelError,
} from '../src/index'
import { FallbackPool, NativePool } from '../src/node'

const ZERO_STATS: PoolStats = {
  threads: 0,
  queueDepth: 0,
  active: 0,
  submitted: 0,
  completed: 0,
  failed: 0,
  cancelled: 0,
}

// ---------------------------------------------------------------------------
// Deterministic data + independent references
// ---------------------------------------------------------------------------

/** Integer-valued f64 data in [-1000, 1000] (exact arithmetic everywhere). */
function intData(n: number, seed = 7): Float64Array {
  let state = seed >>> 0
  const out = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    state = (state * 1664525 + 1013904223) >>> 0
    out[i] = (state % 2001) - 1000
  }
  return out
}

function i32Data(n: number, seed = 11): Int32Array {
  const f = intData(n, seed)
  const out = new Int32Array(n)
  for (let i = 0; i < n; i++) {
    out[i] = f[i] as number
  }
  return out
}

/** Product-friendly pattern: powers of two and signs only — always exact. */
function productData(n: number): Float64Array {
  const pattern = [1, 2, 0.5, -1]
  const out = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    out[i] = pattern[i % 4] as number
  }
  return out
}

/** An independent total-order comparator (spec restated, different code). */
function refTotalCmp(a: number, b: number): number {
  const aNaN = Number.isNaN(a)
  const bNaN = Number.isNaN(b)
  if (aNaN && bNaN) {
    return 0
  }
  if (aNaN) {
    return 1
  }
  if (bNaN) {
    return -1
  }
  if (a === b) {
    if (Object.is(a, -0) && !Object.is(b, -0)) {
      return -1
    }
    if (!Object.is(a, -0) && Object.is(b, -0)) {
      return 1
    }
    return 0
  }
  return a < b ? -1 : 1
}

function refResult(kernelId: string, data: KernelPayload, params: number[]): KernelResult {
  const arr = [...data]
  switch (kernelId) {
    case 'map.square':
      return data instanceof Float64Array
        ? new Float64Array(arr.map((x) => x * x))
        : new Int32Array(arr.map((x) => Math.imul(x, x)))
    case 'map.scale': {
      const f = params[0] as number
      return data instanceof Float64Array
        ? new Float64Array(arr.map((x) => x * f))
        : new Int32Array(
            arr.map((x) => {
              const v = x * f
              return Number.isNaN(v)
                ? 0
                : Math.max(-2147483648, Math.min(2147483647, Math.trunc(v)))
            }),
          )
    }
    case 'reduce.sum': {
      if (data instanceof Int32Array) {
        return arr.reduce((acc: bigint, x) => acc + BigInt(x), 0n)
      }
      return arr.reduce((acc, x) => acc + x, 0)
    }
    case 'reduce.product': {
      if (data instanceof Int32Array) {
        return arr.reduce((acc: bigint, x) => acc * BigInt(x), 1n)
      }
      return arr.reduce((acc, x) => acc * x, 1)
    }
    case 'reduce.min':
      return arr.reduce((a, b) => (Number.isNaN(a) ? b : Number.isNaN(b) ? a : Math.min(a, b)))
    case 'reduce.max':
      return arr.reduce((a, b) => (Number.isNaN(a) ? b : Number.isNaN(b) ? a : Math.max(a, b)))
    case 'filter.gt':
      return data instanceof Float64Array
        ? new Float64Array(arr.filter((x) => x > (params[0] as number)))
        : new Int32Array(arr.filter((x) => x > Math.trunc(params[0] as number)))
    case 'sort.asc': {
      const copy = data.slice()
      if (copy instanceof Float64Array) {
        copy.sort(refTotalCmp)
      } else {
        copy.sort((a, b) => a - b)
      }
      return copy
    }
    default:
      throw new Error(`no reference for ${kernelId}`)
  }
}

function expectResult(actual: KernelResult, expected: KernelResult): void {
  if (expected instanceof Float64Array || expected instanceof Int32Array) {
    expect(actual).toBeInstanceOf(expected.constructor)
    const a = actual as Float64Array | Int32Array
    expect(a.length).toBe(expected.length)
    // One assertion per array (not per element): a 1M-element
    // per-element expect() loop exceeds the runner's test timeout.
    let mismatch = -1
    for (let i = 0; i < expected.length; i++) {
      const want = expected[i] as number
      const got = a[i] as number
      const same = got === want || (Number.isNaN(got) && Number.isNaN(want)) || Object.is(got, want)
      if (!same) {
        mismatch = i
        break
      }
    }
    if (mismatch >= 0) {
      throw new Error(
        `first mismatch at index ${mismatch}: got ${a[mismatch]}, want ${expected[mismatch]}`,
      )
    }
  } else {
    expect(actual).toBe(expected)
  }
}

// ---------------------------------------------------------------------------
// physics.integrate: data, independent reference, bitwise comparison
// ---------------------------------------------------------------------------

/** Deterministic particle state: LCG values / 100, in [-10, 10]. */
function particleData(particles: number, seed = 13): Float64Array {
  const raw = intData(particles * 6, seed)
  const out = new Float64Array(raw.length)
  for (let i = 0; i < raw.length; i++) {
    out[i] = (raw[i] as number) / 100
  }
  return out
}

const PHYSICS_PARAMS: PhysicsParams = {
  dt: 0.016,
  steps: 3,
  gravity: 9.8,
  damping: 0.1,
  attractor: 5,
  center: [0.5, -0.5, 0.25],
  bounds: [-10, 10],
  restitution: 0.7,
}
const PHYSICS_ARRAY = physicsParamsArray(PHYSICS_PARAMS)

function refBounce(
  pos: number,
  vel: number,
  lo: number,
  hi: number,
  rest: number,
): [number, number] {
  let p = pos
  let v = vel
  if (p < lo) {
    p = 2 * lo - p
    v = -v * rest
  } else if (p > hi) {
    p = 2 * hi - p
    v = -v * rest
  }
  if (p < lo) {
    p = lo
  } else if (p > hi) {
    p = hi
  }
  return [p, v]
}

/**
 * Independent reference for `physics.integrate`, restated from
 * the kernel's spec (semi-implicit Euler substeps; softened
 * central attraction; gravity on −Y; rational damping;
 * mirror-bounce with clamp) — no code shared with any backend.
 * The operation order is part of the spec, so the reference
 * performs the same operations in the same order.
 */
function refPhysics(state: Float64Array, params: readonly number[]): Float64Array {
  const [dt, steps, gravity, damping, attractor, cx, cy, cz, lo, hi, rest] = params as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ]
  const out = Float64Array.from(state)
  const damp = 1 / (1 + damping * dt)
  for (let step = 0; step < steps; step++) {
    for (let o = 0; o < out.length; o += 6) {
      const px = out[o] as number
      const py = out[o + 1] as number
      const pz = out[o + 2] as number
      const dx = cx - px
      const dy = cy - py
      const dz = cz - pz
      const r2 = dx * dx + dy * dy + dz * dz + 0.0001
      const pull = attractor * (1 / (r2 * Math.sqrt(r2)))
      const vx = ((out[o + 3] as number) + dx * pull * dt) * damp
      const vy = ((out[o + 4] as number) + (dy * pull - gravity) * dt) * damp
      const vz = ((out[o + 5] as number) + dz * pull * dt) * damp
      const bx = refBounce(px + vx * dt, vx, lo, hi, rest)
      const by = refBounce(py + vy * dt, vy, lo, hi, rest)
      const bz = refBounce(pz + vz * dt, vz, lo, hi, rest)
      out[o] = bx[0]
      out[o + 1] = by[0]
      out[o + 2] = bz[0]
      out[o + 3] = bx[1]
      out[o + 4] = by[1]
      out[o + 5] = bz[1]
    }
  }
  return out
}

/** Bitwise f64 comparison (both 32-bit halves of every element). */
function expectBitwiseEqual(actual: Float64Array, expected: Float64Array): void {
  expect(actual).toBeInstanceOf(Float64Array)
  expect(actual.length).toBe(expected.length)
  const a = new Uint32Array(actual.buffer, actual.byteOffset, actual.length * 2)
  const b = new Uint32Array(expected.buffer, expected.byteOffset, expected.length * 2)
  let mismatch = -1
  for (let i = 0; i < b.length; i++) {
    if (a[i] !== b[i]) {
      mismatch = i
      break
    }
  }
  if (mismatch >= 0) {
    const el = Math.floor(mismatch / 2)
    throw new Error(`bitwise mismatch at element ${el}: got ${actual[el]}, want ${expected[el]}`)
  }
}

// ---------------------------------------------------------------------------
// Backend adapters
// ---------------------------------------------------------------------------

/** The WASM kernel layer as a Pool (kernel-layer depth; see header). */
const wasmDirectPool: Pool = {
  kind: 'worker',
  run: async (kernelId, payload, options) => {
    if (options?.signal?.aborted) {
      throw new CancelledError()
    }
    return runWasmKernel(
      kernelId,
      options?.version ?? 1,
      payload,
      options?.params ?? [],
      options?.onProgress,
    )
  },
  runDetailed: async (kernelId, payload, options) => ({
    result: await wasmDirectPool.run(kernelId, payload, options),
    backend: 'worker' as const,
  }),
  stats: () => ZERO_STATS,
  close: async () => {},
}

class FakeEndpoint implements WorkerEndpoint {
  #handler: (message: WorkerResponse) => void = () => {}
  #workerSide: (message: WorkerRequest) => Promise<void>
  terminated = false

  constructor(executor: KernelExecutor) {
    this.#workerSide = createWorkerHandler({
      runKernel: executor,
      post: (message) => {
        queueMicrotask(() => this.#handler(message))
      },
    })
  }

  postMessage = (message: WorkerRequest): void => {
    void this.#workerSide(message)
  }

  setMessageHandler = (handler: (message: WorkerResponse) => void): void => {
    this.#handler = handler
  }

  terminate = (): void => {
    this.terminated = true
  }
}

const wasmExecutor: KernelExecutor = async ({
  kernelId,
  version,
  params,
  payload,
  signal,
  onProgress,
}) => {
  if (signal.aborted) {
    throw new CancelledError()
  }
  return runWasmKernel(kernelId, version, payload, params, onProgress)
}

function makeWasmProtocolPool(): WorkerPoolCore {
  return new WorkerPoolCore([new FakeEndpoint(wasmExecutor)], { queueCapacity: 256 })
}

// ---------------------------------------------------------------------------
// The shared contract
// ---------------------------------------------------------------------------

const LADDER = [0, 1, 8191, 8192, 8193, 100_003]

function contractSuite(name: string, makePool: () => Pool | Promise<Pool>): void {
  describe(`contract: ${name}`, () => {
    it('map.square matches the reference across the size ladder (f64 + i32)', async () => {
      const pool = await makePool()
      for (const n of LADDER) {
        const f = intData(n)
        expectResult(await pool.run('map.square', f), refResult('map.square', f, []))
        const i = i32Data(n)
        expectResult(await pool.run('map.square', i), refResult('map.square', i, []))
      }
      await pool.close()
    })

    it('map.scale / reduce / filter match the reference across the ladder', async () => {
      const pool = await makePool()
      for (const n of LADDER) {
        const f = intData(n)
        expectResult(
          await pool.run('map.scale', f, { params: [3] }),
          refResult('map.scale', f, [3]),
        )
        expectResult(await pool.run('reduce.sum', f), refResult('reduce.sum', f, []))
        expectResult(
          await pool.run('filter.gt', f, { params: [500] }),
          refResult('filter.gt', f, [500]),
        )
        const p = productData(n)
        expectResult(await pool.run('reduce.product', p), refResult('reduce.product', p, []))
        const i = i32Data(n)
        expectResult(await pool.run('reduce.sum', i), refResult('reduce.sum', i, []))
        if (n > 0) {
          expectResult(await pool.run('reduce.min', f), refResult('reduce.min', f, []))
          expectResult(await pool.run('reduce.max', i), refResult('reduce.max', i, []))
        }
      }
      await pool.close()
    })

    it('sort.asc matches the total-order reference across the ladder', async () => {
      const pool = await makePool()
      for (const n of LADDER) {
        const f = intData(n)
        expectResult(await pool.run('sort.asc', f), refResult('sort.asc', f, []))
        const i = i32Data(n)
        expectResult(await pool.run('sort.asc', i), refResult('sort.asc', i, []))
      }
      await pool.close()
    })

    it('sort.asc orders the special values by total order (NaN last, -0 before +0)', async () => {
      const pool = await makePool()
      const input = new Float64Array([
        Number.NaN,
        0,
        -0,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        5,
        -5,
      ])
      const out = (await pool.run('sort.asc', input)) as Float64Array
      expect(out[0]).toBe(Number.NEGATIVE_INFINITY)
      expect(out[1]).toBe(-5)
      expect(Object.is(out[2], -0)).toBe(true)
      expect(Object.is(out[3], 0)).toBe(true)
      expect(out[4]).toBe(5)
      expect(out[5]).toBe(Number.POSITIVE_INFINITY)
      expect(Number.isNaN(out[6] as number)).toBe(true)
      await pool.close()
    })

    it('handles the 1M sizes (map, sort, i32 sum)', async () => {
      const pool = await makePool()
      const f = intData(1_000_000)
      expectResult(await pool.run('map.square', f), refResult('map.square', f, []))
      expectResult(await pool.run('sort.asc', f), refResult('sort.asc', f, []))
      const i = i32Data(1_000_000)
      expectResult(await pool.run('reduce.sum', i), refResult('reduce.sum', i, []))
      await pool.close()
    })

    it('unknown kernel id and version reject UnknownKernelError', async () => {
      const pool = await makePool()
      await expect(pool.run('map.nope', new Float64Array([1]))).rejects.toBeInstanceOf(
        UnknownKernelError,
      )
      await expect(
        pool.run('map.square', new Float64Array([1]), { version: 99 }),
      ).rejects.toBeInstanceOf(UnknownKernelError)
      await pool.close()
    })

    it('parameter and input violations carry the typed codes', async () => {
      const pool = await makePool()
      const scaleErr = await pool.run('map.scale', new Float64Array([1])).catch((e: unknown) => e)
      expect(scaleErr).toBeInstanceOf(KatalystError)
      expect((scaleErr as KatalystError).code).toBe('InvalidParams')
      const clampErr = await pool
        .run('map.clamp', new Float64Array([1]), { params: [2, 1] })
        .catch((e: unknown) => e)
      expect((clampErr as KatalystError).code).toBe('InvalidParams')
      // NaN bounds are invalid parameters on every backend, never a panic (SOTA M-07).
      for (const bounds of [
        [Number.NaN, 1],
        [0, Number.NaN],
      ]) {
        const nanErr = await pool
          .run('map.clamp', new Float64Array([1]), { params: bounds })
          .catch((e: unknown) => e)
        expect((nanErr as KatalystError).code).toBe('InvalidParams')
      }
      const minErr = await pool.run('reduce.min', new Float64Array([])).catch((e: unknown) => e)
      expect((minErr as KatalystError).code).toBe('InvalidInput')
      await pool.close()
    })

    it('debug.panic rejects PanickedError and the backend survives', async () => {
      const pool = await makePool()
      await expect(pool.run('debug.panic', new Float64Array([1]))).rejects.toBeInstanceOf(
        PanickedError,
      )
      const out = (await pool.run('map.square', new Float64Array([6]))) as Float64Array
      expect([...out]).toEqual([36])
      await pool.close()
    })

    it('a pre-aborted signal rejects CancelledError without executing', async () => {
      const pool = await makePool()
      const controller = new AbortController()
      controller.abort()
      await expect(
        pool.run('map.square', new Float64Array([1]), { signal: controller.signal }),
      ).rejects.toBeInstanceOf(CancelledError)
      await pool.close()
    })
  })
}

// ---------------------------------------------------------------------------
// physics.integrate contract (SPE-46327)
// ---------------------------------------------------------------------------

const PARTICLE_LADDER = [0, 1, 8191, 8192, 8193, 20_000]

function physicsSuite(name: string, makePool: () => Pool | Promise<Pool>): void {
  describe(`contract: ${name} — physics.integrate`, () => {
    it('matches the independent reference BITWISE across the particle ladder', async () => {
      const pool = await makePool()
      for (const n of PARTICLE_LADDER) {
        const state = particleData(n)
        const before = state.slice()
        const out = (await pool.run('physics.integrate', state, {
          params: PHYSICS_ARRAY,
        })) as Float64Array
        expectBitwiseEqual(out, refPhysics(state, PHYSICS_ARRAY))
        // The input state is never mutated.
        expectBitwiseEqual(state, before)
      }
      await pool.close()
    })

    it('hand-computed free fall and boundary bounce', async () => {
      const pool = await makePool()
      const fall = physicsParamsArray({
        dt: 0.5,
        steps: 1,
        gravity: 10,
        damping: 0,
        attractor: 0,
        center: [0, 0, 0],
        bounds: [-100, 100],
        restitution: 0.5,
      })
      const fell = (await pool.run('physics.integrate', new Float64Array(6), {
        params: fall,
      })) as Float64Array
      expect([...fell]).toEqual([0, -2.5, 0, 0, -5, 0])
      const bounce = physicsParamsArray({
        dt: 0.1,
        steps: 1,
        gravity: 0,
        damping: 0,
        attractor: 0,
        center: [0, 0, 0],
        bounds: [-10, 10],
        restitution: 0.5,
      })
      const bounced = (await pool.run(
        'physics.integrate',
        new Float64Array([0, -9.9, 0, 0, -10, 0]),
        { params: bounce },
      )) as Float64Array
      expect([...bounced]).toEqual([0, -9.1, 0, 0, 5, 0])
      await pool.close()
    })

    it('steps compose: steps=2 in one call is bitwise two steps=1 calls', async () => {
      const pool = await makePool()
      const state = particleData(500)
      const two = physicsParamsArray({ ...PHYSICS_PARAMS, steps: 2 })
      const one = physicsParamsArray({ ...PHYSICS_PARAMS, steps: 1 })
      const batched = (await pool.run('physics.integrate', state, { params: two })) as Float64Array
      const mid = (await pool.run('physics.integrate', state, { params: one })) as Float64Array
      const split = (await pool.run('physics.integrate', mid, { params: one })) as Float64Array
      expectBitwiseEqual(batched, split)
      await pool.close()
    })

    it('NaN particles stay NaN and neighbours are unaffected', async () => {
      const pool = await makePool()
      const state = new Float64Array([
        1,
        2,
        3,
        0.5,
        0.5,
        0.5,
        Number.NaN,
        0,
        0,
        1,
        1,
        1,
        -1,
        -2,
        -3,
        -0.5,
        -0.5,
        -0.5,
      ])
      const out = (await pool.run('physics.integrate', state, {
        params: PHYSICS_ARRAY,
      })) as Float64Array
      // The NaN particle: position x is NaN, and every component
      // derived from it (vx via the attraction) is NaN too.
      expect(Number.isNaN(out[6] as number)).toBe(true)
      expect(Number.isNaN(out[9] as number)).toBe(true)
      // Neighbours match the reference exactly (bitwise on the
      // non-NaN slices).
      const want = refPhysics(state, PHYSICS_ARRAY)
      expectBitwiseEqual(out.slice(0, 6), want.slice(0, 6))
      expectBitwiseEqual(out.slice(12), want.slice(12))
      await pool.close()
    })

    it('error taxonomy: params, stride and dtype violations carry typed codes', async () => {
      const pool = await makePool()
      const good = particleData(4)
      const codeOf = async (run: Promise<KernelResult>): Promise<string> => {
        const err = await run.catch((e: unknown) => e)
        expect(err).toBeInstanceOf(KatalystError)
        return (err as KatalystError).code
      }
      // Wrong parameter count (10 of 11).
      expect(
        await codeOf(pool.run('physics.integrate', good, { params: PHYSICS_ARRAY.slice(0, 10) })),
      ).toBe('InvalidParams')
      // dt = 0.
      expect(
        await codeOf(
          pool.run('physics.integrate', good, {
            params: physicsParamsArray({ ...PHYSICS_PARAMS, dt: 0 }),
          }),
        ),
      ).toBe('InvalidParams')
      // Non-integer steps.
      expect(
        await codeOf(
          pool.run('physics.integrate', good, {
            params: physicsParamsArray({ ...PHYSICS_PARAMS, steps: 2.5 }),
          }),
        ),
      ).toBe('InvalidParams')
      // Inverted bounds.
      expect(
        await codeOf(
          pool.run('physics.integrate', good, {
            params: physicsParamsArray({ ...PHYSICS_PARAMS, bounds: [10, -10] }),
          }),
        ),
      ).toBe('InvalidParams')
      // State length not a multiple of the 6-element stride.
      expect(
        await codeOf(pool.run('physics.integrate', new Float64Array(5), { params: PHYSICS_ARRAY })),
      ).toBe('InvalidInput')
      // i32 payload: the kernel is f64-only.
      expect(
        await codeOf(pool.run('physics.integrate', new Int32Array(6), { params: PHYSICS_ARRAY })),
      ).toBe('TypeMismatch')
      await pool.close()
    })
  })
}

beforeAll(async () => {
  const bytes = readFileSync(new URL('../wasm/katalyst_wasm_bg.wasm', import.meta.url))
  await initWasm(bytes)
})

contractSuite('native', () => new NativePool({ threads: 4 }))
contractSuite('fallback', () => new FallbackPool())
contractSuite('wasm (kernel layer, in Node)', () => wasmDirectPool)
contractSuite('wasm-protocol (full browser stack minus transport)', () => makeWasmProtocolPool())

physicsSuite('native', () => new NativePool({ threads: 4 }))
physicsSuite('fallback', () => new FallbackPool())
physicsSuite('wasm (kernel layer, in Node)', () => wasmDirectPool)
physicsSuite('wasm-protocol (full browser stack minus transport)', () => makeWasmProtocolPool())

describe('contract: registry anti-drift', () => {
  it('the WASM registry and the TS mirror agree on ids, versions, kinds, inputs', () => {
    const fromRust = wasmKernelList()
      .map((k) => `${k.id}@${k.version}:${k.kind}:${k.inputs.join('|')}`)
      .sort()
    const fromTs = KERNELS.map((k) => `${k.id}@${k.version}:${k.kind}:${k.inputs.join('|')}`).sort()
    expect(fromRust).toEqual(fromTs)
  })
})

describe('contract: wasm-protocol backpressure and queued cancellation', () => {
  it('QueueFull surfaces and a queued job cancels before executing', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let first = true
    const gatedExecutor: KernelExecutor = async (job) => {
      if (first) {
        first = false
        await gate
      }
      return wasmExecutor(job)
    }
    const pool = new WorkerPoolCore([new FakeEndpoint(gatedExecutor)], { queueCapacity: 1 })
    const running = pool.run('map.square', new Float64Array([2]))
    const controller = new AbortController()
    const queued = pool.run('map.square', new Float64Array([3]), { signal: controller.signal })
    await expect(pool.run('map.square', new Float64Array([4]))).rejects.toBeInstanceOf(
      QueueFullError,
    )
    controller.abort()
    await expect(queued).rejects.toBeInstanceOf(CancelledError)
    release()
    expect([...((await running) as Float64Array)]).toEqual([4])
    await pool.close()
  })
})
