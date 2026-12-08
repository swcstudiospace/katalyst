/**
 * The named-pool registry (SPE-46324): define-once semantics,
 * lazy instantiation through the entry's `createPool`, typed
 * errors, explicit close, and honest per-name stats.
 */

import { afterEach, describe, expect, it } from '@rstest/core'
import {
  ClosedError,
  closeAllPools,
  closePool,
  createPool,
  definedPoolNames,
  definePool,
  getPool,
  hasPool,
  KatalystError,
  namedPoolStats,
  type Pool,
  PoolAlreadyDefinedError,
  PoolNotFoundError,
  type PoolOptions,
  type PoolStats,
  registerPoolFactory,
} from '../src/index'

const ZERO_STATS: PoolStats = {
  threads: 0,
  queueDepth: 0,
  active: 0,
  submitted: 0,
  completed: 0,
  failed: 0,
  cancelled: 0,
}

afterEach(async () => {
  await closeAllPools().catch(() => {})
  registerPoolFactory(createPool)
})

describe('named-pool registry: lifecycle', () => {
  it('defines lazily and returns one shared instance that runs kernels', async () => {
    definePool('engine-field')
    expect(hasPool('engine-field')).toBe(true)
    const pool = getPool('engine-field')
    expect(getPool('engine-field')).toBe(pool)
    const out = (await pool.run('map.square', new Float64Array([3, 4]))) as Float64Array
    expect([...out]).toEqual([9, 16])
  })

  it('rejects redefinition with PoolAlreadyDefinedError', () => {
    definePool('dup')
    const err = (() => {
      try {
        definePool('dup')
      } catch (e) {
        return e
      }
    })()
    expect(err).toBeInstanceOf(PoolAlreadyDefinedError)
    expect((err as KatalystError).code).toBe('PoolAlreadyDefined')
    expect((err as Error).message).toBe('pool already defined: dup')
  })

  it('throws PoolNotFoundError for unknown names', async () => {
    expect(() => getPool('nope')).toThrow(PoolNotFoundError)
    const err = await closePool('nope').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(PoolNotFoundError)
    expect((err as KatalystError).code).toBe('PoolNotFound')
  })

  it('closePool closes the instance, removes the definition, frees the name', async () => {
    definePool('temp')
    const pool = getPool('temp')
    await closePool('temp')
    expect(hasPool('temp')).toBe(false)
    expect(() => getPool('temp')).toThrow(PoolNotFoundError)
    await expect(pool.run('map.square', new Float64Array([2]))).rejects.toBeInstanceOf(ClosedError)
    // The name can be defined again after an explicit close.
    definePool('temp')
    const out = (await getPool('temp').run('map.square', new Float64Array([5]))) as Float64Array
    expect([...out]).toEqual([25])
  })

  it('closeAllPools closes every instance and clears the registry', async () => {
    definePool('a')
    definePool('b')
    const a = getPool('a')
    getPool('b')
    await closeAllPools()
    expect(definedPoolNames()).toEqual([])
    await expect(a.run('map.square', new Float64Array([2]))).rejects.toBeInstanceOf(ClosedError)
  })

  it('rejects an empty pool name', () => {
    const err = (() => {
      try {
        definePool('')
      } catch (e) {
        return e
      }
    })()
    expect(err).toBeInstanceOf(KatalystError)
    expect((err as KatalystError).code).toBe('InvalidParams')
  })

  it('lists defined names in definition order', () => {
    definePool('first')
    definePool('second')
    expect(definedPoolNames()).toEqual(['first', 'second'])
  })
})

describe('named-pool registry: factory seam and stats', () => {
  it('instantiates lazily through the factory with the defined options', async () => {
    const seen: (PoolOptions | undefined)[] = []
    let closed = 0
    const fake: Pool = {
      kind: 'fallback',
      run: async (_id, payload) => payload,
      runDetailed: async (_id, payload) => ({ result: payload, backend: 'fallback' }),
      stats: () => ZERO_STATS,
      close: async () => {
        closed++
      },
    }
    registerPoolFactory((options) => {
      seen.push(options)
      return fake
    })
    const options: PoolOptions = { backend: 'fallback', threads: 3, queueCapacity: 9 }
    definePool('fake-pool', options)
    expect(seen).toEqual([])
    expect(getPool('fake-pool')).toBe(fake)
    expect(seen).toEqual([options])
    await closePool('fake-pool')
    expect(closed).toBe(1)
  })

  it('namedPoolStats is null before instantiation and measured after', async () => {
    definePool('measured')
    expect(namedPoolStats()).toEqual({ measured: null })
    const pool = getPool('measured')
    await pool.run('map.square', new Float64Array([2]))
    const stats = namedPoolStats().measured
    expect(stats).not.toBeNull()
    expect((stats as PoolStats).completed).toBe(1)
    expect((stats as PoolStats).submitted).toBe(1)
  })
})
