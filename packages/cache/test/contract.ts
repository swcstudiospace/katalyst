import { describe, expect, it } from '@rstest/core'
import type { Cache } from '../src/index'

/**
 * The cache contract suite (SPE-47630): every `Cache` adapter
 * must pass these tests — round-trips, TTL under a fake clock,
 * the stated eviction policy, tag invalidation, read-through.
 * The embedded in-memory adapter runs them here.
 */
export interface FakeClock {
  now(): number
  advance(ms: number): void
}

export function createFakeClock(start = 1_700_000_000_000): FakeClock {
  let current = start
  return {
    now: () => current,
    advance(ms: number) {
      current += ms
    },
  }
}

export function describeCacheContract(
  name: string,
  make: (options?: { maxEntries?: number }) => { cache: Cache; clock: FakeClock },
): void {
  describe(`cache contract: ${name}`, () => {
    it('round-trips values and reports misses as undefined', async () => {
      const { cache } = make()
      expect(await cache.get('absent')).toBeUndefined()
      await cache.set('greeting', 'hello')
      expect(await cache.get('greeting')).toBe('hello')
      expect(await cache.has('greeting')).toBe(true)
      expect(await cache.delete('greeting')).toBe(true)
      expect(await cache.delete('greeting')).toBe(false)
      expect(await cache.get('greeting')).toBeUndefined()
      expect(cache.stats()).toMatchObject({ hits: 1, misses: 2, size: 0 })
    })

    it('expires entries by TTL under the injected clock', async () => {
      const { cache, clock } = make()
      await cache.set('short', 'lived', { ttlMs: 1000 })
      await cache.set('long', 'lived-too')
      clock.advance(999)
      expect(await cache.get('short')).toBe('lived')
      clock.advance(1)
      expect(await cache.get('short')).toBeUndefined()
      expect(await cache.get('long')).toBe('lived-too')
      expect(cache.stats().expirations).toBe(1)
    })

    it('evicts the least-recently-used entry when full (a read counts as use)', async () => {
      const { cache } = make({ maxEntries: 3 })
      await cache.set('a', 1)
      await cache.set('b', 2)
      await cache.set('c', 3)
      expect(await cache.get('a')).toBe(1) // a is now most-recent; b is LRU
      await cache.set('d', 4)
      expect(await cache.get('b')).toBeUndefined()
      expect(await cache.get('a')).toBe(1)
      expect(await cache.get('c')).toBe(3)
      expect(await cache.get('d')).toBe(4)
      expect(cache.stats()).toMatchObject({ size: 3, evictions: 1 })
    })

    it('invalidates by tag, and re-setting a key replaces its tags', async () => {
      const { cache } = make()
      await cache.set('n1', 'one', { tags: ['notes'] })
      await cache.set('n2', 'two', { tags: ['notes', 'pinned'] })
      await cache.set('other', 'x', { tags: ['misc'] })
      expect(await cache.invalidateTag('notes')).toBe(2)
      expect(await cache.get('n1')).toBeUndefined()
      expect(await cache.get('other')).toBe('x')
      await cache.set('n2', 'two-again', { tags: ['fresh'] })
      expect(await cache.invalidateTag('notes')).toBe(0)
      expect(await cache.invalidateTag('pinned')).toBe(0)
      expect(await cache.get('n2')).toBe('two-again')
    })

    it('getOrSet runs the factory once for concurrent callers and caches the result', async () => {
      const { cache } = make()
      let calls = 0
      const factory = async () => {
        calls += 1
        await new Promise((resolve) => setTimeout(resolve, 5))
        return 'computed'
      }
      const [one, two] = await Promise.all([
        cache.getOrSet('k', factory),
        cache.getOrSet('k', factory),
      ])
      expect(one).toBe('computed')
      expect(two).toBe('computed')
      expect(calls).toBe(1)
      expect(await cache.getOrSet('k', factory)).toBe('computed')
      expect(calls).toBe(1)
    })

    it('getOrSet recomputes a cached undefined (legacy semantics, F-14)', async () => {
      const { cache } = make()
      let calls = 0
      const factory = () => {
        calls += 1
        return undefined as unknown as string
      }
      await cache.getOrSet('u', factory)
      expect(await cache.has('u')).toBe(true)
      expect(await cache.getOrSet('u', factory)).toBeUndefined()
      expect(calls).toBe(2)
    })

    it('getOrSet over an expired entry counts one hit and one miss, not per poll', async () => {
      const { cache, clock } = make()
      await cache.set('k', 'v', { ttlMs: 1000 })
      clock.advance(1000)
      expect(await cache.getOrSet('k', () => 'computed')).toBe('computed')
      expect(await cache.getOrSet('k', () => 'computed')).toBe('computed')
      const s = cache.stats()
      expect(s.hits).toBe(1)
      expect(s.misses).toBe(1)
      // Expiry may be counted at most once across all polls/peeks.
      expect(s.expirations).toBeLessThanOrEqual(1)
    })

    it('concurrent getOrSet counts one miss and no waiter hits (F-5)', async () => {
      const { cache } = make()
      let calls = 0
      const factory = async () => {
        calls += 1
        await new Promise((resolve) => setTimeout(resolve, 5))
        return 'computed'
      }
      await Promise.all([
        cache.getOrSet('k', factory),
        cache.getOrSet('k', factory),
        cache.getOrSet('k', factory),
      ])
      expect(calls).toBe(1)
      expect(cache.stats()).toMatchObject({ misses: 1, hits: 0 })
      expect(await cache.getOrSet('k', factory)).toBe('computed')
      expect(cache.stats()).toMatchObject({ misses: 1, hits: 1 })
    })

    it('concurrent delete/set-undefined during getOrSet still runs factory once (F-11)', async () => {
      const { cache } = make()
      let calls = 0
      let release!: () => void
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      const factory = async () => {
        calls += 1
        await gate
        return 'computed'
      }
      const pending = Promise.all([cache.getOrSet('k', factory), cache.getOrSet('k', factory)])
      await new Promise((r) => setTimeout(r, 5))
      expect(await cache.delete('k')).toBe(false)
      await cache.set('k', undefined)
      release()
      expect(await pending).toEqual(['computed', 'computed'])
      expect(calls).toBe(1)
      expect(await cache.get('k')).toBe('computed')
    })

    it('fractional ttl rounds up; dead set counts expiration only for expired prior (F-1/F-12)', async () => {
      const { cache, clock } = make()
      await cache.set('frac', 'v', { ttlMs: 0.5 })
      expect(await cache.get('frac')).toBe('v')
      clock.advance(1)
      expect(await cache.get('frac')).toBeUndefined()
      const before = cache.stats().expirations
      const beforeEvictions = cache.stats().evictions
      await cache.set('live', 'x')
      await cache.set('live', 'y', { ttlMs: 0 })
      expect(cache.stats().expirations).toBe(before)
      // F-10: discarding a live entry via a dead store counts as an eviction.
      expect(cache.stats().evictions).toBe(beforeEvictions + 1)
      expect(await cache.get('live')).toBeUndefined()
      // Dead set over an already-expired prior counts that expiration
      // exactly once (single purge path, no double-count).
      // stats() sweeps expired entries, so sample before the entry can expire.
      const beforeExp = cache.stats().expirations
      await cache.set('exp', 'x', { ttlMs: 1000 })
      clock.advance(1000)
      await cache.set('exp', 'y', { ttlMs: 0 })
      expect(cache.stats().expirations).toBe(beforeExp + 1)
      expect(await cache.get('exp')).toBeUndefined()
      expect(cache.stats().expirations).toBe(beforeExp + 1)
    })

    it('overwriting an expired entry with a valid ttl counts the expiration once (F-15)', async () => {
      const { cache, clock } = make()
      await cache.set('k', 'x', { ttlMs: 1000 })
      // Sample before expiry (stats() itself sweeps/counts expired).
      const before = cache.stats().expirations
      clock.advance(1000)
      // No stats()/get() between expiry and the overwrite: the old
      // entry is still present-but-expired when set() replaces it.
      await cache.set('k', 'y', { ttlMs: 1000 })
      expect(cache.stats().expirations).toBe(before + 1)
      expect(await cache.get('k')).toBe('y')
      expect(cache.stats().expirations).toBe(before + 1)
    })

    it('getOrSet caches nothing when the factory rejects', async () => {
      const { cache } = make()
      await expect(
        cache.getOrSet('bad', () => {
          throw new Error('factory failed')
        }),
      ).rejects.toThrow('factory failed')
      expect(await cache.get('bad')).toBeUndefined()
      expect(await cache.getOrSet('bad', () => 'recovered')).toBe('recovered')
    })

    it('concurrent getOrSet shares one factory rejection (F-15)', async () => {
      const { cache } = make()
      let calls = 0
      const factory = async () => {
        calls += 1
        await new Promise((r) => setTimeout(r, 5))
        throw new Error('boom')
      }
      const results = await Promise.allSettled([
        cache.getOrSet('bad', factory),
        cache.getOrSet('bad', factory),
      ])
      expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected'])
      expect(calls).toBe(1)
      expect(await cache.getOrSet('bad', () => 'recovered')).toBe('recovered')
    })

    it('failed recompute over cached-undefined does not touch LRU (F-17)', async () => {
      const { cache } = make({ maxEntries: 2 })
      await cache.set('u', undefined)
      await cache.set('a', 1)
      await expect(
        cache.getOrSet('u', () => {
          throw new Error('nope')
        }),
      ).rejects.toThrow('nope')
      await cache.set('b', 2)
      // 'u' stayed LRU and was evicted; a failed touch would evict 'a'.
      expect(await cache.get('a')).toBe(1)
      expect(await cache.has('u')).toBe(false)
    })

    it('set with ttlMs >= 2^63 rejects (not throws synchronously) with RangeError (F-15/F-18)', async () => {
      const { cache } = make()
      await expect(cache.set('k', 'v', { ttlMs: 2 ** 63 })).rejects.toThrow(RangeError)
      await expect(cache.set('k', 'v', { ttlMs: Number.MAX_VALUE })).rejects.toThrow(RangeError)
      expect(await cache.get('k')).toBeUndefined()
    })

    it('ttlMs Infinity stores without expiry; NaN/-Infinity reject preserving prior (F-16/F-17)', async () => {
      const { cache, clock } = make()
      await cache.set('k', 'v', { ttlMs: Number.POSITIVE_INFINITY })
      clock.advance(10_000_000)
      expect(await cache.get('k')).toBe('v')
      await expect(cache.set('k', 'x', { ttlMs: Number.NaN })).rejects.toThrow(RangeError)
      await expect(cache.set('k', 'x', { ttlMs: Number.NEGATIVE_INFINITY })).rejects.toThrow(
        RangeError,
      )
      expect(await cache.get('k')).toBe('v')
    })

    it('clear() empties everything', async () => {
      const { cache } = make()
      await cache.set('a', 1, { tags: ['t'] })
      await cache.clear()
      expect(cache.stats().size).toBe(0)
      expect(await cache.invalidateTag('t')).toBe(0)
    })
  })
}
