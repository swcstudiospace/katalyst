import { createServer } from 'node:net'
import { describe, expect, it } from '@rstest/core'
import { createRedisCache, createRedisExecutor, type RedisExecutor } from '../src/index'
import { createFakeClock, describeCacheContract } from './contract'

/**
 * Redis adapter (v0.5.0) against an in-memory Redis command
 * double implementing exactly the command subset the adapter
 * issues (strings, sorted sets, sets, INCR; no SCAN — the adapter
 * never issues it). The full
 * shared cache contract — TTL under the fake clock, LRU,
 * tags, read-through — runs against the adapter through it.
 */

type ZSet = Map<string, number>

function createFakeRedis(): RedisExecutor {
  const strings = new Map<string, string>()
  const zsets = new Map<string, ZSet>()
  const sets = new Map<string, Set<string>>()
  const expiries = new Map<string, number>()
  const isExpired = (k: string): boolean => {
    const exp = expiries.get(k)
    if (exp !== undefined && exp <= Date.now()) {
      strings.delete(k)
      expiries.delete(k)
      return true
    }
    return false
  }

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
          return Promise.resolve(isExpired(key) ? null : (strings.get(key) ?? null))
        case 'SET': {
          if (rest.includes('NX') && !isExpired(key) && strings.has(key))
            return Promise.resolve(null)
          strings.set(key, rest[0] ?? '')
          const pxAt = rest.indexOf('PX')
          // The double runs on the real clock while the contract suites inject a
          // fake one, so physical PX applies to lock keys only (SET NX PX); entry
          // expiry is the envelope's logical expiry that the contract verifies.
          if (pxAt >= 0 && rest.includes('NX')) {
            expiries.set(key, Date.now() + Number(rest[pxAt + 1]))
          } else {
            expiries.delete(key)
          }
          return Promise.resolve('OK')
        }
        case 'DEL': {
          let removed = 0
          for (const k of [key, ...rest]) {
            if (strings.delete(k)) removed += 1
            if (zsets.delete(k)) removed += 1
            if (sets.delete(k)) removed += 1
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
          const norm = (idx: number) => (idx < 0 ? members.length + idx : idx)
          const start = Math.max(0, norm(Number(rest[0] ?? 0)))
          const stop = norm(Number(rest[1] ?? -1))
          return Promise.resolve(members.slice(start, stop + 1))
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
        case 'EVAL': {
          // Generic: EVAL <script> <numkeys> <KEY...> <ARGV...>
          const script = key
          const numkeys = Number(rest[0] ?? 0)
          const keys = rest.slice(1, 1 + numkeys)
          const argv = rest.slice(1 + numkeys)
          const lockKey = keys[0] ?? ''
          const token = argv[0] ?? ''
          if (isExpired(lockKey) || strings.get(lockKey) !== token) return Promise.resolve(0)
          if (script.includes('pexpire')) {
            expiries.set(lockKey, Date.now() + Number(argv[1] ?? 0))
            return Promise.resolve(1)
          }
          expiries.delete(lockKey)
          return Promise.resolve(strings.delete(lockKey) ? 1 : 0)
        }
        case 'PEXPIRE': {
          if (isExpired(key) || !strings.has(key)) return Promise.resolve(0)
          expiries.set(key, Date.now() + Number(rest[0] ?? 0))
          return Promise.resolve(1)
        }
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

  it('evicts the value itself when EVAL CAS is unavailable (F-17)', async () => {
    const fake = createFakeRedis()
    const executor: RedisExecutor = {
      execute(args) {
        if (args[0] === 'EVAL') return Promise.reject(new Error('EVAL denied'))
        return fake.execute(args)
      },
    }
    const cache = createRedisCache({ executor, maxEntries: 2 })
    await cache.set('a1', 1)
    await cache.set('a2', 2)
    await cache.set('a3', 3)
    expect(await cache.get('a1')).toBeUndefined()
    expect(await cache.get('a3')).toBe(3)
    expect(cache.stats().size).toBeLessThanOrEqual(2)
    expect(cache.stats().evictions).toBeGreaterThanOrEqual(1)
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
    // Cached undefined recomputes (legacy semantics, F-14).
    expect(uCalls).toBe(2)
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

  it('getOrSet hit from another instance adds the key to stats().size (F-7)', async () => {
    const executor = createFakeRedis()
    const a = createRedisCache({ executor })
    const b = createRedisCache({ executor })
    await a.set('shared', 'v')
    expect(b.stats().size).toBe(0)
    expect(await b.getOrSet('shared', () => 'other')).toBe('v')
    expect(b.stats()).toMatchObject({ hits: 1, misses: 0, size: 1 })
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

  it('waiter shares the in-process leader rejection; factory runs once (F-15)', async () => {
    const cache = createRedisCache({ executor: createFakeRedis() })
    let calls = 0
    const factory = async () => {
      calls += 1
      await new Promise((r) => setTimeout(r, 5))
      if (calls === 1) throw new Error('leader boom')
      return 'recovered'
    }
    const results = await Promise.allSettled([
      cache.getOrSet('k', factory),
      cache.getOrSet('k', factory),
    ])
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected'])
    expect(calls).toBe(1)
    // A later sequential call retries.
    expect(await cache.getOrSet('k', factory)).toBe('recovered')
    expect(calls).toBe(2)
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

  it('rejects invalid database indexes in the constructor (F-10)', async () => {
    expect(() => createRedisExecutor({ url: 'redis://127.0.0.1:6379/abc' })).toThrow(
      'Invalid Redis database index',
    )
    expect(() => createRedisExecutor({ url: 'redis://127.0.0.1:6379/1.5' })).toThrow(
      'Invalid Redis database index',
    )
    expect(() => createRedisExecutor({ database: -1 })).toThrow('Invalid Redis database index')
    expect(() => createRedisExecutor({ database: 1.5 })).toThrow('Invalid Redis database index')
    const ok = createRedisExecutor({ url: 'redis://127.0.0.1:6379/2' })
    await ok.close()
  })
})

describe('redis corrupt entries (F-7)', () => {
  const entryKey = (key: string) =>
    `katalyst:cache:v:${Buffer.from(key, 'utf8').toString('base64url')}`
  it('clear() DELs a corrupt entry without aborting; delete() DELs one directly', async () => {
    const executor = createFakeRedis()
    const cache = createRedisCache({ executor })
    await cache.set('good', 1)
    await executor.execute(['SET', entryKey('good'), 'not-json{'])
    await cache.clear()
    expect(await executor.execute(['GET', entryKey('good')])).toBeNull()
    expect(cache.stats().size).toBe(0)
    await executor.execute(['SET', entryKey('bad'), 'not-json{'])
    await expect(cache.delete('bad')).resolves.toBe(true)
    expect(await executor.execute(['GET', entryKey('bad')])).toBeNull()
    // F-1: reads are delete-on-read misses, not permanent throws.
    await executor.execute(['SET', entryKey('bad'), 'not-json{'])
    expect(await cache.get('bad')).toBeUndefined()
    expect(await executor.execute(['GET', entryKey('bad')])).toBeNull()
    await executor.execute(['SET', entryKey('bad'), 'not-json{'])
    // F-10: has() is a read-only probe — corrupt evidence survives it.
    expect(await cache.has('bad')).toBe(false)
    expect(await executor.execute(['GET', entryKey('bad')])).toBe('not-json{')
    // get() remains the mutating delete-on-read miss.
    expect(await cache.get('bad')).toBeUndefined()
    expect(await executor.execute(['GET', entryKey('bad')])).toBeNull()
    await executor.execute(['SET', entryKey('bad'), 'not-json{'])
    expect(await cache.getOrSet('bad', () => 'recovered')).toBe('recovered')
    // Store path over a corrupt envelope: set() reads the old
    // envelope corrupt-tolerantly and overwrites instead of aborting.
    await executor.execute(['SET', entryKey('bad'), 'not-json{'])
    await expect(cache.set('bad', 'stored')).resolves.toBeUndefined()
    expect(await cache.get('bad')).toBe('stored')
  })

  it('clear() propagates a transient read error without DELing the entry (F-6)', async () => {
    const fake = createFakeRedis()
    let armed = false
    const executor: RedisExecutor = {
      execute(args) {
        if (armed && args[0] === 'GET' && args[1] === entryKey('good')) {
          armed = false
          return Promise.reject(new Error('transient redis failure'))
        }
        return fake.execute(args)
      },
    }
    const cache = createRedisCache({ executor })
    await cache.set('good', 1)
    armed = true
    await expect(cache.clear()).rejects.toThrow('transient redis failure')
    expect(await cache.get('good')).toBe(1)
  })

  it('getOrSet peeks over cached-undefined/corrupt-inner values do not touch LRU (F-7)', async () => {
    const fake = createFakeRedis()
    let incrCount = 0
    const executor: RedisExecutor = {
      execute(args) {
        if (args[0] === 'INCR') incrCount += 1
        return fake.execute(args)
      },
    }
    const cache = createRedisCache({ executor })
    await cache.set('u', undefined)
    // Valid envelope shape, corrupt inner JSON value.
    const raw = (await executor.execute(['GET', entryKey('cv')])) as string | null
    void raw
    await cache.set('cv', 'x')
    const env = JSON.parse((await executor.execute(['GET', entryKey('cv')])) as string) as Record<
      string,
      unknown
    >
    env.v = 'not-json{'
    await executor.execute(['SET', entryKey('cv'), JSON.stringify(env)])
    for (const key of ['u', 'cv']) {
      incrCount = 0
      let incrAtFactory = -1
      await cache.getOrSet(key, () => {
        incrAtFactory = incrCount
        return 'computed'
      })
      // The miss/peek path (before the leader's store) touches nothing.
      expect(incrAtFactory).toBe(0)
    }
  })
})

describe('tcp redis executor bare-LF bulk replies (F-4)', () => {
  it('parses a split bare-LF bulk reply without waiting for a phantom CRLF byte', async () => {
    const server = createServer((socket) => {
      socket.once('data', () => {
        socket.write('$5\nhel')
        setTimeout(() => socket.write('lo\n'), 10)
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('no test server address')
    const executor = createRedisExecutor({
      host: '127.0.0.1',
      port: address.port,
      commandTimeoutMs: 2000,
    })
    try {
      const value = await executor.execute(['PING'])
      expect(Buffer.from(value as Uint8Array).toString('utf8')).toBe('hello')
    } finally {
      await executor.close()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})

describe('redis getOrSet cross-instance leader failure becomes next leader (F-15)', () => {
  it('waiter on another instance retries as leader after leader failure', async () => {
    const executor = createFakeRedis()
    const a = createRedisCache({ executor })
    const b = createRedisCache({ executor })
    let calls = 0
    const factory = async () => {
      calls += 1
      await new Promise((r) => setTimeout(r, 10))
      if (calls === 1) throw new Error('leader boom')
      return 'recovered'
    }
    const results = await Promise.allSettled([a.getOrSet('k', factory), b.getOrSet('k', factory)])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(calls).toBe(2)
    expect(await a.get('k')).toBe('recovered')
  })

  it('cross-instance waiter recomputes over a pre-existing cached-undefined when the leader fails (F-15)', async () => {
    const executor = createFakeRedis()
    const a = createRedisCache({ executor })
    const b = createRedisCache({ executor })
    await a.set('u', undefined)
    let calls = 0
    const factory = async () => {
      calls += 1
      await new Promise((r) => setTimeout(r, 25))
      if (calls === 1) throw new Error('leader boom')
      return 'recovered'
    }
    const results = await Promise.allSettled([a.getOrSet('u', factory), b.getOrSet('u', factory)])
    // The waiter must not serve the stale pre-existing undefined:
    // it becomes the next leader and recomputes.
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(calls).toBe(2)
    expect(await a.get('u')).toBe('recovered')
  })

  it('cross-instance cohort shares a just-stored undefined without recomputing (F-15)', async () => {
    const executor = createFakeRedis()
    const a = createRedisCache({ executor })
    const b = createRedisCache({ executor })
    let calls = 0
    const factory = async () => {
      calls += 1
      await new Promise((r) => setTimeout(r, 25))
      return undefined as unknown as string
    }
    const [x, y] = await Promise.all([a.getOrSet('u', factory), b.getOrSet('u', factory)])
    expect(x).toBeUndefined()
    expect(y).toBeUndefined()
    expect(calls).toBe(1)
    // A later sequential call recomputes (legacy semantics).
    await a.getOrSet('u', factory)
    expect(calls).toBe(2)
  })

  it('concurrent expired deletes count one expiration (F-21)', async () => {
    const clock = createFakeClock()
    const cache = createRedisCache({ executor: createFakeRedis(), clock })
    await cache.set('exp', 'v', { ttlMs: 1000 })
    clock.advance(1000)
    const results = await Promise.all([cache.delete('exp'), cache.delete('exp'), cache.delete('exp')])
    expect(results.filter(Boolean)).toHaveLength(1)
    expect(cache.stats().expirations).toBe(1)
  })
})

describe('tcp redis executor nested array replies split across chunks (F-22)', () => {
  it('parses a nested array fed in many small chunks', async () => {
    const reply = '*2\r\n*2\r\n$5\r\nhello\r\n:42\r\n$5\r\nworld\r\n'
    const server = createServer((socket) => {
      socket.once('data', () => {
        let i = 0
        const tick = () => {
          if (i >= reply.length) return
          socket.write(reply.slice(i, i + 3))
          i += 3
          setTimeout(tick, 1)
        }
        tick()
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('no test server address')
    const executor = createRedisExecutor({ host: '127.0.0.1', port: address.port, commandTimeoutMs: 5000 })
    try {
      const value = (await executor.execute(['PING'])) as Array<Array<unknown>>
      expect(Buffer.from(value[0]?.[0] as Uint8Array).toString('utf8')).toBe('hello')
      expect(value[0]?.[1]).toBe(42)
      expect(Buffer.from(value[1] as Uint8Array).toString('utf8')).toBe('world')
    } finally {
      await executor.close()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})

describe('fake redis EVAL generic KEYS/ARGV (F-9)', () => {
  it('renew extends expiry; wrong or swapped token fails', async () => {
    const fake = createFakeRedis()
    const renew =
      "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end"
    await fake.execute(['SET', 'lock', 'tok', 'NX', 'PX', '30'])
    expect(await fake.execute(['EVAL', renew, '1', 'lock', 'tok', '10000'])).toBe(1)
    expect(await fake.execute(['EVAL', renew, '1', 'lock', 'wrong', '10000'])).toBe(0)
    expect(await fake.execute(['EVAL', renew, '1', 'tok', 'lock', '10000'])).toBe(0)
    await new Promise((r) => setTimeout(r, 50))
    expect(await fake.execute(['GET', 'lock'])).toBe('tok')
  })
})
