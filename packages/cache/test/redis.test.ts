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

interface FakeRedis extends RedisExecutor {
  /** Live (unexpired) keys of every type. */
  keys(): Array<string>
}

function createFakeRedis(now: () => number = Date.now): FakeRedis {
  const strings = new Map<string, string>()
  const zsets = new Map<string, ZSet>()
  const sets = new Map<string, Set<string>>()
  const expiries = new Map<string, number>()
  const isExpired = (k: string): boolean => {
    const exp = expiries.get(k)
    if (exp !== undefined && exp <= now()) {
      strings.delete(k)
      zsets.delete(k)
      sets.delete(k)
      expiries.delete(k)
      return true
    }
    return false
  }

  const zset = (key: string): ZSet => {
    isExpired(key)
    let found = zsets.get(key)
    if (!found) {
      found = new Map()
      zsets.set(key, found)
    }
    return found
  }
  const set = (key: string): Set<string> => {
    isExpired(key)
    let found = sets.get(key)
    if (!found) {
      found = new Set()
      sets.set(key, found)
    }
    return found
  }
  const sortedMembers = (key: string): Array<[string, number]> => {
    isExpired(key)
    return [...(zsets.get(key) ?? new Map()).entries()].sort(
      (a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1),
    )
  }

  return {
    keys(): Array<string> {
      return [...new Set([...strings.keys(), ...zsets.keys(), ...sets.keys()])].filter(
        (k) => !isExpired(k),
      )
    },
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
          // Honor PX on every key (F-15), as a real server does: the
          // adapter must not send PX for entry keys under an injected
          // clock, and this double must not mask it if it does.
          if (pxAt >= 0) {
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
            expiries.delete(k)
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
          isExpired(key)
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
          isExpired(key)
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
          if (isExpired(key) || !(strings.has(key) || zsets.has(key) || sets.has(key)))
            return Promise.resolve(0)
          expiries.set(key, now() + Number(rest[0] ?? 0))
          return Promise.resolve(1)
        }
        case 'PERSIST':
          return Promise.resolve(!isExpired(key) && expiries.delete(key) ? 1 : 0)
        case 'PTTL': {
          if (isExpired(key) || !(strings.has(key) || zsets.has(key) || sets.has(key)))
            return Promise.resolve(-2)
          const exp = expiries.get(key)
          return Promise.resolve(exp === undefined ? -1 : exp - now())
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

describe('redis index keys do not leak across process restarts (CACHE-01)', () => {
  const indexKeys = (redis: FakeRedis): Array<string> =>
    redis.keys().filter((k) => /:(lru|exp|t):/.test(k))

  it('reclaims the LRU and expiry indexes of dead instances once their entries can expire', async () => {
    const clock = createFakeClock()
    const redis = createFakeRedis(() => clock.now())
    for (let cycle = 0; cycle < 5; cycle += 1) {
      const cache = createRedisCache({ executor: redis, clock, indexTtlMs: 60_000 })
      await cache.set(`k${cycle}`, cycle, { ttlMs: 1_000_000, tags: ['group'] })
      await cache.close()
    }
    // Five dead instances: lru + exp per instance plus the shared tag set.
    expect(indexKeys(redis).length).toBe(11)

    // Past indexTtlMs but before the entries expire: the indexes still cover them.
    clock.advance(60_001)
    expect(indexKeys(redis).length).toBe(11)

    // Shared tag sets carry no TTL; invalidateTag drops their orphaned members.
    clock.advance(1_000_000)
    expect(indexKeys(redis)).toEqual([
      `katalyst:cache:t:${Buffer.from('group').toString('base64url')}`,
    ])
  })

  it('reclaims the indexes of dead instances that wrote entries with no TTL', async () => {
    const clock = createFakeClock()
    const redis = createFakeRedis(() => clock.now())
    for (let cycle = 0; cycle < 5; cycle += 1) {
      const cache = createRedisCache({ executor: redis, clock, indexTtlMs: 60_000 })
      await cache.set(`k${cycle}`, cycle)
      await cache.close()
    }
    expect(indexKeys(redis).length).toBe(10)

    clock.advance(60_001)
    expect(indexKeys(redis)).toEqual([])
  })

  it('keeps maxEntries across restarts when the instanceId is stable', async () => {
    const clock = createFakeClock()
    const redis = createFakeRedis(() => clock.now())
    const open = () =>
      createRedisCache({ executor: redis, clock, maxEntries: 2, instanceId: 'svc' })

    const first = open()
    await first.set('a', 1)
    await first.set('b', 2)
    await first.close()

    // The process restarts and keeps writing entries that have no TTL.
    const second = open()
    await second.set('c', 3)
    expect(await second.get('a')).toBeUndefined()
    expect(await second.get('b')).toBe(2)
    expect(await second.get('c')).toBe(3)
    // One stable index pair, not one pair per restart.
    expect(indexKeys(redis).length).toBe(2)
  })

  it('never expires index or tag membership under a live entry', async () => {
    const clock = createFakeClock()
    const redis = createFakeRedis(() => clock.now())
    const open = () =>
      createRedisCache({
        executor: redis,
        clock,
        maxEntries: 2,
        instanceId: 'svc',
        indexTtlMs: 60_000,
      })

    const first = open()
    await first.set('a', 1, { ttlMs: 1_000_000 })
    await first.set('b', 2, { ttlMs: 1_000_000 })
    await first.close()

    // Restarted after idling past indexTtlMs; a short-lived write must not cut the indexes short.
    clock.advance(500_000)
    const second = open()
    await second.set('c', 3, { ttlMs: 10 })
    clock.advance(100_000)
    await second.set('d', 4, { ttlMs: 1_000_000, tags: ['group'] })
    await second.set('e', 5, { ttlMs: 1_000_000 })
    expect(await second.get('a')).toBeUndefined()
    expect(await second.get('b')).toBeUndefined()
    expect(await second.get('e')).toBe(5)

    // Tag membership outlives indexTtlMs while its entry lives.
    clock.advance(100_000)
    expect(await second.invalidateTag('group')).toBe(1)
    expect(await second.get('d')).toBeUndefined()
  })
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

  it('eviction loop progresses when CAS keeps finding a concurrent replacement (F-16)', async () => {
    const fake = createFakeRedis()
    const entryKey = `katalyst:cache:v:${Buffer.from('oldest', 'utf8').toString('base64url')}`
    let armed = false
    const executor: RedisExecutor = {
      async execute(args) {
        // Simulate a cross-instance re-set of `oldest` landing between
        // #remove's GET and its CAS delete, on every attempt.
        if (armed && args[0] === 'EVAL' && args[3] === entryKey) {
          await fake.execute([
            'SET',
            entryKey,
            JSON.stringify({ v: JSON.stringify('replaced'), e: null, t: [] }),
          ])
        }
        return fake.execute(args)
      },
    }
    const cache = createRedisCache({ executor, maxEntries: 2 })
    await cache.set('oldest', 'first')
    await cache.set('second', 2)
    armed = true
    await cache.set('third', 3)
    expect(await cache.get('third')).toBe(3)
    // The concurrent replacement was never deleted, only untracked here.
    expect(await cache.get('oldest')).toBe('replaced')
    expect(cache.stats().size).toBeLessThanOrEqual(3)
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

  it('waiter serves tokenless stored undefined when leader lock vanishes (F-15)', async () => {
    const executor = createFakeRedis()
    const a = createRedisCache({ executor })
    const b = createRedisCache({ executor })
    let releaseFactory!: () => void
    const gate = new Promise<void>((resolve) => {
      releaseFactory = resolve
    })
    const leader = a.getOrSet('tu', async () => {
      await gate
      return 'leader-value'
    })
    leader.catch(() => undefined)
    let waiterFactoryCalls = 0
    const waiter = b.getOrSet('tu', () => {
      waiterFactoryCalls += 1
      return undefined as unknown as string
    })
    // Let b observe a's lock, then a plain (tokenless) set stores
    // undefined and the lock vanishes under the waiter.
    await new Promise((r) => setTimeout(r, 30))
    await a.set('tu', undefined)
    const lockKey = `katalyst:cache:lock:${Buffer.from('tu', 'utf8').toString('base64url')}`
    await executor.execute(['DEL', lockKey])
    // F-17: a tokenless stored undefined is a miss, never the leader's commit.
    await expect(waiter).rejects.toThrow(/failed without storing a value/)
    expect(waiterFactoryCalls).toBe(0)
    releaseFactory()
    await expect(leader).rejects.toThrow()
  })

  it('waiter acquiring lock after leader stored undefined serves it, not leader-failed (F-16)', async () => {
    const fake = createFakeRedis()
    const a = createRedisCache({ executor: fake })
    const lockKey = `katalyst:cache:lock:${Buffer.from('tu2', 'utf8').toString('base64url')}`
    let leaderToken: string | null = null
    let lieAboutLock = false
    // Force the acquired-lock path: after the leader releases, the
    // waiter's post-sleep GET still reports the leader token, so it
    // loops to SET NX (which succeeds on the real fake) instead of
    // taking the lock-vanished branch.
    const bExecutor: RedisExecutor = {
      execute(args) {
        if (lieAboutLock && args[0] === 'GET' && args[1] === lockKey && leaderToken !== null) {
          return Promise.resolve(leaderToken)
        }
        return fake.execute(args)
      },
    }
    const b = createRedisCache({ executor: bExecutor })
    let releaseFactory!: () => void
    const gate = new Promise<void>((resolve) => {
      releaseFactory = resolve
    })
    const leader = a.getOrSet('tu2', async () => {
      await gate
      return undefined as unknown as string
    })
    leader.catch(() => undefined)
    let waiterFactoryCalls = 0
    const waiter = b.getOrSet('tu2', () => {
      waiterFactoryCalls += 1
      return undefined as unknown as string
    })
    waiter.catch(() => undefined)
    await new Promise((r) => setTimeout(r, 30))
    leaderToken = (await fake.execute(['GET', lockKey])) as string | null
    expect(leaderToken).not.toBeNull()
    lieAboutLock = true
    releaseFactory()
    await expect(waiter).resolves.toBeUndefined()
    expect(waiterFactoryCalls).toBe(0)
    await expect(leader).resolves.toBeUndefined()
  })

  it('waiter with no observed lock token fails closed on an unrelated tokened write (F-29)', async () => {
    const fake = createFakeRedis()
    const a = createRedisCache({ executor: fake })
    const key = 'tu29'
    const lockKey = `katalyst:cache:lock:${Buffer.from(key, 'utf8').toString('base64url')}`
    const entryKey = `katalyst:cache:v:${Buffer.from(key, 'utf8').toString('base64url')}`
    let releaseFactory!: () => void
    const gate = new Promise<void>((resolve) => {
      releaseFactory = resolve
    })
    const leader = a.getOrSet(key, async () => {
      await gate
      return 'leader-value'
    })
    leader.catch(() => undefined)
    let lockGets = 0
    const bExecutor: RedisExecutor = {
      async execute(args) {
        if (args[0] === 'GET' && args[1] === lockKey) {
          lockGets += 1
          // No lock token is ever observed by b (missed capture).
          if (lockGets >= 2) {
            // An unrelated concurrent writer stores a tokened
            // undefined between b's post-sleep peek and lock GET.
            await fake.execute([
              'SET',
              entryKey,
              JSON.stringify({ v: null, u: 1, e: null, t: [], o: 'unrelated-token' }),
            ])
          }
          return null
        }
        return fake.execute(args)
      },
    }
    const b = createRedisCache({ executor: bExecutor })
    let waiterFactoryCalls = 0
    await expect(
      b.getOrSet(key, () => {
        waiterFactoryCalls += 1
        return 'waiter-value'
      }),
    ).rejects.toThrow(/failed without storing a value/)
    expect(waiterFactoryCalls).toBe(0)
    releaseFactory()
    await expect(leader).resolves.toBe('leader-value')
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

describe('redis injected-clock PX and bulk terminator (F-15/F-17)', () => {
  it('does not physically expire a logically-live entry under a frozen clock', async () => {
    const clock = createFakeClock()
    const cache = createRedisCache({ executor: createFakeRedis(), clock })
    await cache.set('frac', 'v', { ttlMs: 0.5 })
    await new Promise((r) => setTimeout(r, 10))
    expect(await cache.get('frac')).toBe('v')
    clock.advance(1)
    expect(await cache.get('frac')).toBeUndefined()
  })

  it('rejects a CR bulk terminator not followed by LF', async () => {
    const server = createServer((socket) => {
      socket.once('data', () => socket.write('$3\r\nabc\rX'))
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
      await expect(executor.execute(['PING'])).rejects.toThrow(/terminator|protocol/)
    } finally {
      await executor.close()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})

describe('redis expiration accounting on replace (F-2)', () => {
  it('counts an expiration when getOrSet recomputes over an expired entry', async () => {
    const clock = createFakeClock()
    const cache = createRedisCache({ executor: createFakeRedis(), clock })
    await cache.set('k', 'old', { ttlMs: 10 })
    clock.advance(11)
    await expect(cache.getOrSet('k', () => 'fresh')).resolves.toBe('fresh')
    expect(cache.stats().expirations).toBe(1)
  })
})

describe('review round1 regressions (F-15/F-17/F-18)', () => {
  const entryKey = (key: string) =>
    `katalyst:cache:v:${Buffer.from(key, 'utf8').toString('base64url')}`
  const tagKey = (tag: string) =>
    `katalyst:cache:t:${Buffer.from(tag, 'utf8').toString('base64url')}`

  it('CAS-deletes reordered/extra-field envelopes via delete/invalidateTag/expiry (F-15)', async () => {
    const executor = createFakeRedis()
    const clock = createFakeClock()
    const cache = createRedisCache({ executor, clock })
    await executor.execute([
      'SET',
      entryKey('k'),
      '{ "t": ["gone"], "x": 1, "e": null, "v": "\\"hi\\"" }',
    ])
    await executor.execute(['SADD', tagKey('gone'), 'k'])
    expect(await cache.delete('k')).toBe(true)
    expect(await executor.execute(['GET', entryKey('k')])).toBeNull()
    await executor.execute([
      'SET',
      entryKey('k2'),
      '{ "e": null, "extra": true, "v": "\\"hi2\\"", "t": ["gone"] }',
    ])
    await executor.execute(['SADD', tagKey('gone'), 'k2'])
    expect(await cache.invalidateTag('gone')).toBe(1)
    expect(await executor.execute(['GET', entryKey('k2')])).toBeNull()
    await executor.execute([
      'SET',
      entryKey('k3'),
      '{ "v": "\\"old\\"", "z": 9, "t": [], "e": 1699999999999 }',
    ])
    expect(await cache.get('k3')).toBeUndefined()
    expect(await executor.execute(['GET', entryKey('k3')])).toBeNull()
    expect(cache.stats().expirations).toBeGreaterThanOrEqual(1)
  })

  it('dead set does not count an eviction when a concurrent re-set wins the CAS (F-17)', async () => {
    const fake = createFakeRedis()
    let armed = false
    let snapshotRaw = ''
    const executor: RedisExecutor = {
      async execute(args) {
        if (armed && args[0] === 'GET' && args[1] === entryKey('k')) {
          armed = false
          await fake.execute(['SET', entryKey('k'), JSON.stringify({ v: '"new"', e: null, t: [] })])
          return snapshotRaw
        }
        return fake.execute(args)
      },
    }
    const cache = createRedisCache({ executor })
    await cache.set('k', 'old')
    snapshotRaw = (await fake.execute(['GET', entryKey('k')])) as string
    const before = cache.stats().evictions
    armed = true
    await cache.set('k', 'dead', { ttlMs: 0 })
    expect(cache.stats().evictions).toBe(before)
    expect(await cache.get('k')).toBe('new')
  })

  it('leader GET-lock error after factory propagates as a transport error (F-18)', async () => {
    const fake = createFakeRedis()
    let armed = true
    const executor: RedisExecutor = {
      execute(args) {
        if (armed && args[0] === 'GET' && String(args[1]).includes(':lock:')) {
          armed = false
          return Promise.reject(new Error('transient redis failure'))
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
    ).rejects.toThrow('transient redis failure')
    expect(calls).toBe(1)
  })

  it('waiter lock-poll GET error propagates instead of leader-failed (F-18)', async () => {
    const fake = createFakeRedis()
    let armed = true
    const executor: RedisExecutor = {
      execute(args) {
        if (armed && args[0] === 'GET' && String(args[1]).includes(':lock:')) {
          armed = false
          return Promise.reject(new Error('transient redis failure'))
        }
        return fake.execute(args)
      },
    }
    const leader = createRedisCache({ executor })
    const waiter = createRedisCache({ executor })
    const leading = leader.getOrSet('k', async () => {
      await new Promise((resolve) => setTimeout(resolve, 30))
      return 'v'
    })
    await new Promise((resolve) => setTimeout(resolve, 5))
    let waiterRan = false
    const waited = waiter.getOrSet('k', () => {
      waiterRan = true
      return 'waiter'
    })
    await expect(waited).rejects.toThrow('transient redis failure')
    await expect(leading).resolves.toBe('v')
    expect(waiterRan).toBe(false)
  })
})

describe('tcp executor does not retry SET NX on lost reply (F-17)', () => {
  it('executes a conditional SET NX once when the reply is lost', async () => {
    let sets = 0
    const server = createServer((socket) => {
      socket.once('data', () => {
        sets += 1
        if (sets === 1) socket.destroy()
        else socket.write('$-1\r\n')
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
      await expect(executor.execute(['SET', 'lock', 'tok', 'NX', 'PX', '10000'])).rejects.toThrow()
      expect(sets).toBe(1)
    } finally {
      await executor.close()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})

describe('cross-instance leader failure (F-6)', () => {
  it('a waiter behind a failed leader fails closed and never runs factory', async () => {
    const executor = createFakeRedis()
    const clock = createFakeClock()
    const leader = createRedisCache({ executor, clock })
    const waiter = createRedisCache({ executor, clock })
    const failing = leader.getOrSet('k', async () => {
      await new Promise((resolve) => setTimeout(resolve, 30))
      throw new Error('leader boom')
    })
    await new Promise((resolve) => setTimeout(resolve, 5))
    let waiterRan = false
    const waited = waiter.getOrSet('k', () => {
      waiterRan = true
      return 'waiter'
    })
    await expect(failing).rejects.toThrow('leader boom')
    await expect(waited).rejects.toThrow(/failed without storing a value; retry the call/)
    expect(waiterRan).toBe(false)
  })
})

describe('redis non-UTF8 corrupt entries and TLS connect (F-17/F-15)', () => {
  const entryKey = (key: string) =>
    `katalyst:cache:v:${Buffer.from(key, 'utf8').toString('base64url')}`

  it('delete() removes a corrupt entry whose bytes are not valid UTF-8 (F-17)', async () => {
    const fake = createFakeRedis()
    let stored: Uint8Array | null = new Uint8Array([0xff, 0xfe, 0x7b, 0x22])
    const executor: RedisExecutor = {
      execute(args) {
        if (args[0] === 'GET' && args[1] === entryKey('bad')) return Promise.resolve(stored)
        if (args[0] === 'DEL' && args[1] === entryKey('bad')) {
          stored = null
          return Promise.resolve(1)
        }
        if (args[0] === 'EVAL' && args[3] === entryKey('bad')) {
          // Real server: ARGV is binary; the lossy-decoded CAS argument never matches.
          const expected = Buffer.from(args[4] ?? '', 'utf8')
          const match = stored !== null && expected.equals(Buffer.from(stored))
          if (match) stored = null
          return Promise.resolve(match ? 1 : 0)
        }
        return fake.execute(args)
      },
    }
    const cache = createRedisCache({ executor })
    await expect(cache.delete('bad')).resolves.toBe(true)
    expect(stored).toBeNull()
  })

  it('tls executor waits for secureConnect, not TCP connect (F-15)', async () => {
    let held: import('node:net').Socket | undefined
    const server = createServer((socket) => {
      held = socket
      socket.on('data', () => undefined)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('no test server address')
    const executor = createRedisExecutor({
      host: '127.0.0.1',
      port: address.port,
      tls: true,
      commandTimeoutMs: 300,
    })
    try {
      await expect(executor.execute(['PING'])).rejects.toThrow('Redis connection timed out')
    } finally {
      await executor.close()
      held?.destroy()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})

describe('review round5 regressions (F-34/F-35)', () => {
  const entryKey = (key: string) =>
    `katalyst:cache:v:${Buffer.from(key, 'utf8').toString('base64url')}`

  it('dead set over an absent snapshot does not delete a concurrent re-set (F-34)', async () => {
    const fake = createFakeRedis()
    const ek = entryKey('k34')
    await fake.execute(['SET', ek, JSON.stringify({ v: '"new"', e: null, t: [] })])
    let armed = true
    const executor: RedisExecutor = {
      execute(args) {
        if (armed && args[0] === 'GET' && args[1] === ek) {
          armed = false
          return Promise.resolve(null)
        }
        return fake.execute(args)
      },
    }
    const cache = createRedisCache({ executor })
    await cache.set('k34', 'dead', { ttlMs: 0 })
    expect(await cache.get('k34')).toBe('new')
  })

  it('eviction snapshot CAS does not delete a re-set landing before its GET (F-34)', async () => {
    const fake = createFakeRedis()
    const ek = entryKey('oldest34')
    let armed = false
    let oldRaw = ''
    const executor: RedisExecutor = {
      execute(args) {
        if (armed && args[0] === 'GET' && args[1] === ek) {
          armed = false
          return Promise.resolve(oldRaw)
        }
        return fake.execute(args)
      },
    }
    const cache = createRedisCache({ executor, maxEntries: 2 })
    await cache.set('oldest34', 'first')
    await cache.set('second34', 2)
    oldRaw = (await fake.execute(['GET', ek])) as string
    await fake.execute([
      'SET',
      ek,
      JSON.stringify({ v: JSON.stringify('replaced'), e: null, t: [] }),
    ])
    armed = true
    await cache.set('third34', 3)
    expect(await cache.get('third34')).toBe(3)
    expect(await cache.get('oldest34')).toBe('replaced')
  })

  it('acquired waiter does not serve an unobserved tokened envelope (F-38)', async () => {
    const fake = createFakeRedis()
    const key = 'k35'
    const ek = entryKey(key)
    const lockKey = `katalyst:cache:lock:${Buffer.from(key, 'utf8').toString('base64url')}`
    let injected = false
    const bExecutor: RedisExecutor = {
      async execute(args) {
        if (!injected && args[0] === 'SET' && args[1] === lockKey && args.includes('NX')) {
          injected = true
          await fake.execute([
            'SET',
            ek,
            JSON.stringify({ v: null, u: 1, e: null, t: [], o: 'leader-token-35' }),
          ])
        }
        return fake.execute(args)
      },
    }
    const b = createRedisCache({ executor: bExecutor })
    let calls = 0
    const factory = () => {
      calls += 1
      return 'waiter-value'
    }
    // The injected token was never observed as a lock token by this
    // waiter, so it is not this cohort's proven commit: factory runs.
    await expect(b.getOrSet(key, factory)).resolves.toBe('waiter-value')
    expect(calls).toBe(1)
    // Sequential call peeks the value the factory just stored.
    await expect(b.getOrSet(key, factory)).resolves.toBe('waiter-value')
    expect(calls).toBe(1)
  })

  it('dead set CAS uses snapshot bytes, not a re-read that returns a concurrent re-set (F-39)', async () => {
    const fake = createFakeRedis()
    const ek = entryKey('k39')
    await fake.execute(['SET', ek, JSON.stringify({ v: '"old"', e: null, t: [] })])
    let gets = 0
    const executor: RedisExecutor = {
      async execute(args) {
        if (args[0] === 'GET' && args[1] === ek) {
          gets += 1
          if (gets === 2) {
            // Concurrent re-set landing after the snapshot read.
            const replacement = JSON.stringify({ v: '"replaced"', e: null, t: [] })
            await fake.execute(['SET', ek, replacement])
            return replacement
          }
        }
        return fake.execute(args)
      },
    }
    const cache = createRedisCache({ executor })
    await cache.set('k39', 'dead', { ttlMs: 0 })
    expect(await cache.get('k39')).toBe('replaced')
  })

  it('delete fails closed without Lua CAS instead of a non-atomic re-GET+DEL (F-39)', async () => {
    const fake = createFakeRedis()
    const ek = entryKey('k39b')
    let delCalls = 0
    const executor: RedisExecutor = {
      async execute(args) {
        if (args[0] === 'EVAL' && args[3] === ek) {
          throw new Error('NOSCRIPT: executor without Lua')
        }
        if (args[0] === 'DEL' && args[1] === ek) delCalls += 1
        return fake.execute(args)
      },
    }
    const cache = createRedisCache({ executor })
    await cache.set('k39b', 'v')
    await expect(cache.delete('k39b')).resolves.toBe(false)
    expect(delCalls).toBe(0)
    expect(await cache.get('k39b')).toBe('v')
  })
})
