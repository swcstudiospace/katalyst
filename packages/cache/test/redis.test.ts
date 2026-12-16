import { describe, expect, it } from '@rstest/core'
import { createRedisCache, createRedisExecutor, type RedisExecutor } from '../src/index'
import { createFakeClock, describeCacheContract } from './contract'

/**
 * Redis adapter (v0.5.0) against an in-memory Redis command
 * double implementing exactly the command subset the adapter
 * issues (strings, sorted sets, sets, INCR, SCAN). The full
 * shared cache contract — TTL under the fake clock, LRU,
 * tags, read-through — runs against the adapter through it.
 */

type ZSet = Map<string, number>

function createFakeRedis(): RedisExecutor {
  const strings = new Map<string, string>()
  const zsets = new Map<string, ZSet>()
  const sets = new Map<string, Set<string>>()

  const zset = (key: string): ZSet => {
    let found = zsets.get(key)
    if (!found) {
      found = new Map()
      zsets.set(key, found)
    }
    return found
  }
  const set = (key: string): Set<string> => {
    let found = sets.get(key)
    if (!found) {
      found = new Set()
      sets.set(key, found)
    }
    return found
  }
  const sortedMembers = (key: string): Array<[string, number]> =>
    [...(zsets.get(key) ?? new Map()).entries()].sort(
      (a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1),
    )

  return {
    execute(args: ReadonlyArray<string>): Promise<unknown> {
      const [command = '', key = '', ...rest] = args
      switch (command) {
        case 'GET':
          return Promise.resolve(strings.get(key) ?? null)
        case 'SET': {
          if (rest.includes('NX') && strings.has(key)) return Promise.resolve(null)
          strings.set(key, rest[0] ?? '')
          return Promise.resolve('OK')
        }
        case 'DEL': {
          let removed = 0
          for (const k of [key, ...rest]) {
            if (strings.delete(k) || zsets.delete(k) || sets.delete(k)) {
              removed += 1
            }
          }
          return Promise.resolve(removed)
        }
        case 'INCR': {
          const next = Number(strings.get(key) ?? 0) + 1
          strings.set(key, String(next))
          return Promise.resolve(next)
        }
        case 'ZADD':
          zset(key).set(rest[1] ?? '', Number(rest[0]))
          return Promise.resolve(1)
        case 'ZREM':
          return Promise.resolve(zset(key).delete(rest[0] ?? '') ? 1 : 0)
        case 'ZCARD':
          return Promise.resolve(zsets.get(key)?.size ?? 0)
        case 'ZRANGE': {
          const members = sortedMembers(key).map(([member]) => member)
          const start = Number(rest[0] ?? 0)
          const stop = Number(rest[1] ?? -1)
          return Promise.resolve(members.slice(start, stop === -1 ? undefined : stop + 1))
        }
        case 'ZRANGEBYSCORE': {
          const max = Number(rest[1])
          return Promise.resolve(
            sortedMembers(key)
              .filter(([, score]) => score <= max)
              .map(([member]) => member),
          )
        }
        case 'SADD':
          set(key).add(rest[0] ?? '')
          return Promise.resolve(1)
        case 'SREM':
          return Promise.resolve(set(key).delete(rest[0] ?? '') ? 1 : 0)
        case 'SMEMBERS':
          return Promise.resolve([...(sets.get(key) ?? new Set())])
        case 'SCAN': {
          const matchAt = args.indexOf('MATCH')
          const pattern = matchAt >= 0 ? (args[matchAt + 1] ?? '*') : '*'
          const prefix = pattern.replace(/\*$/, '')
          const all = [...strings.keys(), ...zsets.keys(), ...sets.keys()].filter((k) =>
            k.startsWith(prefix),
          )
          return Promise.resolve(['0', all])
        }
        case 'EVAL': {
          // args: EVAL <script> <numkeys> <key> <token> [...]
          const script = key
          const lockKey = rest[1] ?? ''
          const token = rest[2] ?? ''
          if (strings.get(lockKey) !== token) return Promise.resolve(0)
          if (script.includes('pexpire')) return Promise.resolve(1)
          return Promise.resolve(strings.delete(lockKey) ? 1 : 0)
        }
        case 'PEXPIRE':
          return Promise.resolve(strings.has(key) ? 1 : 0)
        default:
          return Promise.reject(new Error(`FakeRedis: unsupported command ${command}`))
      }
    },
  }
}

describeCacheContract('redis adapter (command double)', (options) => {
  const clock = createFakeClock()
  const cache = createRedisCache({
    executor: createFakeRedis(),
    clock,
    maxEntries: options?.maxEntries,
  })
  return { cache, clock }
})

describe('redis per-instance eviction (review F-9)', () => {
  it('does not evict another instance sharing the executor/prefix', async () => {
    const executor = createFakeRedis()
    const a = createRedisCache({ executor, maxEntries: 2 })
    const b = createRedisCache({ executor, maxEntries: 2 })
    await a.set('a1', 1)
    await a.set('a2', 2)
    await b.set('b1', 3)
    await b.set('b2', 4)
    await b.set('b3', 5)
    expect(await a.get('a1')).toBe(1)
    expect(await a.get('a2')).toBe(2)
    expect(await b.get('b1')).toBeUndefined()
    expect(await b.get('b3')).toBe(5)
  })
})

describe('redis getOrSet cross-instance (F-6)', () => {
  it('runs factory once across instances and caches undefined', async () => {
    const executor = createFakeRedis()
    const a = createRedisCache({ executor })
    const b = createRedisCache({ executor })
    let calls = 0
    const factory = async () => {
      calls += 1
      await new Promise((r) => setTimeout(r, 20))
      return 'computed'
    }
    const [x, y] = await Promise.all([a.getOrSet('k', factory), b.getOrSet('k', factory)])
    expect(x).toBe('computed')
    expect(y).toBe('computed')
    expect(calls).toBe(1)
    let uCalls = 0
    const uFactory = () => {
      uCalls += 1
      return undefined as unknown as string
    }
    await a.getOrSet('u', uFactory)
    await b.getOrSet('u', uFactory)
    expect(uCalls).toBe(1)
  })
})

describe('redis review regressions (Round 2)', () => {
  it('isolates prefix/glob-colliding keys and counts getOrSet stats once', async () => {
    const executor = createFakeRedis()
    const cache = createRedisCache({ executor })
    await cache.set('x', 'ex')
    await cache.set('lock:x', 'lock-ex')
    await cache.set('a*b', 'glob')
    await cache.set('aXb', 'plain')
    expect(await cache.get('x')).toBe('ex')
    expect(await cache.get('lock:x')).toBe('lock-ex')
    expect(await cache.get('a*b')).toBe('glob')
    expect(await cache.get('aXb')).toBe('plain')
    let calls = 0
    const factory = () => {
      calls += 1
      return 'computed'
    }
    await cache.getOrSet('fresh', factory)
    await cache.getOrSet('fresh', factory)
    expect(calls).toBe(1)
    expect(cache.stats()).toMatchObject({ hits: 5, misses: 1 })
  })

  it('clear() only removes keys owned by this instance', async () => {
    const executor = createFakeRedis()
    const a = createRedisCache({ executor })
    const b = createRedisCache({ executor })
    await a.set('a-only', 1)
    await b.set('b-only', 2)
    await a.clear()
    expect(await a.get('a-only')).toBeUndefined()
    expect(await b.get('b-only')).toBe(2)
  })
})

describe('redis getOrSet lock failure fails closed (F-4)', () => {
  it('does not run factory when lock acquisition errors', async () => {
    const fake = createFakeRedis()
    const executor: RedisExecutor = {
      execute(args) {
        if (args[0] === 'SET' && args.includes('NX')) {
          return Promise.reject(new Error('redis unavailable'))
        }
        return fake.execute(args)
      },
    }
    const cache = createRedisCache({ executor })
    let calls = 0
    await expect(
      cache.getOrSet('k', () => {
        calls += 1
        return 'x'
      }),
    ).rejects.toThrow('redis unavailable')
    expect(calls).toBe(0)
  })

  it('maxEntries 0 stores nothing', async () => {
    const cache = createRedisCache({ executor: createFakeRedis(), maxEntries: 0 })
    await cache.set('k', 'v')
    expect(await cache.get('k')).toBeUndefined()
  })
})

describe('tcp redis executor close during connect', () => {
  it('rejects a command pending on an in-flight connection when closed', async () => {
    const executor = createRedisExecutor({ host: '192.0.2.1', port: 6399 })
    const pending = executor.execute(['PING'])
    pending.catch(() => undefined)
    await executor.close()
    await expect(pending).rejects.toThrow(/closed/)
    await expect(executor.execute(['PING'])).rejects.toThrow(/closed/)
  })
})
