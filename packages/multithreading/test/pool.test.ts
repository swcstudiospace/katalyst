// Node smoke tests for the @swcstudio/multithreading napi bindings
// (SPE-46112). Run with `node --test test/*.test.ts` after `pnpm run build`.

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { KatalystPool } from '../index.cjs'

test('pool constructs and stats reflect the configuration', () => {
  const pool = new KatalystPool({ threads: 2, queueCapacity: 8 })
  const stats = pool.stats()
  assert.equal(stats.threads, 2)
  assert.equal(stats.submitted, 0)
  assert.equal(stats.completed, 0)
  assert.equal(stats.active, 0)
  pool.close()
})

test('Float64Array map round-trips through the pool', async () => {
  const pool = new KatalystPool({ threads: 2 })
  const input = new Float64Array([1, 2, 3, 4])
  const out = await pool.submit('map.square', input)
  assert.ok(out instanceof Float64Array)
  assert.deepEqual([...out], [1, 4, 9, 16])
  // The input is copied across the boundary, never mutated.
  assert.deepEqual([...input], [1, 2, 3, 4])
  pool.close()
})

test('Int32Array map with a parameter round-trips', async () => {
  const pool = new KatalystPool({ threads: 2 })
  const out = await pool.submit('map.scale', new Int32Array([1, -2, 5]), { params: [3] })
  assert.ok(out instanceof Int32Array)
  assert.deepEqual([...out], [3, -6, 15])
  pool.close()
})

test('reduce kernels resolve with scalars (number for f64, BigInt for i64)', async () => {
  const pool = new KatalystPool({ threads: 2 })
  const sumF = await pool.submit('reduce.sum', new Float64Array([1.5, 2.5, 6]))
  assert.equal(typeof sumF, 'number')
  assert.equal(sumF, 10)
  const sumI = await pool.submit('reduce.sum', new Int32Array([1, 2, 3]))
  assert.equal(typeof sumI, 'bigint')
  assert.equal(sumI, 6n)
  pool.close()
})

test('sort.asc sorts a shuffled array', async () => {
  const pool = new KatalystPool({ threads: 2 })
  const out = await pool.submit('sort.asc', new Float64Array([5, 1, 4, 1, 5, 9, 2, 6]))
  assert.deepEqual([...out], [1, 1, 2, 4, 5, 5, 6, 9])
  pool.close()
})

test('filter.gt keeps only matching elements, order preserved', async () => {
  const pool = new KatalystPool({ threads: 2 })
  const out = await pool.submit('filter.gt', new Float64Array([1, 7, 3, 9, 2]), { params: [3] })
  assert.deepEqual([...out], [7, 9])
  pool.close()
})

test('unknown kernel rejects with UnknownKernel', async () => {
  const pool = new KatalystPool({ threads: 1 })
  await assert.rejects(pool.submit('map.nope', new Float64Array([1])), /UnknownKernel/)
  pool.close()
})

test('bad parameter count rejects with InvalidParams', async () => {
  const pool = new KatalystPool({ threads: 1 })
  await assert.rejects(
    pool.submit('map.scale', new Float64Array([1]), { params: [1, 2, 3] }),
    /InvalidParams/,
  )
  pool.close()
})

test('a panicking kernel rejects with Panicked and the pool survives', async () => {
  const pool = new KatalystPool({ threads: 2 })
  await assert.rejects(pool.submit('debug.panic', new Float64Array([1])), /Panicked/)
  const out = await pool.submit('map.square', new Float64Array([3]))
  assert.deepEqual([...out], [9])
  const stats = pool.stats()
  assert.equal(stats.failed, 1)
  assert.equal(stats.completed, 1)
  pool.close()
})

test('QueueFull surfaces when the bounded queue saturates', async () => {
  const pool = new KatalystPool({ threads: 1, queueCapacity: 1 })
  // A big sort keeps the single worker busy (active === 1 is a stable
  // signal while it runs). Queue depth is NOT polled: it is a
  // transient state that drains the moment the worker frees up, so
  // polling for it races the job's completion.
  const big = new Float64Array(20_000_000)
  for (let i = 0; i < big.length; i++) big[i] = Math.random()
  const running = pool.submit('sort.asc', big)
  while (pool.stats().active !== 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }
  // Worker busy, queue capacity 1. The pool's effective backlog is
  // queue_capacity channel slots + 1 job held by the dispatcher while
  // it waits for a free worker (the same accounting the Rust pool
  // tests assert) — so at most two of the next three submits can be
  // accepted, and at least one must reject with QueueFull. The exact
  // split depends on dispatcher/libuv scheduling under load, so the
  // assertion is on the invariant, not on a fixed split.
  const results = await Promise.allSettled([
    pool.submit('map.square', new Float64Array([2])),
    pool.submit('map.square', new Float64Array([3])),
    pool.submit('map.square', new Float64Array([4])),
  ])
  const rejected = results.filter((r) => r.status === 'rejected')
  const fulfilled = results.filter((r) => r.status === 'fulfilled')
  assert.ok(rejected.length >= 1, 'at least one submit must hit the bounded queue')
  assert.ok(fulfilled.length >= 1, 'at least the channel slot must be accepted')
  assert.equal(rejected.length + fulfilled.length, 3)
  for (const r of rejected) assert.match(r.reason.message, /QueueFull/)
  assert.ok(fulfilled[0].value instanceof Float64Array)
  await running
  pool.close()
})

test('progress callbacks fire with fractions in [0, 1] ending at 1', async () => {
  const pool = new KatalystPool({ threads: 2 })
  const fractions: number[] = []
  const input = new Float64Array(1_000_000).fill(2)
  const out = await pool.submit('map.square', input, {
    onProgress: (f: number) => fractions.push(f),
  })
  // The kernel always posts a final 1.0 report before returning
  // and the binding forwards it (it is the maximum), but delivery
  // to this thread is asynchronous: wait, bounded, until it lands.
  for (let i = 0; i < 200 && fractions[fractions.length - 1] !== 1; i++) {
    await new Promise((resolve) => setImmediate(resolve))
  }
  assert.equal(out.length, 1_000_000)
  assert.ok(fractions.length >= 1, 'expected at least one progress call')
  assert.ok(fractions.every((f) => f >= 0 && f <= 1))
  assert.equal(fractions[fractions.length - 1], 1)
  pool.close()
})

test('batch edge cases: empty and single-element arrays', async () => {
  const pool = new KatalystPool({ threads: 2 })
  const empty = await pool.submit('map.square', new Float64Array(0))
  assert.ok(empty instanceof Float64Array)
  assert.equal(empty.length, 0)
  const single = await pool.submit('map.square', new Float64Array([7]))
  assert.deepEqual([...single], [49])
  pool.close()
})

test('batch result matches a sequential reference at 100003 elements', async () => {
  const pool = new KatalystPool({ threads: 4 })
  const input = new Float64Array(100_003)
  for (let i = 0; i < input.length; i++) input[i] = (i % 97) - 48
  const out = await pool.submit('map.square', input)
  for (let i = 0; i < input.length; i++) {
    assert.equal(out[i], input[i] * input[i])
  }
  pool.close()
})

test('stats count real job outcomes', async () => {
  const pool = new KatalystPool({ threads: 2 })
  await pool.submit('map.square', new Float64Array([1]))
  await pool.submit('map.square', new Float64Array([2]))
  await assert.rejects(pool.submit('debug.panic', new Float64Array([1])), /Panicked/)
  const stats = pool.stats()
  assert.equal(stats.submitted, 3)
  assert.equal(stats.completed, 2)
  assert.equal(stats.failed, 1)
  assert.equal(stats.active, 0)
  pool.close()
})

test('close is idempotent and later submits reject with Closed', async () => {
  const pool = new KatalystPool({ threads: 1 })
  pool.close()
  pool.close()
  await assert.rejects(pool.submit('map.square', new Float64Array([1])), /Closed/)
})
