import { createRedisCache, type RedisExecutor } from '../src/index'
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
        case 'SET':
          strings.set(key, rest[0] ?? '')
          return Promise.resolve('OK')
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
