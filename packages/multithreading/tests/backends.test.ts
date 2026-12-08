import { describe, expect, it } from '@rstest/core'
import {
  CancelledError,
  ClosedError,
  createPool,
  FallbackPool,
  InvalidInputError,
  NativePool,
  PanickedError,
  QueueFullError,
  UnknownKernelError,
} from '../src/node'

/** Deterministic pseudo-random source (LCG) for test data. */
function lcg(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 4294967296
  }
}

function f64Data(n: number, seed = 42): Float64Array {
  const rand = lcg(seed)
  const out = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    out[i] = Math.floor(rand() * 2001) - 1000
  }
  return out
}

describe('NativePool (Phase 4 binding through the isomorphic interface)', () => {
  it('round-trips map kernels for both dtypes', async () => {
    const pool = new NativePool({ threads: 2 })
    const f = (await pool.run('map.square', new Float64Array([1, -2, 3.5]))) as Float64Array
    expect([...f]).toEqual([1, 4, 12.25])
    const i = (await pool.run('map.square', new Int32Array([2, -3]))) as Int32Array
    expect([...i]).toEqual([4, 9])
    await pool.close()
  })

  it('i32 reduce results arrive as bigint, f64 as number', async () => {
    const pool = new NativePool({ threads: 2 })
    const sum = await pool.run('reduce.sum', new Int32Array([2147483647, 2147483647]))
    expect(sum).toBe(4294967294n)
    const fsum = await pool.run('reduce.sum', new Float64Array([1.5, 2.5]))
    expect(fsum).toBe(4)
    await pool.close()
  })

  it('sort puts NaN last (total order)', async () => {
    const pool = new NativePool({ threads: 2 })
    const out = (await pool.run(
      'sort.asc',
      new Float64Array([3, 1, Number.NaN, -1]),
    )) as Float64Array
    expect([...out.slice(0, 3)]).toEqual([-1, 1, 3])
    expect(Number.isNaN(out[3] as number)).toBe(true)
    await pool.close()
  })

  it('unknown kernel rejects with UnknownKernelError', async () => {
    const pool = new NativePool({ threads: 1 })
    await expect(pool.run('map.nope', new Float64Array([1]))).rejects.toBeInstanceOf(
      UnknownKernelError,
    )
    await pool.close()
  })

  it('debug.panic rejects PanickedError and the pool survives', async () => {
    const pool = new NativePool({ threads: 1 })
    await expect(pool.run('debug.panic', new Float64Array([1]))).rejects.toBeInstanceOf(
      PanickedError,
    )
    const out = (await pool.run('map.square', new Float64Array([5]))) as Float64Array
    expect([...out]).toEqual([25])
    await pool.close()
  })

  it('a full queue surfaces QueueFullError (never a silent drop)', async () => {
    const pool = new NativePool({ threads: 1, queueCapacity: 1 })
    const big = f64Data(1_000_000)
    const attempts = Array.from({ length: 6 }, () =>
      pool.run('sort.asc', big).then(
        () => 'ok',
        (err: unknown) => err,
      ),
    )
    const outcomes = await Promise.all(attempts)
    const queueFull = outcomes.filter((o) => o instanceof QueueFullError)
    const ok = outcomes.filter((o) => o === 'ok')
    // The Phase 4 backlog invariant: with a busy 1-thread pool some
    // submissions are accepted and some reject QueueFull; the exact
    // split is a dispatcher-scheduling artifact.
    expect(queueFull.length).toBeGreaterThan(0)
    expect(ok.length).toBeGreaterThan(0)
    await pool.close()
  })

  it('AbortSignal: pre-aborted and mid-flight aborts reject CancelledError', async () => {
    const pool = new NativePool({ threads: 1 })
    const pre = new AbortController()
    pre.abort()
    await expect(
      pool.run('map.square', new Float64Array([1]), { signal: pre.signal }),
    ).rejects.toBeInstanceOf(CancelledError)

    const controller = new AbortController()
    const big = f64Data(1_000_000)
    const running = pool.run('sort.asc', big)
    const queued = pool.run('sort.asc', big, { signal: controller.signal })
    controller.abort()
    await expect(queued).rejects.toBeInstanceOf(CancelledError)
    await running
    await pool.close()
  })

  it('stats are measured and close() ends the pool', async () => {
    const pool = new NativePool({ threads: 2 })
    await pool.run('map.square', new Float64Array([2]))
    const stats = pool.stats()
    expect(stats.threads).toBe(2)
    expect(stats.submitted).toBe(1)
    expect(stats.completed).toBe(1)
    await pool.close()
    await expect(pool.run('map.square', new Float64Array([2]))).rejects.toBeInstanceOf(ClosedError)
  })
})

describe('FallbackPool (pure-TS kernels, Rust semantics)', () => {
  it('matches the Rust kernels on the semantic edge cases', async () => {
    const pool = new FallbackPool()
    // i32 square wraps on overflow, like release-profile Rust.
    const wrapped = (await pool.run('map.square', new Int32Array([100000]))) as Int32Array
    expect([...wrapped]).toEqual([1410065408])
    // i32 scale truncates toward zero.
    const scaled = (await pool.run('map.scale', new Int32Array([3, -3]), {
      params: [1.5],
    })) as Int32Array
    expect([...scaled]).toEqual([4, -4])
    // i32 sum accumulates in bigint.
    expect(await pool.run('reduce.sum', new Int32Array([2147483647, 2147483647]))).toBe(4294967294n)
    // min/max of empty input is InvalidInputError.
    await expect(pool.run('reduce.min', new Float64Array([]))).rejects.toBeInstanceOf(
      InvalidInputError,
    )
    // sort: total order — -0 before +0, NaN last.
    const sorted = (await pool.run(
      'sort.asc',
      new Float64Array([0, -0, Number.NaN, -5, 2]),
    )) as Float64Array
    expect(Object.is(sorted[0], -5)).toBe(true)
    expect(Object.is(sorted[1], -0)).toBe(true)
    expect(Object.is(sorted[2], 0)).toBe(true)
    expect(sorted[3]).toBe(2)
    expect(Number.isNaN(sorted[4] as number)).toBe(true)
    // input is never mutated.
    const input = new Float64Array([3, 1, 2])
    await pool.run('sort.asc', input)
    expect([...input]).toEqual([3, 1, 2])
    await pool.close()
  })

  it('reports monotonic progress ending at 1 for map kernels', async () => {
    const pool = new FallbackPool()
    const fractions: number[] = []
    await pool.run('map.square', f64Data(100_003), {
      onProgress: (f) => fractions.push(f),
    })
    expect(fractions.length).toBeGreaterThan(1)
    expect(fractions[fractions.length - 1]).toBe(1)
    for (let i = 1; i < fractions.length; i++) {
      expect(fractions[i] as number).toBeGreaterThan(fractions[i - 1] as number)
    }
    await pool.close()
  })

  it('cancels a running job at a chunk boundary via its progress callback', async () => {
    const pool = new FallbackPool()
    const controller = new AbortController()
    const promise = pool.run('map.square', f64Data(1_000_000), {
      signal: controller.signal,
      onProgress: () => controller.abort(),
    })
    await expect(promise).rejects.toBeInstanceOf(CancelledError)
    expect(pool.stats().cancelled).toBe(1)
    await pool.close()
  })

  it('cancels a queued job before it runs', async () => {
    const pool = new FallbackPool()
    const controller = new AbortController()
    const first = pool.run('map.square', f64Data(200_000))
    const second = pool.run('map.square', f64Data(10), { signal: controller.signal })
    controller.abort()
    await expect(second).rejects.toBeInstanceOf(CancelledError)
    await first
    await pool.close()
  })

  it('a full queue rejects QueueFullError', async () => {
    const pool = new FallbackPool({ queueCapacity: 1 })
    const first = pool.run('map.square', f64Data(200_000))
    const second = pool.run('map.square', f64Data(10))
    await expect(pool.run('map.square', new Float64Array([1]))).rejects.toBeInstanceOf(
      QueueFullError,
    )
    await first
    await second
    await pool.close()
  })

  it('debug.panic rejects PanickedError and the pool survives', async () => {
    const pool = new FallbackPool()
    await expect(pool.run('debug.panic', new Float64Array([1]))).rejects.toBeInstanceOf(
      PanickedError,
    )
    const out = (await pool.run('map.square', new Float64Array([7]))) as Float64Array
    expect([...out]).toEqual([49])
    await pool.close()
  })

  it('run after close rejects ClosedError', async () => {
    const pool = new FallbackPool()
    await pool.close()
    await expect(pool.run('map.square', new Float64Array([1]))).rejects.toBeInstanceOf(ClosedError)
  })
})

describe('createPool (node entry)', () => {
  it('auto detects the native backend and routes sort >= 1M to it', async () => {
    const pool = createPool()
    expect(pool.kind).toBe('auto')
    const outcome = await pool.runDetailed('sort.asc', f64Data(1_000_000))
    expect(outcome.backend).toBe('native')
    // Light kernels route to the fallback even with a native pool.
    const light = await pool.runDetailed('map.square', new Float64Array([3]))
    expect(light.backend).toBe('fallback')
    expect([...(light.result as Float64Array)]).toEqual([9])
    await pool.close()
  })

  it("backend: 'fallback' builds the fallback directly", async () => {
    const pool = createPool({ backend: 'fallback' })
    expect(pool.kind).toBe('fallback')
    await pool.close()
  })
})
